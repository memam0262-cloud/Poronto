import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { HEAD_FADE_VISIBILITY_EPSILON } from '../../utils/smart-mirror/headPoseBridge';
import { DEFAULT_HEAD_MODEL_URL, type HeadModelConfig } from '../../utils/smart-mirror/types';
import { disposeObject3D } from '../../utils/smart-mirror/webglLifecycle';

export interface HeadModelStatus {
  state: 'idle' | 'loading' | 'loaded' | 'error';
  modelUrl: string;
  meshCount: number;
  errorMessage?: string;
}

interface ManagedMaterialEntry {
  material: THREE.Material;
  originalOpacity: number;
}

/**
 * Builds the optional calibration debug rig (XYZ axes + forward +Z head-direction arrow
 * + subtle horizontal cranial alignment ring). Strictly hidden unless debug mode is enabled.
 */
function createCalibrationDebugRig(): THREE.Group {
  const debugGroup = new THREE.Group();
  debugGroup.name = 'pronto-head-calibration-debug-rig';
  debugGroup.visible = false;

  // 1. Local XYZ Axes anchored at the anatomical ear-axis cranial pivot (0, 0, 0)
  //    Red = +X (viewer-right), Green = +Y (up), Blue = +Z (forward/nose)
  const axesHelper = new THREE.AxesHelper(0.88);
  axesHelper.name = 'pronto-debug-xyz-axes';
  axesHelper.renderOrder = 20;
  debugGroup.add(axesHelper);

  // 2. Forward head-direction arrow originating from nose bridge along +Z
  const forwardArrow = new THREE.ArrowHelper(
    new THREE.Vector3(0, 0, 1),
    new THREE.Vector3(0, 0.02, 0.54),
    0.58,
    0x22c55e,
    0.16,
    0.095
  );
  forwardArrow.name = 'pronto-debug-forward-arrow';
  forwardArrow.renderOrder = 21;
  debugGroup.add(forwardArrow);

  // 3. Subtle cranial equator ring (ear-to-ear horizontal reference plane)
  const segments = 48;
  const ringPoints: THREE.Vector3[] = [];
  for (let i = 0; i < segments; i++) {
    const theta = (i / segments) * Math.PI * 2;
    ringPoints.push(new THREE.Vector3(Math.cos(theta) * 0.53, 0, Math.sin(theta) * 0.58));
  }
  const ringGeo = new THREE.BufferGeometry().setFromPoints(ringPoints);
  const ringMat = new THREE.LineBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.72,
    depthTest: true,
  });
  const ringLoop = new THREE.LineLoop(ringGeo, ringMat);
  ringLoop.name = 'pronto-debug-cranial-ring';
  ringLoop.renderOrder = 19;
  debugGroup.add(ringLoop);

  return debugGroup;
}

/**
 * Pure Three.js controller that loads a real 3D human head GLB model (default:
 * `/models/head_proxy_v1.glb`), normalizes swapped third-party GLB models automatically,
 * drives smooth opacity fade-in / fade-out without React re-renders, manages the hidden
 * calibration debug rig, and disposes all GPU resources cleanly on unmount.
 */
export class HeadModelController {
  public readonly rootGroup: THREE.Group;
  private readonly modelSlot: THREE.Group;
  private readonly debugRig: THREE.Group;
  private readonly loader: GLTFLoader;

  private loadedScene: THREE.Group | null = null;
  private managedMaterials: ManagedMaterialEntry[] = [];
  private activeLoadToken = 0;
  private disposed = false;

  private modelUrl: string;
  private baseOpacity: number;
  private scaleMultiplier: number;
  private offsetLocal: [number, number, number];
  private currentFadeOpacity = 0;
  private debugVisible = false;
  private occluderOnly = false;
  private status: HeadModelStatus;
  private onStatusChange?: (status: HeadModelStatus) => void;

  constructor(
    config: HeadModelConfig = {},
    debug = false,
    onStatusChange?: (status: HeadModelStatus) => void,
    occluderOnly = false
  ) {
    this.rootGroup = new THREE.Group();
    this.rootGroup.name = 'pronto-3d-head-model-root';
    this.rootGroup.visible = false;

    this.modelSlot = new THREE.Group();
    this.modelSlot.name = 'pronto-3d-head-glb-slot';
    this.rootGroup.add(this.modelSlot);

    this.debugRig = createCalibrationDebugRig();
    this.debugRig.visible = debug;
    this.debugVisible = debug;
    this.occluderOnly = occluderOnly;
    this.rootGroup.add(this.debugRig);

    this.loader = new GLTFLoader();
    this.modelUrl = config.modelUrl ?? DEFAULT_HEAD_MODEL_URL;
    this.baseOpacity = config.baseOpacity ?? 0.68;
    this.scaleMultiplier = config.scaleMultiplier ?? 1.0;
    this.offsetLocal = config.offsetLocal ?? [0, 0, 0];
    this.onStatusChange = onStatusChange;

    this.status = {
      state: 'idle',
      modelUrl: this.modelUrl,
      meshCount: 0,
    };

    this.loadModel(this.modelUrl);
  }

  public getStatus(): HeadModelStatus {
    return this.status;
  }

  private setStatus(next: HeadModelStatus): void {
    this.status = next;
    this.onStatusChange?.(next);
  }

  public setDebugVisible(visible: boolean): void {
    if (this.debugVisible === visible) return;
    this.debugVisible = visible;
    this.debugRig.visible = visible;
  }

  /**
   * When enabled, the tracked 3D head mesh renders strictly to the WebGL depth buffer
   * (colorWrite = false, depthWrite = true, renderOrder = 1) so 3D hairstyles rendered
   * afterward are physically occluded by the user's real head, face, and ears without
   * painting clay over the live camera feed.
   */
  public setOccluderOnly(enabled: boolean): void {
    if (this.occluderOnly === enabled) return;
    this.occluderOnly = enabled;
    this.applyMaterialVisibilityMode();
  }

  public updateConfig(config: HeadModelConfig): void {
    if (this.disposed) return;

    const nextUrl = config.modelUrl ?? DEFAULT_HEAD_MODEL_URL;
    const nextBaseOpacity = config.baseOpacity ?? 0.68;
    const nextScaleMultiplier = config.scaleMultiplier ?? 1.0;
    const nextOffset = config.offsetLocal ?? [0, 0, 0];

    this.baseOpacity = nextBaseOpacity;
    this.scaleMultiplier = nextScaleMultiplier;
    this.offsetLocal = nextOffset;

    if (nextUrl !== this.modelUrl) {
      this.modelUrl = nextUrl;
      this.loadModel(nextUrl);
    } else {
      this.applyCalibrationTransform();
      this.applyFadeOpacity();
    }
  }

  /**
   * Smoothly updates the 3D head mesh opacity [0..1] from headPoseBridge's fadeOpacity.
   * When fadeOpacity drops to <= HEAD_FADE_VISIBILITY_EPSILON, hides the root cleanly.
   */
  public setFadeOpacity(alpha: number): void {
    if (this.disposed) return;
    const clamped = Math.max(0, Math.min(1, alpha));
    this.currentFadeOpacity = clamped;
    this.rootGroup.visible = clamped > HEAD_FADE_VISIBILITY_EPSILON;
    this.applyFadeOpacity();
  }

  private clearLoadedModel(): void {
    if (this.loadedScene) {
      this.modelSlot.remove(this.loadedScene);
      disposeObject3D(this.loadedScene);
      this.loadedScene = null;
    }
    this.managedMaterials = [];
  }

  private applyCalibrationTransform(): void {
    this.modelSlot.scale.setScalar(this.scaleMultiplier);
    this.modelSlot.position.set(this.offsetLocal[0], this.offsetLocal[1], this.offsetLocal[2]);
  }

  private applyMaterialVisibilityMode(): void {
    for (let i = 0; i < this.managedMaterials.length; i++) {
      const entry = this.managedMaterials[i];
      entry.material.colorWrite = !this.occluderOnly;
      entry.material.depthWrite = true;
      entry.material.transparent = !this.occluderOnly;
      entry.material.needsUpdate = true;
    }
    this.applyFadeOpacity();
  }

  private applyFadeOpacity(): void {
    const effectiveOpacity = this.occluderOnly ? 1.0 : this.baseOpacity * this.currentFadeOpacity;
    for (let i = 0; i < this.managedMaterials.length; i++) {
      const entry = this.managedMaterials[i];
      entry.material.opacity = entry.originalOpacity * effectiveOpacity;
    }
  }

  private loadModel(url: string): void {
    const token = ++this.activeLoadToken;
    this.clearLoadedModel();
    this.setStatus({ state: 'loading', modelUrl: url, meshCount: 0 });

    this.loader.load(
      url,
      (gltf) => {
        if (this.disposed || token !== this.activeLoadToken) {
          // Component unmounted or URL changed while loading — immediately release GPU assets
          disposeObject3D(gltf.scene);
          return;
        }

        const root = gltf.scene;
        root.name = 'pronto-loaded-head-glb';
        root.updateMatrixWorld(true);

        // Auto-normalize any swapped third-party GLB if its ear-to-ear width is not ~1.0 unit
        const bounds = new THREE.Box3().setFromObject(root);
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        bounds.getSize(size);
        bounds.getCenter(center);

        if (size.x > 0.0001 && (size.x < 0.72 || size.x > 1.28)) {
          const normScale = 1.0 / size.x;
          root.scale.multiplyScalar(normScale);
          root.position.sub(center.multiplyScalar(normScale));
        }

        let meshCount = 0;
        const collected: ManagedMaterialEntry[] = [];

        root.traverse((node) => {
          if (!(node instanceof THREE.Mesh)) return;
          meshCount++;
          node.castShadow = false;
          node.receiveShadow = false;
          node.frustumCulled = true;
          // Render head occluder strictly before 3D hair assets (renderOrder = 4)
          node.renderOrder = 1;

          const materials = Array.isArray(node.material) ? node.material : [node.material];
          for (const mat of materials) {
            if (!mat) continue;
            const originalOpacity = Number.isFinite(mat.opacity) ? mat.opacity : 1;
            mat.transparent = !this.occluderOnly;
            mat.colorWrite = !this.occluderOnly;
            mat.depthWrite = true;
            mat.side = THREE.FrontSide;
            if (mat instanceof THREE.MeshStandardMaterial) {
              mat.envMapIntensity = 0.85;
            }
            mat.needsUpdate = true;
            collected.push({ material: mat, originalOpacity });
          }
        });

        this.loadedScene = root;
        this.managedMaterials = collected;
        this.modelSlot.add(root);
        this.applyCalibrationTransform();
        this.applyMaterialVisibilityMode();

        this.setStatus({
          state: 'loaded',
          modelUrl: url,
          meshCount,
        });
      },
      undefined,
      (error) => {
        if (this.disposed || token !== this.activeLoadToken) return;
        const message = error instanceof Error ? error.message : 'Failed to load 3D head GLB model';
        this.setStatus({
          state: 'error',
          modelUrl: url,
          meshCount: 0,
          errorMessage: message,
        });
      }
    );
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.activeLoadToken++;
    this.clearLoadedModel();
    this.rootGroup.remove(this.debugRig);
    disposeObject3D(this.debugRig);
    this.rootGroup.remove(this.modelSlot);
  }
}

export interface HeadModelProps extends HeadModelConfig {
  /** Parent Three.js Group (e.g. SmartMirror3D's facialAnchorGroup) to attach the 3D head into */
  parentGroup: THREE.Group | null;
  /** Optional calibration Debug mode showing XYZ axes & +Z head direction arrow (hidden by default) */
  debug?: boolean;
  /** When true, renders depth-only head occlusion so 3D hair wraps naturally behind real facial contours */
  occluderOnly?: boolean;
  /** Optional ref to drive smooth fadeOpacity directly from the WebGL render loop */
  controllerRef?: React.MutableRefObject<HeadModelController | null>;
  /** Optional status callback when the GLB model loads or fails */
  onStatusChange?: (status: HeadModelStatus) => void;
}

/**
 * Declarative React wrapper around HeadModelController that mounts the swappable
 * 3D human head GLB into SmartMirror3D's Three.js scene and cleans up all GPU resources
 * on unmount without touching React's render cycle during 60fps head tracking.
 */
export const HeadModel: React.FC<HeadModelProps> = ({
  parentGroup,
  modelUrl = DEFAULT_HEAD_MODEL_URL,
  baseOpacity = 0.68,
  scaleMultiplier = 1.0,
  offsetLocal,
  debug = false,
  occluderOnly = false,
  controllerRef,
  onStatusChange,
}) => {
  const internalControllerRef = useRef<HeadModelController | null>(null);
  const onStatusChangeRef = useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;

  const offsetX = offsetLocal?.[0] ?? 0;
  const offsetY = offsetLocal?.[1] ?? 0;
  const offsetZ = offsetLocal?.[2] ?? 0;

  useEffect(() => {
    if (!parentGroup) return;

    const controller = new HeadModelController(
      {
        modelUrl,
        baseOpacity,
        scaleMultiplier,
        offsetLocal: [offsetX, offsetY, offsetZ],
      },
      debug,
      (nextStatus) => onStatusChangeRef.current?.(nextStatus),
      occluderOnly
    );

    parentGroup.add(controller.rootGroup);
    internalControllerRef.current = controller;
    if (controllerRef) {
      controllerRef.current = controller;
    }

    return () => {
      parentGroup.remove(controller.rootGroup);
      controller.dispose();
      internalControllerRef.current = null;
      if (controllerRef && controllerRef.current === controller) {
        controllerRef.current = null;
      }
    };
    // Mount/unmount strictly with parentGroup lifecycle; dynamic prop changes update in-place below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parentGroup]);

  useEffect(() => {
    const controller = internalControllerRef.current;
    if (!controller) return;
    controller.updateConfig({
      modelUrl,
      baseOpacity,
      scaleMultiplier,
      offsetLocal: [offsetX, offsetY, offsetZ],
    });
  }, [modelUrl, baseOpacity, scaleMultiplier, offsetX, offsetY, offsetZ]);

  useEffect(() => {
    const controller = internalControllerRef.current;
    if (!controller) return;
    controller.setDebugVisible(debug);
  }, [debug]);

  useEffect(() => {
    const controller = internalControllerRef.current;
    if (!controller) return;
    controller.setOccluderOnly(occluderOnly);
  }, [occluderOnly]);

  return null;
};
