import { StyleId } from '../types/pronto';
import { HeadPose, Point2D } from '../utils/faceHeadTracker';
import { HairSegmentationMask } from '../utils/hairSegmenter';
import {
  CameraProfile,
  DEFAULT_CAMERA_PROFILE,
  HairColumnProfile,
  measureHairColumnProfile,
  refineHairAssetEdges,
  renderRealisticMirrorFrame,
} from '../utils/realisticHairCompositor';

export interface HairColorOption {
  id: string;
  labelEn: string;
  labelAr: string;
  swatch: string;
  tintR: number;
  tintG: number;
  tintB: number;
  lift: number;
  saturation: number;
}

export const HAIR_COLORS: HairColorOption[] = [
  {
    id: 'natural-black',
    labelEn: 'Natural Black',
    labelAr: 'أسود طبيعي',
    swatch: '#18181A',
    tintR: 0.94,
    tintG: 0.94,
    tintB: 0.96,
    lift: -4,
    saturation: 0.85,
  },
  {
    id: 'espresso',
    labelEn: 'Dark Brown',
    labelAr: 'بني داكن',
    swatch: '#3A281E',
    tintR: 1.28,
    tintG: 0.98,
    tintB: 0.76,
    lift: 6,
    saturation: 1.15,
  },
  {
    id: 'chestnut',
    labelEn: 'Chestnut',
    labelAr: 'كستنائي',
    swatch: '#63412B',
    tintR: 1.62,
    tintG: 1.12,
    tintB: 0.74,
    lift: 14,
    saturation: 1.25,
  },
  {
    id: 'salt-pepper',
    labelEn: 'Salt & Pepper',
    labelAr: 'رمادي أنيق',
    swatch: '#686A70',
    tintR: 1.48,
    tintG: 1.49,
    tintB: 1.54,
    lift: 32,
    saturation: 0.2,
  },
];

export interface OverlayTransform {
  x: number;
  y: number;
  scale: number;
  opacity: number;
}

export const DEFAULT_OVERLAY_TRANSFORM: OverlayTransform = {
  x: 0,
  y: 0,
  scale: 1,
  opacity: 0.97,
};

interface HairAssetConfig {
  src: string;
  fallbackWidthPercent: number;
  fallbackCenterYPercent: number;
}

export const HAIR_ASSET_CONFIGS: Record<StyleId, HairAssetConfig> = {
  crop: {
    src: '/src/assets/images/haircut_textured_crop_1798325828537.jpg',
    fallbackWidthPercent: 60,
    fallbackCenterYPercent: 34,
  },
  pompadour: {
    src: '/src/assets/images/haircut_classic_pompadour_1798325829230.jpg',
    fallbackWidthPercent: 72,
    fallbackCenterYPercent: 33,
  },
  buzz: {
    src: '/src/assets/images/haircut_sharp_buzz_1798325830204.jpg',
    fallbackWidthPercent: 62,
    fallbackCenterYPercent: 34,
  },
  curly: {
    src: '/src/assets/images/haircut_natural_curly_1798325830702.jpg',
    fallbackWidthPercent: 68,
    fallbackCenterYPercent: 33,
  },
};

export interface ProcessedHairAsset {
  canvas: HTMLCanvasElement;
  metrics: HairColumnProfile;
  fallbackWidthPercent: number;
  fallbackCenterYPercent: number;
}

const rawImageCache = new Map<string, Promise<HTMLImageElement>>();
const processedCache = new Map<string, Promise<ProcessedHairAsset>>();

function loadRawImage(src: string): Promise<HTMLImageElement> {
  const existing = rawImageCache.get(src);
  if (existing) return existing;

  const promise = new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });

  rawImageCache.set(src, promise);
  return promise;
}

/**
 * Processes a studio white-background haircut photograph into:
 * 1) Halo-free color-decontaminated transparent RGBA canvas
 * 2) Exact measured per-column forehead hairline profile & inner temple opening
 * 3) Soft hairline root micro-feathering and organic sideburn tip taper
 */
export function getProcessedHairAsset(
  styleId: StyleId,
  color: HairColorOption
): Promise<ProcessedHairAsset> {
  const cacheKey = `${styleId}:${color.id}`;
  const cached = processedCache.get(cacheKey);
  if (cached) return cached;

  const promise = (async () => {
    const config = HAIR_ASSET_CONFIGS[styleId];
    const img = await loadRawImage(config.src);

    const size = 640;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      const emptyData = new ImageData(size, size);
      const metrics = measureHairColumnProfile(emptyData);
      return {
        canvas,
        metrics,
        fallbackWidthPercent: config.fallbackWidthPercent,
        fallbackCenterYPercent: config.fallbackCenterYPercent,
      };
    }

    ctx.drawImage(img, 0, 0, size, size);
    const imageData = ctx.getImageData(0, 0, size, size);
    const data = imageData.data;

    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];

      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const minC = Math.min(r, g, b);

      if (lum >= 247 && minC >= 240) {
        data[i + 3] = 0;
        continue;
      }

      let alpha: number;
      if (lum <= 96) {
        alpha = 1;
      } else {
        const t = Math.max(0, Math.min(1, (248 - lum) / (248 - 96)));
        alpha = Math.pow(t, 0.84);
      }

      if (alpha < 0.02) {
        data[i + 3] = 0;
        continue;
      }

      // Color decontamination removes milky white anti-aliased edge halos
      const denom = Math.max(alpha, 0.22);
      let hr = Math.max(0, Math.min(255, (r - (1 - alpha) * 255) / denom));
      let hg = Math.max(0, Math.min(255, (g - (1 - alpha) * 255) / denom));
      let hb = Math.max(0, Math.min(255, (b - (1 - alpha) * 255) / denom));

      const gray = 0.299 * hr + 0.587 * hg + 0.114 * hb;
      hr = gray + (hr - gray) * color.saturation;
      hg = gray + (hg - gray) * color.saturation;
      hb = gray + (hb - gray) * color.saturation;

      const highlightFactor = Math.min(1, gray / 145);
      const liftScaled = color.lift * (0.35 + 0.65 * highlightFactor);

      data[i] = Math.max(0, Math.min(255, hr * color.tintR + liftScaled));
      data[i + 1] = Math.max(0, Math.min(255, hg * color.tintG + liftScaled));
      data[i + 2] = Math.max(0, Math.min(255, hb * color.tintB + liftScaled));
      data[i + 3] = Math.round(alpha * 255);
    }

    const metrics = measureHairColumnProfile(imageData);
    refineHairAssetEdges(imageData, metrics, styleId);
    ctx.putImageData(imageData, 0, 0);

    return {
      canvas,
      metrics,
      fallbackWidthPercent: config.fallbackWidthPercent,
      fallbackCenterYPercent: config.fallbackCenterYPercent,
    };
  })();

  processedCache.set(cacheKey, promise);
  return promise;
}

export function preloadHaircutAssets(color: HairColorOption): void {
  const styles: StyleId[] = ['crop', 'pompadour', 'buzz', 'curly'];
  styles.forEach((id) => {
    void getProcessedHairAsset(id, color);
  });
}

function mapViewportPoseToCanvas(
  pose: HeadPose,
  canvasWidth: number,
  canvasHeight: number,
  verticalAnchor: 'center' | 'top'
): HeadPose {
  const vw = pose.viewportWidth;
  const vh = pose.viewportHeight;
  const coverScale = Math.max(vw / canvasWidth, vh / canvasHeight);
  const renderedW = canvasWidth * coverScale;
  const renderedH = canvasHeight * coverScale;
  const cropX = (renderedW - vw) / 2;
  const cropY = verticalAnchor === 'top' ? 0 : (renderedH - vh) / 2;

  const toCanvasPt = (p: Point2D): Point2D => ({
    x: (p.x + cropX) / coverScale,
    y: (p.y + cropY) / coverScale,
  });

  const anchor = toCanvasPt({ x: pose.anchorX, y: pose.anchorY });
  return {
    ...pose,
    anchorX: anchor.x,
    anchorY: anchor.y,
    upperForehead: toCanvasPt(pose.upperForehead),
    faceWidth: pose.faceWidth / coverScale,
    faceHeight: pose.faceHeight / coverScale,
    skullWidth: pose.skullWidth / coverScale,
    skullHeight: pose.skullHeight / coverScale,
    viewportWidth: canvasWidth,
    viewportHeight: canvasHeight,
    foreheadContour: pose.foreheadContour.map(toCanvasPt),
    browCeiling: pose.browCeiling.map(toCanvasPt),
    leftFaceBoundary: pose.leftFaceBoundary.map(toCanvasPt),
    rightFaceBoundary: pose.rightFaceBoundary.map(toCanvasPt),
    skullCenter: toCanvasPt(pose.skullCenter),
    glabella: toCanvasPt(pose.glabella),
    chin: toCanvasPt(pose.chin),
  };
}

/**
 * Composites the scalp-locked cylindrical try-on onto a full-resolution download canvas
 * while keeping the underlying user photo 100% undistorted.
 */
export async function compositeHairstyleOnCanvas(
  baseCanvas: HTMLCanvasElement,
  source: HTMLVideoElement | HTMLImageElement | null,
  styleId: StyleId,
  color: HairColorOption,
  transform: OverlayTransform,
  trackedPose: HeadPose | null,
  hairMask: HairSegmentationMask | null,
  isMirrored: boolean,
  verticalAnchor: 'center' | 'top' = 'center',
  cameraProfile: CameraProfile = DEFAULT_CAMERA_PROFILE,
  isLiveWebcam = false,
  allowManualStatic = false
): Promise<string> {
  const ctx = baseCanvas.getContext('2d');
  if (!ctx) return baseCanvas.toDataURL('image/jpeg', 0.92);

  const asset = await getProcessedHairAsset(styleId, color);
  const cw = baseCanvas.width;
  const ch = baseCanvas.height;

  const canvasPose =
    trackedPose && trackedPose.viewportWidth > 0 && trackedPose.viewportHeight > 0
      ? mapViewportPoseToCanvas(trackedPose, cw, ch, verticalAnchor)
      : null;

  renderRealisticMirrorFrame(ctx, {
    source,
    drawBase: false,
    destWidth: cw,
    destHeight: ch,
    isMirrored,
    verticalAnchor,
    hairCanvas: asset.canvas,
    metrics: asset.metrics,
    styleId,
    pose: canvasPose,
    hairMask,
    cameraProfile,
    offsetXPercent: transform.x,
    offsetYPercent: transform.y,
    userScale: transform.scale,
    opacity: transform.opacity,
    overlayVisibility: canvasPose ? canvasPose.confidence : allowManualStatic ? 1 : 0,
    allowManualStatic,
    isLiveWebcam,
    showAfter: true,
    fallbackWidthPercent: asset.fallbackWidthPercent,
    fallbackCenterYPercent: asset.fallbackCenterYPercent,
  });

  return baseCanvas.toDataURL('image/jpeg', 0.92);
}
