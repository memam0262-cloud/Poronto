import * as THREE from 'three';
import { HairAssetLoader, type LoadedHairAsset } from './HairAssetLoader';
import {
  applyHairFitCalibration,
  computeHairAlignmentMetrics,
  type HairAlignmentMetrics,
  type HairFitRuntimeOverride,
} from './HairFitCalibration';
import { HairMaterialFactory } from './HairMaterialFactory';
import {
  DEFAULT_HAIR_STYLE_3D_ID,
  getHairStyle3DById,
  type HairAssetTier,
  type HairStyle3DId,
} from './hairStyles';
import { disposeObject3D } from './webglLifecycle';

export type HairLoadStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface HairDebugTelemetry {
  selectedStyleId: HairStyle3DId;
  activeStyleId: HairStyle3DId | null;
  styleNameEn: string;
  assetUrl: string;
  assetTier: HairAssetTier;
  loadStatus: HairLoadStatus;
  errorMessage: string | null;
  meshCount: number;
  triangleCount: number;
  cachedAssets: number;
  cachedMaterials: number;
  alignment: HairAlignmentMetrics | null;
}

export interface HairStyleControllerOptions {
  /** Existing hairMountSlot inside SmartMirror3D's tracked cranial rig */
  hairMountSlot: THREE.Group;
  /** Existing WebGLRenderer owned by SmartMirror3D (used for anisotropy & future transcoder extensibility) */
  renderer?: THREE.WebGLRenderer | null;
  initialStyleId?: HairStyle3DId;
  initialColorId?: string;
  debug?: boolean;
  onTelemetryChange?: (telemetry: HairDebugTelemetry) => void;
}

/**
 * Builds the Phase 3 Hair Debug Visuals inside hairMountSlot:
 * - Hair attachment point gizmo (magenta marker + scalp crown plumb line)
 * - Scalp hairline & temple alignment arc
 * - Dynamic hair bounding box (Box3Helper)
 * Strictly hidden unless debug mode is enabled.
 */
function createHairDebugGroup(): {
  group: THREE.Group;
  boxHelper: THREE.Box3Helper;
  box3: THREE.Box3;
  crownMarker: THREE.Mesh;
  foreheadMarker: THREE.Mesh;
} {
  const group = new THREE.Group();
  group.name = 'pronto-3d-hair-debug-rig';
  group.visible = false;

  // 1. Hair attachment point marker at hairMountSlot local origin (0, 0, 0)
  const attachGeo = new THREE.OctahedronGeometry(0.032, 0);
  const attachMat = new THREE.MeshBasicMaterial({
    color: 0xe879f9,
    wireframe: true,
    depthTest: false,
  });
  const attachMarker = new THREE.Mesh(attachGeo, attachMat);
  attachMarker.name = 'pronto-debug-hair-attachment-point';
  attachMarker.renderOrder = 25;
  group.add(attachMarker);

  // 2. Scalp crown alignment marker + vertical plumb line from ear pivot -> scalp crown
  const crownGeo = new THREE.SphereGeometry(0.024, 10, 8);
  const crownMat = new THREE.MeshBasicMaterial({
    color: 0xfacc15,
    depthTest: false,
  });
  const crownMarker = new THREE.Mesh(crownGeo, crownMat);
  crownMarker.name = 'pronto-debug-scalp-crown-point';
  crownMarker.position.set(0, 0.68, -0.06);
  crownMarker.renderOrder = 25;
  group.add(crownMarker);

  const foreheadGeo = new THREE.SphereGeometry(0.022, 10, 8);
  const foreheadMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    depthTest: false,
  });
  const foreheadMarker = new THREE.Mesh(foreheadGeo, foreheadMat);
  foreheadMarker.name = 'pronto-debug-forehead-hairline-point';
  foreheadMarker.position.set(0, 0.36, 0.43);
  foreheadMarker.renderOrder = 25;
  group.add(foreheadMarker);

  // Scalp alignment plumb line (attachment pivot -> crown -> forehead hairline)
  const alignLineGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, 0.68, -0.06),
    new THREE.Vector3(0, 0.36, 0.43),
  ]);
  const alignLineMat = new THREE.LineBasicMaterial({
    color: 0xfacc15,
    transparent: true,
    opacity: 0.85,
    depthTest: false,
  });
  const alignLine = new THREE.Line(alignLineGeo, alignLineMat);
  alignLine.name = 'pronto-debug-scalp-alignment-line';
  alignLine.renderOrder = 24;
  group.add(alignLine);

  // Forehead-to-temple scalp hairline reference arc
  const arcPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 20; i++) {
    const t = i / 20 - 0.5;
    const angle = t * Math.PI * 0.92;
    const x = Math.sin(angle) * 0.455;
    const z = Math.cos(angle) * 0.445 - 0.015;
    const y = 0.36 - Math.pow(Math.abs(t) * 2, 2) * 0.14;
    arcPts.push(new THREE.Vector3(x, y, z));
  }
  const arcGeo = new THREE.BufferGeometry().setFromPoints(arcPts);
  const arcMat = new THREE.LineBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.85,
    depthTest: false,
  });
  const arcLine = new THREE.Line(arcGeo, arcMat);
  arcLine.name = 'pronto-debug-scalp-hairline-arc';
  arcLine.renderOrder = 24;
  group.add(arcLine);

  // 3. Dynamic hair bounding box in local hairMountSlot coordinates
  const box3 = new THREE.Box3(
    new THREE.Vector3(-0.46, -0.1, -0.7),
    new THREE.Vector3(0.46, 0.78, 0.45)
  );
  const boxHelper = new THREE.Box3Helper(box3, 0xf97316);
  boxHelper.name = 'pronto-debug-hair-bounding-box';
  boxHelper.renderOrder = 24;
  group.add(boxHelper);

  return { group, boxHelper, box3, crownMarker, foreheadMarker };
}

/**
 * Modular 3D hairstyle runtime controller mounted directly onto SmartMirror3D's existing
 * `hairMountSlot`. Manages lazy GLB loading, PBR material pooling, per-style fit calibration,
 * smooth switching transitions, opacity sync with head tracking fade-out, debug gizmos,
 * and complete GPU resource disposal.
 */
export class HairStyleController {
  private readonly hairMountSlot: THREE.Group;
  private readonly hairTransformGroup: THREE.Group;
  private readonly assetLoader: HairAssetLoader;
  private readonly materialFactory: HairMaterialFactory;
  private readonly debugVisuals: ReturnType<typeof createHairDebugGroup>;

  private selectedStyleId: HairStyle3DId;
  private activeStyleId: HairStyle3DId | null = null;
  private activeAsset: LoadedHairAsset | null = null;
  private activeMaterials: THREE.Material[] = [];
  private colorId: string;
  private blendOpacity = 1.0;
  private runtimeOverride: HairFitRuntimeOverride = {};
  private debugVisible: boolean;

  private loadStatus: HairLoadStatus = 'idle';
  private errorMessage: string | null = null;
  private alignmentMetrics: HairAlignmentMetrics | null = null;
  private loadRequestToken = 0;

  // Smooth fade-in alpha [0..1] when switching hairstyles
  private styleTransitionAlpha = 0;
  private disposed = false;
  private onTelemetryChange?: (telemetry: HairDebugTelemetry) => void;

  constructor(options: HairStyleControllerOptions) {
    this.hairMountSlot = options.hairMountSlot;
    this.selectedStyleId = options.initialStyleId ?? DEFAULT_HAIR_STYLE_3D_ID;
    this.colorId = options.initialColorId ?? 'natural';
    this.debugVisible = Boolean(options.debug);
    this.onTelemetryChange = options.onTelemetryChange;

    this.assetLoader = new HairAssetLoader({
      maxCachedAssets: 2,
      renderer: options.renderer ?? null,
    });
    this.materialFactory = new HairMaterialFactory();

    this.hairTransformGroup = new THREE.Group();
    this.hairTransformGroup.name = 'pronto-3d-hair-calibrated-container';
    this.hairMountSlot.add(this.hairTransformGroup);

    this.debugVisuals = createHairDebugGroup();
    this.debugVisuals.group.visible = this.debugVisible;
    this.hairMountSlot.add(this.debugVisuals.group);

    void this.setStyle(this.selectedStyleId);
  }

  public getTelemetry(): HairDebugTelemetry {
    const styleDef = getHairStyle3DById(this.selectedStyleId);
    return {
      selectedStyleId: this.selectedStyleId,
      activeStyleId: this.activeStyleId,
      styleNameEn: styleDef.name.en,
      assetUrl: styleDef.assetUrl,
      assetTier: styleDef.assetTier,
      loadStatus: this.loadStatus,
      errorMessage: this.errorMessage,
      meshCount: this.activeAsset?.meshCount ?? 0,
      triangleCount: this.activeAsset?.triangleCount ?? 0,
      cachedAssets: this.assetLoader.getCachedCount(),
      cachedMaterials: this.materialFactory.getCachedMaterialCount(),
      alignment: this.alignmentMetrics,
    };
  }

  private emitTelemetry(): void {
    this.onTelemetryChange?.(this.getTelemetry());
  }

  /**
   * Switches to a new 3D hairstyle lazily without restarting the camera or resetting tracking.
   */
  public async setStyle(styleId: HairStyle3DId, forceReload = false): Promise<void> {
    if (this.disposed) return;

    const alreadyActive =
      !forceReload &&
      this.selectedStyleId === styleId &&
      this.activeStyleId === styleId &&
      this.loadStatus === 'ready';
    if (alreadyActive) return;

    this.selectedStyleId = styleId;
    const styleDef = getHairStyle3DById(styleId);
    const requestToken = ++this.loadRequestToken;

    this.loadStatus = 'loading';
    this.errorMessage = null;
    this.emitTelemetry();

    try {
      const loaded = await this.assetLoader.load(styleDef.assetUrl);

      if (this.disposed || requestToken !== this.loadRequestToken) {
        return;
      }

      // Bind materials BEFORE detaching outgoing hairstyle so a malformed authored GLB never breaks the active scene
      const isAuthoredAsset =
        loaded.isAuthoredAsset || styleDef.assetTier === 'production-artist-glb';
      const nextMaterials = this.materialFactory.applyMaterialsToHairScene(
        loaded.scene,
        styleDef.id,
        styleDef.material,
        this.colorId,
        {
          isAuthoredAsset,
          maxAnisotropy: this.assetLoader.getMaxTextureAnisotropy(),
        }
      );

      // Detach outgoing hairstyle cleanly (remains in 2-slot LRU or evicted safely by loader)
      if (this.activeAsset && this.activeAsset.scene.parent === this.hairTransformGroup) {
        this.hairTransformGroup.remove(this.activeAsset.scene);
      }

      this.activeMaterials = nextMaterials;
      this.activeAsset = loaded;
      this.activeStyleId = styleDef.id;
      this.hairTransformGroup.add(loaded.scene);

      // Apply calibrated offset/rotation/scale + compute debug bounding box & alignment metrics
      this.refreshCalibrationAndDebugBounds();

      // Smooth fade-in from 0 -> 1 over ~180ms for seamless style switching
      this.styleTransitionAlpha = 0.08;
      this.loadStatus = 'ready';
      this.errorMessage = null;
      this.emitTelemetry();
    } catch (err) {
      if (this.disposed || requestToken !== this.loadRequestToken) {
        return;
      }
      this.loadStatus = 'error';
      this.errorMessage =
        err instanceof Error ? err.message : 'Failed to load 3D hairstyle model';
      this.emitTelemetry();
    }
  }

  public retryLoad(): void {
    void this.setStyle(this.selectedStyleId, true);
  }

  public setHairColor(colorId: string): void {
    if (this.disposed || this.colorId === colorId) return;
    this.colorId = colorId;
    if (this.activeAsset && this.activeStyleId) {
      const styleDef = getHairStyle3DById(this.activeStyleId);
      const isAuthoredAsset =
        this.activeAsset.isAuthoredAsset || styleDef.assetTier === 'production-artist-glb';
      this.activeMaterials = this.materialFactory.applyMaterialsToHairScene(
        this.activeAsset.scene,
        styleDef.id,
        styleDef.material,
        this.colorId,
        {
          isAuthoredAsset,
          maxAnisotropy: this.assetLoader.getMaxTextureAnisotropy(),
        }
      );
      this.emitTelemetry();
    }
  }

  public setRuntimeCalibration(override: HairFitRuntimeOverride, blendOpacity?: number): void {
    if (this.disposed) return;

    const prevScale = this.runtimeOverride.scaleMultiplier ?? 1;
    const nextScale = override.scaleMultiplier ?? 1;
    const nextBlend =
      blendOpacity !== undefined ? THREE.MathUtils.clamp(blendOpacity, 0.25, 1) : this.blendOpacity;

    const scaleChanged = Math.abs(prevScale - nextScale) > 0.001;
    const nudgeChanged =
      JSON.stringify(this.runtimeOverride.offsetNudge ?? [0, 0, 0]) !==
      JSON.stringify(override.offsetNudge ?? [0, 0, 0]);

    this.runtimeOverride = override;
    this.blendOpacity = nextBlend;

    if (scaleChanged || nudgeChanged) {
      this.refreshCalibrationAndDebugBounds();
      if (this.debugVisible) {
        this.emitTelemetry();
      }
    }
  }

  public setDebugVisible(visible: boolean): void {
    if (this.debugVisible === visible) return;
    this.debugVisible = visible;
    this.debugVisuals.group.visible = visible;
    if (visible) {
      this.refreshCalibrationAndDebugBounds();
      this.emitTelemetry();
    }
  }

  /**
   * Called once per frame from SmartMirror3D's existing render loop (zero duplicate loops!).
   * Advances smooth hairstyle switch fade-in and syncs opacity with face-tracking fadeOpacity.
   */
  public update(deltaSec: number, trackingFadeOpacity: number): void {
    if (this.disposed) return;

    const dt = Math.min(0.1, Math.max(0.001, deltaSec));
    if (this.activeAsset && this.styleTransitionAlpha < 1) {
      this.styleTransitionAlpha = THREE.MathUtils.damp(this.styleTransitionAlpha, 1, 14, dt);
      if (this.styleTransitionAlpha > 0.992) {
        this.styleTransitionAlpha = 1;
      }
    }

    const effectiveOpacity = THREE.MathUtils.clamp(
      trackingFadeOpacity * this.styleTransitionAlpha * this.blendOpacity,
      0,
      1
    );

    const shouldShow = Boolean(this.activeAsset) && effectiveOpacity > 0.015;
    this.hairTransformGroup.visible = shouldShow;

    if (shouldShow) {
      const isFading = effectiveOpacity < 0.985;
      const isLowFadeFading =
        trackingFadeOpacity * this.styleTransitionAlpha < 0.985 || this.blendOpacity < 0.94;
      for (let i = 0; i < this.activeMaterials.length; i++) {
        const mat = this.activeMaterials[i];
        const zone = mat.userData.hairZone as string | undefined;
        const baseOpacity =
          typeof mat.userData.baseOpacity === 'number' ? mat.userData.baseOpacity : 1.0;

        mat.opacity = effectiveOpacity * baseOpacity;
        const alwaysTransparent =
          zone === 'fade' ||
          zone === 'shadow' ||
          zone === 'cardFeather' ||
          zone === 'cardSoft' ||
          zone === 'authoredCardFeather' ||
          zone === 'authoredCardSoft';
        if (!alwaysTransparent) {
          const isAuthoredOpaque = zone === 'authoredCardCore' || zone === 'authoredVolume';
          const wantTransparent =
            isAuthoredOpaque || (this.activeStyleId === 'low-fade' && zone === 'card')
              ? isLowFadeFading
              : isFading;
          const wantDepthWrite =
            isAuthoredOpaque || (this.activeStyleId === 'low-fade' && zone === 'card')
              ? !wantTransparent
              : mat.depthWrite;
          if (mat.transparent !== wantTransparent || mat.depthWrite !== wantDepthWrite) {
            mat.transparent = wantTransparent;
            mat.depthWrite = wantDepthWrite;
            mat.needsUpdate = true;
          }
        }
      }
    }

    // Keep debug visuals visible whenever debug mode is enabled and face is tracked
    this.debugVisuals.group.visible = this.debugVisible && trackingFadeOpacity > 0.015;
  }

  /**
   * Handles WebGL context restoration gracefully by flagging active materials for re-upload.
   */
  public handleContextRestored(): void {
    if (this.disposed) return;
    for (let i = 0; i < this.activeMaterials.length; i++) {
      this.activeMaterials[i].needsUpdate = true;
    }
  }

  private refreshCalibrationAndDebugBounds(): void {
    if (!this.activeStyleId) return;
    const styleDef = getHairStyle3DById(this.activeStyleId);

    this.debugVisuals.crownMarker.position.set(
      styleDef.calibration.scalpCrownTarget[0],
      styleDef.calibration.scalpCrownTarget[1],
      styleDef.calibration.scalpCrownTarget[2]
    );
    this.debugVisuals.foreheadMarker.position.set(
      styleDef.calibration.foreheadAnchor[0],
      styleDef.calibration.foreheadAnchor[1],
      styleDef.calibration.foreheadAnchor[2]
    );

    if (!this.activeAsset) {
      applyHairFitCalibration(this.hairTransformGroup, styleDef.calibration, this.runtimeOverride);
      this.alignmentMetrics = null;
      return;
    }

    this.alignmentMetrics = computeHairAlignmentMetrics(
      this.hairTransformGroup,
      styleDef.calibration,
      this.runtimeOverride,
      this.debugVisuals.box3
    );
    this.debugVisuals.boxHelper.updateMatrixWorld(true);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.loadRequestToken++;

    if (this.activeAsset && this.activeAsset.scene.parent === this.hairTransformGroup) {
      this.hairTransformGroup.remove(this.activeAsset.scene);
    }
    this.activeAsset = null;
    this.activeMaterials = [];

    this.hairMountSlot.remove(this.hairTransformGroup);
    this.hairMountSlot.remove(this.debugVisuals.group);
    disposeObject3D(this.debugVisuals.group);

    this.assetLoader.dispose();
    this.materialFactory.dispose();
  }
}
