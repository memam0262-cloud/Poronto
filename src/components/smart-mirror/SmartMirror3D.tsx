import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { StyleId } from '../../types/pronto';
import {
  DEFAULT_HAIR_STYLE_3D_ID,
  type HairStyle3DId,
} from '../../utils/smart-mirror/hairStyles';
import { CameraLightingEstimator } from '../../utils/smart-mirror/cameraLightingEstimator';
import {
  HairStyleController,
  type HairDebugTelemetry,
} from '../../utils/smart-mirror/HairStyleController';
import {
  createInitialFacialAnchorState,
  fadeOutFacialAnchor,
  updateFacialAnchorFromTracking,
} from '../../utils/smart-mirror/headPoseBridge';
import type {
  FaceTrackingInput,
  FacialAnchor3DState,
  HeadModelConfig,
  SmartMirror3DMountRig,
} from '../../utils/smart-mirror/types';
import {
  cancelScheduledMirrorFrame,
  detectSoftwareWebGL,
  disposeObject3D,
  disposeRendererSafely,
  getOptimalMirrorPixelRatio,
  scheduleNextMirrorFrame,
} from '../../utils/smart-mirror/webglLifecycle';
import { CameraBackgroundLayer } from './CameraBackground';
import { HeadModel, type HeadModelController, type HeadModelStatus } from './HeadModel';

export interface SmartMirror3DProps {
  /** Shared persistent HTMLVideoElement owned by SmartMirrorScreen (never opens a 2nd camera) */
  videoRef: React.RefObject<HTMLVideoElement | null>;
  /** Shared uploaded/captured HTMLImageElement owned by SmartMirrorScreen */
  uploadedImgRef: React.RefObject<HTMLImageElement | null>;
  /** Zero-lag mutable ref carrying latest MediaPipe HeadPose + 4x4 facial transformation matrix */
  trackingInputRef: React.RefObject<FaceTrackingInput>;
  /** Mirror horizontally for front-facing camera */
  isMirrored: boolean;
  /** CSS object-cover vertical alignment ('center' for live camera, 'top' for portraits) */
  verticalAnchor: 'center' | 'top';
  /** Legacy PRONTO style selection (kept for backward compatibility) */
  selectedStyleId: StyleId;
  /** Active Phase 3 3D hairstyle ID ('low-fade' | 'textured-crop' | 'slick-back') */
  selectedHairStyleId?: HairStyle3DId;
  /** Active hair shade ID driving pooled PBR HairMaterialFactory palettes */
  hairColorId: string;
  /** Optional runtime scale multiplier from the PRONTO size slider (default 1.0) */
  hairScaleMultiplier?: number;
  /** Optional runtime blend opacity from the PRONTO blend slider (default 1.0) */
  hairBlendOpacity?: number;
  /** Before / After toggle ('before' smoothly fades out 3D head & hair while keeping raw camera) */
  compareState: 'after' | 'before';
  /** Whether MediaPipe auto-tracking drives the 3D head & attached hair */
  autoTrackEnabled: boolean;
  /** Optional swappable 3D head GLB configuration (defaults to /models/head_proxy_v1.glb) */
  headModelConfig?: HeadModelConfig;
  /** Optional calibration Debug mode showing axes, attachment point, scalp alignment & hair bounding box */
  debug?: boolean;
  /** Optional callback invoked if WebGL cannot be initialized on the current device */
  onWebGLUnavailable?: () => void;
  /** Optional callback reporting 3D head GLB loading state */
  onHeadModelStatusChange?: (status: HeadModelStatus) => void;
  /** Optional callback reporting 3D hair asset load status & alignment telemetry */
  onHairTelemetryChange?: (telemetry: HairDebugTelemetry) => void;
}

export interface SmartMirror3DHandle {
  /** Captures the current rendered WebGL mirror frame as a JPEG data URL */
  captureFrameDataUrl: () => string | null;
  /** Read-only access to the live 3D head-tracking state for diagnostics/testing */
  getAnchorState: () => FacialAnchor3DState | null;
  /** Access to the 3D scene mount points (facialAnchorGroup, estimatedCranialPivot, hairMountSlot) */
  getMountRig: () => SmartMirror3DMountRig | null;
  /** Retries loading the currently selected 3D hair GLB asset after an error */
  retryHairLoad: () => void;
  /** Read-only access to the latest 3D hair load & alignment telemetry */
  getHairTelemetry: () => HairDebugTelemetry | null;
  /** Re-syncs the WebGL frame before browser paint if SmartMirror3D already drew this video frame with a stale pose */
  syncRenderedVideoFrame: (videoTime: number) => void;
}

/**
 * Independent Three.js 3D Smart Mirror engine (Phase 3 — Real 3D Hair System):
 * - Preserves Phase 1 CameraBackgroundLayer (shared single <video>, exact object-cover crop)
 *   and Phase 2 3D head tracking (MediaPipe facialTransformationMatrix + multi-landmark pivot).
 * - Uses HeadModel as a depth-only Z-buffer head occluder in customer mode (or translucent clay
 *   in Debug mode) so 3D hairstyles wrap naturally around the user's real face and ears.
 * - Attaches lazy-loaded 3D GLB hairstyles to the existing `hairMountSlot` via HairStyleController,
 *   sharing the single render loop with smooth switching and full GPU resource disposal.
 */
export const SmartMirror3D = forwardRef<SmartMirror3DHandle, SmartMirror3DProps>(
  function SmartMirror3D(props, ref) {
    const mountRef = useRef<HTMLDivElement | null>(null);

    // Keep latest React props in a mutable ref so UI updates never tear down the WebGL context
    const propsRef = useRef<SmartMirror3DProps>(props);
    propsRef.current = props;

    // Populated once when the WebGL foreground scene initializes so <HeadModel /> attaches cleanly
    const [facialAnchorGroupState, setFacialAnchorGroupState] = useState<THREE.Group | null>(null);
    const [debugTelemetry, setDebugTelemetry] = useState<HairDebugTelemetry | null>(null);

    const headModelControllerRef = useRef<HeadModelController | null>(null);
    const hairControllerRef = useRef<HairStyleController | null>(null);

    // Runtime handles for imperative capture & diagnostics
    const renderOnceRef = useRef<(() => void) | null>(null);
    const syncRenderedVideoFrameRef = useRef<((videoTime: number) => void) | null>(null);
    const canvasElRef = useRef<HTMLCanvasElement | null>(null);
    const anchorStateRef = useRef<FacialAnchor3DState | null>(null);
    const mountRigRef = useRef<SmartMirror3DMountRig | null>(null);

    const activeHairStyleId: HairStyle3DId =
      props.selectedHairStyleId ?? DEFAULT_HAIR_STYLE_3D_ID;

    useImperativeHandle(
      ref,
      () => ({
        captureFrameDataUrl: () => {
          const canvas = canvasElRef.current;
          const renderOnce = renderOnceRef.current;
          if (!canvas || !renderOnce) return null;
          try {
            // Render immediately before readback (avoids costly preserveDrawingBuffer on iOS)
            renderOnce();
            return canvas.toDataURL('image/jpeg', 0.92);
          } catch {
            return null;
          }
        },
        getAnchorState: () => anchorStateRef.current,
        getMountRig: () => mountRigRef.current,
        retryHairLoad: () => {
          hairControllerRef.current?.retryLoad();
        },
        getHairTelemetry: () => hairControllerRef.current?.getTelemetry() ?? null,
        syncRenderedVideoFrame: (videoTime: number) => {
          syncRenderedVideoFrameRef.current?.(videoTime);
        },
      }),
      []
    );

    useEffect(() => {
      const container = mountRef.current;
      if (!container) return;

      let disposed = false;
      let contextLost = false;
      let pageHidden = typeof document !== 'undefined' && document.hidden;
      let frameHandle: { type: 'raf' | 'timeout'; id: number } | null = null;

      const isSoftwareGl = detectSoftwareWebGL();
      let renderer: THREE.WebGLRenderer;

      try {
        renderer = new THREE.WebGLRenderer({
          antialias: !isSoftwareGl,
          alpha: false,
          powerPreference: 'high-performance',
          preserveDrawingBuffer: false,
        });
      } catch {
        propsRef.current.onWebGLUnavailable?.();
        return;
      }

      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.05;
      renderer.autoClear = false;
      renderer.shadowMap.enabled = false;

      const domElement = renderer.domElement;
      domElement.style.width = '100%';
      domElement.style.height = '100%';
      domElement.style.display = 'block';
      container.appendChild(domElement);
      canvasElRef.current = domElement;

      // Pass 1: Shared live camera / uploaded portrait background layer (no second camera!)
      const cameraBackground = new CameraBackgroundLayer();

      // Pass 2: Independent 3D perspective scene for tracked 3D head occluder & 3D hair assets
      const foregroundScene = new THREE.Scene();
      const perspectiveCamera = new THREE.PerspectiveCamera(45, 1, 0.05, 50);
      perspectiveCamera.position.set(0, 0, 0);
      perspectiveCamera.lookAt(0, 0, -1);

      // Studio PBR environment reflections + balanced 3-point lighting for realistic hair sheen
      const pmremGenerator = new THREE.PMREMGenerator(renderer);
      const roomEnv = new RoomEnvironment();
      const envRenderTarget = pmremGenerator.fromScene(roomEnv, 0.04);
      foregroundScene.environment = envRenderTarget.texture;
      roomEnv.dispose();
      pmremGenerator.dispose();

      const hemiLight = new THREE.HemisphereLight(0xeef5ff, 0x3b2f28, 0.95);
      const keyLight = new THREE.DirectionalLight(0xfff5e8, 1.45);
      keyLight.position.set(1.6, 2.4, 2.6);
      const rimLight = new THREE.DirectionalLight(0xdbe8ff, 0.6);
      rimLight.position.set(-1.8, 1.5, -1.8);
      foregroundScene.add(hemiLight, keyLight, rimLight);

      // Live room-lighting & color-temperature matcher sampling the existing shared video/portrait
      const cameraLightingEstimator = new CameraLightingEstimator(180);

      // Existing tracked 3D cranial hierarchy
      const facialAnchorGroup = new THREE.Group();
      facialAnchorGroup.name = 'pronto-cranial-head-anchor';
      facialAnchorGroup.visible = false;

      const estimatedCranialPivot = new THREE.Group();
      estimatedCranialPivot.name = 'pronto-cranial-pivot-slot';

      const hairMountSlot = new THREE.Group();
      hairMountSlot.name = 'pronto-3d-hair-mount-slot';

      estimatedCranialPivot.add(hairMountSlot);
      facialAnchorGroup.add(estimatedCranialPivot);
      foregroundScene.add(facialAnchorGroup);

      const anchorState = createInitialFacialAnchorState();
      anchorStateRef.current = anchorState;
      mountRigRef.current = {
        facialAnchorGroup,
        estimatedCranialPivot,
        hairMountSlot,
      };
      setFacialAnchorGroupState(facialAnchorGroup);

      // Phase 3: Attach modular 3D HairStyleController directly to the existing hairMountSlot
      const hairController = new HairStyleController({
        hairMountSlot,
        renderer,
        initialStyleId: propsRef.current.selectedHairStyleId ?? DEFAULT_HAIR_STYLE_3D_ID,
        initialColorId: propsRef.current.hairColorId,
        debug: Boolean(propsRef.current.debug),
        onTelemetryChange: (telemetry) => {
          if (disposed) return;
          setDebugTelemetry(telemetry);
          propsRef.current.onHairTelemetryChange?.(telemetry);
        },
      });
      hairController.setRuntimeCalibration(
        { scaleMultiplier: propsRef.current.hairScaleMultiplier ?? 1.0 },
        propsRef.current.hairBlendOpacity ?? 1.0
      );
      hairControllerRef.current = hairController;

      let viewportWidth = Math.max(1, Math.round(container.clientWidth));
      let viewportHeight = Math.max(1, Math.round(container.clientHeight));

      const syncViewportSize = () => {
        if (disposed) return;
        const rect = container.getBoundingClientRect();
        const nextW = Math.max(1, Math.round(rect.width));
        const nextH = Math.max(1, Math.round(rect.height));
        viewportWidth = nextW;
        viewportHeight = nextH;

        const dpr = getOptimalMirrorPixelRatio(isSoftwareGl);
        renderer.setPixelRatio(dpr);
        renderer.setSize(nextW, nextH, false);

        perspectiveCamera.aspect = nextW / nextH;
        perspectiveCamera.updateProjectionMatrix();
      };

      syncViewportSize();

      if (!isSoftwareGl) {
        renderer.compile(foregroundScene, perspectiveCamera);
      }

      let lastTickMs = performance.now();
      let lastRenderedVideoTime = -1;
      let lastRenderedPoseTs = -1;

      const renderFrame = () => {
        if (disposed || contextLost) return;

        const nowMs = performance.now();
        const deltaSec = Math.min(0.1, Math.max(0.001, (nowMs - lastTickMs) / 1000));
        lastTickMs = nowMs;

        const current = propsRef.current;
        const activeVideoEl = current.videoRef.current;

        // 1. Update fullscreen CameraBackground from the existing shared video or uploaded image
        cameraBackground.syncSource({
          videoEl: activeVideoEl,
          imageEl: current.uploadedImgRef.current,
          viewportWidth,
          viewportHeight,
          isMirrored: current.isMirrored,
          verticalAnchor: current.verticalAnchor,
        });

        // 1b. Adapt 3D hair exposure, white balance, key-light direction & rim sheen to live room lighting
        const estLight = cameraLightingEstimator.update({
          videoEl: activeVideoEl,
          imageEl: current.uploadedImgRef.current,
          isMirrored: current.isMirrored,
          nowMs,
          deltaSec,
        });
        if (estLight.hasSample) {
          renderer.toneMappingExposure = estLight.exposureScale;
          hemiLight.color.copy(estLight.ambientColor);
          hemiLight.groundColor.copy(estLight.groundColor);
          hemiLight.intensity = estLight.hemiIntensity;
          keyLight.color.copy(estLight.keyColor);
          keyLight.position.copy(estLight.keyPosition);
          keyLight.intensity = estLight.keyIntensity;
          rimLight.color.copy(estLight.ambientColor);
          rimLight.intensity = estLight.rimIntensity;
        }

        // 2. Update 3D cranial head tracking from MediaPipe facialTransformationMatrix + HeadPose
        const tracking = current.trackingInputRef.current;
        if (current.autoTrackEnabled && current.compareState === 'after' && tracking) {
          updateFacialAnchorFromTracking(
            tracking,
            perspectiveCamera,
            viewportWidth,
            viewportHeight,
            facialAnchorGroup,
            estimatedCranialPivot,
            anchorState,
            deltaSec
          );
        } else {
          fadeOutFacialAnchor(facialAnchorGroup, anchorState, deltaSec, 0);
        }

        // 3. Sync smooth fade-in / fade-out opacity on both HeadModel and attached 3D hair
        headModelControllerRef.current?.setFadeOpacity(anchorState.fadeOpacity);
        hairController.update(deltaSec, anchorState.fadeOpacity);

        // 4. Two-pass render: raw CameraBackground first -> clearDepth -> 3D head occluder + 3D hair
        renderer.clear(true, true, true);
        cameraBackground.render(renderer);
        renderer.clearDepth();
        renderer.render(foregroundScene, perspectiveCamera);

        lastRenderedVideoTime =
          activeVideoEl && activeVideoEl.readyState >= 2 ? activeVideoEl.currentTime : -1;
        lastRenderedPoseTs = tracking ? tracking.timestampMs : -1;
      };

      renderOnceRef.current = renderFrame;
      syncRenderedVideoFrameRef.current = (videoTime: number) => {
        if (disposed || contextLost || pageHidden) return;
        const latestPoseTs = propsRef.current.trackingInputRef.current?.timestampMs ?? -1;
        // Re-render before browser paint ONLY if SmartMirror3D's rAF already painted this video frame with an older pose
        if (lastRenderedVideoTime === videoTime && latestPoseTs !== lastRenderedPoseTs) {
          renderFrame();
        }
      };

      const tick = () => {
        if (disposed) return;
        if (!pageHidden && !contextLost) {
          renderFrame();
        }
        scheduleNextMirrorFrame(renderer, isSoftwareGl, tick, (handle) => {
          frameHandle = handle;
        });
      };

      // Handle WebGL context loss/restoration gracefully (critical on iPhone/iPad Safari)
      const handleContextLost = (event: Event) => {
        event.preventDefault();
        contextLost = true;
      };
      const handleContextRestored = () => {
        contextLost = false;
        syncViewportSize();
        hairController.handleContextRestored();
      };
      const handleVisibilityChange = () => {
        pageHidden = document.hidden;
        if (!pageHidden) {
          lastTickMs = performance.now();
        }
      };

      domElement.addEventListener('webglcontextlost', handleContextLost, false);
      domElement.addEventListener('webglcontextrestored', handleContextRestored, false);
      document.addEventListener('visibilitychange', handleVisibilityChange);

      const resizeObserver =
        typeof ResizeObserver !== 'undefined'
          ? new ResizeObserver(() => {
              syncViewportSize();
            })
          : null;
      resizeObserver?.observe(container);
      window.addEventListener('orientationchange', syncViewportSize);

      // Start single shared render loop
      scheduleNextMirrorFrame(renderer, isSoftwareGl, tick, (handle) => {
        frameHandle = handle;
      });

      return () => {
        disposed = true;
        cancelScheduledMirrorFrame(frameHandle);
        frameHandle = null;

        renderOnceRef.current = null;
        syncRenderedVideoFrameRef.current = null;
        canvasElRef.current = null;
        anchorStateRef.current = null;
        mountRigRef.current = null;
        setFacialAnchorGroupState(null);
        setDebugTelemetry(null);

        resizeObserver?.disconnect();
        window.removeEventListener('orientationchange', syncViewportSize);
        document.removeEventListener('visibilitychange', handleVisibilityChange);
        domElement.removeEventListener('webglcontextlost', handleContextLost);
        domElement.removeEventListener('webglcontextrestored', handleContextRestored);

        // Dispose 3D hair controller & all cached GLB/material/texture GPU resources
        hairController.dispose();
        hairControllerRef.current = null;

        // Dispose HeadModel explicitly if still mounted before tearing down the scene
        if (headModelControllerRef.current) {
          facialAnchorGroup.remove(headModelControllerRef.current.rootGroup);
          headModelControllerRef.current.dispose();
          headModelControllerRef.current = null;
        }

        cameraLightingEstimator.dispose();
        cameraBackground.dispose();
        envRenderTarget.dispose();
        foregroundScene.environment = null;
        disposeObject3D(foregroundScene);
        disposeRendererSafely(renderer);

        if (domElement.parentNode === container) {
          container.removeChild(domElement);
        }
      };
    }, []);

    // Reactive hairstyle switch (never restarts camera or resets face tracking)
    useEffect(() => {
      const controller = hairControllerRef.current;
      if (!controller) return;
      void controller.setStyle(activeHairStyleId);
    }, [activeHairStyleId]);

    // Reactive hair color palette switch (reuses pooled PBR materials)
    useEffect(() => {
      const controller = hairControllerRef.current;
      if (!controller) return;
      controller.setHairColor(props.hairColorId);
    }, [props.hairColorId]);

    // Reactive runtime fit calibration (scale / blend sliders)
    useEffect(() => {
      const controller = hairControllerRef.current;
      if (!controller) return;
      controller.setRuntimeCalibration(
        { scaleMultiplier: props.hairScaleMultiplier ?? 1.0 },
        props.hairBlendOpacity ?? 1.0
      );
    }, [props.hairScaleMultiplier, props.hairBlendOpacity]);

    // Reactive debug visibility toggle
    useEffect(() => {
      const controller = hairControllerRef.current;
      if (!controller) return;
      controller.setDebugVisible(Boolean(props.debug));
    }, [props.debug]);

    return (
      <div
        data-smart-mirror-engine="3d-foundation"
        data-smart-mirror-phase="3-hair-system"
        className="absolute inset-0 w-full h-full z-10 select-none"
      >
        {/* Dedicated empty WebGL canvas container (never mixes React children inside canvas mount) */}
        <div ref={mountRef} className="w-full h-full" />

        <HeadModel
          parentGroup={facialAnchorGroupState}
          modelUrl={props.headModelConfig?.modelUrl}
          baseOpacity={props.headModelConfig?.baseOpacity}
          scaleMultiplier={props.headModelConfig?.scaleMultiplier}
          offsetLocal={props.headModelConfig?.offsetLocal}
          debug={Boolean(props.debug)}
          occluderOnly={!props.debug}
          controllerRef={headModelControllerRef}
          onStatusChange={props.onHeadModelStatusChange}
        />

        {/* Hidden Developer Calibration Debug HUD (visible ONLY when ?mirror3dDebug=1 or env flag) */}
        {props.debug && debugTelemetry && (
          <div
            dir="ltr"
            className="pointer-events-none absolute top-14 start-3 z-20 max-w-[270px] rounded-lg bg-[#0d1411]/90 border border-emerald-400/40 px-3 py-2 text-[11px] font-mono text-emerald-100 leading-relaxed"
          >
            <div className="font-semibold text-emerald-300 mb-1">
              3D Hair Debug · Phase 3
            </div>
            <div>
              Style: <span className="text-white">{debugTelemetry.styleNameEn}</span> ({debugTelemetry.selectedStyleId})
            </div>
            <div>
              Status:{' '}
              <span
                className={
                  debugTelemetry.loadStatus === 'ready'
                    ? 'text-emerald-300'
                    : debugTelemetry.loadStatus === 'error'
                      ? 'text-rose-300'
                      : 'text-amber-300'
                }
              >
                {debugTelemetry.loadStatus}
              </span>{' '}
              · {debugTelemetry.assetTier}
            </div>
            <div>
              Geo: {debugTelemetry.meshCount} meshes · {debugTelemetry.triangleCount.toLocaleString()} tris
            </div>
            <div>
              Cache: {debugTelemetry.cachedAssets} GLBs · {debugTelemetry.cachedMaterials} PBR mats
            </div>
            {debugTelemetry.alignment && (
              <>
                <div>
                  Scale: [{debugTelemetry.alignment.effectiveScale.map((n) => n.toFixed(2)).join(', ')}]
                </div>
                <div>
                  Rot°: [{debugTelemetry.alignment.effectiveRotationDeg.map((n) => n.toFixed(1)).join(', ')}]
                </div>
                <div>
                  Offset: [{debugTelemetry.alignment.effectiveOffset.map((n) => n.toFixed(3)).join(', ')}]
                </div>
                <div>
                  BBox: [{debugTelemetry.alignment.boundsSize.map((n) => n.toFixed(2)).join(' × ')}]
                </div>
                <div>
                  Crown lift: +{debugTelemetry.alignment.crownLiftUnits.toFixed(3)} · Brow margin: +
                  {debugTelemetry.alignment.browClearanceUnits.toFixed(2)}
                </div>
              </>
            )}
            {debugTelemetry.errorMessage && (
              <div className="text-rose-300 mt-1 break-words">
                Err: {debugTelemetry.errorMessage}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }
);
