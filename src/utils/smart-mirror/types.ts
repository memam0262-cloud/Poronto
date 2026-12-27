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

export const DEFAULT_HEAD_MODEL_URL = '/models/head_proxy_v1.glb';

/**
 * Configuration for mounting a 3D human head GLB model into SmartMirror3D.
 * Designed so the initial proxy model can be swapped later with a higher-detail
 * anatomical GLB without changing the tracking or rendering pipeline.
 */
export interface HeadModelConfig {
  /** URL to a binary glTF (.glb) 3D human head mesh */
  modelUrl?: string;
  /** Base translucent opacity [0..1] when fully tracked (multiplied by fadeOpacity) */
  baseOpacity?: number;
  /** Optional calibration scale multiplier for swapped third-party GLB models */
  scaleMultiplier?: number;
  /** Optional local [x, y, z] pivot offset in normalized head-width units */
  offsetLocal?: [number, number, number];
}

/**
 * Optional calibration Debug mode (XYZ axes + forward head-direction arrow).
 * Strictly disabled by default so customers never see calibration overlays.
 * Enable via URL query (?mirror3dDebug=1 or ?debug3d=1) or VITE_SMART_MIRROR_3D_DEBUG=true.
 */
export function isSmartMirror3DDebugEnabled(): boolean {
  const envVal = import.meta.env.VITE_SMART_MIRROR_3D_DEBUG;
  if (envVal === 'true' || envVal === '1') {
    return true;
  }
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const param = params.get('mirror3dDebug') ?? params.get('debug3d');
    if (param === '1' || param === 'true') {
      return true;
    }
  }
  return false;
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
 * Represents the 3D cranial head-tracking transform solved from MediaPipe's
 * facialTransformationMatrixes and multi-landmark ear/temple/face geometry.
 *
 * IMPORTANT ARCHITECTURAL BOUNDARY:
 * MediaPipe FaceLandmarker only observes the anterior face surface (forehead, eyes,
 * cheeks, nose, chin) plus a rigid 4x4 head pose matrix. The 3D proxy skull fills in
 * the full cranial volume around the ear-axis pivot, and can be swapped with a higher-
 * fidelity anatomical GLB in later phases.
 */
export interface FacialAnchor3DState {
  active: boolean;
  hasMatrixTransform: boolean;
  confidence: number;
  geometryCoverage: 'anterior-face-landmarks-only';
  /** Source of the 2D->3D cranial pivot projection (never Landmark 10 alone) */
  pivotSource: 'multi-landmark-cranial-axis' | 'fallback-center';
  /** Smooth visibility opacity [0..1] for gradual fade-in and fade-out on face loss */
  fadeOpacity: number;
  /** Elapsed milliseconds since the last confident face observation */
  trackingLostDurationMs: number;
  /** World-space position of the ear-axis cranial pivot (Three.js right-handed) */
  position: THREE.Vector3;
  /** World-space orientation quaternion (right-handed, mirror-conjugated when mirrored) */
  quaternion: THREE.Quaternion;
  /** World-space reference scale proportional to true yaw-invariant 3D skullWidth */
  scale: number;
  /** Latest solved Euler angles in degrees (for calibration diagnostics & tests) */
  eulerDeg: {
    yaw: number;
    pitch: number;
    roll: number;
  };
}

/**
 * Extensible 3D mount points created inside SmartMirror3D for Phase 2 head tracking
 * and subsequent phases (3D hair asset mounting, occlusion, dynamic lighting).
 */
export interface SmartMirror3DMountRig {
  /** Root anchor tracked to the multi-landmark ear-axis cranial pivot & 4x4 head pose */
  facialAnchorGroup: THREE.Group;
  /** Cranial pivot reference slot (aligned with the 3D head model's local origin) */
  estimatedCranialPivot: THREE.Group;
  /** Dedicated mount slot reserved for future true 3D hair geometry (empty in Phase 2) */
  hairMountSlot: THREE.Group;
}
