import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';
import { HeadPose, installMediaPipeInfoLogFilter } from './faceHeadTracker';

const LOCAL_WASM_PATH = '/mediapipe/wasm';
const CDN_WASM_PATH = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm';
const SELFIE_MULTICLASS_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite';

let segmenterInstance: ImageSegmenter | null = null;
let segmenterPromise: Promise<ImageSegmenter | null> | null = null;
let currentMode: 'VIDEO' | 'IMAGE' = 'VIDEO';
let segmenterUnavailable = false;

async function initSegmenter(): Promise<ImageSegmenter | null> {
  if (segmenterUnavailable) return null;
  if (segmenterInstance) return segmenterInstance;
  if (segmenterPromise) return segmenterPromise;

  installMediaPipeInfoLogFilter();

  segmenterPromise = (async () => {
    try {
      let vision;
      try {
        vision = await FilesetResolver.forVisionTasks(LOCAL_WASM_PATH);
      } catch {
        vision = await FilesetResolver.forVisionTasks(CDN_WASM_PATH);
      }

      try {
        segmenterInstance = await ImageSegmenter.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: SELFIE_MULTICLASS_MODEL_URL,
            delegate: 'GPU',
          },
          runningMode: 'VIDEO',
          outputCategoryMask: true,
          outputConfidenceMasks: false,
        });
      } catch {
        segmenterInstance = await ImageSegmenter.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: SELFIE_MULTICLASS_MODEL_URL,
            delegate: 'CPU',
          },
          runningMode: 'VIDEO',
          outputCategoryMask: true,
          outputConfidenceMasks: false,
        });
      }

      currentMode = 'VIDEO';
      return segmenterInstance;
    } catch {
      segmenterUnavailable = true;
      segmenterPromise = null;
      return null;
    }
  })();

  return segmenterPromise;
}

async function getSegmenterForMode(mode: 'VIDEO' | 'IMAGE'): Promise<ImageSegmenter | null> {
  const seg = await initSegmenter();
  if (!seg) return null;

  if (currentMode !== mode) {
    try {
      await seg.setOptions({ runningMode: mode });
      currentMode = mode;
    } catch {
      return null;
    }
  }
  return seg;
}

export function warmupHairSegmenter(): Promise<boolean> {
  return initSegmenter().then((s) => Boolean(s));
}

export interface HairSegmentationMask {
  width: number;
  height: number;
  /** Copied category class per pixel: 0=bg, 1=hair, 2=body-skin, 3=face-skin, 4=clothes, 5=accessories */
  categories: Uint8Array;
  /** Frame capture timestamp (ms) used to reject stale masks during fast head turns */
  timestampMs: number;
}

export async function segmentHairOnVideo(
  videoEl: HTMLVideoElement,
  timestampMs: number
): Promise<HairSegmentationMask | null> {
  if (
    segmenterUnavailable ||
    videoEl.readyState < 2 ||
    videoEl.videoWidth === 0 ||
    videoEl.videoHeight === 0
  ) {
    return null;
  }

  const seg = await getSegmenterForMode('VIDEO');
  if (!seg) return null;

  try {
    const result = seg.segmentForVideo(videoEl, timestampMs);
    const mask = result.categoryMask;
    if (!mask) {
      result.close();
      return null;
    }

    const raw = mask.getAsUint8Array();
    const copy = new Uint8Array(raw.length);
    copy.set(raw);
    const out: HairSegmentationMask = {
      width: mask.width,
      height: mask.height,
      categories: copy,
      timestampMs,
    };
    result.close();
    return out;
  } catch {
    return null;
  }
}

export async function segmentHairOnImage(
  imgEl: HTMLImageElement
): Promise<HairSegmentationMask | null> {
  if (
    segmenterUnavailable ||
    !imgEl.complete ||
    imgEl.naturalWidth === 0 ||
    imgEl.naturalHeight === 0
  ) {
    return null;
  }

  const seg = await getSegmenterForMode('IMAGE');
  if (!seg) return null;

  try {
    const result = seg.segment(imgEl);
    const mask = result.categoryMask;
    if (!mask) {
      result.close();
      return null;
    }

    const raw = mask.getAsUint8Array();
    const copy = new Uint8Array(raw.length);
    copy.set(raw);
    const out: HairSegmentationMask = {
      width: mask.width,
      height: mask.height,
      categories: copy,
      timestampMs: typeof performance !== 'undefined' ? performance.now() : 0,
    };
    result.close();
    return out;
  } catch {
    return null;
  }
}

// Reusable compact occlusion mask canvas (operates STRICTLY on the hair layer, never the camera video!)
let occludeCanvas: HTMLCanvasElement | null = null;
let alphaScratch: Uint8ClampedArray | null = null;

/**
 * 1-pass separable 3x3 box feather on alpha channel only (iOS WebKit safe, zero ctx.filter).
 */
function featherAlphaOnly3x3(data: Uint8ClampedArray, w: number, h: number): void {
  const len = w * h;
  if (!alphaScratch || alphaScratch.length !== len) {
    alphaScratch = new Uint8ClampedArray(len);
  }
  const tmp = alphaScratch;

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const xm = x > 0 ? x - 1 : x;
      const xp = x < w - 1 ? x + 1 : x;
      tmp[row + x] =
        (data[(row + xm) * 4 + 3] + data[(row + x) * 4 + 3] * 2 + data[(row + xp) * 4 + 3]) >> 2;
    }
  }

  for (let y = 0; y < h; y++) {
    const ym = y > 0 ? y - 1 : y;
    const yp = y < h - 1 ? y + 1 : y;
    for (let x = 0; x < w; x++) {
      data[(y * w + x) * 4 + 3] =
        (tmp[ym * w + x] + tmp[y * w + x] * 2 + tmp[yp * w + x]) >> 2;
    }
  }
}

/**
 * Hair-layer-ONLY occlusion refinement using MediaPipe's multiclass segmentation mask:
 * - NEVER writes to or modifies the camera video / face image!
 * - Only masks out (`destination-out`) stray hair pixels overlapping accessories/glasses (class 5)
 *   or lower face-skin (class 3 strictly below the eyebrow safety line) when the mask is fresh.
 */
export function applySegmentationOcclusionToHairStage(
  hairCtx: CanvasRenderingContext2D,
  source: HTMLVideoElement | HTMLImageElement,
  mask: HairSegmentationMask,
  pose: HeadPose,
  options: {
    destWidth: number;
    destHeight: number;
    isMirrored: boolean;
    verticalAnchor: 'center' | 'top';
    nowMs: number;
    isLiveWebcam: boolean;
  }
): void {
  // Reject stale masks during live motion so segmentation can never trail behind head rotation
  if (options.isLiveWebcam && options.nowMs - mask.timestampMs > 140) {
    return;
  }

  const sw = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
  const sh = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;
  if (!sw || !sh || !mask.width || !mask.height) return;

  const workW = 96;
  const workH = Math.max(64, Math.round((workW * sh) / sw));

  if (!occludeCanvas) occludeCanvas = document.createElement('canvas');
  if (occludeCanvas.width !== workW || occludeCanvas.height !== workH) {
    occludeCanvas.width = workW;
    occludeCanvas.height = workH;
  }

  const octx = occludeCanvas.getContext('2d', { willReadFrequently: true });
  if (!octx) return;

  const coverScale = Math.max(options.destWidth / sw, options.destHeight / sh);
  const renderedW = sw * coverScale;
  const renderedH = sh * coverScale;
  const cropX = (renderedW - options.destWidth) / 2;
  const cropY = options.verticalAnchor === 'top' ? 0 : (renderedH - options.destHeight) / 2;

  const vpToWork = (vpX: number, vpY: number) => {
    const rawVpX = options.isMirrored ? options.destWidth - vpX : vpX;
    const origX = (rawVpX + cropX) / coverScale;
    const origY = (vpY + cropY) / coverScale;
    return {
      x: (origX / sw) * workW,
      y: (origY / sh) * workH,
    };
  };

  // Protect ONLY pixels below the eyebrow/glabella plane (plus glasses/accessories anywhere on face)
  const glabellaWork = vpToWork(pose.glabella.x, pose.glabella.y);
  const chinWork = vpToWork(pose.chin.x, pose.chin.y);
  const browCutoffY = glabellaWork.y - Math.max(1, (chinWork.y - glabellaWork.y) * 0.08);

  const mw = mask.width;
  const mh = mask.height;
  const cats = mask.categories;

  const outImg = octx.createImageData(workW, workH);
  const outData = outImg.data;
  let anyOccluded = false;

  for (let y = 0; y < workH; y++) {
    const my = Math.min(mh - 1, Math.floor((y / workH) * mh));
    const belowBrows = y >= browCutoffY;
    for (let x = 0; x < workW; x++) {
      const mx = Math.min(mw - 1, Math.floor((x / workW) * mw));
      const c = cats[my * mw + mx];

      // Class 5 = glasses/accessories (protect over whole face);
      // Class 3 = face skin strictly below eyebrow line (protects eyes, nose, cheeks, ears)
      if (c === 5 || (belowBrows && c === 3)) {
        const idx = (y * workW + x) * 4;
        outData[idx + 3] = c === 5 ? 235 : 190;
        anyOccluded = true;
      }
    }
  }

  if (!anyOccluded) return;

  featherAlphaOnly3x3(outData, workW, workH);
  octx.putImageData(outImg, 0, 0);

  hairCtx.save();
  hairCtx.globalCompositeOperation = 'destination-out';
  hairCtx.imageSmoothingEnabled = true;
  hairCtx.imageSmoothingQuality = 'high';
  if (options.isMirrored) {
    hairCtx.translate(options.destWidth, 0);
    hairCtx.scale(-1, 1);
  }
  hairCtx.drawImage(occludeCanvas, 0, 0, workW, workH, -cropX, -cropY, renderedW, renderedH);
  hairCtx.restore();
}
