import * as THREE from 'three';
import type { HairMaterialPreset, HairStyle3DId } from './hairStyles';
import {
  LOW_FADE_REGIONS,
  type LowFadeRegionConfig,
  type LowFadeRegionId,
} from './HairFitCalibration';

export type HairMaterialZone =
  | 'card'
  | 'cardFeather'
  | 'cardSoft'
  | 'clump'
  | 'fade'
  | 'shadow'
  | 'authoredCardCore'
  | 'authoredCardFeather'
  | 'authoredCardSoft'
  | 'authoredVolume';

export type AuthoredHairRole = 'shadow' | 'scalp' | 'cardsCore' | 'cardsSoft' | 'volume';

export interface HairMaterialApplyOptions {
  /** Routes binding through the dedicated artist-authored PBR hair pipeline (never used by procedural proxies) */
  isAuthoredAsset?: boolean;
  /** Mobile-safe max texture anisotropy cap (1..4) from active WebGLRenderer */
  maxAnisotropy?: number;
}

interface AuthoredMaterialSnapshot {
  originalColorHex: number;
  originalOpacity: number;
  originalRoughness: number;
  originalAlphaTest: number;
  originalTransparent: boolean;
  originalSide: THREE.Side;
  originalEnvMapIntensity: number;
  hasBaseColorMap: boolean;
  hasRoughnessMap: boolean;
  hasNormalMap: boolean;
  hasAoMap: boolean;
  preserveAlbedo: boolean;
}

interface AuthoredHairTint {
  id: string;
  /** Calibrated multiplier for mid-light neutral melanin albedo maps (prevents double-darkening) */
  texturedTintHex: number;
  /** Fallback diffuse hex when an authored material has no BaseColor texture */
  untexturedHex: number;
  sheenHex: number;
  specularHex: number;
}

const AUTHORED_HAIR_TINTS: Record<string, AuthoredHairTint> = {
  natural: {
    id: 'natural',
    texturedTintHex: 0x52463e,
    untexturedHex: 0x201a16,
    sheenHex: 0x5c4e43,
    specularHex: 0x857568,
  },
  espresso: {
    id: 'espresso',
    texturedTintHex: 0x6f513d,
    untexturedHex: 0x2e1f16,
    sheenHex: 0x785640,
    specularHex: 0x9c7b63,
  },
  ash: {
    id: 'ash',
    texturedTintHex: 0x7c746c,
    untexturedHex: 0x3a3530,
    sheenHex: 0x857c73,
    specularHex: 0xa69d94,
  },
  chestnut: {
    id: 'chestnut',
    texturedTintHex: 0x9c6744,
    untexturedHex: 0x52311d,
    sheenHex: 0xa06b49,
    specularHex: 0xbd8c68,
  },
  silver: {
    id: 'silver',
    texturedTintHex: 0xc8cdd4,
    untexturedHex: 0x7d8187,
    sheenHex: 0xd2d7de,
    specularHex: 0xe3e8ee,
  },
};

function resolveAuthoredHairTint(colorId: string): AuthoredHairTint {
  if (colorId === 'natural-black') return AUTHORED_HAIR_TINTS.natural;
  if (colorId === 'salt-pepper') return AUTHORED_HAIR_TINTS.silver;
  return AUTHORED_HAIR_TINTS[colorId] ?? AUTHORED_HAIR_TINTS.natural;
}

const AUTHORED_SRGB_TEX_KEYS = ['map', 'emissiveMap', 'sheenColorMap', 'specularColorMap'] as const;
const AUTHORED_LINEAR_TEX_KEYS = [
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'aoMap',
  'alphaMap',
  'bumpMap',
  'displacementMap',
  'sheenRoughnessMap',
  'specularIntensityMap',
  'anisotropyMap',
] as const;

function hasAnyAuthoredPbrTexture(material: THREE.Material | undefined | null): boolean {
  if (!material || material.name.startsWith('PRONTO_Hair_')) return false;
  const rec = material as unknown as Record<string, unknown>;
  for (let i = 0; i < AUTHORED_SRGB_TEX_KEYS.length; i++) {
    if (rec[AUTHORED_SRGB_TEX_KEYS[i]] instanceof THREE.Texture) return true;
  }
  for (let i = 0; i < AUTHORED_LINEAR_TEX_KEYS.length; i++) {
    if (rec[AUTHORED_LINEAR_TEX_KEYS[i]] instanceof THREE.Texture) return true;
  }
  return false;
}

function captureAuthoredMaterialSnapshot(
  mat: THREE.MeshStandardMaterial
): AuthoredMaterialSnapshot {
  const existing = mat.userData.__prontoAuthoredSnapshot as AuthoredMaterialSnapshot | undefined;
  if (existing) {
    return existing;
  }

  const snapshot: AuthoredMaterialSnapshot = {
    originalColorHex: mat.color.getHex(),
    originalOpacity: Number.isFinite(mat.opacity) ? mat.opacity : 1.0,
    originalRoughness: Number.isFinite(mat.roughness) ? mat.roughness : 0.72,
    originalAlphaTest: Number.isFinite(mat.alphaTest) ? mat.alphaTest : 0.0,
    originalTransparent: Boolean(mat.transparent),
    originalSide: mat.side,
    originalEnvMapIntensity: Number.isFinite(mat.envMapIntensity) ? mat.envMapIntensity : 0.65,
    hasBaseColorMap: Boolean(mat.map),
    hasRoughnessMap: Boolean(mat.roughnessMap),
    hasNormalMap: Boolean(mat.normalMap),
    hasAoMap: Boolean(mat.aoMap),
    preserveAlbedo: Boolean(mat.userData?.prontoPreserveAlbedo),
  };

  mat.userData.__prontoAuthoredSnapshot = snapshot;
  return snapshot;
}

function configureAuthoredMaterialTextures(
  mat: THREE.MeshStandardMaterial,
  maxAnisotropy: number
): void {
  const safeAniso = Math.max(1, Math.min(4, Math.round(maxAnisotropy)));
  const rec = mat as unknown as Record<string, unknown>;

  for (let i = 0; i < AUTHORED_SRGB_TEX_KEYS.length; i++) {
    const tex = rec[AUTHORED_SRGB_TEX_KEYS[i]];
    if (tex instanceof THREE.Texture) {
      if (tex.colorSpace !== THREE.SRGBColorSpace) {
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.needsUpdate = true;
      }
      if (tex.anisotropy < safeAniso) {
        tex.anisotropy = safeAniso;
        tex.needsUpdate = true;
      }
    }
  }

  for (let i = 0; i < AUTHORED_LINEAR_TEX_KEYS.length; i++) {
    const tex = rec[AUTHORED_LINEAR_TEX_KEYS[i]];
    if (tex instanceof THREE.Texture) {
      if (tex.colorSpace !== THREE.NoColorSpace) {
        tex.colorSpace = THREE.NoColorSpace;
        tex.needsUpdate = true;
      }
      if (tex.anisotropy < safeAniso) {
        tex.anisotropy = safeAniso;
        tex.needsUpdate = true;
      }
    }
  }
}

function resolveAuthoredHairRole(
  node: THREE.Mesh,
  mat: THREE.MeshStandardMaterial,
  snapshot: AuthoredMaterialSnapshot
): AuthoredHairRole {
  const explicitRole =
    (node.userData?.prontoHairRole as string | undefined) ??
    (mat.userData?.prontoHairRole as string | undefined);
  if (
    explicitRole === 'shadow' ||
    explicitRole === 'scalp' ||
    explicitRole === 'cardsCore' ||
    explicitRole === 'cardsSoft' ||
    explicitRole === 'volume'
  ) {
    return explicitRole;
  }

  const lower = `${node.name} ${mat.name}`.toLowerCase();

  if (lower.includes('contactshadow') || lower.includes('shadowskirt')) {
    return 'shadow';
  }

  if (
    lower.includes('scalpfade') ||
    lower.includes('scalp_fade') ||
    lower.includes('scalpunderlay') ||
    lower.includes('underlay') ||
    (lower.includes('scalp') && !lower.includes('card') && !lower.includes('wisp'))
  ) {
    return 'scalp';
  }

  if (lower.includes('wisp') || lower.includes('flyaway') || lower.includes('cardssoft') || lower.includes('cards_soft')) {
    return 'cardsSoft';
  }

  const looksLikeCard =
    lower.includes('card') ||
    lower.includes('strand') ||
    lower.includes('hairline') ||
    lower.includes('sideburn') ||
    lower.includes('lf_cards') ||
    snapshot.originalAlphaTest > 0 ||
    Boolean(mat.alphaMap);

  if (looksLikeCard) {
    if (snapshot.originalTransparent && snapshot.originalAlphaTest <= 0) {
      return 'cardsSoft';
    }
    return 'cardsCore';
  }

  if (snapshot.originalTransparent) {
    return 'scalp';
  }

  return 'volume';
}

function resolveLowFadeRegion(meshName: string): LowFadeRegionConfig | null {
  const lower = meshName.toLowerCase();
  if (lower.includes('leftside') || lower.includes('left_side')) {
    return LOW_FADE_REGIONS['left-side'];
  }
  if (lower.includes('rightside') || lower.includes('right_side')) {
    return LOW_FADE_REGIONS['right-side'];
  }
  if (lower.includes('fronthairline') || lower.includes('front_hairline')) {
    return LOW_FADE_REGIONS['front-hairline'];
  }
  if (lower.includes('sideburn')) {
    return LOW_FADE_REGIONS.sideburns;
  }
  if (lower.includes('crown')) {
    return LOW_FADE_REGIONS.crown;
  }
  if (lower.includes('back') || lower.includes('nape') || lower.includes('occiput')) {
    return LOW_FADE_REGIONS.back;
  }
  return null;
}

function hash2D(ix: number, iy: number): number {
  const n = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

export interface HairShadePalette {
  id: string;
  baseHex: number;
  fadeHex: number;
  sheenHex: number;
  specularHex: number;
}

/**
 * Physically calibrated dark/natural melanin hair shade palettes matching PRONTO's HAIR_COLORS IDs.
 * Tuned for realistic multi-tonal dark hair without washed-out grey or plastic highlights.
 */
const HAIR_SHADE_PALETTES: Record<string, HairShadePalette> = {
  natural: {
    id: 'natural',
    baseHex: 0x201a16,
    fadeHex: 0x211b17,
    sheenHex: 0x52453b,
    specularHex: 0x7d6e62,
  },
  espresso: {
    id: 'espresso',
    baseHex: 0x2e1f16,
    fadeHex: 0x302117,
    sheenHex: 0x6b4d39,
    specularHex: 0x94755e,
  },
  ash: {
    id: 'ash',
    baseHex: 0x3a3530,
    fadeHex: 0x3c3732,
    sheenHex: 0x766d64,
    specularHex: 0x9e958c,
  },
  chestnut: {
    id: 'chestnut',
    baseHex: 0x52311d,
    fadeHex: 0x54331f,
    sheenHex: 0x8f5d3d,
    specularHex: 0xb28260,
  },
  silver: {
    id: 'silver',
    baseHex: 0x7d8187,
    fadeHex: 0x80848a,
    sheenHex: 0xc6ccd3,
    specularHex: 0xdce2e8,
  },
};

export function resolveHairShadePalette(colorId: string): HairShadePalette {
  return HAIR_SHADE_PALETTES[colorId] ?? HAIR_SHADE_PALETTES.natural;
}

interface SharedHairTextureAtlas {
  cardAlbedoTex: THREE.DataTexture;
  cardAlphaTex: THREE.DataTexture;
  fadeCardAlphaTex: THREE.DataTexture;
  cardNormalTex: THREE.DataTexture;
  cardRoughnessTex: THREE.DataTexture;
  volumeNormalTex: THREE.DataTexture;
  volumeRoughnessTex: THREE.DataTexture;
  fadeAlphaTex: THREE.DataTexture;
  shadowAlphaTex: THREE.DataTexture;
}

/**
 * Generates one shared procedural 1024x1024 multi-scale hair-card texture set:
 * - `cardAlphaTex`: mipmap-resilient 8-clump tapered lock silhouette (36 fine micro-filaments
 *   grouped into 8 clearly separated directional sub-locks with real negative-space valleys and
 *   staggered needle-sharp tips so cards NEVER blur into rectangular shingles at any distance).
 * - `fadeCardAlphaTex`: ultra-feathered pointed micro-tuft alpha map with zero-corner spindle
 *   envelope specifically for tapered barbershop fade zones (`cardSoft`).
 * - `cardAlbedoTex`, `cardNormalTex`, `cardRoughnessTex`, `volumeNormalTex`, `volumeRoughnessTex`,
 *   `fadeAlphaTex` (isotropic barbershop clipper stubble), and `shadowAlphaTex`.
 */
function createSharedHairTextureAtlas(): SharedHairTextureAtlas {
  const size = 1024;
  const albedoData = new Uint8Array(size * size * 4);
  const alphaData = new Uint8Array(size * size * 4);
  const fadeCardAlphaData = new Uint8Array(size * size * 4);
  const normalData = new Uint8Array(size * size * 4);
  const roughData = new Uint8Array(size * size * 4);

  interface CardStrand {
    uCenter: number;
    width: number;
    rootStart: number;
    tipEnd: number;
    waveAmp: number;
    waveFreq: number;
    wavePhase: number;
    tone: number;
    warmth: number;
    opacity: number;
    clumpIndex: number;
  }

  // Group 36 micro-filaments into 8 distinct directional sub-locks with genuine transparent valleys
  // between sub-locks so strand definition survives GPU mipmapping cleanly!
  const filaments: CardStrand[] = [];
  const subLockCount = 8;
  const fibersPerLock = 4;
  let idxSeed = 0;

  for (let lock = 0; lock < subLockCount; lock++) {
    const lockNorm = (lock + 0.5) / subLockCount; // 0.0625 .. 0.9375
    const lockU = 0.10 + lockNorm * 0.80;
    const lockEdge = Math.abs(lockNorm - 0.5) * 2; // 0 center .. 1 outer

    const lh1 = Math.sin(lock * 23.17 + 1.7) * 43758.5453;
    const lh2 = Math.sin(lock * 67.41 + 9.2) * 19341.231;
    const lh3 = Math.sin(lock * 41.89 + 5.1) * 24634.6345;
    const lr1 = lh1 - Math.floor(lh1);
    const lr2 = lh2 - Math.floor(lh2);
    const lr3 = lh3 - Math.floor(lh3);

    // Strongly staggered lock tip lengths (0.58 .. 0.98) create natural jagged haircut tips!
    const lockTipBase = THREE.MathUtils.clamp(
      0.98 - Math.pow(lockEdge, 1.35) * 0.28 - lr1 * 0.24,
      0.52,
      0.98
    );
    const lockRootBase = THREE.MathUtils.clamp(
      0.02 + Math.pow(lockEdge, 1.35) * 0.22 + lr2 * 0.12,
      0.02,
      0.36
    );
    const lockWavePhase = lr3 * Math.PI * 2;

    for (let f = 0; f < fibersPerLock; f++) {
      idxSeed++;
      const h1 = Math.sin(idxSeed * 12.9898 + 4.1414) * 43758.5453;
      const h2 = Math.sin(idxSeed * 78.233 + 1.919) * 19341.231;
      const h3 = Math.sin(idxSeed * 39.346 + 11.135) * 24634.6345;
      const h4 = Math.sin(idxSeed * 93.989 + 6.733) * 15731.743;
      const h5 = Math.sin(idxSeed * 51.123 + 2.341) * 31415.926;
      const r1 = h1 - Math.floor(h1);
      const r2 = h2 - Math.floor(h2);
      const r3 = h3 - Math.floor(h3);
      const r4 = h4 - Math.floor(h4);
      const r5 = h5 - Math.floor(h5);

      const fiberOffset = ((f / (fibersPerLock - 1)) - 0.5) * 0.044 + (r1 - 0.5) * 0.010;
      const baseU = THREE.MathUtils.clamp(lockU + fiberOffset, 0.06, 0.94);
      const rootStart = THREE.MathUtils.clamp(lockRootBase + r2 * 0.08, 0.02, 0.42);
      const tipEnd = THREE.MathUtils.clamp(lockTipBase - r3 * 0.12, rootStart + 0.28, 0.99);
      const width = 0.0085 + r4 * 0.0065 * (1 - lockEdge * 0.25);

      filaments.push({
        uCenter: baseU,
        width,
        rootStart,
        tipEnd,
        waveAmp: 0.005 + r5 * 0.007,
        waveFreq: 3.0 + lr2 * 2.2,
        wavePhase: lockWavePhase + (r1 - 0.5) * 0.45,
        tone: 0.80 + r2 * 0.20,
        warmth: r4 - 0.5,
        opacity: 0.72 + (1 - lockEdge * 0.42) * 0.28,
        clumpIndex: lock,
      });
    }
  }

  const totalFilaments = filaments.length;

  for (let y = 0; y < size; y++) {
    const v = y / (size - 1); // 0 = feathered root, 1 = jagged wispy needle tips
    const rootPinchFactor = Math.pow(1 - v, 2.0) * 0.26;
    const tipPinchFactor = Math.pow(v, 1.5) * 0.34;

    // Smooth vertical spindle envelope ensuring v=0 and v=1 are strictly 0.0 alpha (ZERO flat top/bottom edges!)
    const vRootEnv = THREE.MathUtils.smoothstep(v, 0.0, 0.18);
    const vTipEnv = 1 - THREE.MathUtils.smoothstep(v, 0.80, 1.0);
    const vSoftSpindle = Math.pow(Math.sin(Math.PI * v), 0.85);

    for (let x = 0; x < size; x++) {
      const u = x / (size - 1);
      // Smooth horizontal spindle envelope ensuring u=0 and u=1 are strictly 0.0 alpha (ZERO sharp quad edges!)
      const uEdgeEnv = Math.pow(Math.sin(Math.PI * u), 0.65);
      const uSoftSpindle = Math.pow(Math.sin(Math.PI * u), 1.05);

      let maxAlpha = 0;
      let accumAlpha = 0;
      let bestLum = 0.86;
      let bestWarmth = 0;
      let bestNx = 0;
      let bestCyl = 0;

      for (let f = 0; f < totalFilaments; f++) {
        const st = filaments[f];
        if (v < st.rootStart || v > st.tipEnd) continue;

        const rootT = THREE.MathUtils.clamp((v - st.rootStart) / 0.24, 0, 1);
        const rootFade = rootT * rootT * (3 - 2 * rootT);
        const tipT = THREE.MathUtils.clamp((st.tipEnd - v) / 0.34, 0, 1);
        const tipFade = tipT * tipT * (3 - 2 * tipT);

        const wave = Math.sin(v * st.waveFreq + st.wavePhase) * st.waveAmp;
        const centerU =
          st.uCenter + (0.5 - st.uCenter) * (rootPinchFactor + tipPinchFactor) + wave;

        // Taper each filament to a needle point at both ends
        const localW = st.width * (0.22 + 0.78 * Math.min(rootFade, tipFade));
        const du = (u - centerU) / localW;
        if (Math.abs(du) >= 1.0) continue;

        const cyl = Math.sqrt(Math.max(0, 1 - du * du));
        const strandA = Math.pow(cyl, 0.82) * rootFade * tipFade * st.opacity;

        accumAlpha = Math.min(1, accumAlpha + strandA * (1 - accumAlpha * 0.60));
        if (strandA > maxAlpha) {
          maxAlpha = strandA;
          bestLum = THREE.MathUtils.clamp(st.tone * (0.80 + cyl * 0.20) * (0.86 + v * 0.14), 0.72, 1.0);
          bestWarmth = st.warmth;
          bestNx = du * 0.44;
          bestCyl = cyl;
        }
      }

      const microGrain = Math.sin(u * 220 * Math.PI * 2 + v * 4.0) * 0.04;
      const alpha = THREE.MathUtils.clamp(accumAlpha * uEdgeEnv * vRootEnv * vTipEnv, 0, 1);
      // Soft feathered fade-tuft alpha: preserves crisp fine hair fibers in the center
      // while melting seamlessly to 0.0 around the entire perimeter so cards NEVER read as rectangles!
      const fadeCardAlpha = THREE.MathUtils.clamp(
        accumAlpha * uSoftSpindle * vSoftSpindle * 1.15,
        0,
        0.92
      );

      const baseLum = THREE.MathUtils.clamp(bestLum + microGrain, 0.68, 1.0);
      const rLum = THREE.MathUtils.clamp(baseLum * (1.02 + bestWarmth * 0.06), 0.64, 1.0);
      const gLum = THREE.MathUtils.clamp(baseLum * (0.99 + bestWarmth * 0.02), 0.62, 1.0);
      const bLum = THREE.MathUtils.clamp(baseLum * (0.95 - bestWarmth * 0.05), 0.60, 1.0);

      const nx = bestNx;
      const ny = 0.04;
      const nz = Math.sqrt(Math.max(0.25, 1 - nx * nx - ny * ny));
      const roughVal = THREE.MathUtils.clamp(0.62 + (1 - bestCyl) * 0.28 + (1 - v) * 0.05, 0.56, 0.96);

      const idx = (y * size + x) * 4;
      albedoData[idx] = Math.round(rLum * 255);
      albedoData[idx + 1] = Math.round(gLum * 255);
      albedoData[idx + 2] = Math.round(bLum * 255);
      albedoData[idx + 3] = 255;

      const aByte = Math.round(alpha * 255);
      alphaData[idx] = aByte;
      alphaData[idx + 1] = aByte;
      alphaData[idx + 2] = aByte;
      alphaData[idx + 3] = 255;

      const fcByte = Math.round(fadeCardAlpha * 255);
      fadeCardAlphaData[idx] = fcByte;
      fadeCardAlphaData[idx + 1] = fcByte;
      fadeCardAlphaData[idx + 2] = fcByte;
      fadeCardAlphaData[idx + 3] = 255;

      normalData[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      normalData[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      normalData[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      normalData[idx + 3] = 255;

      const rByte = Math.round(roughVal * 255);
      roughData[idx] = rByte;
      roughData[idx + 1] = rByte;
      roughData[idx + 2] = rByte;
      roughData[idx + 3] = 255;
    }
  }

  const makeCardTex = (data: Uint8Array, isSrgb: boolean): THREE.DataTexture => {
    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    tex.colorSpace = isSrgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = 4;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
    return tex;
  };

  // Tileable 256x256 strand normal, roughness, skin-fade alpha, and forehead contact-shadow alpha maps
  const volSize = 256;
  const volNormalData = new Uint8Array(volSize * volSize * 4);
  const volRoughData = new Uint8Array(volSize * volSize * 4);
  const fadeAlphaData = new Uint8Array(volSize * volSize * 4);
  const shadowAlphaData = new Uint8Array(volSize * volSize * 4);

  for (let y = 0; y < volSize; y++) {
    const v = y / (volSize - 1); // 0 = dense root / inner hairline, 1 = bare skin zero boundary
    for (let x = 0; x < volSize; x++) {
      const u = x / volSize;
      const wave = Math.sin(v * Math.PI * 4) * 0.04;
      const fiberA = Math.sin((u + wave) * Math.PI * 2 * 32);
      const fiberB = Math.sin((u - wave * 0.5) * Math.PI * 2 * 68);
      const nx = THREE.MathUtils.clamp(fiberA * 0.54 + fiberB * 0.24, -0.82, 0.82);
      const ny = Math.cos(v * Math.PI * 4) * 0.12;
      const nz = Math.sqrt(Math.max(0.08, 1 - nx * nx - ny * ny));
      const rough = THREE.MathUtils.clamp(0.58 + (0.5 - fiberA * 0.5) * 0.30, 0.44, 0.94);

      const idx = (y * volSize + x) * 4;
      volNormalData[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      volNormalData[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      volNormalData[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      volNormalData[idx + 3] = 255;

      const rByte = Math.round(rough * 255);
      volRoughData[idx] = rByte;
      volRoughData[idx + 1] = rByte;
      volRoughData[idx + 2] = rByte;
      volRoughData[idx + 3] = 255;

      // Ultra-clean isotropic 2D barbershop clipper-stubble skin fade (ZERO vertical striping!)
      const cellU = Math.floor(u * 144);
      const cellV = Math.floor(v * 144);
      const fracU = u * 144 - cellU - 0.5;
      const fracV = v * 144 - cellV - 0.5;
      const dotRand = hash2D(cellU, cellV);
      const dotShiftU = (hash2D(cellU + 17, cellV + 31) - 0.5) * 0.44;
      const dotShiftV = (hash2D(cellU + 53, cellV + 11) - 0.5) * 0.44;
      const du = (fracU - dotShiftU) * 1.22;
      const dv = (fracV - dotShiftV) * 1.12;
      const stubbleDot = Math.exp(-(du * du + dv * dv) * 6.2) * (0.58 + dotRand * 0.42);

      const fineRand = hash2D(Math.floor(u * 240), Math.floor(v * 240));
      const fineStubble = 0.78 + fineRand * 0.22;

      const fadeT = THREE.MathUtils.clamp((v - 0.14) / 0.84, 0, 1);
      const smoothFalloff = Math.pow(1 - fadeT * fadeT * (3 - 2 * fadeT), 1.25);
      const stubbleBlend = THREE.MathUtils.lerp(
        0.95 + stubbleDot * 0.05,
        (0.56 + stubbleDot * 0.44) * fineStubble,
        Math.pow(fadeT, 0.65)
      );
      const edgeZero = v > 0.90 ? Math.max(0, (1 - v) / 0.10) : 1;
      const fadeA = THREE.MathUtils.clamp(smoothFalloff * stubbleBlend * edgeZero * 0.94, 0, 0.94);
      const faByte = Math.round(fadeA * 255);
      fadeAlphaData[idx] = faByte;
      fadeAlphaData[idx + 1] = faByte;
      fadeAlphaData[idx + 2] = faByte;
      fadeAlphaData[idx + 3] = 255;

      // Silky-smooth forehead & temple ambient-occlusion shadow (feathered smoothly at BOTH top & bottom edges)
      const shadowTopFade = THREE.MathUtils.smoothstep(v, 0.0, 0.28);
      const shadowBotFade = Math.pow(1 - THREE.MathUtils.smoothstep(v, 0.28, 0.98), 1.65);
      const shadowA = THREE.MathUtils.clamp(shadowTopFade * shadowBotFade, 0, 1);
      const saByte = Math.round(shadowA * 255);
      shadowAlphaData[idx] = saByte;
      shadowAlphaData[idx + 1] = saByte;
      shadowAlphaData[idx + 2] = saByte;
      shadowAlphaData[idx + 3] = 255;
    }
  }

  const makeVolTex = (data: Uint8Array): THREE.DataTexture => {
    const tex = new THREE.DataTexture(data, volSize, volSize, THREE.RGBAFormat);
    tex.colorSpace = THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(3, 2);
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
    return tex;
  };

  const makeEdgeClampTex = (data: Uint8Array): THREE.DataTexture => {
    const tex = new THREE.DataTexture(data, volSize, volSize, THREE.RGBAFormat);
    tex.colorSpace = THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
    return tex;
  };

  return {
    cardAlbedoTex: makeCardTex(albedoData, true),
    cardAlphaTex: makeCardTex(alphaData, false),
    fadeCardAlphaTex: makeCardTex(fadeCardAlphaData, false),
    cardNormalTex: makeCardTex(normalData, false),
    cardRoughnessTex: makeCardTex(roughData, false),
    volumeNormalTex: makeVolTex(volNormalData),
    volumeRoughnessTex: makeVolTex(volRoughData),
    fadeAlphaTex: makeEdgeClampTex(fadeAlphaData),
    shadowAlphaTex: makeEdgeClampTex(shadowAlphaData),
  };
}

/**
 * Injects a lightweight Marschner / Kajiya-Kay dual-lobe hair specular & grazing backlight
 * scatter term into Three.js MeshPhysicalMaterial so hair strands exhibit authentic shifted
 * cuticle sheen and warm melanin scatter instead of flat CG clay or glossy plastic.
 */
function applyHairCuticleShaderEnhancement(
  material: THREE.MeshPhysicalMaterial,
  sheenHex: number,
  specBoost: number
): void {
  const sheenColor = new THREE.Color(sheenHex);
  material.customProgramCacheKey = () => `pronto-hair-cuticle-v3:${specBoost.toFixed(2)}`;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uHairCuticleTint = { value: sheenColor };
    shader.uniforms.uHairSpecBoost = { value: specBoost };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vHairStrandUv;`
      )
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
        vHairStrandUv = uv;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uHairCuticleTint;
        uniform float uHairSpecBoost;
        varying vec2 vHairStrandUv;`
      )
      .replace(
        '#include <dithering_fragment>',
        `
        // Physical root-to-tip self-occlusion + restrained Marschner-inspired anisotropic strand sheen
        float hRootAo = mix(0.76, 1.04, smoothstep(0.0, 0.44, vHairStrandUv.y));
        gl_FragColor.rgb *= hRootAo;

        vec3 hViewDir = normalize(vViewPosition);
        vec3 hNormal = normalize(normal);
        float hNdotV = clamp(abs(dot(hNormal, hViewDir)), 0.0, 1.0);
        float hFiberBreakup = 0.72 + 0.28 * sin(vHairStrandUv.x * 94.0 + vHairStrandUv.y * 6.0);
        float hTipSheenMask = smoothstep(0.14, 0.78, vHairStrandUv.y);
        float hRim = pow(1.0 - hNdotV, 3.6) * (0.068 * uHairSpecBoost) * hTipSheenMask;
        float hBand = exp(-pow((hNdotV - 0.56) / 0.22, 2.0)) * (0.044 * uHairSpecBoost) * hFiberBreakup;
        vec3 hAdd = min(uHairCuticleTint * (hBand + hRim), vec3(0.098));
        gl_FragColor.rgb += hAdd * gl_FragColor.a;
        #include <dithering_fragment>`
      );
  };
}

/**
 * Pooled photorealistic PBR hair material factory supporting:
 * - Two-pass anti-aliased hair cards (`card` Z-writing core + `cardFeather` soft wispy tip blend)
 * - Sculpted fluted volume locks (`clump`) with Marschner-inspired cuticle specular sheen
 * - Feathered follicle-grain scalp fade underlays (`fade`)
 * - Warm ambient-occlusion forehead/temple contact shadows (`shadow`)
 */
export class HairMaterialFactory {
  private readonly materialPool = new Map<string, THREE.MeshPhysicalMaterial>();
  private readonly disposedPlaceholders = new WeakSet<THREE.Material>();
  private shadowMaterial: THREE.MeshBasicMaterial | null = null;
  private atlas: SharedHairTextureAtlas | null = null;
  private disposed = false;

  private getAtlas(): SharedHairTextureAtlas {
    if (!this.atlas) {
      this.atlas = createSharedHairTextureAtlas();
    }
    return this.atlas;
  }

  public getContactShadowMaterial(): THREE.MeshBasicMaterial {
    if (this.shadowMaterial) {
      return this.shadowMaterial;
    }
    const atlas = this.getAtlas();
    const mat = new THREE.MeshBasicMaterial({
      name: 'PRONTO_Hair_ContactShadow',
      // Warm skin-ambient shadow tint (matches real melanin/skin shadow under hairline, never grey/black!)
      color: 0x1d110a,
      alphaMap: atlas.shadowAlphaTex,
      transparent: true,
      opacity: 0.11,
      depthTest: true,
      depthWrite: false,
      side: THREE.FrontSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    mat.userData.hairZone = 'shadow';
    mat.userData.baseOpacity = 0.11;
    this.shadowMaterial = mat;
    return mat;
  }

  public getMaterial(
    styleId: HairStyle3DId,
    preset: HairMaterialPreset,
    colorId: string,
    zone: 'card' | 'cardFeather' | 'cardSoft' | 'clump' | 'fade',
    useVertexColors = true,
    regionConfig?: LowFadeRegionConfig | null
  ): THREE.MeshPhysicalMaterial {
    const palette = resolveHairShadePalette(colorId);
    const regionKey: LowFadeRegionId | 'default' = regionConfig ? regionConfig.id : 'default';
    const key = `${styleId}:${regionKey}:${palette.id}:${zone}:${useVertexColors ? 'vc' : 'novc'}`;
    const existing = this.materialPool.get(key);
    if (existing) {
      return existing;
    }

    const atlas = this.getAtlas();
    const isCardCore = zone === 'card';
    const isCardFeather = zone === 'cardFeather';
    const isCardSoft = zone === 'cardSoft';
    const isCardAny = isCardCore || isCardFeather || isCardSoft;
    const isFade = zone === 'fade';
    const isTransparentPass = isFade || isCardFeather || isCardSoft;

    const effectiveRoughness = isFade
      ? preset.fadeZoneRoughness
      : (regionConfig?.material.roughness ?? preset.roughness);
    const effectiveSheen = isFade
      ? preset.sheen * 0.25
      : (regionConfig?.material.sheen ?? preset.sheen);
    const effectiveSpec = isFade
      ? preset.specularIntensity * 0.30
      : (regionConfig?.material.specularIntensity ?? preset.specularIntensity);
    const effectiveEnv = isFade
      ? Math.min(0.28, preset.envMapIntensity * 0.45)
      : (regionConfig?.material.envMapIntensity ?? Math.min(0.48, preset.envMapIntensity * 0.78));
    const effectiveOpacity = isFade
      ? 0.94
      : isCardFeather
        ? (regionConfig?.material.featherOpacity ?? 0.84)
        : isCardSoft
          ? (regionConfig?.material.opacity ?? 0.96)
          : (regionConfig?.material.opacity ?? 1.0);

    // Keep clearcoat strictly restrained (max 0.04) so hair NEVER reads as glossy plastic
    const safeClearcoat = isFade ? 0 : Math.min(0.04, preset.clearcoat);

    const material = new THREE.MeshPhysicalMaterial({
      name: `PRONTO_Hair_${key}`,
      color: isFade ? palette.fadeHex : palette.baseHex,
      vertexColors: useVertexColors,
      metalness: 0.0,
      roughness: effectiveRoughness,
      map: isCardAny ? atlas.cardAlbedoTex : null,
      alphaMap: isCardSoft
        ? atlas.fadeCardAlphaTex
        : isCardAny
          ? atlas.cardAlphaTex
          : isFade
            ? atlas.fadeAlphaTex
            : null,
      // - `card`: Z-writing inner core (alphaTest 0.30) for lush, cohesive crown depth stability
      // - `cardSoft`: pure smooth alpha-blended feathered hair tufts (ZERO square cutoff!)
      // - `cardFeather`: transparent soft wispy edge pass paired with `card`
      alphaTest: isCardCore ? 0.30 : isCardSoft ? 0.008 : isCardFeather ? 0.015 : 0.0,
      normalMap: isCardAny ? atlas.cardNormalTex : atlas.volumeNormalTex,
      normalScale: new THREE.Vector2(isCardAny ? 0.58 : isFade ? 0.22 : 0.52, isCardAny ? 0.32 : 0.22),
      roughnessMap: isCardAny ? atlas.cardRoughnessTex : atlas.volumeRoughnessTex,
      anisotropy: isFade ? 0.0 : isCardAny ? 0.30 : 0.18,
      anisotropyRotation: Math.PI * 0.5,
      specularIntensity: effectiveSpec,
      specularColor: new THREE.Color(palette.specularHex),
      sheen: Math.min(0.36, effectiveSheen),
      sheenRoughness: Math.max(0.65, preset.sheenRoughness),
      sheenColor: new THREE.Color(palette.sheenHex),
      clearcoat: safeClearcoat,
      clearcoatRoughness: Math.max(0.55, preset.clearcoatRoughness),
      envMapIntensity: effectiveEnv,
      transparent: isTransparentPass,
      opacity: effectiveOpacity,
      depthTest: true,
      depthWrite: !isTransparentPass,
      side: isCardAny ? THREE.DoubleSide : THREE.FrontSide,
      polygonOffset: isTransparentPass,
      polygonOffsetFactor: isFade ? -1 : isCardSoft ? -0.6 : isCardFeather ? -0.5 : 0,
      polygonOffsetUnits: isFade ? -1 : isCardSoft ? -0.6 : isCardFeather ? -0.5 : 0,
    });

    if (!isFade && !isCardFeather) {
      const specBoost = isCardCore || isCardSoft ? 0.45 + effectiveSpec * 0.7 : 0.40;
      applyHairCuticleShaderEnhancement(material, palette.sheenHex, specBoost);
    }

    material.userData.hairZone = zone;
    material.userData.hairRegion = regionKey;
    material.userData.baseOpacity = effectiveOpacity;

    this.materialPool.set(key, material);
    return material;
  }

  /**
   * Binds hair materials onto a loaded 3D hair GLB.
   * Strictly isolated into two paths:
   * 1) Dedicated Authored-Hair Path (`applyAuthoredHairMaterials`) when the GLB carries
   *    artist-authored PBR textures or production asset metadata.
   * 2) Existing Procedural Proxy Path (unchanged) for Textured Crop, Slick Back, and procedural proxies.
   */
  public applyMaterialsToHairScene(
    hairScene: THREE.Object3D,
    styleId: HairStyle3DId,
    preset: HairMaterialPreset,
    colorId: string,
    options?: HairMaterialApplyOptions
  ): THREE.Material[] {
    // Collect base meshes first so adding/updating paired feather-pass overlays never mutates traversal mid-loop
    const baseMeshes: THREE.Mesh[] = [];
    const existingFeatherMeshes = new Map<THREE.Mesh, THREE.Mesh>();

    hairScene.traverse((node) => {
      if (!(node instanceof THREE.Mesh) || !node.geometry) return;
      if (node.userData.__prontoFeatherPass && node.userData.__prontoFeatherSource instanceof THREE.Mesh) {
        existingFeatherMeshes.set(node.userData.__prontoFeatherSource, node);
        return;
      }
      baseMeshes.push(node);
    });

    const detectedAuthoredMaps = baseMeshes.some((node) => {
      const mats = Array.isArray(node.material) ? node.material : [node.material];
      return mats.some((m) => hasAnyAuthoredPbrTexture(m));
    });

    if (options?.isAuthoredAsset || detectedAuthoredMaps) {
      return this.applyAuthoredHairMaterials(
        baseMeshes,
        existingFeatherMeshes,
        preset,
        colorId,
        options?.maxAnisotropy ?? 4
      );
    }

    // --- Existing Procedural Proxy Path (strictly preserved for Textured Crop / Slick Back / proxies) ---
    const boundMaterials: THREE.Material[] = [];

    for (const node of baseMeshes) {
      node.castShadow = false;
      node.receiveShadow = false;
      node.frustumCulled = true;

      const currentMat = Array.isArray(node.material) ? node.material[0] : node.material;
      const lowerName = `${node.name} ${currentMat?.name ?? ''}`.toLowerCase();
      const hasVertexColors = Boolean(node.geometry.getAttribute('color'));

      const isShadow = lowerName.includes('contactshadow') || lowerName.includes('shadowskirt');
      if (isShadow) {
        node.renderOrder = 2;
        const shadowMat = this.getContactShadowMaterial();
        this.disposeReplacedPlaceholderMaterials(node, shadowMat);
        node.material = shadowMat;
        if (!boundMaterials.includes(shadowMat)) {
          boundMaterials.push(shadowMat);
        }
        continue;
      }

      const lowFadeRegion =
        styleId === 'low-fade' ? resolveLowFadeRegion(node.name) : null;

      const isFade =
        lowerName.includes('scalpfade') ||
        lowerName.includes('scalpunderlay') ||
        lowerName.includes('underlay') ||
        (!lowFadeRegion &&
          !lowerName.includes('card') &&
          !lowerName.includes('strand') &&
          !lowerName.includes('wisp') &&
          !lowerName.includes('hairline') &&
          (lowerName.includes('fade') || lowerName.includes('scalp') || lowerName.includes('taper')));

      const isCard =
        !isFade &&
        (Boolean(lowFadeRegion) ||
          lowerName.includes('card') ||
          lowerName.includes('strand') ||
          lowerName.includes('wisp') ||
          lowerName.includes('hairline'));

      const useSoftBlendedCards =
        Boolean(lowFadeRegion) && lowFadeRegion!.id !== 'crown';

      // Strict render order after HeadModel depth occluder (renderOrder = 1):
      // 2 = forehead/temple contact shadow, 3 = feathered scalp underlay,
      // 4 = inner volume clumps, 5 = Z-writing crown core,
      // 6 = soft alpha-blended fade/hairline/sideburn cards & crown feather pass
      node.renderOrder = isFade ? 3 : useSoftBlendedCards ? 6 : isCard ? 5 : 4;

      const zone: 'card' | 'cardSoft' | 'fade' | 'clump' = useSoftBlendedCards
        ? 'cardSoft'
        : isCard
          ? 'card'
          : isFade
            ? 'fade'
            : 'clump';
      const pooledMat = this.getMaterial(
        styleId,
        preset,
        colorId,
        zone,
        hasVertexColors,
        lowFadeRegion
      );
      this.disposeReplacedPlaceholderMaterials(node, pooledMat);
      node.material = pooledMat;
      if (!boundMaterials.includes(pooledMat)) {
        boundMaterials.push(pooledMat);
      }

      // Attach or update the lightweight transparent soft-feather tip pass ONLY for Z-writing `card` meshes
      if (isCard && !useSoftBlendedCards && node.parent) {
        const featherMat = this.getMaterial(
          styleId,
          preset,
          colorId,
          'cardFeather',
          hasVertexColors,
          lowFadeRegion
        );
        let featherMesh = existingFeatherMeshes.get(node);
        if (!featherMesh) {
          featherMesh = new THREE.Mesh(node.geometry, featherMat);
          featherMesh.name = `${node.name}_SoftFeatherPass`;
          featherMesh.position.copy(node.position);
          featherMesh.rotation.copy(node.rotation);
          featherMesh.scale.copy(node.scale);
          featherMesh.castShadow = false;
          featherMesh.receiveShadow = false;
          featherMesh.frustumCulled = true;
          featherMesh.userData.__prontoFeatherPass = true;
          featherMesh.userData.__prontoFeatherSource = node;
          node.parent.add(featherMesh);
        } else {
          featherMesh.material = featherMat;
        }
        featherMesh.renderOrder = 6;
        if (!boundMaterials.includes(featherMat)) {
          boundMaterials.push(featherMat);
        }
      }
    }

    return boundMaterials;
  }

  /**
   * Dedicated rendering pipeline for professionally authored artist GLB hair assets.
   * - Preserves authored WebP/PNG PBR maps (BaseColor, Normal, Roughness/AO, Alpha).
   * - Uses non-destructive initial snapshots so repeated color/style switches never drift.
   * - Applies calibrated melanin tinting without double-darkening neutral albedo textures.
   * - Configures two-pass alpha (`cardsCore` Z-writing mask + paired `cardsFeather` soft edge pass)
   *   sharing GPU geometry and textures cleanly (zero duplicate texture allocations).
   */
  private applyAuthoredHairMaterials(
    baseMeshes: THREE.Mesh[],
    existingFeatherMeshes: Map<THREE.Mesh, THREE.Mesh>,
    preset: HairMaterialPreset,
    colorId: string,
    maxAnisotropy: number
  ): THREE.Material[] {
    const boundMaterials: THREE.Material[] = [];
    const tint = resolveAuthoredHairTint(colorId);
    const configuredMaterials = new Set<THREE.Material>();

    for (const node of baseMeshes) {
      node.castShadow = false;
      node.receiveShadow = false;
      node.frustumCulled = true;

      const rawMat = Array.isArray(node.material) ? node.material[0] : node.material;
      if (!(rawMat instanceof THREE.MeshStandardMaterial)) {
        if (rawMat) {
          node.renderOrder = 4;
          if (!boundMaterials.includes(rawMat)) {
            boundMaterials.push(rawMat);
          }
        }
        continue;
      }

      const snapshot = captureAuthoredMaterialSnapshot(rawMat);
      const role = resolveAuthoredHairRole(node, rawMat, snapshot);

      // Strict render order after HeadModel depth occluder (renderOrder = 1)
      node.renderOrder =
        role === 'shadow'
          ? 2
          : role === 'scalp'
            ? 3
            : role === 'volume'
              ? 4
              : role === 'cardsCore'
                ? 5
                : 6;

      if (!configuredMaterials.has(rawMat)) {
        configuredMaterials.add(rawMat);
        configureAuthoredMaterialTextures(rawMat, maxAnisotropy);

        rawMat.metalness = 0.0;
        rawMat.depthTest = true;

        if (role === 'shadow') {
          rawMat.color.setHex(snapshot.originalColorHex);
          rawMat.transparent = true;
          rawMat.depthWrite = false;
          rawMat.alphaTest = 0.0;
          rawMat.side = THREE.FrontSide;
          rawMat.polygonOffset = true;
          rawMat.polygonOffsetFactor = -1;
          rawMat.polygonOffsetUnits = -1;
          rawMat.envMapIntensity = 0.0;
          rawMat.userData.hairZone = 'shadow';
          rawMat.userData.baseOpacity = snapshot.originalOpacity;
        } else {
          if (snapshot.preserveAlbedo) {
            rawMat.color.setHex(snapshot.originalColorHex);
          } else if (snapshot.hasBaseColorMap) {
            rawMat.color.setHex(tint.texturedTintHex);
          } else {
            rawMat.color.setHex(tint.untexturedHex);
          }

          // Respect authored roughnessMap when present; otherwise clamp authored roughness safely
          rawMat.roughness = snapshot.hasRoughnessMap
            ? THREE.MathUtils.clamp(snapshot.originalRoughness, 0.5, 1.0)
            : THREE.MathUtils.clamp(
                snapshot.originalRoughness || preset.roughness,
                0.42,
                0.94
              );

          rawMat.envMapIntensity = THREE.MathUtils.clamp(
            Math.min(snapshot.originalEnvMapIntensity, preset.envMapIntensity),
            0.2,
            0.75
          );

          if (rawMat instanceof THREE.MeshPhysicalMaterial) {
            rawMat.clearcoat = Math.min(0.04, rawMat.clearcoat);
            if (rawMat.sheen > 0) {
              rawMat.sheenColor.setHex(tint.sheenHex);
              rawMat.sheen = Math.min(0.38, rawMat.sheen);
            }
            if (rawMat.specularIntensity > 0) {
              rawMat.specularColor.setHex(tint.specularHex);
              rawMat.specularIntensity = Math.min(0.45, rawMat.specularIntensity);
            }
          }

          if (role === 'scalp') {
            rawMat.transparent = true;
            rawMat.depthWrite = false;
            rawMat.alphaTest = 0.0;
            rawMat.side = THREE.FrontSide;
            rawMat.polygonOffset = true;
            rawMat.polygonOffsetFactor = -1;
            rawMat.polygonOffsetUnits = -1;
            rawMat.userData.hairZone = 'fade';
            rawMat.userData.baseOpacity = snapshot.originalOpacity;
          } else if (role === 'cardsCore') {
            rawMat.transparent = false;
            rawMat.depthWrite = true;
            rawMat.alphaTest =
              snapshot.originalAlphaTest > 0.05 ? snapshot.originalAlphaTest : 0.42;
            rawMat.side = THREE.DoubleSide;
            rawMat.polygonOffset = false;
            rawMat.userData.hairZone = 'authoredCardCore';
            rawMat.userData.baseOpacity = snapshot.originalOpacity;
          } else if (role === 'cardsSoft') {
            rawMat.transparent = true;
            rawMat.depthWrite = false;
            rawMat.alphaTest = 0.01;
            rawMat.side = THREE.DoubleSide;
            rawMat.polygonOffset = true;
            rawMat.polygonOffsetFactor = -0.6;
            rawMat.polygonOffsetUnits = -0.6;
            rawMat.userData.hairZone = 'authoredCardSoft';
            rawMat.userData.baseOpacity = snapshot.originalOpacity;
          } else {
            rawMat.transparent = false;
            rawMat.depthWrite = true;
            rawMat.alphaTest = snapshot.originalAlphaTest;
            rawMat.side = snapshot.originalSide;
            rawMat.userData.hairZone = 'authoredVolume';
            rawMat.userData.baseOpacity = snapshot.originalOpacity;
          }
        }

        rawMat.needsUpdate = true;
      }

      if (!boundMaterials.includes(rawMat)) {
        boundMaterials.push(rawMat);
      }

      // Attach or sync paired soft-feather pass ONLY for alpha-tested Z-writing `cardsCore` meshes
      if (role === 'cardsCore' && node.parent) {
        let featherMat = rawMat.userData.__prontoAuthoredFeatherMat as
          | THREE.MeshStandardMaterial
          | undefined;

        if (!featherMat) {
          featherMat = rawMat.clone();
          featherMat.name = `${rawMat.name || 'AuthoredHair'}__ProntoAuthoredFeather`;
          featherMat.transparent = true;
          featherMat.depthWrite = false;
          featherMat.depthTest = true;
          featherMat.alphaTest = 0.015;
          featherMat.side = THREE.DoubleSide;
          featherMat.polygonOffset = true;
          featherMat.polygonOffsetFactor = -0.5;
          featherMat.polygonOffsetUnits = -0.5;
          featherMat.userData = {
            ...featherMat.userData,
            __prontoAuthoredFeatherClone: true,
            hairZone: 'authoredCardFeather',
            baseOpacity: snapshot.originalOpacity * 0.86,
          };
          // Keep weak pointer on source material so multiple meshes sharing one authored material reuse one feather clone
          rawMat.userData.__prontoAuthoredFeatherMat = featherMat;
        } else {
          featherMat.color.copy(rawMat.color);
          featherMat.roughness = rawMat.roughness;
          featherMat.envMapIntensity = rawMat.envMapIntensity;
          if (
            featherMat instanceof THREE.MeshPhysicalMaterial &&
            rawMat instanceof THREE.MeshPhysicalMaterial
          ) {
            featherMat.sheenColor.copy(rawMat.sheenColor);
            featherMat.specularColor.copy(rawMat.specularColor);
          }
          featherMat.userData.baseOpacity = snapshot.originalOpacity * 0.86;
        }
        featherMat.needsUpdate = true;

        let featherMesh = existingFeatherMeshes.get(node);
        if (!featherMesh) {
          featherMesh = new THREE.Mesh(node.geometry, featherMat);
          featherMesh.name = `${node.name}_AuthoredFeatherPass`;
          featherMesh.position.copy(node.position);
          featherMesh.rotation.copy(node.rotation);
          featherMesh.scale.copy(node.scale);
          featherMesh.castShadow = false;
          featherMesh.receiveShadow = false;
          featherMesh.frustumCulled = true;
          featherMesh.userData.__prontoFeatherPass = true;
          featherMesh.userData.__prontoFeatherSource = node;
          node.parent.add(featherMesh);
        } else {
          featherMesh.material = featherMat;
        }
        featherMesh.renderOrder = 6;
        if (!boundMaterials.includes(featherMat)) {
          boundMaterials.push(featherMat);
        }
      }
    }

    return boundMaterials;
  }

  private disposeReplacedPlaceholderMaterials(
    node: THREE.Mesh,
    nextMaterial: THREE.Material
  ): void {
    if (!node.material || node.material === nextMaterial) return;
    const oldMats = Array.isArray(node.material) ? node.material : [node.material];
    for (const oldMat of oldMats) {
      if (
        oldMat &&
        !oldMat.name.startsWith('PRONTO_Hair_') &&
        !this.disposedPlaceholders.has(oldMat)
      ) {
        this.disposedPlaceholders.add(oldMat);
        oldMat.dispose();
      }
    }
  }

  public getCachedMaterialCount(): number {
    return this.materialPool.size + (this.shadowMaterial ? 1 : 0);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    for (const mat of this.materialPool.values()) {
      mat.map = null;
      mat.alphaMap = null;
      mat.normalMap = null;
      mat.roughnessMap = null;
      mat.dispose();
    }
    this.materialPool.clear();

    if (this.shadowMaterial) {
      this.shadowMaterial.alphaMap = null;
      this.shadowMaterial.dispose();
      this.shadowMaterial = null;
    }

    if (this.atlas) {
      this.atlas.cardAlbedoTex.dispose();
      this.atlas.cardAlphaTex.dispose();
      this.atlas.fadeCardAlphaTex.dispose();
      this.atlas.cardNormalTex.dispose();
      this.atlas.cardRoughnessTex.dispose();
      this.atlas.volumeNormalTex.dispose();
      this.atlas.volumeRoughnessTex.dispose();
      this.atlas.fadeAlphaTex.dispose();
      this.atlas.shadowAlphaTex.dispose();
      this.atlas = null;
    }
  }
}
