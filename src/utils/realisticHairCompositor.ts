import { StyleId } from '../types/pronto';
import { HeadPose, Point2D } from './faceHeadTracker';
import {
  applySegmentationOcclusionToHairStage,
  HairSegmentationMask,
} from './hairSegmenter';

export interface HairColumnProfile {
  /** Exact inner left & right temple pixel X inside the processed hair canvas */
  innerLeftX: number;
  innerRightX: number;
  innerTempleSpan: number;
  /** Outer hair silhouette bounds */
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  /** Exact center X of the inner temple opening */
  centerX: number;
  /** Reference center hairline Y inside the hair canvas */
  centerHairlineY: number;
  /** Smoothed upper forehead hairline curve Y for every X column [0..size-1] */
  columnHairlineY: Float32Array;
  /** Asset square dimension */
  size: number;
}

export interface CameraProfile {
  /** Webcam/photo shadow black-point sampled from eyebrows/darkest face pixels */
  blackFloor: [number, number, number];
  /** User's real forehead skin tone RGB */
  skinTone: [number, number, number];
  /** Ambient lighting brightness multiplier */
  brightness: number;
  /** Left-vs-right directional light balance [-1 = right lit, +1 = left lit] */
  directionalLight: number;
  /** Warmth shift [0..1] from tungsten/warm room illumination */
  warmth: number;
  /** Poor-lighting indicator [0 = well lit, 1 = dim room] */
  lowLightFactor: number;
}

export const DEFAULT_CAMERA_PROFILE: CameraProfile = {
  blackFloor: [22, 20, 20],
  skinTone: [188, 146, 122],
  brightness: 1,
  directionalLight: 0,
  warmth: 0,
  lowLightFactor: 0,
};

export interface HairstyleGeometryProfile {
  lengthClass: 'ultra-short' | 'short' | 'medium';
  textureType: 'textured' | 'straight-sleek' | 'buzzed' | 'curly';
  fadeProfile: 'skin-fade' | 'low-taper' | 'high-buzz-fade' | 'drop-fade';
  /** Calibrated multiplier against the user's true 3D temple-to-temple width */
  widthFit: number;
  /** Calibrated vertical proportion multiplier relative to widthFit */
  heightFit: number;
  /**
   * How far down from MediaPipe Landmark 10 (top of forehead) toward Glabella (168)
   * the asset's hairline edge is seated [fraction of foreheadHeight].
   * Eliminates the floating gap above the scalp for every hairstyle individually.
   */
  hairlineSeatRatio: number;
  /**
   * Subtle extra downward seating at the left/right temple corners [fraction of foreheadHeight]
   * so side temples hug the real skull curve cleanly.
   */
  templeCornerDropRatio: number;
  /** Subtle 3D crown lean factor keeping the hair volume centered over the cranium during yaw turns */
  crownLean: number;
  /** Vertical crown expansion/compression response to pitch nods */
  pitchCrownGain: number;
  /** Fraction of forehead height kept clear above eyebrows before soft occlusion */
  browClearanceRatio: number;
  /** Forehead contact shadow intensity */
  shadowStrength: number;
  /** Softness of hairline root micro-feather in asset pixels (0 for textured hanging bangs) */
  rootFeatherPx: number;
  /** Normalized vertical start of sideburn tip alpha taper [0..1 below hairline] */
  sideTaperStart: number;
  /** Strength of sideburn alpha taper [0..1] */
  sideTaperStrength: number;
}

export const HAIRSTYLE_GEOMETRY_PROFILES: Record<StyleId, HairstyleGeometryProfile> = {
  crop: {
    lengthClass: 'short',
    textureType: 'textured',
    fadeProfile: 'skin-fade',
    widthFit: 1.03,
    heightFit: 0.99,
    // Crop has hanging bangs (~15% below scalp roots): seat bang tips ~42% down forehead so crown locks flush on scalp
    hairlineSeatRatio: 0.42,
    templeCornerDropRatio: 0.08,
    crownLean: 0.13,
    pitchCrownGain: 0.22,
    browClearanceRatio: 0.22,
    shadowStrength: 0.24,
    rootFeatherPx: 0, // Preserve crisp natural textured bang tips
    sideTaperStart: 0.48,
    sideTaperStrength: 0.55,
  },
  pompadour: {
    lengthClass: 'medium',
    textureType: 'straight-sleek',
    fadeProfile: 'low-taper',
    widthFit: 1.02,
    heightFit: 1.01,
    // Swept-back exposed hairline seats snugly 15% below landmark 10 right onto natural hairline
    hairlineSeatRatio: 0.15,
    templeCornerDropRatio: 0.05,
    crownLean: 0.17,
    pitchCrownGain: 0.26,
    browClearanceRatio: 0.54,
    shadowStrength: 0.17,
    rootFeatherPx: 5,
    sideTaperStart: 0.52,
    sideTaperStrength: 0.48,
  },
  buzz: {
    lengthClass: 'ultra-short',
    textureType: 'buzzed',
    fadeProfile: 'high-buzz-fade',
    widthFit: 1.0,
    heightFit: 0.95,
    // Tight skull-hugging buzz cut seats 17% below landmark 10 with zero floating gap
    hairlineSeatRatio: 0.17,
    templeCornerDropRatio: 0.04,
    crownLean: 0.08,
    pitchCrownGain: 0.14,
    browClearanceRatio: 0.54,
    shadowStrength: 0.13,
    rootFeatherPx: 6,
    sideTaperStart: 0.42,
    sideTaperStrength: 0.62,
  },
  curly: {
    lengthClass: 'medium',
    textureType: 'curly',
    fadeProfile: 'drop-fade',
    widthFit: 1.04,
    heightFit: 1.01,
    // Curl roots rest naturally 22% below landmark 10 on upper forehead
    hairlineSeatRatio: 0.22,
    templeCornerDropRatio: 0.06,
    crownLean: 0.16,
    pitchCrownGain: 0.24,
    browClearanceRatio: 0.34,
    shadowStrength: 0.21,
    rootFeatherPx: 4,
    sideTaperStart: 0.48,
    sideTaperStrength: 0.52,
  },
};

function medianOf(values: number[], fallback: number): number {
  if (values.length === 0) return fallback;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/**
 * Measures the exact inner temple opening, outer hair bounds, and smooth per-column
 * upper forehead hairline curve from the alpha-matted studio haircut image.
 */
export function measureHairColumnProfile(imageData: ImageData): HairColumnProfile {
  const { width: size, data } = imageData;
  const columnHairlineY = new Float32Array(size);

  const alphaAt = (x: number, y: number): number => {
    const ix = Math.max(0, Math.min(size - 1, Math.round(x)));
    const iy = Math.max(0, Math.min(size - 1, Math.round(y)));
    return data[(iy * size + ix) * 4 + 3] / 255;
  };

  let minX = size - 1;
  let maxX = 0;
  let minY = size - 1;
  let maxY = 0;

  for (let y = 0; y < size; y += 2) {
    for (let x = 0; x < size; x += 2) {
      if (alphaAt(x, y) > 0.08) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX <= minX || maxY <= minY) {
    const fallbackY = size * 0.45;
    columnHairlineY.fill(fallbackY);
    return {
      innerLeftX: size * 0.25,
      innerRightX: size * 0.75,
      innerTempleSpan: size * 0.5,
      minX: size * 0.14,
      maxX: size * 0.86,
      minY: size * 0.1,
      maxY: size * 0.74,
      centerX: size * 0.5,
      centerHairlineY: fallbackY,
      columnHairlineY,
      size,
    };
  }

  const rawCenterX = (minX + maxX) / 2;

  // 1. Measure center hairline Y at rawCenterX ± 4%
  const centerBottomSamples: number[] = [];
  const halfProbe = Math.max(4, Math.round((maxX - minX) * 0.04));
  for (let x = Math.round(rawCenterX - halfProbe); x <= Math.round(rawCenterX + halfProbe); x += 2) {
    for (let y = maxY; y >= minY; y--) {
      if (alphaAt(x, y) > 0.52) {
        centerBottomSamples.push(y);
        break;
      }
    }
  }
  const centerHairlineY = medianOf(centerBottomSamples, (minY + maxY) * 0.5);

  // 2. Measure inner left & right temple edges across multiple rows in the open face gap
  const leftEdgeSamples: number[] = [];
  const rightEdgeSamples: number[] = [];
  const gapSpanY = Math.max(20, maxY - centerHairlineY);
  const probeStartY = Math.min(maxY - 6, Math.round(centerHairlineY + gapSpanY * 0.22));
  const probeEndY = Math.min(maxY - 4, Math.round(centerHairlineY + gapSpanY * 0.62));

  for (let y = probeStartY; y <= probeEndY; y += 4) {
    let foundL = -1;
    let foundR = -1;
    for (let x = Math.floor(rawCenterX); x >= minX; x--) {
      if (alphaAt(x, y) > 0.35) {
        foundL = x;
        break;
      }
    }
    for (let x = Math.ceil(rawCenterX); x <= maxX; x++) {
      if (alphaAt(x, y) > 0.35) {
        foundR = x;
        break;
      }
    }
    if (foundL > minX && foundR > foundL + size * 0.18) {
      leftEdgeSamples.push(foundL);
      rightEdgeSamples.push(foundR);
    }
  }

  const innerLeftX = medianOf(leftEdgeSamples, minX + (maxX - minX) * 0.2);
  const innerRightX = medianOf(rightEdgeSamples, maxX - (maxX - minX) * 0.2);
  const innerTempleSpan = Math.max(size * 0.24, innerRightX - innerLeftX);
  const centerX = (innerLeftX + innerRightX) / 2;

  // 3. Measure smooth upper forehead arch across the central 76% of the inner opening
  //    (avoids the steep downward drop into vertical sideburns right at innerLeftX / innerRightX)
  const archStartX = Math.max(minX, Math.round(innerLeftX + innerTempleSpan * 0.12));
  const archEndX = Math.min(maxX, Math.round(innerRightX - innerTempleSpan * 0.12));
  const rawBottom = new Float32Array(size);
  rawBottom.fill(centerHairlineY);

  const maxAllowedDrop = centerHairlineY + gapSpanY * 0.24;
  for (let x = archStartX; x <= archEndX; x++) {
    let colY = centerHairlineY;
    for (let y = Math.min(maxY, Math.round(maxAllowedDrop)); y >= minY; y--) {
      if (alphaAt(x, y) > 0.5) {
        colY = y;
        break;
      }
    }
    rawBottom[x] = colY;
  }

  // Smooth the measured forehead arch with a 25px moving average
  const smoothRadius = 12;
  for (let x = archStartX; x <= archEndX; x++) {
    let sum = 0;
    let count = 0;
    const x0 = Math.max(archStartX, x - smoothRadius);
    const x1 = Math.min(archEndX, x + smoothRadius);
    for (let k = x0; k <= x1; k++) {
      sum += rawBottom[k];
      count++;
    }
    columnHairlineY[x] = count > 0 ? sum / count : centerHairlineY;
  }

  // Hold smooth outer arch endpoints cleanly out to [0..archStartX] and [archEndX..size-1]
  // so vertical sideburns hang naturally downward from the temple corners!
  const leftEndpointY = columnHairlineY[archStartX];
  const rightEndpointY = columnHairlineY[archEndX];
  for (let x = 0; x < archStartX; x++) {
    columnHairlineY[x] = leftEndpointY;
  }
  for (let x = archEndX + 1; x < size; x++) {
    columnHairlineY[x] = rightEndpointY;
  }

  return {
    innerLeftX,
    innerRightX,
    innerTempleSpan,
    minX,
    maxX,
    minY,
    maxY,
    centerX,
    centerHairlineY,
    columnHairlineY,
    size,
  };
}

/**
 * Applies soft organic edge refinement directly to the alpha-matted hair asset once on load:
 * - Micro-feathers the inner bottom forehead hairline edge (for exposed hairlines) so there is never a sticker cutoff.
 * - Softly tapers the bottom of the left/right sideburn tips so they blend into temple skin.
 */
export function refineHairAssetEdges(
  imageData: ImageData,
  profile: HairColumnProfile,
  styleId: StyleId
): void {
  const geom = HAIRSTYLE_GEOMETRY_PROFILES[styleId];
  const { width: size, data } = imageData;
  const { innerLeftX, innerRightX, centerHairlineY, maxY, columnHairlineY } = profile;

  const taperStartY = centerHairlineY + (maxY - centerHairlineY) * geom.sideTaperStart;
  const taperSpanY = Math.max(20, maxY - taperStartY);
  const featherPx = geom.rootFeatherPx;

  const smoothStep = (e0: number, e1: number, x: number): number => {
    const t = Math.max(0, Math.min(1, (x - e0) / Math.max(0.0001, e1 - e0)));
    return t * t * (3 - 2 * t);
  };

  for (let y = 0; y < size; y++) {
    const sideTaperMul =
      y > taperStartY
        ? 1 - smoothStep(taperStartY, taperStartY + taperSpanY * 1.15, y) * geom.sideTaperStrength
        : 1;

    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const a = data[idx + 3];
      if (a === 0) continue;

      let mul = 1;

      // 1. Soft sideburn tip taper on outer temple columns
      if ((x <= innerLeftX + 18 || x >= innerRightX - 18) && sideTaperMul < 1) {
        mul *= sideTaperMul;
      }

      // 2. Micro-feather exposed forehead hairline edge (buzz / pompadour / curly)
      if (featherPx > 0 && x >= innerLeftX && x <= innerRightX) {
        const hlY = columnHairlineY[x];
        const distFromBottom = hlY - y;
        if (distFromBottom < featherPx && distFromBottom > -featherPx * 1.5) {
          const t = smoothStep(-featherPx * 0.4, featherPx, distFromBottom);
          mul *= 0.25 + 0.75 * t;
        }
      }

      if (mul < 0.999) {
        data[idx + 3] = Math.max(0, Math.min(255, Math.round(a * mul)));
      }
    }
  }
}

let sampleCanvas: HTMLCanvasElement | null = null;
let hairStageCanvas: HTMLCanvasElement | null = null;

/**
 * Samples directional left/right forehead illumination, ambient skin tone,
 * low-light condition, and the camera's true shadow black-point from the eyebrows.
 * Strictly read-only — never modifies the camera image.
 */
export function sampleCameraProfile(
  source: HTMLVideoElement | HTMLImageElement | null,
  pose: HeadPose,
  isMirrored: boolean,
  verticalAnchor: 'center' | 'top' = 'center'
): CameraProfile {
  if (!source) return DEFAULT_CAMERA_PROFILE;

  const sw = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
  const sh = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;
  if (!sw || !sh || pose.viewportWidth <= 0 || pose.viewportHeight <= 0) {
    return DEFAULT_CAMERA_PROFILE;
  }

  if (!sampleCanvas) {
    sampleCanvas = document.createElement('canvas');
    sampleCanvas.width = 24;
    sampleCanvas.height = 24;
  }
  const sctx = sampleCanvas.getContext('2d', { willReadFrequently: true });
  if (!sctx) return DEFAULT_CAMERA_PROFILE;

  const coverScale = Math.max(pose.viewportWidth / sw, pose.viewportHeight / sh);
  const renderedW = sw * coverScale;
  const renderedH = sh * coverScale;
  const cropX = (renderedW - pose.viewportWidth) / 2;
  const cropY = verticalAnchor === 'top' ? 0 : (renderedH - pose.viewportHeight) / 2;

  const readPatch = (vpX: number, vpY: number, vpSize: number) => {
    const rawVpX = isMirrored ? pose.viewportWidth - vpX : vpX;
    const cx = (rawVpX + cropX) / coverScale;
    const cy = (vpY + cropY) / coverScale;
    const sz = Math.max(10, vpSize / coverScale);
    const sx = Math.max(0, Math.min(sw - sz, cx - sz / 2));
    const sy = Math.max(0, Math.min(sh - sz, cy - sz / 2));
    sctx.drawImage(source, sx, sy, sz, sz, 0, 0, 24, 24);
    return sctx.getImageData(0, 0, 24, 24).data;
  };

  const averageRGB = (pixels: Uint8ClampedArray) => {
    let r = 0;
    let g = 0;
    let b = 0;
    const count = pixels.length / 4;
    for (let i = 0; i < pixels.length; i += 4) {
      r += pixels[i];
      g += pixels[i + 1];
      b += pixels[i + 2];
    }
    const ar = r / count;
    const ag = g / count;
    const ab = b / count;
    return { r: ar, g: ag, b: ab, lum: 0.299 * ar + 0.587 * ag + 0.114 * ab };
  };

  try {
    const centerForehead = averageRGB(
      readPatch(
        pose.glabella.x * 0.52 + pose.anchorX * 0.48,
        pose.glabella.y * 0.52 + pose.anchorY * 0.48,
        pose.faceWidth * 0.24
      )
    );

    const leftPt = pose.foreheadContour[5] ?? pose.foreheadContour[0];
    const rightPt =
      pose.foreheadContour[11] ?? pose.foreheadContour[pose.foreheadContour.length - 1];
    const leftSample = averageRGB(
      readPatch(
        leftPt.x * 0.6 + pose.glabella.x * 0.4,
        leftPt.y * 0.6 + pose.glabella.y * 0.4,
        pose.faceWidth * 0.18
      )
    );
    const rightSample = averageRGB(
      readPatch(
        rightPt.x * 0.6 + pose.glabella.x * 0.4,
        rightPt.y * 0.6 + pose.glabella.y * 0.4,
        pose.faceWidth * 0.18
      )
    );

    const directionalLight = Math.max(
      -1,
      Math.min(1, (leftSample.lum - rightSample.lum) / Math.max(35, centerForehead.lum * 0.45))
    );

    const browPixels = readPatch(pose.glabella.x, pose.glabella.y, pose.faceWidth * 0.52);
    const darkSamples: { lum: number; r: number; g: number; b: number }[] = [];
    for (let i = 0; i < browPixels.length; i += 12) {
      const r = browPixels[i];
      const g = browPixels[i + 1];
      const b = browPixels[i + 2];
      darkSamples.push({ lum: 0.299 * r + 0.587 * g + 0.114 * b, r, g, b });
    }
    darkSamples.sort((a, b) => a.lum - b.lum);
    const pick =
      darkSamples[Math.min(darkSamples.length - 1, Math.floor(darkSamples.length * 0.08))];

    const blackFloor: [number, number, number] = pick
      ? [
          Math.min(48, Math.max(8, Math.round(pick.r * 0.68))),
          Math.min(46, Math.max(8, Math.round(pick.g * 0.68))),
          Math.min(48, Math.max(8, Math.round(pick.b * 0.68))),
        ]
      : [22, 20, 20];

    const lum = centerForehead.lum;
    const lowLightFactor = Math.max(0, Math.min(1, (105 - lum) / 65));
    const brightness = Math.max(0.68, Math.min(1.18, 0.66 + (lum / 150) * 0.4));
    const warmth = Math.max(0, Math.min(1, (centerForehead.r - centerForehead.b - 22) / 90));

    return {
      blackFloor,
      skinTone: [
        Math.round(centerForehead.r),
        Math.round(centerForehead.g),
        Math.round(centerForehead.b),
      ],
      brightness,
      directionalLight,
      warmth,
      lowLightFactor,
    };
  } catch {
    return DEFAULT_CAMERA_PROFILE;
  }
}

export function blendCameraProfiles(
  prev: CameraProfile,
  next: CameraProfile,
  alpha = 0.24
): CameraProfile {
  const lerp = (a: number, b: number) => a + (b - a) * alpha;
  return {
    blackFloor: [
      Math.round(lerp(prev.blackFloor[0], next.blackFloor[0])),
      Math.round(lerp(prev.blackFloor[1], next.blackFloor[1])),
      Math.round(lerp(prev.blackFloor[2], next.blackFloor[2])),
    ],
    skinTone: [
      Math.round(lerp(prev.skinTone[0], next.skinTone[0])),
      Math.round(lerp(prev.skinTone[1], next.skinTone[1])),
      Math.round(lerp(prev.skinTone[2], next.skinTone[2])),
    ],
    brightness: lerp(prev.brightness, next.brightness),
    directionalLight: lerp(prev.directionalLight, next.directionalLight),
    warmth: lerp(prev.warmth, next.warmth),
    lowLightFactor: lerp(prev.lowLightFactor, next.lowLightFactor),
  };
}

/**
 * Draws the original camera video or uploaded photo 100% raw and undistorted (object-cover).
 * NEVER applies any hairstyle transformation, blur, or mesh warping to the camera image.
 */
export function drawBaseFrameOnCanvas(
  ctx: CanvasRenderingContext2D,
  source: HTMLVideoElement | HTMLImageElement,
  destWidth: number,
  destHeight: number,
  isMirrored: boolean,
  verticalAnchor: 'center' | 'top'
): void {
  const sw = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
  const sh = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;
  if (!sw || !sh) return;

  const scale = Math.max(destWidth / sw, destHeight / sh);
  const rw = sw * scale;
  const rh = sh * scale;
  const ox = (rw - destWidth) / 2;
  const oy = verticalAnchor === 'top' ? 0 : (rh - destHeight) / 2;

  ctx.save();
  if (isMirrored) {
    ctx.translate(destWidth, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(source, -ox, -oy, rw, rh);
  ctx.restore();
}

export interface CylindricalStripSpec {
  sx0: number;
  sx1: number;
  srcHairlineY: number;
  dstX0: number;
  dstX1: number;
  dstHairlineY: number;
  scaleY: number;
  alpha: number;
  /** Subtle crown-only horizontal lean factor keeping hair top over the 3D cranium */
  crownShear: number;
}

export interface CylindricalHairLayout {
  origin: Point2D;
  rollRad: number;
  foreheadH: number;
  baseScale: number;
  scaleY: number;
  /** Seated hairline spline points in viewport coordinates (used for curved contact shadow) */
  seatedHairlineViewport: Point2D[];
  /** Seamless continuous vertical strips in head-upright local coordinates */
  strips: CylindricalStripSpec[];
  /** Diagnostics for verification */
  centerSeatedLocalY: number;
  foreheadTopLocalY: number;
  browCenterLocalY: number;
  leftInnerLocalX: number;
  rightInnerLocalX: number;
  leftOuterLocalX: number;
  rightOuterLocalX: number;
}

function samplePolylineByT(points: Point2D[], t: number): Point2D {
  const clamped = Math.max(0, Math.min(1, t));
  const scaled = clamped * (points.length - 1);
  const idx = Math.min(points.length - 2, Math.floor(scaled));
  const frac = scaled - idx;
  const p0 = points[idx];
  const p1 = points[idx + 1];
  return {
    x: p0.x + (p1.x - p0.x) * frac,
    y: p0.y + (p1.y - p0.y) * frac,
  };
}

function sampleColumnHairline(metrics: HairColumnProfile, x: number): number {
  const clamped = Math.max(0, Math.min(metrics.size - 1, x));
  const i0 = Math.floor(clamped);
  const i1 = Math.min(metrics.size - 1, i0 + 1);
  const frac = clamped - i0;
  return metrics.columnHairlineY[i0] * (1 - frac) + metrics.columnHairlineY[i1] * frac;
}

/**
 * Pure geometric solver for our Continuous 28-Strip Cylindrical Forehead-Contour Hair Layout.
 * Computes exact scalp-locked strip destinations in head-upright local coordinates directly
 * from MediaPipe's 17-point forehead/temple contour and 3D head orientation.
 */
export function computeCylindricalHairLayout(
  pose: HeadPose,
  metrics: HairColumnProfile,
  styleId: StyleId,
  offsetX: number,
  offsetY: number,
  userScale: number
): CylindricalHairLayout | null {
  if (!pose || pose.foreheadContour.length < 17) return null;

  const profile = HAIRSTYLE_GEOMETRY_PROFILES[styleId];
  const origin: Point2D = {
    x: pose.skullCenter.x + offsetX,
    y: pose.skullCenter.y + offsetY,
  };
  const rollRad = pose.rollRad;
  const cosNeg = Math.cos(-rollRad);
  const sinNeg = Math.sin(-rollRad);
  const cosPos = Math.cos(rollRad);
  const sinPos = Math.sin(rollRad);

  const toLocal = (pt: Point2D): Point2D => {
    const dx = pt.x + offsetX - origin.x;
    const dy = pt.y + offsetY - origin.y;
    return {
      x: dx * cosNeg - dy * sinNeg,
      y: dx * sinNeg + dy * cosNeg,
    };
  };

  const toViewport = (lp: Point2D): Point2D => ({
    x: origin.x + lp.x * cosPos - lp.y * sinPos,
    y: origin.y + lp.x * sinPos + lp.y * cosPos,
  });

  // Extract the 11 forehead arch landmarks from left temple corner (21, idx 3) to right temple corner (251, idx 13)
  // Slightly widen endpoints toward outer temple (162, idx 2 and 389, idx 14) so sideburns hug the temple contour
  const contourLocal = pose.foreheadContour.map(toLocal);
  const glabellaLocal = toLocal(pose.glabella);
  const foreheadTopLocal = contourLocal[8]; // Landmark 10

  const browMidLocal = toLocal(
    pose.browCeiling[Math.floor(pose.browCeiling.length / 2)] ?? pose.glabella
  );
  const foreheadH = Math.max(
    pose.faceHeight * 0.2,
    Math.abs(glabellaLocal.y - foreheadTopLocal.y)
  );

  // Build the 11-point anatomical hairline arch in local head-upright space
  const leftTempleEdge: Point2D = {
    x: contourLocal[3].x * 0.62 + contourLocal[2].x * 0.38,
    y: contourLocal[3].y * 0.68 + contourLocal[2].y * 0.32,
  };
  const rightTempleEdge: Point2D = {
    x: contourLocal[13].x * 0.62 + contourLocal[14].x * 0.38,
    y: contourLocal[13].y * 0.68 + contourLocal[14].y * 0.32,
  };

  const rawArchLocal: Point2D[] = [
    leftTempleEdge,
    contourLocal[4],
    contourLocal[5],
    contourLocal[6],
    contourLocal[7],
    contourLocal[8],
    contourLocal[9],
    contourLocal[10],
    contourLocal[11],
    contourLocal[12],
    rightTempleEdge,
  ];

  // Seat the hairline firmly ON the forehead contour (eliminates floating gap above scalp!)
  // Remember in local space: +Y is downward toward the eyebrows/chin, -Y is upward toward sky.
  const seatedArchLocal: Point2D[] = rawArchLocal.map((pt, idx) => {
    const t = idx / (rawArchLocal.length - 1); // 0 = left corner, 0.5 = center, 1 = right corner
    const edgeFactor = Math.abs(t - 0.5) * 2; // 0 at center, 1 at temple corners
    const seatDown =
      foreheadH * (profile.hairlineSeatRatio + profile.templeCornerDropRatio * edgeFactor * edgeFactor);

    // Subtle userScale horizontal expansion from arch center so Size slider feels intuitive
    const archCenterX = rawArchLocal[5].x;
    const scaledX = archCenterX + (pt.x - archCenterX) * (0.85 + 0.15 * userScale);

    return {
      x: scaledX,
      y: pt.y + seatDown,
    };
  });

  // Compute yaw-invariant true 3D temple span for steady vertical hair proportions during turns
  const leftInnerPt = seatedArchLocal[0];
  const rightInnerPt = seatedArchLocal[seatedArchLocal.length - 1];
  const projectedTempleSpan = Math.max(24, rightInnerPt.x - leftInnerPt.x);
  const yawCos = Math.max(0.58, Math.cos(pose.yawRad * 0.9));
  const true3DTempleSpan = projectedTempleSpan / yawCos;

  const baseScale = (true3DTempleSpan / metrics.innerTempleSpan) * profile.widthFit * userScale;

  // Head-shape vertical adaptation (oval/long vs round/square) + pitch crown response
  const headAspect = pose.skullHeight / Math.max(pose.skullWidth * 1.18, 1);
  const adaptiveAspect = Math.max(0.9, Math.min(1.12, headAspect));
  const sinPitch = Math.sin(pose.pitchRad);
  const pitchCrownScale = Math.max(
    0.84,
    Math.min(1.18, 1 + sinPitch * profile.pitchCrownGain)
  );
  const scaleY = baseScale * adaptiveAspect * profile.heightFit * pitchCrownScale;

  // Subtle 3D crown lean keeps hair volume centered over cranium during yaw turns
  const sinYaw = Math.sin(pose.yawRad);
  const crownShear = sinYaw * profile.crownLean;

  const strips: CylindricalStripSpec[] = [];

  // 1. Left outer temple wing (4 continuous strips from minX -> innerLeftX)
  // When turning screen-right (sinYaw > 0), left side is NEAR side; when turning screen-left (sinYaw < 0), left is FAR side.
  const leftOuterSrcSpan = Math.max(4, metrics.innerLeftX - metrics.minX);
  const leftWingFactor =
    sinYaw >= 0
      ? Math.min(1.28, 1 + sinYaw * 0.32)
      : Math.max(0.16, Math.cos(Math.min(1.4, Math.abs(pose.yawRad) * 1.45)));
  const leftWingW = leftOuterSrcSpan * baseScale * leftWingFactor;
  const leftOuterX = leftInnerPt.x - leftWingW;
  const leftWingAlpha = sinYaw < -0.32 ? Math.max(0.45, 1 - (-sinYaw - 0.32) * 0.9) : 1;

  // Gentle temple downward slope following contour from temple corner toward upper ear (idx 1)
  const leftEarDrop = Math.max(
    0,
    Math.min(foreheadH * 0.16, (contourLocal[1].y - contourLocal[3].y) * 0.15)
  );

  const outerStripCount = 4;
  for (let i = 0; i < outerStripCount; i++) {
    const f0 = i / outerStripCount;
    const f1 = (i + 1) / outerStripCount;
    const fMid = (f0 + f1) * 0.5;
    const sx0 = metrics.minX + leftOuterSrcSpan * f0;
    const sx1 = metrics.minX + leftOuterSrcSpan * f1;
    const dstX0 = leftOuterX + leftWingW * f0;
    const dstX1 = leftOuterX + leftWingW * f1;
    const dstY = leftInnerPt.y + leftEarDrop * (1 - fMid);

    strips.push({
      sx0,
      sx1,
      srcHairlineY: sampleColumnHairline(metrics, (sx0 + sx1) * 0.5),
      dstX0,
      dstX1,
      dstHairlineY: dstY,
      scaleY,
      alpha: leftWingAlpha,
      crownShear,
    });
  }

  // 2. Inner forehead arch (20 continuous strips mapped DIRECTLY onto the 11-point real forehead contour!)
  const innerStripCount = 20;
  for (let i = 0; i < innerStripCount; i++) {
    const t0 = i / innerStripCount;
    const t1 = (i + 1) / innerStripCount;
    const tMid = (t0 + t1) * 0.5;

    const sx0 = metrics.innerLeftX + metrics.innerTempleSpan * t0;
    const sx1 = metrics.innerLeftX + metrics.innerTempleSpan * t1;

    const p0 = samplePolylineByT(seatedArchLocal, t0);
    const p1 = samplePolylineByT(seatedArchLocal, t1);
    const pMid = samplePolylineByT(seatedArchLocal, tMid);

    // Ensure monotonically non-decreasing strip width even at steeper yaw
    const dstX0 = p0.x;
    const dstX1 = Math.max(dstX0 + 0.5, p1.x);

    strips.push({
      sx0,
      sx1,
      srcHairlineY: sampleColumnHairline(metrics, (sx0 + sx1) * 0.5),
      dstX0,
      dstX1,
      dstHairlineY: pMid.y,
      scaleY,
      alpha: 1,
      crownShear,
    });
  }

  // 3. Right outer temple wing (4 continuous strips from innerRightX -> maxX)
  // When turning screen-left (sinYaw < 0), right side is NEAR side; when turning screen-right (sinYaw > 0), right is FAR side.
  const rightOuterSrcSpan = Math.max(4, metrics.maxX - metrics.innerRightX);
  const rightWingFactor =
    sinYaw <= 0
      ? Math.min(1.28, 1 + -sinYaw * 0.32)
      : Math.max(0.16, Math.cos(Math.min(1.4, Math.abs(pose.yawRad) * 1.45)));
  const rightWingW = rightOuterSrcSpan * baseScale * rightWingFactor;
  const rightOuterX = rightInnerPt.x + rightWingW;
  const rightWingAlpha = sinYaw > 0.32 ? Math.max(0.45, 1 - (sinYaw - 0.32) * 0.9) : 1;

  const rightEarDrop = Math.max(
    0,
    Math.min(foreheadH * 0.16, (contourLocal[15].y - contourLocal[13].y) * 0.15)
  );

  for (let i = 0; i < outerStripCount; i++) {
    const f0 = i / outerStripCount;
    const f1 = (i + 1) / outerStripCount;
    const fMid = (f0 + f1) * 0.5;
    const sx0 = metrics.innerRightX + rightOuterSrcSpan * f0;
    const sx1 = metrics.innerRightX + rightOuterSrcSpan * f1;
    const dstX0 = rightInnerPt.x + rightWingW * f0;
    const dstX1 = rightInnerPt.x + rightWingW * f1;
    const dstY = rightInnerPt.y + rightEarDrop * fMid;

    strips.push({
      sx0,
      sx1,
      srcHairlineY: sampleColumnHairline(metrics, (sx0 + sx1) * 0.5),
      dstX0,
      dstX1,
      dstHairlineY: dstY,
      scaleY,
      alpha: rightWingAlpha,
      crownShear,
    });
  }

  const seatedHairlineViewport = seatedArchLocal.map(toViewport);

  return {
    origin,
    rollRad,
    foreheadH,
    baseScale,
    scaleY,
    seatedHairlineViewport,
    strips,
    centerSeatedLocalY: seatedArchLocal[5].y,
    foreheadTopLocalY: foreheadTopLocal.y,
    browCenterLocalY: browMidLocal.y,
    leftInnerLocalX: leftInnerPt.x,
    rightInnerLocalX: rightInnerPt.x,
    leftOuterLocalX: leftOuterX,
    rightOuterLocalX: rightOuterX,
  };
}

/**
 * Draws a gentle curved ambient-occlusion contact shadow directly underneath the seated hairline
 * (no ctx.filter, uniform across iOS Safari / Android Chrome / Desktop).
 */
function drawSeatedForeheadShadow(
  ctx: CanvasRenderingContext2D,
  seatedCurve: Point2D[],
  faceWidth: number,
  strength: number,
  opacity: number
): void {
  if (seatedCurve.length < 5 || strength <= 0.01 || opacity <= 0.02) return;

  const traceCurve = () => {
    ctx.beginPath();
    ctx.moveTo(seatedCurve[0].x, seatedCurve[0].y);
    for (let i = 1; i < seatedCurve.length - 1; i++) {
      const curr = seatedCurve[i];
      const next = seatedCurve[i + 1];
      ctx.quadraticCurveTo(curr.x, curr.y, (curr.x + next.x) / 2, (curr.y + next.y) / 2);
    }
    const last = seatedCurve[seatedCurve.length - 1];
    ctx.lineTo(last.x, last.y);
  };

  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgb(32, 21, 15)';

  const passes = [
    { widthMul: 0.11, alphaMul: 0.18 },
    { widthMul: 0.065, alphaMul: 0.28 },
    { widthMul: 0.032, alphaMul: 0.36 },
  ];

  for (const pass of passes) {
    ctx.globalAlpha = strength * opacity * pass.alphaMul;
    ctx.lineWidth = Math.max(2.5, faceWidth * pass.widthMul);
    traceCurve();
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Applies real-time facial-feature occlusion & 3D yaw far-side cheek masking directly
 * onto the transparent hair stage canvas (`destination-out` — never touches the camera frame):
 * 1) Prevents hair from ever covering eyebrows, eyes, nose, or lower face.
 * 2) Tucks far-side temple hair behind the turned-away cheek silhouette during 30°-45° turns.
 */
function applyFaceAndDepthOcclusion(
  hctx: CanvasRenderingContext2D,
  pose: HeadPose,
  profile: HairstyleGeometryProfile
): void {
  const { browCeiling, chin, anchorY, glabella, leftFaceBoundary, rightFaceBoundary, yawRad } =
    pose;
  if (browCeiling.length < 5) return;

  const foreheadH = Math.max(
    pose.faceHeight * 0.2,
    Math.hypot(pose.anchorX - glabella.x, anchorY - glabella.y)
  );
  const upDx = pose.anchorX - chin.x;
  const upDy = pose.anchorY - chin.y;
  const upLen = Math.hypot(upDx, upDy) || 1;
  const upX = upDx / upLen;
  const upY = upDy / upLen;

  const lift = foreheadH * profile.browClearanceRatio;
  const protectedBrow = browCeiling.map((pt) => ({
    x: pt.x + upX * lift,
    y: pt.y + upY * lift,
  }));

  const buildProtectionPolygon = (insetUp: number) => {
    hctx.beginPath();
    hctx.moveTo(protectedBrow[0].x + upX * insetUp, protectedBrow[0].y + upY * insetUp);
    for (let i = 1; i < protectedBrow.length; i++) {
      hctx.lineTo(protectedBrow[i].x + upX * insetUp, protectedBrow[i].y + upY * insetUp);
    }
    for (const pt of rightFaceBoundary) {
      hctx.lineTo(pt.x, pt.y);
    }
    hctx.lineTo(chin.x, chin.y + pose.faceHeight * 0.16);
    for (let i = leftFaceBoundary.length - 1; i >= 0; i--) {
      hctx.lineTo(leftFaceBoundary[i].x, leftFaceBoundary[i].y);
    }
    hctx.closePath();
  };

  hctx.save();
  hctx.globalCompositeOperation = 'destination-out';

  // Soft 3-step feathered edge prevents hard cut lines over forehead bangs
  hctx.fillStyle = 'rgba(0,0,0,0.3)';
  buildProtectionPolygon(foreheadH * 0.12);
  hctx.fill();

  hctx.fillStyle = 'rgba(0,0,0,0.58)';
  buildProtectionPolygon(foreheadH * 0.05);
  hctx.fill();

  hctx.fillStyle = 'rgba(0,0,0,1)';
  buildProtectionPolygon(0);
  hctx.fill();

  // Far-side 3D cheek occlusion during yaw rotation
  const absYaw = Math.abs(yawRad);
  if (absYaw > 0.2) {
    const farSide = yawRad > 0 ? rightFaceBoundary : leftFaceBoundary;
    const farSign = yawRad > 0 ? 1 : -1;
    const rightX = -upY;
    const rightY = upX;
    const occludeStrength = Math.min(0.95, (absYaw - 0.2) * 1.85);

    if (farSide.length >= 4) {
      hctx.fillStyle = `rgba(0,0,0,${occludeStrength.toFixed(2)})`;
      hctx.beginPath();
      hctx.moveTo(
        farSide[0].x - rightX * farSign * pose.faceWidth * 0.03,
        farSide[0].y - rightY * farSign * pose.faceWidth * 0.03
      );
      for (let i = 1; i < farSide.length; i++) {
        hctx.lineTo(farSide[i].x, farSide[i].y);
      }
      hctx.lineTo(pose.glabella.x, pose.chin.y);
      hctx.lineTo(pose.glabella.x, pose.glabella.y - foreheadH * 0.12);
      hctx.closePath();
      hctx.fill();
    }
  }

  hctx.restore();
}

/**
 * Applies real-time photometric lighting, directional room light shading, warmth,
 * and webcam black-point matching strictly onto the offscreen hair layer (zero ctx.filter).
 */
function applyPhotometricLightingToHairStage(
  hctx: CanvasRenderingContext2D,
  destWidth: number,
  destHeight: number,
  pose: HeadPose | null,
  cameraProfile: CameraProfile,
  isLiveWebcam: boolean
): void {
  const cx = pose ? pose.anchorX : destWidth * 0.5;
  const cy = pose ? pose.anchorY : destHeight * 0.35;
  const span = pose ? pose.skullWidth * 1.35 : destWidth * 0.65;

  if (cameraProfile.brightness < 0.98) {
    const darkenAmount = Math.min(
      0.5,
      (1 - cameraProfile.brightness) * 1.3 + cameraProfile.lowLightFactor * 0.14
    );
    hctx.save();
    hctx.globalCompositeOperation = 'source-atop';
    hctx.fillStyle = `rgba(14, 12, 12, ${darkenAmount.toFixed(3)})`;
    hctx.fillRect(0, 0, destWidth, destHeight);
    hctx.restore();
  } else if (cameraProfile.brightness > 1.03) {
    const liftAmount = Math.min(0.18, (cameraProfile.brightness - 1) * 0.72);
    hctx.save();
    hctx.globalCompositeOperation = 'source-atop';
    hctx.fillStyle = `rgba(255, 250, 244, ${liftAmount.toFixed(3)})`;
    hctx.fillRect(0, 0, destWidth, destHeight);
    hctx.restore();
  }

  if (Math.abs(cameraProfile.directionalLight) > 0.06) {
    const dir = cameraProfile.directionalLight;
    const grad = hctx.createLinearGradient(cx - span * 0.6, cy, cx + span * 0.6, cy);
    const shadeAlpha = Math.min(0.26, Math.abs(dir) * 0.24);
    const lightAlpha = Math.min(0.12, Math.abs(dir) * 0.11);

    if (dir > 0) {
      grad.addColorStop(0, `rgba(255, 244, 228, ${lightAlpha.toFixed(3)})`);
      grad.addColorStop(0.5, 'rgba(0, 0, 0, 0)');
      grad.addColorStop(1, `rgba(12, 10, 14, ${shadeAlpha.toFixed(3)})`);
    } else {
      grad.addColorStop(0, `rgba(12, 10, 14, ${shadeAlpha.toFixed(3)})`);
      grad.addColorStop(0.5, 'rgba(0, 0, 0, 0)');
      grad.addColorStop(1, `rgba(255, 244, 228, ${lightAlpha.toFixed(3)})`);
    }

    hctx.save();
    hctx.globalCompositeOperation = 'source-atop';
    hctx.fillStyle = grad;
    hctx.fillRect(0, 0, destWidth, destHeight);
    hctx.restore();
  }

  if (cameraProfile.warmth > 0.08) {
    hctx.save();
    hctx.globalCompositeOperation = 'source-atop';
    hctx.fillStyle = `rgba(255, 206, 150, ${(cameraProfile.warmth * 0.09).toFixed(3)})`;
    hctx.fillRect(0, 0, destWidth, destHeight);
    hctx.restore();
  }

  if (isLiveWebcam) {
    const [br, bg, bb] = cameraProfile.blackFloor;
    hctx.save();
    hctx.globalCompositeOperation = 'source-atop';
    hctx.fillStyle = `rgba(${Math.round(br * 0.9)}, ${Math.round(bg * 0.9)}, ${Math.round(bb * 0.9)}, 0.14)`;
    hctx.fillRect(0, 0, destWidth, destHeight);
    hctx.restore();
  }
}

/**
 * Master PRONTO Scalp-Locked Cylindrical Virtual Hair Renderer:
 * 1) Draws raw camera video/photo 100% undistorted (never warps, blurs, or overwrites face pixels).
 * 2) When autoTrack is enabled and tracking confidence is low or face is absent, cleanly hides
 *    the overlay (no fake static fixed-screen fallback).
 * 3) Computes 28 continuous cylindrical forehead-contour strips locked directly to MediaPipe's
 *    real 3D-projected forehead & temple landmarks (seamless 0° -> 30° -> 45° perspective wrap).
 * 4) Applies soft forehead contact shadow, eyebrow/eye/far-cheek occlusion, fresh segmentation
 *    glasses/face protection (hair layer only), and directional room lighting.
 */
export function renderRealisticMirrorFrame(
  ctx: CanvasRenderingContext2D,
  params: {
    source?: HTMLVideoElement | HTMLImageElement | null;
    drawBase?: boolean;
    destWidth: number;
    destHeight: number;
    isMirrored: boolean;
    verticalAnchor: 'center' | 'top';
    hairCanvas: HTMLCanvasElement;
    metrics: HairColumnProfile;
    styleId: StyleId;
    pose: HeadPose | null;
    hairMask: HairSegmentationMask | null;
    cameraProfile: CameraProfile;
    offsetXPercent: number;
    offsetYPercent: number;
    userScale: number;
    opacity: number;
    /** Smooth tracking visibility gate [0..1] (0 hides overlay during low tracking confidence) */
    overlayVisibility?: number;
    /** Only allow manual static positioning when user explicitly turns off Auto-Fit */
    allowManualStatic?: boolean;
    isLiveWebcam: boolean;
    showAfter: boolean;
    nowMs?: number;
    fallbackWidthPercent: number;
    fallbackCenterYPercent: number;
  }
): void {
  const {
    source,
    drawBase = true,
    destWidth,
    destHeight,
    isMirrored,
    verticalAnchor,
    hairCanvas,
    metrics,
    styleId,
    pose,
    hairMask,
    cameraProfile,
    offsetXPercent,
    offsetYPercent,
    userScale,
    opacity,
    overlayVisibility = 1,
    allowManualStatic = false,
    isLiveWebcam,
    showAfter,
    nowMs = typeof performance !== 'undefined' ? performance.now() : 0,
    fallbackWidthPercent,
    fallbackCenterYPercent,
  } = params;

  // Step 1: Draw the original camera frame 100% crisp & undistorted
  if (drawBase && source) {
    drawBaseFrameOnCanvas(ctx, source, destWidth, destHeight, isMirrored, verticalAnchor);
  }

  if (!showAfter) return;

  const effectiveOpacity = opacity * Math.max(0, Math.min(1, overlayVisibility));
  if (effectiveOpacity < 0.015) return;

  const profile = HAIRSTYLE_GEOMETRY_PROFILES[styleId];
  const offsetX = (offsetXPercent / 100) * destWidth;
  const offsetY = (offsetYPercent / 100) * destHeight;

  const stageW = Math.max(1, Math.round(destWidth));
  const stageH = Math.max(1, Math.round(destHeight));
  if (!hairStageCanvas) {
    hairStageCanvas = document.createElement('canvas');
  }
  if (hairStageCanvas.width !== stageW || hairStageCanvas.height !== stageH) {
    hairStageCanvas.width = stageW;
    hairStageCanvas.height = stageH;
  }
  const hctx = hairStageCanvas.getContext('2d');
  if (!hctx) return;

  hctx.clearRect(0, 0, stageW, stageH);

  const hasValidPose = Boolean(pose && pose.foreheadContour.length >= 17);

  if (hasValidPose && pose) {
    const layout = computeCylindricalHairLayout(pose, metrics, styleId, offsetX, offsetY, userScale);
    if (!layout) return;

    // Step 2: Gentle ambient-occlusion contact shadow directly along the seated hairline
    drawSeatedForeheadShadow(
      ctx,
      layout.seatedHairlineViewport,
      pose.faceWidth,
      profile.shadowStrength,
      effectiveOpacity
    );

    // Step 3: Render 28 seamless cylindrical vertical strips in head-upright local coordinates
    const hs = metrics.size;
    hctx.save();
    hctx.imageSmoothingEnabled = true;
    hctx.imageSmoothingQuality = 'high';
    hctx.translate(layout.origin.x, layout.origin.y);
    hctx.rotate(layout.rollRad);

    for (let i = 0; i < layout.strips.length; i++) {
      const s = layout.strips[i];
      const dstW = s.dstX1 - s.dstX0;
      const srcW = s.sx1 - s.sx0;
      if (dstW <= 0.1 || srcW <= 0.1) continue;

      // Subtle 0.85px destination overlap eliminates subpixel hairline cracks between adjacent strips
      const overlapDst = i < layout.strips.length - 1 ? 0.85 : 0;
      const overlapSrc = (overlapDst / Math.max(1, dstW)) * srcW;
      const clampedSrcW = Math.min(hs - s.sx0, srcW + overlapSrc);
      const drawW = dstW + overlapDst;
      const drawH = hs * s.scaleY;
      const topY = -s.srcHairlineY * s.scaleY;

      hctx.save();
      hctx.globalAlpha = s.alpha;
      // Anchor transform directly at (dstX0, dstHairlineY) so hairline stays 100% locked
      // while crown lean gently centers volume over the 3D cranium during yaw turns
      hctx.translate(s.dstX0, s.dstHairlineY);
      if (Math.abs(s.crownShear) > 0.002) {
        hctx.transform(1, 0, s.crownShear, 1, 0, 0);
      }
      hctx.drawImage(hairCanvas, s.sx0, 0, clampedSrcW, hs, 0, topY, drawW, drawH);
      hctx.restore();
    }
    hctx.restore();

    // Step 4: Eyebrow/eye/lower-face protection & 3D far-side cheek occlusion (hair layer ONLY)
    applyFaceAndDepthOcclusion(hctx, pose, profile);

    // Step 5: Optional fresh MediaPipe segmentation glasses/lower-face protection (hair layer ONLY)
    if (source && hairMask) {
      applySegmentationOcclusionToHairStage(hctx, source, hairMask, pose, {
        destWidth: stageW,
        destHeight: stageH,
        isMirrored,
        verticalAnchor,
        nowMs,
        isLiveWebcam,
      });
    }

    // Step 6: Photometric lighting, directional side light & webcam shadow integration (hair layer ONLY)
    applyPhotometricLightingToHairStage(hctx, stageW, stageH, pose, cameraProfile, isLiveWebcam);
  } else if (allowManualStatic) {
    // Only used when user explicitly switches to Manual drag fit mode
    const drawSize = destWidth * (fallbackWidthPercent / 100) * userScale;
    const cx = destWidth * ((50 + offsetXPercent) / 100);
    const cy = destHeight * ((fallbackCenterYPercent + offsetYPercent) / 100);
    hctx.drawImage(hairCanvas, cx - drawSize / 2, cy - drawSize / 2, drawSize, drawSize);
    applyPhotometricLightingToHairStage(hctx, stageW, stageH, null, cameraProfile, isLiveWebcam);
  } else {
    // Auto-track mode with no confident face lock: hide overlay cleanly instead of static fallback
    return;
  }

  // Step 7: Composite finished hair layer cleanly over the untouched camera frame
  ctx.save();
  ctx.globalAlpha = effectiveOpacity;
  ctx.drawImage(hairStageCanvas, 0, 0, destWidth, destHeight);
  ctx.restore();
}
