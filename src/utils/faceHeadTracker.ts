import { FaceLandmarker, FilesetResolver, NormalizedLandmark } from '@mediapipe/tasks-vision';
import type { FaceShape, FaceShapeRatios } from '../types/pronto';
import { OneEuroAngleFilter, OneEuroFilter } from './oneEuroFilter';

export interface Point2D {
  x: number;
  y: number;
}

export interface FaceShapeMeasurement {
  shape: FaceShape;
  ratios: FaceShapeRatios;
  frontAligned: boolean;
}

export function classifyProntoFaceShape(ratios: FaceShapeRatios): FaceShape {
  const { lengthToCheek, foreheadToJaw, jawToCheek } = ratios;
  if (lengthToCheek >= 1.46) {
    return 'long';
  }
  if (jawToCheek >= 0.83 && foreheadToJaw <= 1.09 && lengthToCheek < 1.44) {
    return 'square';
  }
  if (lengthToCheek <= 1.27 && jawToCheek < 0.83) {
    return 'round';
  }
  return 'oval';
}

export function averageFaceShapeRatios(samples: FaceShapeRatios[]): FaceShapeRatios {
  const count = Math.max(1, samples.length);
  let lengthToCheek = 0;
  let foreheadToJaw = 0;
  let jawToCheek = 0;
  for (const sample of samples) {
    lengthToCheek += sample.lengthToCheek;
    foreheadToJaw += sample.foreheadToJaw;
    jawToCheek += sample.jawToCheek;
  }
  return {
    lengthToCheek: lengthToCheek / count,
    foreheadToJaw: foreheadToJaw / count,
    jawToCheek: jawToCheek / count,
  };
}

export interface HeadPose {
  /** Forehead hairline center X (landmark 10) in target viewport pixels */
  anchorX: number;
  /** Forehead hairline center Y (landmark 10) in target viewport pixels */
  anchorY: number;
  /** Upper mid-forehead point (landmark 151) in viewport pixels */
  upperForehead: Point2D;
  /** Raw 2D ear-to-ear / temple face width in viewport pixels */
  faceWidth: number;
  /** Raw 2D forehead-to-chin height in viewport pixels */
  faceHeight: number;
  /** Yaw-compensated true 3D skull width in viewport pixels (stays constant during turns) */
  skullWidth: number;
  /** Pitch-compensated true 3D skull height in viewport pixels (stays constant during nods) */
  skullHeight: number;
  /** Head tilt (roll) angle in radians, screen space (+ = clockwise tilt) */
  rollRad: number;
  /** True 3D head turn (yaw) angle in radians, screen space (+ = nose turned toward screen-right) */
  yawRad: number;
  /** True 3D head nod (pitch) angle in radians (+ = chin down / looking down) */
  pitchRad: number;
  /** Normalized yaw [-1..1] */
  yaw: number;
  /** Normalized pitch [-1..1] */
  pitch: number;
  /** Tracking quality & angle reliability score [0..1]; below 0.45 hides overlay cleanly */
  confidence: number;
  /** Viewport dimensions these pixel coordinates belong to */
  viewportWidth: number;
  viewportHeight: number;
  /**
   * 17 screen-ordered (left-to-right) ear/temple/forehead contour points:
   *  0: 234 (left ear-front)
   *  1: 127 (left upper ear / sideburn base)
   *  2: 162 (left temple outer)
   *  3: 21  (left temple hairline corner)
   *  4: 54  (left outer forehead)
   *  5: 103 (left mid-outer forehead)
   *  6: 67  (left mid forehead)
   *  7: 109 (left inner forehead)
   *  8: 10  (center forehead hairline / trichion)
   *  9: 338 (right inner forehead)
   * 10: 297 (right mid forehead)
   * 11: 332 (right mid-outer forehead)
   * 12: 284 (right outer forehead)
   * 13: 251 (right temple hairline corner)
   * 14: 389 (right temple outer)
   * 15: 356 (right upper ear / sideburn base)
   * 16: 454 (right ear-front)
   */
  foreheadContour: Point2D[];
  /**
   * 9 screen-ordered (left-to-right) upper eyebrow protection ceiling:
   * guarantees hair never covers eyebrows or eyes during pitch/nod
   */
  browCeiling: Point2D[];
  /** Left & right outer cheek/jaw depth silhouettes for 3D far-side yaw occlusion */
  leftFaceBoundary: Point2D[];
  rightFaceBoundary: Point2D[];
  /** Mid-skull anatomical pivot center */
  skullCenter: Point2D;
  /** Between-eyebrows landmark (glabella, landmark 168) */
  glabella: Point2D;
  /** Bottom center of chin (landmark 152) */
  chin: Point2D;
  /** True if 3D pose incorporated a sign-verified transformation matrix */
  hasMatrixPose: boolean;
  /** Raw cloned 16-float 4x4 MediaPipe facial transformation matrix (when available) */
  facialTransformationMatrix?: Float32Array | null;
  /** Underlying video/image pixel width used for landmark projection */
  sourceWidth?: number;
  /** Underlying video/image pixel height used for landmark projection */
  sourceHeight?: number;
  /** Aspect-corrected anatomical face-shape measurement computed from MediaPipe landmarks */
  faceShapeMeasurement?: FaceShapeMeasurement | null;
}

const LOCAL_WASM_PATH = '/mediapipe/wasm';
const CDN_WASM_PATH = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm';
const FACE_LANDMARKER_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

let landmarkerInstance: FaceLandmarker | null = null;
let landmarkerPromise: Promise<FaceLandmarker | null> | null = null;
let currentRunningMode: 'VIDEO' | 'IMAGE' = 'VIDEO';
let tfliteLogFilterInstalled = false;

const HARMLESS_MEDIAPIPE_STDERR_PATTERNS = [
  /Created TensorFlow Lite XNNPACK delegate/i,
  /^INFO:\s*Created TensorFlow Lite/i,
  /^[IW]\d{4}\s+\d{2}:\d{2}:\d{2}\.\d+/,
  /OpenGL error checking is disabled/i,
  /Graph successfully started running/i,
  /feedback manager requires a model with a single signature/i,
];

export function installMediaPipeInfoLogFilter(): void {
  if (tfliteLogFilterInstalled || typeof console === 'undefined') return;
  tfliteLogFilterInstalled = true;

  const originalConsoleError = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    const firstText = args
      .map((arg) => (typeof arg === 'string' ? arg : ''))
      .join(' ')
      .trim();

    if (
      firstText.length > 0 &&
      HARMLESS_MEDIAPIPE_STDERR_PATTERNS.some((pattern) => pattern.test(firstText))
    ) {
      return;
    }

    originalConsoleError(...args);
  };
}

async function initFaceLandmarker(): Promise<FaceLandmarker | null> {
  if (landmarkerInstance) return landmarkerInstance;
  if (landmarkerPromise) return landmarkerPromise;

  installMediaPipeInfoLogFilter();

  landmarkerPromise = (async () => {
    try {
      let vision;
      try {
        vision = await FilesetResolver.forVisionTasks(LOCAL_WASM_PATH);
      } catch {
        vision = await FilesetResolver.forVisionTasks(CDN_WASM_PATH);
      }

      const commonOptions = {
        runningMode: 'VIDEO' as const,
        numFaces: 1,
        minFaceDetectionConfidence: 0.5,
        minFacePresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
        outputFaceBlendshapes: false,
        outputFacialTransformationMatrixes: true,
      };

      try {
        landmarkerInstance = await FaceLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: FACE_LANDMARKER_MODEL_URL,
            delegate: 'GPU',
          },
          ...commonOptions,
        });
      } catch {
        landmarkerInstance = await FaceLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: FACE_LANDMARKER_MODEL_URL,
            delegate: 'CPU',
          },
          ...commonOptions,
        });
      }

      currentRunningMode = 'VIDEO';
      return landmarkerInstance;
    } catch {
      landmarkerPromise = null;
      return null;
    }
  })();

  return landmarkerPromise;
}

async function getLandmarkerForMode(mode: 'VIDEO' | 'IMAGE'): Promise<FaceLandmarker | null> {
  const landmarker = await initFaceLandmarker();
  if (!landmarker) return null;

  if (currentRunningMode !== mode) {
    try {
      await landmarker.setOptions({ runningMode: mode });
      currentRunningMode = mode;
    } catch {
      return null;
    }
  }
  return landmarker;
}

export function warmupFaceTracker(): Promise<boolean> {
  return initFaceLandmarker().then((instance) => Boolean(instance));
}

function mapLandmarkToViewport(
  lm: NormalizedLandmark,
  sourceWidth: number,
  sourceHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  isMirrored: boolean,
  verticalAnchor: 'center' | 'top' = 'center'
): Point2D {
  const scale = Math.max(viewportWidth / sourceWidth, viewportHeight / sourceHeight);
  const renderedWidth = sourceWidth * scale;
  const renderedHeight = sourceHeight * scale;
  const offsetX = (renderedWidth - viewportWidth) / 2;
  const offsetY = verticalAnchor === 'top' ? 0 : (renderedHeight - viewportHeight) / 2;

  const rawX = lm.x * renderedWidth - offsetX;
  const x = isMirrored ? viewportWidth - rawX : rawX;
  const y = lm.y * renderedHeight - offsetY;

  return { x, y };
}

/**
 * Extracts 3D yaw & pitch from MediaPipe's 4x4 facial transformation matrix,
 * automatically detecting column-major vs row-major storage via translation elements
 * so the rotation matrix is never accidentally transposed.
 */
export function extractEulerFromMatrix(
  matrixData: ArrayLike<number> | undefined,
  isMirrored: boolean
): { yawRad: number; pitchRad: number } | null {
  if (!matrixData || matrixData.length < 16) return null;

  // Detect layout: OpenGL column-major stores translation at [12, 13, 14];
  // row-major stores translation at [3, 7, 11].
  const colMajorTrans =
    Math.abs(matrixData[12]) + Math.abs(matrixData[13]) + Math.abs(matrixData[14]);
  const rowMajorTrans =
    Math.abs(matrixData[3]) + Math.abs(matrixData[7]) + Math.abs(matrixData[11]);
  const isColMajor = colMajorTrans >= rowMajorTrans;

  // Read logical rotation elements R[row][col]
  const r00 = matrixData[0];
  const r02 = isColMajor ? matrixData[8] : matrixData[2];
  const r10 = isColMajor ? matrixData[1] : matrixData[4];
  const r12 = isColMajor ? matrixData[9] : matrixData[6];
  const r20 = isColMajor ? matrixData[2] : matrixData[8];
  const r22 = matrixData[10];

  if (!Number.isFinite(r00) || !Number.isFinite(r02) || !Number.isFinite(r22)) {
    return null;
  }

  // Degenerate / non-orthonormal matrix check
  const col0Norm = Math.hypot(r00, r10, r20);
  if (col0Norm < 0.5 || col0Norm > 1.5) return null;

  // Camera coordinates (+X right, +Y up, +Z toward viewer in MediaPipe canonical metric space):
  // Forward normal vector of face is R * [0, 0, 1]^T = [r02, r12, r22]^T.
  // Turning nose toward camera-right -> r02 > 0; nodding chin down -> r12 < 0.
  const rawYaw = Math.atan2(r02, Math.max(0.15, r22));
  const rawPitch = Math.asin(Math.max(-0.96, Math.min(0.96, -r12)));

  const yawRad = Math.max(-1.2, Math.min(1.2, isMirrored ? -rawYaw : rawYaw));
  const pitchRad = Math.max(-0.95, Math.min(0.95, rawPitch));

  return { yawRad, pitchRad };
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

export function computeHeadPoseFromLandmarks(
  landmarks: NormalizedLandmark[],
  sourceWidth: number,
  sourceHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  isMirrored: boolean,
  verticalAnchor: 'center' | 'top' = 'center',
  transformationMatrix?: ArrayLike<number>
): HeadPose | null {
  if (
    !landmarks ||
    landmarks.length < 460 ||
    sourceWidth <= 0 ||
    sourceHeight <= 0 ||
    viewportWidth <= 0 ||
    viewportHeight <= 0
  ) {
    return null;
  }

  const mapPt = (index: number): Point2D =>
    mapLandmarkToViewport(
      landmarks[index],
      sourceWidth,
      sourceHeight,
      viewportWidth,
      viewportHeight,
      isMirrored,
      verticalAnchor
    );

  // Core anatomical skull landmarks
  const foreheadTop = mapPt(10);
  const upperForehead = mapPt(151);
  const chin = mapPt(152);
  const glabella = mapPt(168);
  const noseTip = mapPt(1);
  const eyeOuterA = mapPt(33);
  const eyeOuterB = mapPt(263);

  // 17-point continuous forehead & temple contour (ear-front -> temple -> forehead arch -> ear-front)
  const rawForeheadIndices = [
    234, // Ear front A
    127, // Upper ear A
    162, // Temple outer A
    21, // Forehead temple corner A
    54, // Outer forehead A
    103, // Mid-outer forehead A
    67, // Mid forehead A
    109, // Inner forehead A
    10, // Center forehead hairline (trichion)
    338, // Inner forehead B
    297, // Mid forehead B
    332, // Mid-outer forehead B
    284, // Outer forehead B
    251, // Forehead temple corner B
    389, // Temple outer B
    356, // Upper ear B
    454, // Ear front B
  ];
  const rawForehead = rawForeheadIndices.map(mapPt);

  // Enforce strict screen-left to screen-right ordering (handles mirrored & non-mirrored identically)
  const needsReverse = rawForehead[0].x > rawForehead[rawForehead.length - 1].x;
  const foreheadContour = needsReverse ? [...rawForehead].reverse() : rawForehead;

  // 9-point upper eyebrow protection ceiling
  const rawBrow: Point2D[] = [
    mapPt(127),
    mapPt(70),
    mapPt(105),
    mapPt(107),
    mapPt(8),
    mapPt(336),
    mapPt(334),
    mapPt(300),
    mapPt(356),
  ];
  const browCeiling = needsReverse ? [...rawBrow].reverse() : rawBrow;

  // Left & right cheek/jaw depth silhouettes
  const rawSideA: Point2D[] = [mapPt(127), mapPt(234), mapPt(93), mapPt(132), mapPt(58), mapPt(172)];
  const rawSideB: Point2D[] = [
    mapPt(356),
    mapPt(454),
    mapPt(323),
    mapPt(361),
    mapPt(288),
    mapPt(397),
  ];
  const leftFaceBoundary = needsReverse ? rawSideB : rawSideA;
  const rightFaceBoundary = needsReverse ? rawSideA : rawSideB;

  const leftEye = eyeOuterA.x <= eyeOuterB.x ? eyeOuterA : eyeOuterB;
  const rightEye = eyeOuterA.x <= eyeOuterB.x ? eyeOuterB : eyeOuterA;
  const leftEarFront = foreheadContour[0];
  const rightEarFront = foreheadContour[16];
  const leftUpperEar = foreheadContour[1];
  const rightUpperEar = foreheadContour[15];

  const earSpan = Math.hypot(rightEarFront.x - leftEarFront.x, rightEarFront.y - leftEarFront.y);
  const templeSpan = Math.hypot(rightUpperEar.x - leftUpperEar.x, rightUpperEar.y - leftUpperEar.y);
  const faceWidth = earSpan * 0.54 + templeSpan * 0.46;
  const faceHeight = Math.hypot(chin.x - foreheadTop.x, chin.y - foreheadTop.y);

  if (faceWidth < 28 || faceHeight < 36) {
    return null;
  }

  // Exact screen-space head roll from eye axis
  const rollRad = Math.atan2(rightEye.y - leftEye.y, rightEye.x - leftEye.x);

  // Sign-guaranteed 3D landmark yaw using screen-ordered ear landmarks:
  // In MediaPipe, smaller z = closer to camera.
  // When user turns toward screen-right (+yaw), screenRight ear moves away (R.z > L.z).
  const screenLeftEarLm = needsReverse ? landmarks[454] : landmarks[234];
  const screenRightEarLm = needsReverse ? landmarks[234] : landmarks[454];
  const earDxNorm = Math.max(0.015, Math.abs(screenRightEarLm.x - screenLeftEarLm.x));
  const yawFrom3DZ = Math.atan2(screenRightEarLm.z - screenLeftEarLm.z, earDxNorm);

  // Secondary 2D nose-offset yaw check (same sign: + when nose shifts screen-right of ear midpoint).
  // Since faceWidth foreshortens by cos(yaw) while noseLocalX grows by sin(yaw), their ratio scales with tan(yaw).
  const cheekMidX = (leftEarFront.x + rightEarFront.x) / 2;
  const cheekMidY = (leftEarFront.y + rightEarFront.y) / 2;
  const cosR = Math.cos(-rollRad);
  const sinR = Math.sin(-rollRad);
  const noseLocalX = (noseTip.x - cheekMidX) * cosR - (noseTip.y - cheekMidY) * sinR;
  const yawFromNose = Math.atan((noseLocalX / Math.max(faceWidth * 0.52, 1)) * 0.82);

  // Blend exact 3D z-depth yaw (primary) with linearized 2D nose asymmetry (stabilizer)
  const landmarkYawRad = Math.max(-1.2, Math.min(1.2, yawFrom3DZ * 0.82 + yawFromNose * 0.18));

  // Sign-guaranteed 3D landmark pitch:
  // When user nods chin down (+pitch), chin (152) moves away (larger z) & forehead (10) comes closer (smaller z).
  const lmForehead = landmarks[10];
  const lmChin = landmarks[152];
  const aspectYtoX = sourceHeight / sourceWidth;
  const dyWidthUnits = Math.max(0.02, Math.abs(lmChin.y - lmForehead.y) * aspectYtoX);
  // Canonical neutral head has chin slightly recessed (~0.045 * dy) relative to forehead
  const pitchFrom3DZ = Math.atan2(lmChin.z - lmForehead.z - 0.045 * dyWidthUnits, dyWidthUnits);

  // Secondary 2D vertical proportion pitch check
  const foreheadSpan = Math.hypot(foreheadTop.x - glabella.x, foreheadTop.y - glabella.y);
  const noseToChin = Math.hypot(chin.x - noseTip.x, chin.y - noseTip.y);
  const pitchFrom2D = Math.max(
    -0.8,
    Math.min(0.8, ((foreheadSpan - noseToChin * 0.88) / Math.max(faceHeight, 1)) * 2.1)
  );
  const landmarkPitchRad = Math.max(-0.95, Math.min(0.95, pitchFrom3DZ * 0.72 + pitchFrom2D * 0.28));

  // Cross-check optional 4x4 transformation matrix and ONLY blend if sign agrees with 3D landmarks
  const matrixEuler = extractEulerFromMatrix(transformationMatrix, isMirrored);
  let yawRad = landmarkYawRad;
  let pitchRad = landmarkPitchRad;
  let usedMatrix = false;

  if (matrixEuler) {
    const yawSignOk =
      Math.abs(landmarkYawRad) < 0.1 || Math.sign(matrixEuler.yawRad) === Math.sign(landmarkYawRad);
    const pitchSignOk =
      Math.abs(landmarkPitchRad) < 0.1 ||
      Math.sign(matrixEuler.pitchRad) === Math.sign(landmarkPitchRad);

    if (yawSignOk) {
      yawRad = matrixEuler.yawRad * 0.45 + landmarkYawRad * 0.55;
      usedMatrix = true;
    }
    if (pitchSignOk) {
      pitchRad = matrixEuler.pitchRad * 0.45 + landmarkPitchRad * 0.55;
      usedMatrix = true;
    }
  }

  yawRad = Math.max(-1.2, Math.min(1.2, yawRad));
  pitchRad = Math.max(-0.95, Math.min(0.95, pitchRad));

  const yaw = Math.max(-1, Math.min(1, yawRad / 0.85));
  const pitch = Math.max(-1, Math.min(1, pitchRad / 0.65));

  // Yaw-invariant and pitch-invariant true 3D skull dimensions
  const yawCos = Math.max(0.62, Math.cos(yawRad * 0.88));
  const pitchCos = Math.max(0.66, Math.cos(pitchRad * 0.85));
  const skullWidth = faceWidth / yawCos;
  const skullHeight = faceHeight / pitchCos;

  const skullCenter: Point2D = {
    x: cheekMidX * 0.65 + glabella.x * 0.35,
    y: cheekMidY * 0.55 + glabella.y * 0.45,
  };

  // Strict tracking confidence score [0..1]:
  // Temporarily hides overlay when head turns past safe tracking angles (~52° yaw / ~36° pitch),
  // face is too small/clipped, or landmark geometry collapses.
  const minViewportDim = Math.min(viewportWidth, viewportHeight);
  const sizeRatio = faceWidth / Math.max(1, minViewportDim);
  const sizeConf =
    sizeRatio < 0.12
      ? 0
      : sizeRatio < 0.18
        ? (sizeRatio - 0.12) / 0.06
        : sizeRatio > 0.96
          ? 0.3
          : 1;

  const absYaw = Math.abs(yawRad);
  // Full confidence through 48° (0.84 rad), smooth fade-out from 48° to 60° (1.05 rad)
  const yawConf = absYaw <= 0.84 ? 1 : clamp01(1 - (absYaw - 0.84) / 0.21);

  const absPitch = Math.abs(pitchRad);
  // Full confidence through 32° (0.56 rad), smooth fade-out from 32° to 43° (0.75 rad)
  const pitchConf = absPitch <= 0.56 ? 1 : clamp01(1 - (absPitch - 0.56) / 0.19);

  // Viewport bounds check (forehead anchor and glabella should be visible inside mirror frame)
  const marginX = viewportWidth * 0.04;
  const inBoundsX =
    foreheadTop.x > -marginX &&
    foreheadTop.x < viewportWidth + marginX &&
    glabella.x > 0 &&
    glabella.x < viewportWidth;
  const inBoundsY =
    foreheadTop.y > -faceHeight * 0.18 &&
    foreheadTop.y < viewportHeight * 0.92 &&
    glabella.y > 0 &&
    glabella.y < viewportHeight;
  const boundsConf = inBoundsX && inBoundsY ? 1 : 0;

  // Anatomical ordering sanity in head-upright local coordinates
  const toLocalY = (pt: Point2D) =>
    (pt.x - skullCenter.x) * sinR + (pt.y - skullCenter.y) * cosR;
  const anatomyOk =
    toLocalY(foreheadTop) < toLocalY(glabella) &&
    toLocalY(glabella) < toLocalY(chin) &&
    foreheadContour[3].x < foreheadContour[13].x;
  const anatomyConf = anatomyOk ? 1 : 0;

  const confidence = clamp01(sizeConf * yawConf * pitchConf * boundsConf * anatomyConf);

  const clonedMatrix =
    transformationMatrix && transformationMatrix.length >= 16
      ? Float32Array.from(Array.prototype.slice.call(transformationMatrix, 0, 16))
      : null;

  let faceShapeMeasurement: FaceShapeMeasurement | null = null;
  if (landmarks.length >= 455 && sourceWidth > 0 && sourceHeight > 0) {
    const pxDist = (a: NormalizedLandmark, b: NormalizedLandmark) =>
      Math.hypot((a.x - b.x) * sourceWidth, (a.y - b.y) * sourceHeight);
    const lenPx = pxDist(landmarks[10], landmarks[152]);
    const cheekPx = pxDist(landmarks[234], landmarks[454]);
    const foreheadPx =
      (pxDist(landmarks[103], landmarks[332]) + pxDist(landmarks[54], landmarks[284])) * 0.5;
    const jawPx =
      (pxDist(landmarks[172], landmarks[397]) + pxDist(landmarks[58], landmarks[288])) * 0.5;

    if (lenPx > 24 && cheekPx > 24 && jawPx > 16) {
      const ratios: FaceShapeRatios = {
        lengthToCheek: lenPx / cheekPx,
        foreheadToJaw: foreheadPx / jawPx,
        jawToCheek: jawPx / cheekPx,
      };
      const frontAligned =
        confidence >= 0.72 &&
        Math.abs(yawRad) <= 0.22 &&
        Math.abs(pitchRad) <= 0.22 &&
        Math.abs(rollRad) <= 0.22;
      faceShapeMeasurement = {
        shape: classifyProntoFaceShape(ratios),
        ratios,
        frontAligned,
      };
    }
  }

  return {
    anchorX: foreheadTop.x,
    anchorY: foreheadTop.y,
    upperForehead,
    faceWidth,
    faceHeight,
    skullWidth,
    skullHeight,
    rollRad,
    yawRad,
    pitchRad,
    yaw,
    pitch,
    confidence,
    viewportWidth,
    viewportHeight,
    foreheadContour,
    browCeiling,
    leftFaceBoundary,
    rightFaceBoundary,
    skullCenter,
    glabella,
    chin,
    hasMatrixPose: usedMatrix,
    facialTransformationMatrix: clonedMatrix,
    sourceWidth,
    sourceHeight,
    faceShapeMeasurement,
  };
}

/**
 * Velocity-adaptive One-Euro HeadPose smoother:
 * Eliminates micro-jitter when stationary and locks tightly with minimal lag during head turns.
 */
export class HeadPoseSmoother {
  private anchorX = new OneEuroFilter(1.8, 0.06);
  private anchorY = new OneEuroFilter(1.8, 0.06);
  private upperForeheadX = new OneEuroFilter(1.8, 0.06);
  private upperForeheadY = new OneEuroFilter(1.8, 0.06);
  private faceWidth = new OneEuroFilter(1.4, 0.035);
  private faceHeight = new OneEuroFilter(1.4, 0.035);
  private skullWidth = new OneEuroFilter(1.2, 0.03);
  private skullHeight = new OneEuroFilter(1.2, 0.03);
  private roll = new OneEuroAngleFilter(2.0, 0.07);
  private yaw = new OneEuroAngleFilter(1.9, 0.065);
  private pitch = new OneEuroAngleFilter(1.9, 0.065);
  private foreheadFilters: Array<{ x: OneEuroFilter; y: OneEuroFilter }> = [];
  private browFilters: Array<{ x: OneEuroFilter; y: OneEuroFilter }> = [];
  private leftSideFilters: Array<{ x: OneEuroFilter; y: OneEuroFilter }> = [];
  private rightSideFilters: Array<{ x: OneEuroFilter; y: OneEuroFilter }> = [];
  private skullCenterX = new OneEuroFilter(1.8, 0.055);
  private skullCenterY = new OneEuroFilter(1.8, 0.055);
  private glabellaX = new OneEuroFilter(1.8, 0.055);
  private glabellaY = new OneEuroFilter(1.8, 0.055);
  private chinX = new OneEuroFilter(1.8, 0.055);
  private chinY = new OneEuroFilter(1.8, 0.055);

  private lastViewportW = 0;
  private lastViewportH = 0;
  private lastAnchorX = 0;
  private lastAnchorY = 0;
  private initialized = false;

  public reset(): void {
    this.anchorX.reset();
    this.anchorY.reset();
    this.upperForeheadX.reset();
    this.upperForeheadY.reset();
    this.faceWidth.reset();
    this.faceHeight.reset();
    this.skullWidth.reset();
    this.skullHeight.reset();
    this.roll.reset();
    this.yaw.reset();
    this.pitch.reset();
    this.foreheadFilters.forEach((f) => {
      f.x.reset();
      f.y.reset();
    });
    this.browFilters.forEach((f) => {
      f.x.reset();
      f.y.reset();
    });
    this.leftSideFilters.forEach((f) => {
      f.x.reset();
      f.y.reset();
    });
    this.rightSideFilters.forEach((f) => {
      f.x.reset();
      f.y.reset();
    });
    this.skullCenterX.reset();
    this.skullCenterY.reset();
    this.glabellaX.reset();
    this.glabellaY.reset();
    this.chinX.reset();
    this.chinY.reset();
    this.initialized = false;
  }

  private ensureArrayFilters(
    arr: Array<{ x: OneEuroFilter; y: OneEuroFilter }>,
    count: number
  ): void {
    while (arr.length < count) {
      arr.push({
        x: new OneEuroFilter(1.8, 0.06),
        y: new OneEuroFilter(1.8, 0.06),
      });
    }
  }

  private filterPoints(
    points: Point2D[],
    filters: Array<{ x: OneEuroFilter; y: OneEuroFilter }>,
    timestampMs: number
  ): Point2D[] {
    this.ensureArrayFilters(filters, points.length);
    return points.map((pt, i) => ({
      x: filters[i].x.filter(pt.x, timestampMs),
      y: filters[i].y.filter(pt.y, timestampMs),
    }));
  }

  public update(raw: HeadPose, timestampMs: number): HeadPose {
    if (this.initialized) {
      const jump = Math.hypot(raw.anchorX - this.lastAnchorX, raw.anchorY - this.lastAnchorY);
      if (
        raw.viewportWidth !== this.lastViewportW ||
        raw.viewportHeight !== this.lastViewportH ||
        jump > raw.skullWidth * 0.85
      ) {
        this.reset();
      }
    }

    this.initialized = true;
    this.lastViewportW = raw.viewportWidth;
    this.lastViewportH = raw.viewportHeight;
    this.lastAnchorX = raw.anchorX;
    this.lastAnchorY = raw.anchorY;

    const yawRad = this.yaw.filter(raw.yawRad, timestampMs);
    const pitchRad = this.pitch.filter(raw.pitchRad, timestampMs);

    return {
      anchorX: this.anchorX.filter(raw.anchorX, timestampMs),
      anchorY: this.anchorY.filter(raw.anchorY, timestampMs),
      upperForehead: {
        x: this.upperForeheadX.filter(raw.upperForehead.x, timestampMs),
        y: this.upperForeheadY.filter(raw.upperForehead.y, timestampMs),
      },
      faceWidth: this.faceWidth.filter(raw.faceWidth, timestampMs),
      faceHeight: this.faceHeight.filter(raw.faceHeight, timestampMs),
      skullWidth: this.skullWidth.filter(raw.skullWidth, timestampMs),
      skullHeight: this.skullHeight.filter(raw.skullHeight, timestampMs),
      rollRad: this.roll.filter(raw.rollRad, timestampMs),
      yawRad,
      pitchRad,
      yaw: Math.max(-1, Math.min(1, yawRad / 0.85)),
      pitch: Math.max(-1, Math.min(1, pitchRad / 0.65)),
      confidence: raw.confidence,
      viewportWidth: raw.viewportWidth,
      viewportHeight: raw.viewportHeight,
      foreheadContour: this.filterPoints(raw.foreheadContour, this.foreheadFilters, timestampMs),
      browCeiling: this.filterPoints(raw.browCeiling, this.browFilters, timestampMs),
      leftFaceBoundary: this.filterPoints(raw.leftFaceBoundary, this.leftSideFilters, timestampMs),
      rightFaceBoundary: this.filterPoints(raw.rightFaceBoundary, this.rightSideFilters, timestampMs),
      skullCenter: {
        x: this.skullCenterX.filter(raw.skullCenter.x, timestampMs),
        y: this.skullCenterY.filter(raw.skullCenter.y, timestampMs),
      },
      glabella: {
        x: this.glabellaX.filter(raw.glabella.x, timestampMs),
        y: this.glabellaY.filter(raw.glabella.y, timestampMs),
      },
      chin: {
        x: this.chinX.filter(raw.chin.x, timestampMs),
        y: this.chinY.filter(raw.chin.y, timestampMs),
      },
      hasMatrixPose: raw.hasMatrixPose,
      facialTransformationMatrix: raw.facialTransformationMatrix ?? null,
      sourceWidth: raw.sourceWidth,
      sourceHeight: raw.sourceHeight,
      faceShapeMeasurement: raw.faceShapeMeasurement ?? null,
    };
  }
}

export async function detectHeadPoseOnVideo(
  videoEl: HTMLVideoElement,
  viewportWidth: number,
  viewportHeight: number,
  isMirrored: boolean,
  timestampMs: number
): Promise<HeadPose | null> {
  if (
    videoEl.readyState < 2 ||
    videoEl.videoWidth === 0 ||
    videoEl.videoHeight === 0 ||
    viewportWidth <= 0 ||
    viewportHeight <= 0
  ) {
    return null;
  }

  const landmarker = await getLandmarkerForMode('VIDEO');
  if (!landmarker) return null;

  try {
    const result = landmarker.detectForVideo(videoEl, timestampMs);
    const landmarks = result.faceLandmarks?.[0];
    if (!landmarks) return null;

    const matrixData = result.facialTransformationMatrixes?.[0]?.data;

    return computeHeadPoseFromLandmarks(
      landmarks,
      videoEl.videoWidth,
      videoEl.videoHeight,
      viewportWidth,
      viewportHeight,
      isMirrored,
      'center',
      matrixData
    );
  } catch {
    return null;
  }
}

export async function detectHeadPoseOnImageElement(
  imgEl: HTMLImageElement,
  viewportWidth: number,
  viewportHeight: number,
  verticalAnchor: 'center' | 'top' = 'top'
): Promise<HeadPose | null> {
  if (
    !imgEl.complete ||
    imgEl.naturalWidth === 0 ||
    imgEl.naturalHeight === 0 ||
    viewportWidth <= 0 ||
    viewportHeight <= 0
  ) {
    return null;
  }

  const landmarker = await getLandmarkerForMode('IMAGE');
  if (!landmarker) return null;

  try {
    const result = landmarker.detect(imgEl);
    const landmarks = result.faceLandmarks?.[0];
    if (!landmarks) return null;

    const matrixData = result.facialTransformationMatrixes?.[0]?.data;

    return computeHeadPoseFromLandmarks(
      landmarks,
      imgEl.naturalWidth,
      imgEl.naturalHeight,
      viewportWidth,
      viewportHeight,
      false,
      verticalAnchor,
      matrixData
    );
  } catch {
    return null;
  }
}
