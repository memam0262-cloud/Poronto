import * as THREE from 'three';
import type { HairMaterialPreset, HairStyle3DId } from './hairStyles';

export interface HairShadePalette {
  id: string;
  baseHex: number;
  fadeHex: number;
  sheenHex: number;
  specularHex: number;
}

/**
 * Physically calibrated melanin & sheen palettes matching PRONTO's existing HAIR_COLORS IDs.
 */
const HAIR_SHADE_PALETTES: Record<string, HairShadePalette> = {
  natural: {
    id: 'natural',
    baseHex: 0x1b1714,
    fadeHex: 0x26201c,
    sheenHex: 0x4b423b,
    specularHex: 0x8e8074,
  },
  espresso: {
    id: 'espresso',
    baseHex: 0x2b1d15,
    fadeHex: 0x38271d,
    sheenHex: 0x6b4e3c,
    specularHex: 0xa6836b,
  },
  ash: {
    id: 'ash',
    baseHex: 0x38322c,
    fadeHex: 0x474039,
    sheenHex: 0x7b7269,
    specularHex: 0xb0a79d,
  },
  chestnut: {
    id: 'chestnut',
    baseHex: 0x4c2e1c,
    fadeHex: 0x5c3a26,
    sheenHex: 0x8f5f40,
    specularHex: 0xc2906b,
  },
  silver: {
    id: 'silver',
    baseHex: 0x7c8086,
    fadeHex: 0x8c9096,
    sheenHex: 0xc7cdd4,
    specularHex: 0xe6ecf2,
  },
};

export function resolveHairShadePalette(colorId: string): HairShadePalette {
  return HAIR_SHADE_PALETTES[colorId] ?? HAIR_SHADE_PALETTES.natural;
}

/**
 * Generates a single lightweight procedural directional hair-strand micro-bump & roughness
 * DataTexture (256x256, linear space) shared across all cached hair materials so strands
 * catch subtle anisotropic studio highlights with zero external image requests.
 */
function createSharedStrandDataTexture(): THREE.DataTexture {
  const width = 256;
  const height = 256;
  const data = new Uint8Array(width * height * 4);

  // Deterministic pseudo-random strand phase table (no Math.random flicker between sessions)
  const strandBase = new Float32Array(width);
  const strandFreq = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    const h1 = Math.sin(x * 12.9898 + 78.233) * 43758.5453;
    const h2 = Math.sin(x * 39.346 + 11.135) * 24634.6345;
    strandBase[x] = h1 - Math.floor(h1);
    strandFreq[x] = 0.5 + (h2 - Math.floor(h2)) * 1.5;
  }

  for (let y = 0; y < height; y++) {
    const v = y / height;
    for (let x = 0; x < width; x++) {
      const u = x / width;
      // Fine parallel strand fibers running along V with subtle natural wave
      const wave = Math.sin(v * Math.PI * 4 * strandFreq[x] + strandBase[x] * 6.28) * 0.12;
      const fineFiber = Math.sin((u * 96 + wave) * Math.PI * 2) * 0.5 + 0.5;
      const clumpBand = Math.sin(u * Math.PI * 18 + Math.sin(v * Math.PI * 2) * 0.5) * 0.5 + 0.5;
      const microNoise = strandBase[x];

      const heightVal = fineFiber * 0.55 + clumpBand * 0.3 + microNoise * 0.15;
      // Roughness map sits in high-mid range [0.58..0.95] modulated along strand ridges
      const roughVal = 0.62 + (1 - heightVal) * 0.32;

      const idx = (y * width + x) * 4;
      const hByte = Math.round(THREE.MathUtils.clamp(heightVal, 0, 1) * 255);
      const rByte = Math.round(THREE.MathUtils.clamp(roughVal, 0, 1) * 255);
      data[idx] = hByte;
      data[idx + 1] = rByte; // Green channel drives MeshPhysicalMaterial roughnessMap
      data[idx + 2] = hByte;
      data[idx + 3] = 255;
    }
  }

  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(3, 2);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Pooled PBR hair material factory that reuses MeshPhysicalMaterial instances and shared
 * procedural strand textures across hairstyle switches to minimize mobile GPU memory and
 * avoid shader recompilation hitches.
 */
export class HairMaterialFactory {
  private readonly materialPool = new Map<string, THREE.MeshPhysicalMaterial>();
  private strandTexture: THREE.DataTexture | null = null;
  private disposed = false;

  private getStrandTexture(): THREE.DataTexture {
    if (!this.strandTexture) {
      this.strandTexture = createSharedStrandDataTexture();
    }
    return this.strandTexture;
  }

  /**
   * Returns a cached MeshPhysicalMaterial calibrated for the requested hairstyle,
   * color shade, and zone ('crown' vs shorter tapered 'fade').
   */
  public getMaterial(
    styleId: HairStyle3DId,
    preset: HairMaterialPreset,
    colorId: string,
    zone: 'crown' | 'fade'
  ): THREE.MeshPhysicalMaterial {
    const palette = resolveHairShadePalette(colorId);
    const key = `${styleId}:${palette.id}:${zone}`;
    const existing = this.materialPool.get(key);
    if (existing) {
      return existing;
    }

    const strandTex = this.getStrandTexture();
    const isFadeZone = zone === 'fade';

    const material = new THREE.MeshPhysicalMaterial({
      name: `PRONTO_Hair_${key}`,
      color: isFadeZone ? palette.fadeHex : palette.baseHex,
      metalness: 0.0,
      roughness: isFadeZone ? preset.fadeZoneRoughness : preset.roughness,
      roughnessMap: strandTex,
      bumpMap: strandTex,
      bumpScale: isFadeZone ? preset.bumpScale * 0.7 : preset.bumpScale,
      specularIntensity: isFadeZone ? preset.specularIntensity * 0.65 : preset.specularIntensity,
      specularColor: new THREE.Color(palette.specularHex),
      sheen: isFadeZone ? preset.sheen * 0.5 : preset.sheen,
      sheenRoughness: preset.sheenRoughness,
      sheenColor: new THREE.Color(palette.sheenHex),
      clearcoat: isFadeZone ? 0 : preset.clearcoat,
      clearcoatRoughness: preset.clearcoatRoughness,
      envMapIntensity: preset.envMapIntensity,
      transparent: true,
      opacity: 1.0,
      depthTest: true,
      depthWrite: true,
      side: THREE.FrontSide,
    });

    this.materialPool.set(key, material);
    return material;
  }

  /**
   * Binds pooled PBR hair materials onto all meshes of a loaded 3D hair GLB scene.
   * Respects authored artist textures if a swapped production GLB already provides its own albedo map,
   * while still tinting color shade and applying opacity fading cleanly.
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
      if (!(node instanceof THREE.Mesh)) return;
      node.castShadow = false;
      node.receiveShadow = false;
      node.frustumCulled = true;
      // Render after depth-only HeadModel occluder (renderOrder = 1)
      node.renderOrder = 4;

      const currentMat = Array.isArray(node.material) ? node.material[0] : node.material;
      const hasAuthoredAlbedoMap =
        currentMat instanceof THREE.MeshStandardMaterial && Boolean(currentMat.map);

      if (hasAuthoredAlbedoMap && currentMat instanceof THREE.MeshStandardMaterial) {
        // Production artist GLB with custom UV texture maps: preserve authored maps and tune shade/opacity
        currentMat.color.setHex(palette.baseHex).lerp(new THREE.Color(0xffffff), 0.55);
        currentMat.roughness = THREE.MathUtils.clamp(preset.roughness, 0.25, 0.92);
        currentMat.metalness = 0;
        currentMat.transparent = true;
        currentMat.depthTest = true;
        currentMat.depthWrite = true;
        currentMat.envMapIntensity = preset.envMapIntensity;
        currentMat.needsUpdate = true;
        if (!boundMaterials.includes(currentMat)) {
          boundMaterials.push(currentMat);
        }
        return;
      }

      const lowerName = `${node.name} ${currentMat?.name ?? ''}`.toLowerCase();
      const zone: 'crown' | 'fade' =
        lowerName.includes('fade') || lowerName.includes('taper') ? 'fade' : 'crown';
      const pooledMat = this.getMaterial(styleId, preset, colorId, zone);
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

  /**
   * Releases all pooled materials and the shared procedural strand texture.
   */
  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    for (const mat of this.materialPool.values()) {
      mat.roughnessMap = null;
      mat.bumpMap = null;
      mat.dispose();
    }
    this.materialPool.clear();

    if (this.strandTexture) {
      this.strandTexture.dispose();
      this.strandTexture = null;
    }
  }
}
