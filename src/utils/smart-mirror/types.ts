import type * as THREE from 'three';
import type { HeadPose } from '../faceHeadTracker';

export type MirrorEngineMode = '2d-legacy' | '3d-foundation';

/**
 * Master switch allowing the 3D engine foundation to be disabled cleanly at any time
 * (via VITE_ENABLE_SMART_MIRROR_3D=false or runtime toggle back to 2D).
 */
export function isSmartMirror3DFeatureEnabled(): boolean {
  const envVal = import.meta.env.VITE_ENABLE_SMART_MIRROR_3D;
  if (envVal === 'false' || envVal === '0') {
    return false;
  }
  return true;
}

/**
 * Defaults safely to the existing '2d-legacy' engine so current virtual haircut try-on
 * remains intact, while allowing opt-in via UI toggle or ?mirror3d=1 query param.
 */
export function getInitialMirrorEngineMode(): MirrorEngineMode {
  if (!isSmartMirror3DFeatureEnabled()) {
    return '2d-legacy';
  }
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const param = params.get('mirror3d');
    if (param === '1' || param === 'true') {
      return '3d-foundation';
    }
    if (param === '0' || param === 'false') {
      return '2d-legacy';
    }
  }
  return '2d-legacy';
}

/**
 * Real-time tracking snapshot fed from SmartMirrorScreen's existing MediaPipe loop
 * into the independent Three.js 3D scene without triggering React re-renders.
 */
export interface FaceTrackingInput {
  /** Smoothed anatomical HeadPose from src/utils/faceHeadTracker.ts */
  pose: HeadPose | null;
  /** Raw 16-float 4x4 MediaPipe facial transformation matrix (cloned per frame) */
  facialTransformationMatrix: Float32Array | null;
  /** Whether the displayed camera feed is horizontally mirrored (front camera) */
  isMirrored: boolean;
  /** CSS object-cover vertical alignment ('center' for live camera, 'top' for portraits) */
  verticalAnchor: 'center' | 'top';
  /** High-resolution timestamp (ms) of the latest tracking inference */
  timestampMs: number;
}

/**
 * Represents the 3D anchor transform solved from MediaPipe anterior face landmarks
 * and optional facial transformation matrix.
 *
 * IMPORTANT ARCHITECTURAL BOUNDARY:
 * MediaPipe FaceLandmarker only observes the anterior face surface (forehead, eyes,
 * cheeks, nose, chin). It does NOT provide a complete 3D cranial / occipital skull mesh.
 * Future volumetric skull proxy & 3D hair attachment belong to subsequent phases.
 */
export interface FacialAnchor3DState {
  active: boolean;
  hasMatrixTransform: boolean;
  confidence: number;
  geometryCoverage: 'anterior-face-landmarks-only';
  /** World-space position of the anterior facial reference center (Three.js right-handed) */
  position: THREE.Vector3;
  /** World-space orientation quaternion (right-handed, mirror-conjugated when mirrored) */
  quaternion: THREE.Quaternion;
  /** World-space reference scale proportional to true 3D skullWidth in scene units */
  scale: number;
}

/**
 * Extensible 3D mount points created inside SmartMirror3D for subsequent phases
 * (head occluder proxy, PBR 3D hair assets, dynamic lighting estimation).
 */
export interface SmartMirror3DMountRig {
  /** Root anchor tracked to MediaPipe's anterior facial pose */
  facialAnchorGroup: THREE.Group;
  /** Approximate posterior cranial pivot slot (placeholder for Phase 2 volumetric head proxy) */
  estimatedCranialPivot: THREE.Group;
  /** Dedicated mount slot reserved for future true 3D hair geometry (empty in Phase 1) */
  hairMountSlot: THREE.Group;
}
