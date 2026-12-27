import * as THREE from 'three';
import type { HeadPose, Point2D } from '../faceHeadTracker';
import type { FaceTrackingInput, FacialAnchor3DState } from './types';

// Pre-allocated module-scope math scratchpad (zero GC allocations inside render loop)
const _rawMat4 = new THREE.Matrix4();
const _mirroredMat4 = new THREE.Matrix4();
const _mirrorX = new THREE.Matrix4().makeScale(-1, 1, 1);
const _tmpPos = new THREE.Vector3();
const _tmpQuat = new THREE.Quaternion();
const _tmpScale = new THREE.Vector3();
const _targetPos = new THREE.Vector3();
const _targetQuat = new THREE.Quaternion();
const _targetEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _solvedEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _tmpPivot: Point2D = { x: 0, y: 0 };

/**
 * Minimum tracking confidence required to treat the 3D head pose as reliable.
 * Below this threshold, the 3D head gradually fades out rather than freezing or drifting.
 */
export const MIN_TRACKING_CONFIDENCE_3D = 0.45;

/**
 * Reference plane depth (in Three.js world units) along the perspective camera's -Z axis
 * onto which the ear-axis cranial pivot is unprojected so screen-space alignment matches
 * CameraBackground's exact CSS object-cover crop across all aspect ratios.
 */
export const MIRROR_REFERENCE_DEPTH = 2.0;

/**
 * Opacity cutoff below which the 3D head group is snapped to hidden (visible = false).
 */
export const HEAD_FADE_VISIBILITY_EPSILON = 0.015;

/**
 * Computes the anatomical ear-to-ear cranial rotation pivot in viewport pixel coordinates
 * from multiple bilateral landmarks (ear-front 234/454, upper ear 127/356, glabella 168, chin 152).
 *
 * CRITICAL: Never uses Landmark 10 (center forehead hairline) alone as skull center or pivot.
 */
export function computeCranialPivotFromPose(
  pose: HeadPose,
  out: Point2D
): 'multi-landmark-cranial-axis' | 'fallback-center' {
  const contour = pose.foreheadContour;
  if (contour && contour.length >= 17) {
    // Bilateral ear-front (LM 234 & 454) + upper ear/sideburn base (LM 127 & 356)
    const leftEar = contour[0];
    const leftUpperEar = contour[1];
    const rightUpperEar = contour[15];
    const rightEar = contour[16];

    const earAxisX = (leftEar.x + rightEar.x) * 0.32 + (leftUpperEar.x + rightUpperEar.x) * 0.18;
    const earAxisY = (leftEar.y + rightEar.y) * 0.34 + (leftUpperEar.y + rightUpperEar.y) * 0.16;

    // Combine horizontally with ear-axis midpoint (stable under yaw because ears bracket the skull)
    // and vertically blend ear-axis with the glabella-to-chin cranial vertical center.
    const faceMidY = (pose.glabella.y + pose.chin.y) * 0.5;
    const pivotY = earAxisY * 0.72 + faceMidY * 0.28;

    if (Number.isFinite(earAxisX) && Number.isFinite(pivotY)) {
      out.x = earAxisX;
      out.y = pivotY;
      return 'multi-landmark-cranial-axis';
    }
  }

  // Fallback uses bilateral skullCenter (already derived from ears + temples, not Landmark 10)
  out.x = pose.skullCenter.x;
  out.y = pose.skullCenter.y;
  return 'fallback-center';
}

/**
 * Converts a 16-float MediaPipe facial transformation matrix into right-handed Three.js
 * position, quaternion, and scale, auto-detecting column-major vs row-major storage and
 * applying similarity mirror conjugation (S_x * M * S_x) when the camera feed is mirrored.
 *
 * Axis convention audit:
 * - MediaPipe canonical face metric space: right-handed (+X right, +Y up, +Z toward viewer).
 * - Three.js world space: right-handed (+X right, +Y up, +Z toward viewer, camera looks down -Z).
 * - Under front-camera horizontal mirroring (isMirrored = true), conjugating by S_x = diag(-1, 1, 1)
 *   negates t_x, yaw (Y rotation), and roll (Z rotation), keeps pitch (X rotation) unchanged,
 *   and strictly preserves det(R) = +1 so 3D meshes keep valid front-facing winding and normals.
 */
export function decomposeMediaPipeMatrixToThree(
  matrixData: Float32Array | ArrayLike<number> | null | undefined,
  isMirrored: boolean,
  outPosition: THREE.Vector3,
  outQuaternion: THREE.Quaternion,
  outScale: THREE.Vector3
): boolean {
  if (!matrixData || matrixData.length < 16) return false;

  const colMajorTrans =
    Math.abs(matrixData[12]) + Math.abs(matrixData[13]) + Math.abs(matrixData[14]);
  const rowMajorTrans =
    Math.abs(matrixData[3]) + Math.abs(matrixData[7]) + Math.abs(matrixData[11]);
  const isColMajor = colMajorTrans >= rowMajorTrans;

  if (isColMajor) {
    _rawMat4.fromArray(matrixData as ArrayLike<number>);
  } else {
    // Row-major array -> Three.js Matrix4.set() expects row-major arguments
    _rawMat4.set(
      matrixData[0],
      matrixData[1],
      matrixData[2],
      matrixData[3],
      matrixData[4],
      matrixData[5],
      matrixData[6],
      matrixData[7],
      matrixData[8],
      matrixData[9],
      matrixData[10],
      matrixData[11],
      matrixData[12],
      matrixData[13],
      matrixData[14],
      matrixData[15]
    );
  }

  // Validate finite entries and non-degenerate orthonormal basis columns
  const e = _rawMat4.elements;
  for (let i = 0; i < 16; i++) {
    if (!Number.isFinite(e[i])) return false;
  }
  const col0Len = Math.hypot(e[0], e[1], e[2]);
  const col1Len = Math.hypot(e[4], e[5], e[6]);
  const col2Len = Math.hypot(e[8], e[9], e[10]);
  if (
    col0Len < 0.4 ||
    col0Len > 2.0 ||
    col1Len < 0.4 ||
    col1Len > 2.0 ||
    col2Len < 0.4 ||
    col2Len > 2.0
  ) {
    return false;
  }

  if (isMirrored) {
    // Similarity transform across X plane preserves handedness (det = +1)
    _mirroredMat4.copy(_mirrorX).multiply(_rawMat4).multiply(_mirrorX);
    _mirroredMat4.decompose(outPosition, outQuaternion, outScale);
  } else {
    _rawMat4.decompose(outPosition, outQuaternion, outScale);
  }

  outQuaternion.normalize();
  return true;
}

export function createInitialFacialAnchorState(): FacialAnchor3DState {
  return {
    active: false,
    hasMatrixTransform: false,
    confidence: 0,
    geometryCoverage: 'anterior-face-landmarks-only',
    pivotSource: 'multi-landmark-cranial-axis',
    fadeOpacity: 0,
    trackingLostDurationMs: 0,
    position: new THREE.Vector3(0, 0, -MIRROR_REFERENCE_DEPTH),
    quaternion: new THREE.Quaternion(),
    scale: 1,
    eulerDeg: { yaw: 0, pitch: 0, roll: 0 },
  };
}

/**
 * Smoothly fades out the 3D head anchor without moving or jumping it when tracking is lost
 * or when Before/After / Auto-Track disables 3D visibility.
 */
export function fadeOutFacialAnchor(
  anchorGroup: THREE.Group,
  state: FacialAnchor3DState,
  deltaSec: number,
  confidence = 0
): FacialAnchor3DState {
  const dt = Math.min(0.1, Math.max(0.001, deltaSec));
  state.active = false;
  state.hasMatrixTransform = false;
  state.confidence = confidence;
  state.trackingLostDurationMs += dt * 1000;

  if (state.fadeOpacity > 0) {
    // Smooth exponential fade-out (~250-350ms to fully invisible, zero floating freeze)
    const fadeOutLambda = 10.5;
    state.fadeOpacity = THREE.MathUtils.damp(state.fadeOpacity, 0, fadeOutLambda, dt);
    if (state.fadeOpacity <= HEAD_FADE_VISIBILITY_EPSILON) {
      state.fadeOpacity = 0;
    }
  }

  anchorGroup.visible = state.fadeOpacity > HEAD_FADE_VISIBILITY_EPSILON;
  return state;
}

/**
 * Updates the Three.js 3D head anchor group from the latest MediaPipe HeadPose
 * and 4x4 facialTransformationMatrix.
 *
 * Key properties:
 * - Anchors at the multi-landmark ear-to-ear cranial rotation pivot (NEVER Landmark 10 alone).
 * - Unprojects onto the PerspectiveCamera frustum at MIRROR_REFERENCE_DEPTH so screen-space
 *   alignment matches CameraBackground's exact CSS object-cover crop across portrait, landscape,
 *   iPhone, iPad, and desktop resolutions.
 * - Prioritizes MediaPipe's decomposed 4x4 facialTransformationMatrix quaternion (blended at 0.78
 *   after hemisphere & sign consistency check against HeadPose Euler angles).
 * - Uses velocity-adaptive exponential smoothing: rock-steady when still, responsive during fast turns.
 * - Gradually fades out when the face is lost or confidence drops, never leaving a floating head.
 */
export function updateFacialAnchorFromTracking(
  input: FaceTrackingInput,
  camera: THREE.PerspectiveCamera,
  viewportWidth: number,
  viewportHeight: number,
  anchorGroup: THREE.Group,
  estimatedCranialPivot: THREE.Group,
  state: FacialAnchor3DState,
  deltaSec: number
): FacialAnchor3DState {
  const pose = input.pose;
  const dt = Math.min(0.1, Math.max(0.001, deltaSec));

  if (
    !pose ||
    pose.confidence < MIN_TRACKING_CONFIDENCE_3D ||
    viewportWidth <= 0 ||
    viewportHeight <= 0
  ) {
    return fadeOutFacialAnchor(anchorGroup, state, dt, pose ? pose.confidence : 0);
  }

  // 1. Compute visible world frustum dimensions at MIRROR_REFERENCE_DEPTH
  const vFovRad = THREE.MathUtils.degToRad(camera.fov);
  const frustumHeight = 2 * Math.tan(vFovRad * 0.5) * MIRROR_REFERENCE_DEPTH;
  const frustumWidth = frustumHeight * camera.aspect;

  // 2. Solve multi-landmark ear-axis cranial pivot (normalized to actual viewport dimensions)
  const pivotSource = computeCranialPivotFromPose(pose, _tmpPivot);
  const poseW = pose.viewportWidth > 0 ? pose.viewportWidth : viewportWidth;
  const poseH = pose.viewportHeight > 0 ? pose.viewportHeight : viewportHeight;

  const ndcX = (_tmpPivot.x / poseW) * 2 - 1;
  const ndcY = 1 - (_tmpPivot.y / poseH) * 2;

  _targetPos.set(
    ndcX * (frustumWidth * 0.5),
    ndcY * (frustumHeight * 0.5),
    -MIRROR_REFERENCE_DEPTH
  );

  // 3. World-space scale matching the yaw-invariant ear-to-ear skull width on the reference plane
  //    head_proxy_v1.glb is normalized to width = 1.00 across ears (X in [-0.5, +0.5]).
  const targetScale = Math.max(0.06, (pose.skullWidth / Math.max(1, poseW)) * frustumWidth);

  // 4. Build sign-verified Three.js right-handed head orientation quaternion ('YXZ')
  //    In Three.js (+X right, +Y up, +Z toward camera):
  //    - Turning nose toward screen-right (+pose.yawRad) -> +Y rotation
  //    - Nodding chin down (+pose.pitchRad)              -> +X rotation
  //    - Tilting head clockwise on screen (+pose.rollRad)-> -Z rotation
  _targetEuler.set(pose.pitchRad, pose.yawRad, -pose.rollRad, 'YXZ');
  _targetQuat.setFromEuler(_targetEuler);

  const rawMatrix = input.facialTransformationMatrix ?? pose.facialTransformationMatrix ?? null;
  const hasMatrix = decomposeMediaPipeMatrixToThree(
    rawMatrix,
    input.isMirrored,
    _tmpPos,
    _tmpQuat,
    _tmpScale
  );

  if (hasMatrix) {
    // Ensure shortest-arc hemisphere before checking alignment with sign-verified HeadPose
    const dot = _tmpQuat.dot(_targetQuat);
    if (dot < 0) {
      _tmpQuat.set(-_tmpQuat.x, -_tmpQuat.y, -_tmpQuat.z, -_tmpQuat.w);
    }
    const alignment = Math.abs(dot);
    if (alignment > 0.78) {
      // Prioritize MediaPipe's full 3D facialTransformationMatrix (78% weight) while keeping
      // HeadPose Euler anchoring against rare high-yaw matrix ambiguity
      _targetQuat.slerp(_tmpQuat, 0.78);
    }
  }

  // 5. Velocity-adaptive frame-rate-independent smoothing (reduces micro-jitter without lag)
  const wasCompletelyHidden = !state.active && state.fadeOpacity <= HEAD_FADE_VISIBILITY_EPSILON;
  if (wasCompletelyHidden) {
    // Snap cleanly on fresh acquisition so the head doesn't fly in from the center of the screen
    state.position.copy(_targetPos);
    state.quaternion.copy(_targetQuat);
    state.scale = targetScale;
  } else {
    const posDeltaNorm = state.position.distanceTo(_targetPos) / Math.max(0.08, targetScale);
    const angleDeltaRad = 2 * Math.acos(Math.min(1, Math.abs(state.quaternion.dot(_targetQuat))));
    const scaleDeltaNorm = Math.abs(targetScale - state.scale) / Math.max(0.08, state.scale);

    // Lower lambda when stationary (eliminates jitter), higher lambda during active turns
    const posLambda = THREE.MathUtils.clamp(11 + posDeltaNorm * 75, 11, 28);
    const rotLambda = THREE.MathUtils.clamp(12 + angleDeltaRad * 42, 12, 28);
    const scaleLambda = THREE.MathUtils.clamp(10 + scaleDeltaNorm * 45, 10, 22);

    const posAlpha = 1 - Math.exp(-posLambda * dt);
    const rotAlpha = 1 - Math.exp(-rotLambda * dt);

    state.position.lerp(_targetPos, posAlpha);
    state.quaternion.slerp(_targetQuat, rotAlpha);
    state.scale = THREE.MathUtils.damp(state.scale, targetScale, scaleLambda, dt);
  }

  // Smooth fade-in to full target visibility
  state.fadeOpacity = THREE.MathUtils.damp(state.fadeOpacity, 1, 14, dt);
  if (state.fadeOpacity > 0.992) {
    state.fadeOpacity = 1;
  }

  state.active = true;
  state.hasMatrixTransform = hasMatrix;
  state.confidence = pose.confidence;
  state.pivotSource = pivotSource;
  state.trackingLostDurationMs = 0;

  _solvedEuler.setFromQuaternion(state.quaternion, 'YXZ');
  state.eulerDeg.yaw = THREE.MathUtils.radToDeg(_solvedEuler.y);
  state.eulerDeg.pitch = THREE.MathUtils.radToDeg(_solvedEuler.x);
  state.eulerDeg.roll = THREE.MathUtils.radToDeg(-_solvedEuler.z);

  anchorGroup.visible = state.fadeOpacity > HEAD_FADE_VISIBILITY_EPSILON;
  anchorGroup.position.copy(state.position);
  anchorGroup.quaternion.copy(state.quaternion);
  anchorGroup.scale.setScalar(state.scale);

  // In Phase 2, anchorGroup IS placed at the anatomical ear-axis cranial pivot matching
  // head_proxy_v1.glb's local origin (0, 0, 0), so estimatedCranialPivot sits at local origin.
  estimatedCranialPivot.position.set(0, 0, 0);

  return state;
}
