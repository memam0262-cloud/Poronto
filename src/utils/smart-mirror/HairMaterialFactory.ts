import * as THREE from 'three';
import type { HairMaterialPreset, HairStyle3DId } from './hairStyles';

export type HairMaterialZone = 'card' | 'clump' | 'fade';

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
    baseHex: 0x1a1512,
    fadeHex: 0x241e1a,
    sheenHex: 0x4a3f36,
    specularHex: 0x7a6c60,
  },
  espresso: {
    id: 'espresso',
    baseHex: 0x291b13,
    fadeHex: 0x35251c,
    sheenHex: 0x624634,
    specularHex: 0x94735d,
  },
  ash: {
    id: 'ash',
    baseHex: 0x342f2a,
    fadeHex: 0x423c36,
    sheenHex: 0x70675f,
    specularHex: 0x9e958c,
  },
  chestnut: {
    id: 'chestnut',
    baseHex: 0x492b19,
    fadeHex: 0x573622,
    sheenHex: 0x865638,
    specularHex: 0xb28260,
  },
  silver: {
    id: 'silver',
    baseHex: 0x787c82,
    fadeHex: 0x888c92,
    sheenHex: 0xc2c8cf,
    specularHex: 0xdce2e8,
  },
};

export function resolveHairShadePalette(colorId: string): HairShadePalette {
  return HAIR_SHADE_PALETTES[colorId] ?? HAIR_SHADE_PALETTES.natural;
}

interface SharedHairTextureAtlas {
  cardAlbedoTex: THREE.DataTexture;
  cardAlphaTex: THREE.DataTexture;
  cardNormalTex: THREE.DataTexture;
  cardRoughnessTex: THREE.DataTexture;
  volumeNormalTex: THREE.DataTexture;
  volumeRoughnessTex: THREE.DataTexture;
  fadeAlphaTex: THREE.DataTexture;
}

/**
 * Generates one shared procedural 512x512 multi-filament hair-card texture set
 * (sRGB albedo streak map, linear alpha cutout map, tangent-space cylindrical strand normal map,
 * and linear roughness variation map), a tileable 256x256 volume strand map set, and a
 * 256x256 progressive scalp-fade alpha map (`fadeAlphaTex`) whose V axis [0..1] feathers
 * organically from full root density to 0.0 transparency with micro-follicle breakup so
 * ScalpUnderlay NEVER produces a hard dark band along the forehead, temples, or nape.
 */
function createSharedHairTextureAtlas(): SharedHairTextureAtlas {
  const size = 512;
  const albedoData = new Uint8Array(size * size * 4);
  const alphaData = new Uint8Array(size * size * 4);
  const normalData = new Uint8Array(size * size * 4);
  const roughData = new Uint8Array(size * size * 4);

  // Precompute deterministic 36-strand filament table across U
  const strandCount = 36;
  const strandPhase = new Float32Array(strandCount);
  const strandTone = new Float32Array(strandCount);
  const strandTipLen = new Float32Array(strandCount);
  for (let i = 0; i < strandCount; i++) {
    const h1 = Math.sin(i * 12.9898 + 4.1414) * 43758.5453;
    const h2 = Math.sin(i * 78.233 + 1.919) * 19341.231;
    const h3 = Math.sin(i * 39.346 + 11.135) * 24634.6345;
    strandPhase[i] = h1 - Math.floor(h1);
    strandTone[i] = h2 - Math.floor(h2);
    strandTipLen[i] = 0.64 + (h3 - Math.floor(h3)) * 0.34;
  }

  for (let y = 0; y < size; y++) {
    const v = y / (size - 1); // 0 = seated root, 1 = tapered wispy tips
    for (let x = 0; x < size; x++) {
      const u = x / (size - 1);
      const centerDist = Math.abs(u - 0.5) * 2; // 0 at card center, 1 at edge

      const sIdx = Math.min(strandCount - 1, Math.floor(u * strandCount));
      const phase = strandPhase[sIdx];
      const toneRnd = strandTone[sIdx];

      // Subtle organic wave along filament length
      const wave = Math.sin(v * 4.6 + phase * Math.PI * 2) * 0.02;
      const uWarped = u + wave;

      // Primary + fine sub-filament cylindrical ridges
      const strandCoord = (uWarped * strandCount) % 1;
      const strandPos = strandCoord < 0 ? strandCoord + 1 : strandCoord;
      const cylProfile = Math.sin(strandPos * Math.PI);
      const fineFiber = Math.sin(((u - wave * 0.4) * 76) * Math.PI * 2) * 0.5 + 0.5;

      // Tapered card edges + staggered wispy tips + grounded (non-floating) root
      const edgeTaper = 1 - Math.pow(centerDist, 1.85) * (0.28 + v * 0.72);
      const tipEnd = strandTipLen[sIdx] - Math.pow(centerDist, 1.55) * 0.28;
      const tipMask = v < tipEnd ? 1 - Math.max(0, (v - (tipEnd - 0.18)) / 0.18) : 0;
      // Keep root grounded (starts at 0.68 -> 1.0 over first 3%) so roots never show a visual gap
      const rootGround = 0.68 + 0.32 * Math.min(1, v / 0.03);

      const density = cylProfile * 0.72 + fineFiber * 0.28;
      const alpha = THREE.MathUtils.clamp(density * 1.55 * edgeTaper * tipMask * rootGround, 0, 1);

      // Multi-tonal melanin luminance (root slightly deeper AO -> mid/tip natural sheen)
      const rootToTip = 0.68 + v * 0.34;
      const albedoLum = THREE.MathUtils.clamp(
        rootToTip * (0.78 + toneRnd * 0.32) * (0.8 + cylProfile * 0.28),
        0.38,
        1.0
      );

      // Cylindrical filament tangent-space normal
      const nx = Math.cos(strandPos * Math.PI) * 0.72;
      const ny = Math.cos(v * 4.6 + phase * Math.PI * 2) * 0.12;
      const nz = Math.sqrt(Math.max(0.05, 1 - nx * nx - ny * ny));

      // Roughness variation across filament crevices
      const roughVal = THREE.MathUtils.clamp(0.54 + (1 - cylProfile) * 0.34 + (1 - v) * 0.06, 0.44, 0.96);

      const idx = (y * size + x) * 4;
      const albByte = Math.round(albedoLum * 255);
      albedoData[idx] = albByte;
      albedoData[idx + 1] = Math.round(albByte * 0.98);
      albedoData[idx + 2] = Math.round(albByte * 0.95);
      albedoData[idx + 3] = 255;

      const aByte = Math.round(alpha * 255);
      alphaData[idx] = aByte;
      alphaData[idx + 1] = aByte;
      alphaData[idx + 2] = aByte;
      alphaData[idx + 3] = 255;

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
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
    return tex;
  };

  // Tileable 256x256 strand normal & roughness maps for volumetric locks & scalp fade underlay
  const volSize = 256;
  const volNormalData = new Uint8Array(volSize * volSize * 4);
  const volRoughData = new Uint8Array(volSize * volSize * 4);
  const fadeAlphaData = new Uint8Array(volSize * volSize * 4);

  for (let y = 0; y < volSize; y++) {
    const v = y / (volSize - 1); // 0 = crown core, 1 = outer skin-fade zero boundary
    for (let x = 0; x < volSize; x++) {
      const u = x / volSize;
      const wave = Math.sin(v * Math.PI * 4) * 0.04;
      const fiberA = Math.sin((u + wave) * Math.PI * 2 * 24);
      const fiberB = Math.sin((u - wave * 0.5) * Math.PI * 2 * 52);
      const nx = THREE.MathUtils.clamp(fiberA * 0.52 + fiberB * 0.24, -0.8, 0.8);
      const ny = Math.cos(v * Math.PI * 4) * 0.12;
      const nz = Math.sqrt(Math.max(0.08, 1 - nx * nx - ny * ny));
      const rough = THREE.MathUtils.clamp(0.62 + (0.5 - fiberA * 0.5) * 0.28, 0.48, 0.94);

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

      // Progressive skin-fade alpha ramp along V (0 = full dense hair base, 1 = 0% bare skin).
      // Fine directional vertical buzzed-hair micro-strokes give authentic short-fade texture.
      const microStrand =
        Math.sin(u * Math.PI * 2 * 96 + Math.sin(v * 18) * 0.4) * 0.5 +
        Math.sin(u * Math.PI * 2 * 168 + v * 28) * 0.35 +
        Math.cos(u * Math.PI * 2 * 53 - v * 37) * 0.15;
      const fadeT = THREE.MathUtils.clamp((v - 0.18) / 0.78, 0, 1);
      // Smooth Hermite S-curve falloff with natural follicle micro-breakup near the skin edge
      const smoothFalloff = 1 - fadeT * fadeT * (3 - 2 * fadeT);
      const grainStrength = 0.08 + fadeT * 0.18;
      const follicleMod = 1 - grainStrength * 0.5 + microStrand * grainStrength;
      const edgeZero = v > 0.94 ? Math.max(0, (1 - v) / 0.06) : 1;
      const fadeA = THREE.MathUtils.clamp(smoothFalloff * follicleMod * edgeZero * 0.96, 0, 0.96);
      const faByte = Math.round(fadeA * 255);
      fadeAlphaData[idx] = faByte;
      fadeAlphaData[idx + 1] = faByte;
      fadeAlphaData[idx + 2] = faByte;
      fadeAlphaData[idx + 3] = 255;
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

  const fadeAlphaTex = new THREE.DataTexture(fadeAlphaData, volSize, volSize, THREE.RGBAFormat);
  fadeAlphaTex.colorSpace = THREE.NoColorSpace;
  fadeAlphaTex.wrapS = THREE.RepeatWrapping;
  fadeAlphaTex.wrapT = THREE.ClampToEdgeWrapping;
  fadeAlphaTex.minFilter = THREE.LinearMipmapLinearFilter;
  fadeAlphaTex.magFilter = THREE.LinearFilter;
  fadeAlphaTex.generateMipmaps = true;
  fadeAlphaTex.needsUpdate = true;

  return {
    cardAlbedoTex: makeCardTex(albedoData, true),
    cardAlphaTex: makeCardTex(alphaData, false),
    cardNormalTex: makeCardTex(normalData, false),
    cardRoughnessTex: makeCardTex(roughData, false),
    volumeNormalTex: makeVolTex(volNormalData),
    volumeRoughnessTex: makeVolTex(volRoughData),
    fadeAlphaTex,
  };
}

/**
 * Pooled PBR hair material factory supporting layered hair-card cutouts (`card`),
 * sculpted fluted volume clumps (`clump`), and feathered scalp fade underlays (`fade`).
 * Uses anisotropic-style specular response, per-vertex melanin tonal variation, and
 * non-plastic roughness variation while reusing materials & shared textures across switches.
 */
export class HairMaterialFactory {
  private readonly materialPool = new Map<string, THREE.MeshPhysicalMaterial>();
  private atlas: SharedHairTextureAtlas | null = null;
  private disposed = false;

  private getAtlas(): SharedHairTextureAtlas {
    if (!this.atlas) {
      this.atlas = createSharedHairTextureAtlas();
    }
    return this.atlas;
  }

  public getMaterial(
    styleId: HairStyle3DId,
    preset: HairMaterialPreset,
    colorId: string,
    zone: HairMaterialZone,
    useVertexColors = true
  ): THREE.MeshPhysicalMaterial {
    const palette = resolveHairShadePalette(colorId);
    const key = `${styleId}:${palette.id}:${zone}:${useVertexColors ? 'vc' : 'novc'}`;
    const existing = this.materialPool.get(key);
    if (existing) {
      return existing;
    }

    const atlas = this.getAtlas();
    const isCard = zone === 'card';
    const isFade = zone === 'fade';

    // Keep clearcoat strictly restrained (max 0.08) so hair NEVER reads as glossy plastic
    const safeClearcoat = isFade ? 0 : Math.min(0.08, preset.clearcoat);

    const material = new THREE.MeshPhysicalMaterial({
      name: `PRONTO_Hair_${key}`,
      color: isFade ? palette.fadeHex : palette.baseHex,
      vertexColors: useVertexColors,
      metalness: 0.0,
      roughness: isFade ? preset.fadeZoneRoughness : preset.roughness,
      map: isCard ? atlas.cardAlbedoTex : null,
      alphaMap: isCard ? atlas.cardAlphaTex : isFade ? atlas.fadeAlphaTex : null,
      alphaTest: isCard ? 0.34 : 0.0,
      normalMap: isCard ? atlas.cardNormalTex : atlas.volumeNormalTex,
      normalScale: new THREE.Vector2(isCard ? 0.85 : isFade ? 0.35 : 0.65, isCard ? 0.45 : 0.3),
      roughnessMap: isCard ? atlas.cardRoughnessTex : atlas.volumeRoughnessTex,
      anisotropy: isFade ? 0.1 : isCard ? 0.62 : 0.45,
      anisotropyRotation: Math.PI * 0.5, // align anisotropic highlight perpendicular to hair shaft V
      specularIntensity: isFade ? preset.specularIntensity * 0.45 : preset.specularIntensity,
      specularColor: new THREE.Color(palette.specularHex),
      sheen: isFade ? preset.sheen * 0.35 : preset.sheen,
      sheenRoughness: preset.sheenRoughness,
      sheenColor: new THREE.Color(palette.sheenHex),
      clearcoat: safeClearcoat,
      clearcoatRoughness: Math.max(0.42, preset.clearcoatRoughness),
      envMapIntensity: isFade ? preset.envMapIntensity * 0.55 : preset.envMapIntensity,
      transparent: isFade,
      opacity: isFade ? 0.94 : 1.0,
      depthTest: true,
      depthWrite: !isFade,
      side: isCard ? THREE.DoubleSide : THREE.FrontSide,
      polygonOffset: isFade,
      polygonOffsetFactor: isFade ? -1 : 0,
      polygonOffsetUnits: isFade ? -1 : 0,
    });

    material.userData.hairZone = zone;
    material.userData.baseOpacity = isFade ? 0.94 : 1.0;

    this.materialPool.set(key, material);
    return material;
  }

  /**
   * Binds pooled PBR hair materials onto every mesh layer of a loaded 3D hair GLB scene
   * (`ScalpUnderlay` -> 'fade', `VolumeClumps` -> 'clump', `HairCardStrands` -> 'card').
   * Preserves authored UV texture maps automatically when a production artist GLB is swapped in.
   */
  public applyMaterialsToHairScene(
    hairScene: THREE.Object3D,
    styleId: HairStyle3DId,
    preset: HairMaterialPreset,
    colorId: string
  ): THREE.Material[] {
    const boundMaterials: THREE.Material[] = [];
    const palette = resolveHairShadePalette(colorId);

    hairScene.traverse((node) => {
      if (!(node instanceof THREE.Mesh) || !node.geometry) return;
      node.castShadow = false;
      node.receiveShadow = false;
      node.frustumCulled = true;

      const currentMat = Array.isArray(node.material) ? node.material[0] : node.material;
      const lowerName = `${node.name} ${currentMat?.name ?? ''}`.toLowerCase();
      const hasVertexColors = Boolean(node.geometry.getAttribute('color'));

      const isCard =
        lowerName.includes('card') ||
        lowerName.includes('strand') ||
        lowerName.includes('wisp') ||
        lowerName.includes('hairline');
      const isFade =
        !isCard &&
        (lowerName.includes('fade') ||
          lowerName.includes('scalp') ||
          lowerName.includes('underlay') ||
          lowerName.includes('taper'));

      // Render ordering after HeadModel depth occluder (renderOrder = 1):
      // 2 = feathered scalp underlay, 3 = inner volume clumps, 4 = outer alpha-tested hair cards
      node.renderOrder = isFade ? 2 : isCard ? 4 : 3;

      const hasAuthoredAlbedoMap =
        currentMat instanceof THREE.MeshStandardMaterial &&
        Boolean(currentMat.map) &&
        !currentMat.name.startsWith('PRONTO_Hair_');

      if (hasAuthoredAlbedoMap && currentMat instanceof THREE.MeshStandardMaterial) {
        // Professionally authored hair-card GLB with embedded maps: preserve maps & tune PBR response
        currentMat.color.setHex(palette.baseHex).lerp(new THREE.Color(0xffffff), 0.58);
        currentMat.roughness = THREE.MathUtils.clamp(preset.roughness, 0.35, 0.92);
        currentMat.metalness = 0;
        currentMat.side = isCard ? THREE.DoubleSide : currentMat.side;
        if (isCard && currentMat.alphaTest <= 0) {
          currentMat.alphaTest = 0.34;
        }
        currentMat.depthTest = true;
        currentMat.depthWrite = !isFade;
        currentMat.envMapIntensity = preset.envMapIntensity;
        currentMat.userData.hairZone = isCard ? 'card' : isFade ? 'fade' : 'clump';
        currentMat.userData.baseOpacity = 1.0;
        currentMat.needsUpdate = true;
        if (!boundMaterials.includes(currentMat)) {
          boundMaterials.push(currentMat);
        }
        return;
      }

      const zone: HairMaterialZone = isCard ? 'card' : isFade ? 'fade' : 'clump';
      const pooledMat = this.getMaterial(styleId, preset, colorId, zone, hasVertexColors);
      if (node.material && node.material !== pooledMat) {
        const oldMats = Array.isArray(node.material) ? node.material : [node.material];
        for (const oldMat of oldMats) {
          if (oldMat && !oldMat.name.startsWith('PRONTO_Hair_')) {
            oldMat.dispose();
          }
        }
      }
      node.material = pooledMat;
      if (!boundMaterials.includes(pooledMat)) {
        boundMaterials.push(pooledMat);
      }
    });

    return boundMaterials;
  }

  public getCachedMaterialCount(): number {
    return this.materialPool.size;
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

    if (this.atlas) {
      this.atlas.cardAlbedoTex.dispose();
      this.atlas.cardAlphaTex.dispose();
      this.atlas.cardNormalTex.dispose();
      this.atlas.cardRoughnessTex.dispose();
      this.atlas.volumeNormalTex.dispose();
      this.atlas.volumeRoughnessTex.dispose();
      this.atlas.fadeAlphaTex.dispose();
      this.atlas = null;
    }
  }
}
