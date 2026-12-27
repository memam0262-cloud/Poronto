import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { StyleId } from '../../types/pronto';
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
  /** Active style selection (reserved for Phase 3 3D hair asset mounting) */
  selectedStyleId: StyleId;
  /** Active hair shade ID (reserved for Phase 3 PBR hair material tinting) */
  hairColorId: string;
  /** Before / After toggle ('before' smoothly fades out 3D head while keeping raw camera) */
  compareState: 'after' | 'before';
  /** Whether MediaPipe auto-tracking drives the 3D head model */
  autoTrackEnabled: boolean;
  /** Optional swappable 3D head GLB configuration (defaults to /models/head_proxy_v1.glb) */
  headModelConfig?: HeadModelConfig;
  /** Optional calibration Debug mode showing XYZ axes + forward head arrow (hidden from customers by default) */
  debug?: boolean;
  /** Optional callback invoked if WebGL cannot be initialized on the current device */
  onWebGLUnavailable?: () => void;
  /** Optional callback reporting 3D head GLB loading state */
  onHeadModelStatusChange?: (status: HeadModelStatus) => void;
}

export interface SmartMirror3DHandle {
  /** Captures the current rendered WebGL mirror frame as a JPEG data URL */
  captureFrameDataUrl: () => string | null;
  /** Read-only access to the live 3D head-tracking state for diagnostics/testing */
  getAnchorState: () => FacialAnchor3DState | null;
  /** Access to the 3D scene mount points reserved for subsequent 3D hair phases */
  getMountRig: () => SmartMirror3DMountRig | null;
}

/**
 * Independent Three.js 3D Smart Mirror engine (Phase 2 — 3D Head Tracking):
 * - Renders the live shared camera video (or uploaded photo) on a dedicated fullscreen
 *   CameraBackgroundLayer with zero second getUserMedia() stream and exact object-cover crop.
 * - Mounts a swappable 3D human head GLB via HeadModel tracked continuously to MediaPipe's
 *   4x4 facialTransformationMatrix and multi-landmark ear-axis cranial pivot.
 * - Smoothly fades out the 3D head on face loss and disposes all WebGL GPU resources on unmount.
 * - Does NOT add any 3D hairstyles in Phase 2 (hairMountSlot remains cleanly reserved).
 */
export const SmartMirror3D = forwardRef<SmartMirror3DHandle, SmartMirror3DProps>(
  function SmartMirror3D(props, ref) {
    const mountRef = useRef<HTMLDivElement | null>(null);

    // Keep latest React props in a mutable ref so UI updates never tear down the WebGL context
    const propsRef = useRef<SmartMirror3DProps>(props);
    propsRef.current = props;

    // Populated once when the WebGL foreground scene initializes so <HeadModel /> attaches cleanly
    const [facialAnchorGroupState, setFacialAnchorGroupState] = useState<THREE.Group | null>(null);
    const headModelControllerRef = useRef<HeadModelController | null>(null);

    // Runtime handles for imperative capture & diagnostics
    const renderOnceRef = useRef<(() => void) | null>(null);
    const canvasElRef = useRef<HTMLCanvasElement | null>(null);
    const anchorStateRef = useRef<FacialAnchor3DState | null>(null);
    const mountRigRef = useRef<SmartMirror3DMountRig | null>(null);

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

      // Pass 2: Independent 3D perspective scene for tracked 3D head model & future 3D hair
      const foregroundScene = new THREE.Scene();
      const perspectiveCamera = new THREE.PerspectiveCamera(45, 1, 0.05, 50);
      perspectiveCamera.position.set(0, 0, 0);
      perspectiveCamera.lookAt(0, 0, -1);

      // Studio PBR environment reflections + balanced 3-point lighting for 3D head legibility
      const pmremGenerator = new THREE.PMREMGenerator(renderer);
      const roomEnv = new RoomEnvironment();
      const envRenderTarget = pmremGenerator.fromScene(roomEnv, 0.04);
      foregroundScene.environment = envRenderTarget.texture;
      roomEnv.dispose();
      pmremGenerator.dispose();

      const hemiLight = new THREE.HemisphereLight(0xeef5ff, 0x3b2f28, 0.9);
      const keyLight = new THREE.DirectionalLight(0xfff5e8, 1.4);
      keyLight.position.set(1.6, 2.4, 2.6);
      const rimLight = new THREE.DirectionalLight(0xdbe8ff, 0.55);
      rimLight.position.set(-1.8, 1.5, -1.8);
      foregroundScene.add(hemiLight, keyLight, rimLight);

      // Modular 3D cranial head-tracking rig (hairMountSlot remains empty in Phase 2)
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

      const renderFrame = () => {
        if (disposed || contextLost) return;

        const nowMs = performance.now();
        const deltaSec = Math.min(0.1, Math.max(0.001, (nowMs - lastTickMs) / 1000));
        lastTickMs = nowMs;

        const current = propsRef.current;

        // 1. Update fullscreen CameraBackground from the existing shared video or uploaded image
        cameraBackground.syncSource({
          videoEl: current.videoRef.current,
          imageEl: current.uploadedImgRef.current,
          viewportWidth,
          viewportHeight,
          isMirrored: current.isMirrored,
          verticalAnchor: current.verticalAnchor,
        });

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

        // 3. Apply smooth fade-in / fade-out opacity to the loaded 3D head GLB
        headModelControllerRef.current?.setFadeOpacity(anchorState.fadeOpacity);

        // 4. Two-pass render: raw CameraBackground first -> clearDepth -> 3D foreground scene
        renderer.clear(true, true, true);
        cameraBackground.render(renderer);
        renderer.clearDepth();
        renderer.render(foregroundScene, perspectiveCamera);
      };

      renderOnceRef.current = renderFrame;

      const tick = () => {
        if (disposed) return;
        if (!pageHidden && !contextLost) {
          renderFrame();
        }
        scheduleNextMirrorFrame(renderer, isSoftwareGl, tick, (handle) => {
          frameHandle = handle;
        });
      };

      // Handle WebGL context loss/restoration cleanly (critical on iPhone/iPad Safari)
      const handleContextLost = (event: Event) => {
        event.preventDefault();
        contextLost = true;
      };
      const handleContextRestored = () => {
        contextLost = false;
        syncViewportSize();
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

      // Start render loop
      scheduleNextMirrorFrame(renderer, isSoftwareGl, tick, (handle) => {
        frameHandle = handle;
      });

      return () => {
        disposed = true;
        cancelScheduledMirrorFrame(frameHandle);
        frameHandle = null;

        renderOnceRef.current = null;
        canvasElRef.current = null;
        anchorStateRef.current = null;
        mountRigRef.current = null;
        setFacialAnchorGroupState(null);

        resizeObserver?.disconnect();
        window.removeEventListener('orientationchange', syncViewportSize);
        document.removeEventListener('visibilitychange', handleVisibilityChange);
        domElement.removeEventListener('webglcontextlost', handleContextLost);
        domElement.removeEventListener('webglcontextrestored', handleContextRestored);

        // Dispose HeadModel explicitly if still mounted before tearing down the scene
        if (headModelControllerRef.current) {
          facialAnchorGroup.remove(headModelControllerRef.current.rootGroup);
          headModelControllerRef.current.dispose();
          headModelControllerRef.current = null;
        }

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

    return (
      <div
        ref={mountRef}
        data-smart-mirror-engine="3d-foundation"
        data-smart-mirror-phase="2-head-tracking"
        className="absolute inset-0 w-full h-full z-10 select-none"
      >
        <HeadModel
          parentGroup={facialAnchorGroupState}
          modelUrl={props.headModelConfig?.modelUrl}
          baseOpacity={props.headModelConfig?.baseOpacity}
          scaleMultiplier={props.headModelConfig?.scaleMultiplier}
          offsetLocal={props.headModelConfig?.offsetLocal}
          debug={Boolean(props.debug)}
          controllerRef={headModelControllerRef}
          onStatusChange={props.onHeadModelStatusChange}
        />
      </div>
    );
  }
);
