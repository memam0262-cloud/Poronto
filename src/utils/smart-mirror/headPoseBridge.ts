import * as THREE from 'three';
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

/**
 * Minimum tracking confidence required to treat the 3D facial anchor as reliable.
 * Mirrors the threshold in faceHeadTracker.ts so low-confidence angles hide cleanly.
 */
export const MIN_TRACKING_CONFIDENCE_3D = 0.45;

/**
 * Reference plane depth (in Three.js world units) along the perspective camera's -Z axis
 * onto which the anterior facial anchor is unprojected to stay pixel-locked with CameraBackground.
 */
export const MIRROR_REFERENCE_DEPTH = 2.0;

/**
 * Converts a 16-float MediaPipe facial transformation matrix into right-handed Three.js
 * position, quaternion, and scale, auto-detecting column-major vs row-major storage and
 * applying similarity mirror conjugation (S_x * M * S_x) when the camera feed is mirrored.
 *
 * Conjugation keeps det(R) = +1 so any future 3D meshes attached to the head anchor keep
 * valid front-facing winding and normals even in mirrored front-camera mode.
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
    // Row-major array -> Three.js set() expects row-major arguments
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

  // Validate finite values and non-degenerate basis column
  const e = _rawMat4.elements;
  for (let i = 0; i < 16; i++) {
    if (!Number.isFinite(e[i])) return false;
  }
  const col0Len = Math.hypot(e[0], e[1], e[2]);
  if (col0Len < 0.4 || col0Len > 2.0) return false;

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
    position: new THREE.Vector3(0, 0, -MIRROR_REFERENCE_DEPTH),
    quaternion: new THREE.Quaternion(),
    scale: 1,
  };
}

/**
 * Updates the Three.js anterior facial anchor group from the latest MediaPipe HeadPose
 * and optional 4x4 facial transformation matrix.
 *
 * Design notes:
 * - Unprojects the observed facial pivot (skullCenter / forehead) onto the perspective camera
 *   frustum at MIRROR_REFERENCE_DEPTH so screen-space alignment matches CameraBackground's
 *   exact object-cover crop across portrait, landscape, iPhone, iPad, and desktop viewports.
 * - Uses Three.js right-handed rotation (+Y yaw right, +X pitch down, -Z roll clockwise)
 *   verified against HeadPose's sign-checked Euler angles so matrix transpose inversion is impossible.
 * - Never pretends facial landmarks represent a complete posterior skull; estimatedCranialPivot
 *   is updated strictly as an approximate posterior reference offset for Phase 2 proxy fitting.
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

  if (
    !pose ||
    pose.confidence < MIN_TRACKING_CONFIDENCE_3D ||
    viewportWidth <= 0 ||
    viewportHeight <= 0
  ) {
    state.active = false;
    state.hasMatrixTransform = false;
    state.confidence = pose ? pose.confidence : 0;
    anchorGroup.visible = false;
    return state;
  }

  // 1. Compute visible world frustum dimensions at MIRROR_REFERENCE_DEPTH
  const vFovRad = THREE.MathUtils.degToRad(camera.fov);
  const frustumHeight = 2 * Math.tan(vFovRad * 0.5) * MIRROR_REFERENCE_DEPTH;
  const frustumWidth = frustumHeight * camera.aspect;

  // Map viewport pixel coordinates of the observed facial pivot into NDC [-1..1]
  const ndcX = (pose.skullCenter.x / viewportWidth) * 2 - 1;
  const ndcY = 1 - (pose.skullCenter.y / viewportHeight) * 2;

  _targetPos.set(
    ndcX * (frustumWidth * 0.5),
    ndcY * (frustumHeight * 0.5),
    -MIRROR_REFERENCE_DEPTH
  );

  // 2. World-space scale matching the yaw-invariant skull width on the reference plane
  const targetScale = Math.max(
    0.05,
    (pose.skullWidth / Math.max(1, viewportWidth)) * frustumWidth
  );

  // 3. Build verified Three.js right-handed head orientation quaternion
  //    In Three.js (+X right, +Y up, +Z toward camera):
  //    - Turning nose toward screen-right (+pose.yawRad) -> +Y rotation
  //    - Nodding chin down (+pose.pitchRad) -> +X rotation
  //    - Tilting head clockwise in screen space (+pose.rollRad) -> -Z rotation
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
    // Only blend the raw matrix quaternion when its hemisphere agrees with our sign-verified HeadPose
    const dot = _tmpQuat.dot(_targetQuat);
    if (dot < 0) {
      _tmpQuat.set(-_tmpQuat.x, -_tmpQuat.y, -_tmpQuat.z, -_tmpQuat.w);
    }
    const alignment = Math.abs(dot);
    if (alignment > 0.82) {
      _targetQuat.slerp(_tmpQuat, 0.45);
    }
  }

  // 4. Frame-rate-independent exponential damping (snaps cleanly on first activation)
  const dt = Math.min(0.1, Math.max(0.001, deltaSec));
  if (!state.active) {
    state.position.copy(_targetPos);
    state.quaternion.copy(_targetQuat);
    state.scale = targetScale;
  } else {
    const smoothLambda = 18;
    const alpha = 1 - Math.exp(-smoothLambda * dt);
    state.position.lerp(_targetPos, alpha);
    state.quaternion.slerp(_targetQuat, alpha);
    state.scale = THREE.MathUtils.damp(state.scale, targetScale, smoothLambda, dt);
  }

  state.active = true;
  state.hasMatrixTransform = hasMatrix;
  state.confidence = pose.confidence;

  anchorGroup.visible = true;
  anchorGroup.position.copy(state.position);
  anchorGroup.quaternion.copy(state.quaternion);
  anchorGroup.scale.setScalar(state.scale);

  // Approximate posterior cranial pivot offset in local normalized head units
  // (anterior landmarks sit on the front face plane; skull volume extends ~0.48 width behind it).
  // Kept explicitly separate so Phase 2 volumetric skull proxy calibration can refine it.
  estimatedCranialPivot.position.set(0, 0.22, -0.48);

  return state;
}
