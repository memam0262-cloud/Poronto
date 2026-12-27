import * as THREE from 'three';

export interface EstimatedCameraLighting {
  /** Normalized room ambient luminance [0.22..1.35] */
  exposureScale: number;
  /** Estimated room ambient tint (linear-ready sRGB color) */
  ambientColor: THREE.Color;
  /** Estimated warm/cool key light color */
  keyColor: THREE.Color;
  /** Estimated bounce/ground fill color */
  groundColor: THREE.Color;
  /** Estimated directional key light position in 3D mirror camera space */
  keyPosition: THREE.Vector3;
  /** Key light intensity matched to live video contrast */
  keyIntensity: number;
  /** Hemisphere ambient intensity matched to live video fill */
  hemiIntensity: number;
  /** Rim backlight intensity matched to background brightness */
  rimIntensity: number;
  /** True once at least one valid video/image frame has been sampled */
  hasSample: boolean;
}

/**
 * Lightweight real-time camera lighting, color temperature, and directional key-light
 * estimator for PRONTO 3D Smart Mirror.
 *
 * Samples the existing shared HTMLVideoElement / HTMLImageElement into a tiny 32x32
 * offscreen 2D canvas (~0.2ms every 180ms, zero WebGL readback stalls) so the 3D hair's
 * exposure, shadow floor, white balance, and directional specular highlight automatically
 * match the user's real environment.
 */
export class CameraLightingEstimator {
  private readonly sampleSize = 32;
  private readonly sampleIntervalMs: number;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private lastSampleMs = -Infinity;

  // Target values updated every ~180ms
  private targetExposure = 1.04;
  private targetKeyIntensity = 1.35;
  private targetHemiIntensity = 0.92;
  private targetRimIntensity = 0.52;
  private readonly targetAmbient = new THREE.Color(0xeef4ff);
  private readonly targetKey = new THREE.Color(0xfff5e8);
  private readonly targetGround = new THREE.Color(0x3f332c);
  private readonly targetKeyPos = new THREE.Vector3(1.5, 2.3, 2.6);

  // Smoothly damped runtime output (zero flicker)
  public readonly current: EstimatedCameraLighting = {
    exposureScale: 1.04,
    ambientColor: new THREE.Color(0xeef4ff),
    keyColor: new THREE.Color(0xfff5e8),
    groundColor: new THREE.Color(0x3f332c),
    keyPosition: new THREE.Vector3(1.5, 2.3, 2.6),
    keyIntensity: 1.35,
    hemiIntensity: 0.92,
    rimIntensity: 0.52,
    hasSample: false,
  };

  constructor(sampleIntervalMs = 180) {
    this.sampleIntervalMs = sampleIntervalMs;
  }

  private ensureContext(): CanvasRenderingContext2D | null {
    if (this.ctx) return this.ctx;
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = this.sampleSize;
    canvas.height = this.sampleSize;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    this.canvas = canvas;
    this.ctx = ctx;
    return ctx;
  }

  /**
   * Samples the current camera/portrait source on a throttled cadence and smoothly damps
   * the Three.js scene lights every frame without allocations.
   */
  public update(params: {
    videoEl: HTMLVideoElement | null;
    imageEl: HTMLImageElement | null;
    isMirrored: boolean;
    nowMs: number;
    deltaSec: number;
  }): EstimatedCameraLighting {
    const { videoEl, imageEl, isMirrored, nowMs, deltaSec } = params;

    if (nowMs - this.lastSampleMs >= this.sampleIntervalMs) {
      const source = this.resolveDrawableSource(videoEl, imageEl);
      if (source) {
        this.lastSampleMs = nowMs;
        this.analyzeFrame(source, isMirrored);
      }
    }

    const dt = Math.min(0.1, Math.max(0.001, deltaSec));
    const smoothAlpha = 1 - Math.exp(-dt * 4.5);

    this.current.exposureScale = THREE.MathUtils.lerp(
      this.current.exposureScale,
      this.targetExposure,
      smoothAlpha
    );
    this.current.keyIntensity = THREE.MathUtils.lerp(
      this.current.keyIntensity,
      this.targetKeyIntensity,
      smoothAlpha
    );
    this.current.hemiIntensity = THREE.MathUtils.lerp(
      this.current.hemiIntensity,
      this.targetHemiIntensity,
      smoothAlpha
    );
    this.current.rimIntensity = THREE.MathUtils.lerp(
      this.current.rimIntensity,
      this.targetRimIntensity,
      smoothAlpha
    );
    this.current.ambientColor.lerp(this.targetAmbient, smoothAlpha);
    this.current.keyColor.lerp(this.targetKey, smoothAlpha);
    this.current.groundColor.lerp(this.targetGround, smoothAlpha);
    this.current.keyPosition.lerp(this.targetKeyPos, smoothAlpha);

    return this.current;
  }

  private resolveDrawableSource(
    videoEl: HTMLVideoElement | null,
    imageEl: HTMLImageElement | null
  ): HTMLVideoElement | HTMLImageElement | null {
    if (videoEl && videoEl.readyState >= 2 && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
      return videoEl;
    }
    if (imageEl && imageEl.complete && imageEl.naturalWidth > 0 && imageEl.naturalHeight > 0) {
      return imageEl;
    }
    return null;
  }

  private analyzeFrame(
    source: HTMLVideoElement | HTMLImageElement,
    isMirrored: boolean
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const s = this.sampleSize;
    try {
      ctx.drawImage(source, 0, 0, s, s);
      const data = ctx.getImageData(0, 0, s, s).data;

      let totalR = 0;
      let totalG = 0;
      let totalB = 0;
      let leftLuma = 0;
      let rightLuma = 0;
      let topLuma = 0;
      let bottomLuma = 0;
      let bgRimLuma = 0;
      let bgRimCount = 0;
      let brightSum = 0;
      let brightCount = 0;
      let darkSum = 0;
      let darkCount = 0;

      const half = s * 0.5;
      const totalPixels = s * s;

      for (let y = 0; y < s; y++) {
        for (let x = 0; x < s; x++) {
          const i = (y * s + x) * 4;
          const r = data[i] / 255;
          const g = data[i + 1] / 255;
          const b = data[i + 2] / 255;
          const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;

          totalR += r;
          totalG += g;
          totalB += b;

          // Match visual screen horizontal coordinate when mirrored
          const screenX = isMirrored ? s - 1 - x : x;
          if (screenX < half) leftLuma += luma;
          else rightLuma += luma;

          if (y < half) topLuma += luma;
          else bottomLuma += luma;

          // Perimeter pixels approximate room backlight for realistic hair rim sheen
          if (x < 4 || x >= s - 4 || y < 5) {
            bgRimLuma += luma;
            bgRimCount++;
          }

          if (luma > 0.62) {
            brightSum += luma;
            brightCount++;
          } else if (luma < 0.24) {
            darkSum += luma;
            darkCount++;
          }
        }
      }

      const avgR = totalR / totalPixels;
      const avgG = totalG / totalPixels;
      const avgB = totalB / totalPixels;
      const avgLuma = Math.max(0.06, 0.2126 * avgR + 0.7152 * avgG + 0.0722 * avgB);
      const halfPixels = totalPixels * 0.5;

      const lAvg = leftLuma / halfPixels;
      const rAvg = rightLuma / halfPixels;
      const tAvg = topLuma / halfPixels;
      const bAvg = bottomLuma / halfPixels;
      const rimAvg = bgRimCount > 0 ? bgRimLuma / bgRimCount : avgLuma;

      // Directional horizontal & vertical light bias in [-1..1]
      const horizBias = THREE.MathUtils.clamp((rAvg - lAvg) / Math.max(0.14, avgLuma), -1, 1);
      const vertBias = THREE.MathUtils.clamp((tAvg - bAvg) / Math.max(0.14, avgLuma), -0.6, 1);

      // Estimate gentle, natural white-balance tint (clamped so strong clothing colors never turn hair neon)
      const maxC = Math.max(0.05, avgR, avgG, avgB);
      const normR = THREE.MathUtils.lerp(1.0, avgR / maxC, 0.42);
      const normG = THREE.MathUtils.lerp(1.0, avgG / maxC, 0.42);
      const normB = THREE.MathUtils.lerp(1.0, avgB / maxC, 0.42);

      this.targetAmbient.setRGB(
        THREE.MathUtils.clamp(normR * 0.98, 0.72, 1.0),
        THREE.MathUtils.clamp(normG * 0.98, 0.74, 1.0),
        THREE.MathUtils.clamp(normB * 1.02, 0.72, 1.0)
      );
      this.targetKey.setRGB(
        THREE.MathUtils.clamp(normR * 1.04, 0.78, 1.0),
        THREE.MathUtils.clamp(normG * 1.0, 0.76, 1.0),
        THREE.MathUtils.clamp(normB * 0.96, 0.70, 1.0)
      );
      this.targetGround.setRGB(
        THREE.MathUtils.clamp(avgR * 0.55 + 0.14, 0.14, 0.45),
        THREE.MathUtils.clamp(avgG * 0.50 + 0.12, 0.12, 0.40),
        THREE.MathUtils.clamp(avgB * 0.48 + 0.10, 0.10, 0.38)
      );

      // Contrast ratio drives key-vs-ambient fill balance (soft overcast vs. crisp directional key)
      const hiAvg = brightCount > 12 ? brightSum / brightCount : Math.min(1, avgLuma * 1.35);
      const loAvg = darkCount > 12 ? darkSum / darkCount : avgLuma * 0.45;
      const contrast = THREE.MathUtils.clamp((hiAvg - loAvg) * 1.25, 0.25, 1.0);

      // Adapt scene exposure gently so 3D hair matches dim indoor & bright daylight rooms naturally
      this.targetExposure = THREE.MathUtils.clamp(0.76 + avgLuma * 0.62, 0.74, 1.24);
      this.targetHemiIntensity = THREE.MathUtils.clamp(0.68 + avgLuma * 0.65, 0.64, 1.28);
      this.targetKeyIntensity = THREE.MathUtils.clamp(0.88 + contrast * 0.85, 0.85, 1.72);
      this.targetRimIntensity = THREE.MathUtils.clamp(0.28 + rimAvg * 0.72, 0.26, 0.98);

      // Position key light on the actually illuminated side of the user's face
      this.targetKeyPos.set(
        THREE.MathUtils.clamp(horizBias * 2.6, -2.5, 2.5),
        THREE.MathUtils.clamp(1.75 + vertBias * 1.3, 0.9, 3.0),
        2.55
      );

      this.current.hasSample = true;
    } catch {
      // Ignore cross-origin tainted image read errors and retain graceful default studio lighting
    }
  }

  public dispose(): void {
    this.ctx = null;
    this.canvas = null;
  }
}
