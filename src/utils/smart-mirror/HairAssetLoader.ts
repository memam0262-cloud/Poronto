import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

export interface LoadedHairAsset {
  url: string;
  scene: THREE.Group;
  meshCount: number;
  triangleCount: number;
  hasAuthoredTextures: boolean;
  /** True when the GLB carries artist-authored PBR textures or explicit production asset metadata */
  isAuthoredAsset: boolean;
  /** Number of unique GPU textures embedded in the loaded GLB */
  authoredTextureCount: number;
  localBounds: THREE.Box3;
}

export interface HairAssetLoaderOptions {
  /** Maximum number of GLB hairstyle assets retained in the LRU cache (default: 2) */
  maxCachedAssets?: number;
  /** Optional WebGLRenderer reference for anisotropy queries and future transcoder extensions (e.g. KTX2) */
  renderer?: THREE.WebGLRenderer | null;
  /**
   * Optional extensibility hook invoked once on the internal GLTFLoader.
   * Reserved for plugging in future extensions (such as KTX2Loader) without redesigning the pipeline.
   */
  configureGltfLoader?: (loader: GLTFLoader, renderer: THREE.WebGLRenderer | null) => void;
}

interface CacheEntry {
  asset: LoadedHairAsset;
  lastUsedMs: number;
}

/**
 * Exhaustive list of PBR texture properties that can exist on glTF-imported
 * MeshStandardMaterial / MeshPhysicalMaterial instances.
 */
const GLTF_PBR_TEXTURE_KEYS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'aoMap',
  'alphaMap',
  'emissiveMap',
  'bumpMap',
  'displacementMap',
  'sheenColorMap',
  'sheenRoughnessMap',
  'specularIntensityMap',
  'specularColorMap',
  'anisotropyMap',
  'clearcoatMap',
  'clearcoatRoughnessMap',
  'clearcoatNormalMap',
] as const;

function isPooledProceduralMaterial(material: THREE.Material): boolean {
  return material.name.startsWith('PRONTO_Hair_');
}

function collectMaterialTextures(material: THREE.Material, out: Set<THREE.Texture>): void {
  const rec = material as unknown as Record<string, unknown>;
  for (let i = 0; i < GLTF_PBR_TEXTURE_KEYS.length; i++) {
    const tex = rec[GLTF_PBR_TEXTURE_KEYS[i]];
    if (tex instanceof THREE.Texture) {
      out.add(tex);
    }
  }
}

function clearMaterialTextureRefs(material: THREE.Material): void {
  const rec = material as unknown as Record<string, unknown>;
  for (let i = 0; i < GLTF_PBR_TEXTURE_KEYS.length; i++) {
    const key = GLTF_PBR_TEXTURE_KEYS[i];
    if (rec[key] instanceof THREE.Texture) {
      rec[key] = null;
    }
  }
}

function hasProductionAssetMetadata(obj: THREE.Object3D, gltfUserData?: Record<string, unknown>): boolean {
  if (gltfUserData?.prontoAssetTier === 'production') {
    return true;
  }
  if (obj.userData?.prontoAssetTier === 'production') {
    return true;
  }
  let flagged = false;
  obj.traverse((node) => {
    if (flagged) return;
    if (node.userData?.prontoAssetTier === 'production') {
      flagged = true;
    }
  });
  return flagged;
}

/**
 * Lazy-loading GLB/GLTF asset loader for 3D hairstyles with:
 * - On-demand loading (never fetches all hairstyle GLBs simultaneously).
 * - Built-in EXT_meshopt_compression support via Three.js MeshoptDecoder.
 * - Native standard WebP/PNG texture loading, with an extensible loader hook so KTX2
 *   can be plugged in later without redesigning the pipeline.
 * - Strict bounded LRU cache (defaults to max 2 cached styles) with deduplicated,
 *   double-dispose-safe GPU cleanup of geometries, authored materials, and textures.
 */
export class HairAssetLoader {
  private readonly loader = new GLTFLoader();
  private readonly renderer: THREE.WebGLRenderer | null;
  private readonly cache = new Map<string, CacheEntry>();
  private readonly inFlight = new Map<string, Promise<LoadedHairAsset>>();
  private readonly disposedObjects = new WeakSet<object>();
  private readonly maxCachedAssets: number;
  private readonly meshoptEnabled: boolean;
  private disposed = false;

  constructor(optionsOrMaxCached: number | HairAssetLoaderOptions = 2) {
    const options: HairAssetLoaderOptions =
      typeof optionsOrMaxCached === 'number'
        ? { maxCachedAssets: optionsOrMaxCached }
        : optionsOrMaxCached;

    this.maxCachedAssets = Math.max(1, options.maxCachedAssets ?? 2);
    this.renderer = options.renderer ?? null;

    // Enable Meshopt geometry/buffer compression decoding (EXT_meshopt_compression).
    // Standard WebP/PNG textures are decoded natively by GLTFLoader; KTX2 is intentionally
    // not enabled in Phase 1 and can be registered later via configureGltfLoader / registerLoaderExtension.
    if (MeshoptDecoder && MeshoptDecoder.supported) {
      this.loader.setMeshoptDecoder(MeshoptDecoder);
      this.meshoptEnabled = true;
    } else {
      this.meshoptEnabled = false;
    }

    if (options.configureGltfLoader) {
      options.configureGltfLoader(this.loader, this.renderer);
    }
  }

  /**
   * Extensibility hook allowing future decoder/transcoder registration (e.g. KTX2Loader)
   * without changing HairAssetLoader's public lifecycle or cache contract.
   */
  public registerLoaderExtension(
    configure: (loader: GLTFLoader, renderer: THREE.WebGLRenderer | null) => void
  ): void {
    if (this.disposed) return;
    configure(this.loader, this.renderer);
  }

  public isMeshoptEnabled(): boolean {
    return this.meshoptEnabled;
  }

  /**
   * Returns a mobile-safe anisotropy cap (max 4) derived from the active WebGLRenderer.
   */
  public getMaxTextureAnisotropy(): number {
    if (!this.renderer) return 4;
    try {
      return Math.max(1, Math.min(4, this.renderer.capabilities.getMaxAnisotropy()));
    } catch {
      return 4;
    }
  }

  public isCached(url: string): boolean {
    return this.cache.has(url);
  }

  public getCachedCount(): number {
    return this.cache.size;
  }

  /**
   * Lazy-loads a single GLB/GLTF hairstyle asset and caches it in the bounded LRU.
   */
  public async load(url: string): Promise<LoadedHairAsset> {
    if (this.disposed) {
      throw new Error('HairAssetLoader has been disposed');
    }

    const cached = this.cache.get(url);
    if (cached) {
      cached.lastUsedMs = performance.now();
      return cached.asset;
    }

    const existingPromise = this.inFlight.get(url);
    if (existingPromise) {
      return existingPromise;
    }

    const loadPromise = new Promise<LoadedHairAsset>((resolve, reject) => {
      this.loader.load(
        url,
        (gltf) => {
          this.inFlight.delete(url);
          this.handleParsedGltf(url, gltf, resolve, reject);
        },
        undefined,
        (err) => {
          this.inFlight.delete(url);
          const msg =
            err instanceof Error
              ? err.message
              : `Unable to load 3D hairstyle asset (${url})`;
          reject(new Error(msg));
        }
      );
    });

    this.inFlight.set(url, loadPromise);
    return loadPromise;
  }

  /**
   * Parses an in-memory GLB ArrayBuffer through the exact same GLTFLoader + Meshopt +
   * validation + LRU cache pipeline as `load(url)`.
   */
  public async parseArrayBuffer(
    buffer: ArrayBuffer,
    cacheKey: string,
    resourcePath = ''
  ): Promise<LoadedHairAsset> {
    if (this.disposed) {
      throw new Error('HairAssetLoader has been disposed');
    }

    const cached = this.cache.get(cacheKey);
    if (cached) {
      cached.lastUsedMs = performance.now();
      return cached.asset;
    }

    const existingPromise = this.inFlight.get(cacheKey);
    if (existingPromise) {
      return existingPromise;
    }

    const parsePromise = new Promise<LoadedHairAsset>((resolve, reject) => {
      this.loader.parse(
        buffer,
        resourcePath,
        (gltf) => {
          this.inFlight.delete(cacheKey);
          this.handleParsedGltf(cacheKey, gltf, resolve, reject);
        },
        (err) => {
          this.inFlight.delete(cacheKey);
          const msg =
            err instanceof Error
              ? err.message
              : `Unable to parse 3D hairstyle asset (${cacheKey})`;
          reject(new Error(msg));
        }
      );
    });

    this.inFlight.set(cacheKey, parsePromise);
    return parsePromise;
  }

  private handleParsedGltf(
    url: string,
    gltf: GLTF,
    resolve: (asset: LoadedHairAsset) => void,
    reject: (reason: Error) => void
  ): void {
    const root = gltf.scene;

    if (this.disposed) {
      this.disposeSceneGraph(root, true);
      reject(new Error('HairAssetLoader disposed during load'));
      return;
    }

    root.name = `pronto-hair-asset:${url}`;
    root.updateMatrixWorld(true);

    let meshCount = 0;
    let triangleCount = 0;
    const discoveredTextures = new Set<THREE.Texture>();

    root.traverse((node) => {
      if (!(node instanceof THREE.Mesh) || !node.geometry) return;
      meshCount++;

      const posAttr = node.geometry.getAttribute('position');
      const index = node.geometry.getIndex();
      if (index) {
        triangleCount += Math.round(index.count / 3);
      } else if (posAttr) {
        triangleCount += Math.round(posAttr.count / 3);
      }

      const mats = Array.isArray(node.material) ? node.material : [node.material];
      for (const m of mats) {
        if (m && !isPooledProceduralMaterial(m)) {
          collectMaterialTextures(m, discoveredTextures);
        }
      }
    });

    if (meshCount === 0) {
      this.disposeSceneGraph(root, true);
      reject(new Error(`Hair GLB asset contains no meshes: ${url}`));
      return;
    }

    const localBounds = new THREE.Box3().setFromObject(root);
    if (localBounds.isEmpty()) {
      this.disposeSceneGraph(root, true);
      reject(new Error(`Hair GLB asset has empty geometry bounds: ${url}`));
      return;
    }

    const hasAuthoredTextures = discoveredTextures.size > 0;
    const isAuthoredAsset =
      hasAuthoredTextures || hasProductionAssetMetadata(root, gltf.userData);

    const loaded: LoadedHairAsset = {
      url,
      scene: root,
      meshCount,
      triangleCount,
      hasAuthoredTextures,
      isAuthoredAsset,
      authoredTextureCount: discoveredTextures.size,
      localBounds,
    };

    this.evictOldestIfNeeded(url);
    this.cache.set(url, {
      asset: loaded,
      lastUsedMs: performance.now(),
    });

    resolve(loaded);
  }

  /**
   * Explicitly evicts and disposes any cached hairstyle assets other than `keepUrl`.
   */
  public pruneUnused(keepUrl: string | null): void {
    for (const [url, entry] of Array.from(this.cache.entries())) {
      if (url === keepUrl) continue;
      if (entry.asset.scene.parent) {
        entry.asset.scene.parent.remove(entry.asset.scene);
      }
      this.disposeCachedScene(entry.asset);
      this.cache.delete(url);
    }
  }

  private evictOldestIfNeeded(incomingUrl: string): void {
    while (this.cache.size >= this.maxCachedAssets) {
      let oldestKey: string | null = null;
      let oldestTime = Infinity;

      for (const [url, entry] of this.cache.entries()) {
        if (url === incomingUrl) continue;
        if (entry.lastUsedMs < oldestTime) {
          oldestTime = entry.lastUsedMs;
          oldestKey = url;
        }
      }

      if (!oldestKey) break;
      const victim = this.cache.get(oldestKey);
      if (victim) {
        // Never leave an evicted asset attached to an active scene graph
        if (victim.asset.scene.parent) {
          victim.asset.scene.parent.remove(victim.asset.scene);
        }
        this.disposeCachedScene(victim.asset);
        this.cache.delete(oldestKey);
      }
    }
  }

  private disposeCachedScene(asset: LoadedHairAsset): void {
    this.disposeSceneGraph(asset.scene, asset.isAuthoredAsset || asset.hasAuthoredTextures);
  }

  /**
   * Deduplicated, double-dispose-safe GPU cleanup for any loaded GLB scene graph.
   * - Removes paired feather-pass clone meshes without double-disposing shared BufferGeometry.
   * - Disposes each unique BufferGeometry once.
   * - For authored assets, disposes each unique authored Texture once and each unique
   *   non-pooled Material (including authored feather clones) once.
   * - Never touches pooled `PRONTO_Hair_*` procedural materials or their shared atlas textures.
   */
  private disposeSceneGraph(root: THREE.Object3D, disposeAuthoredMaterials: boolean): void {
    const featherClones: THREE.Mesh[] = [];
    const uniqueGeometries = new Set<THREE.BufferGeometry>();
    const uniqueAuthoredMaterials = new Set<THREE.Material>();
    const uniqueAuthoredTextures = new Set<THREE.Texture>();

    root.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;

      if (node.userData.__prontoFeatherPass) {
        featherClones.push(node);
        // Authored feather clones own a lightweight cloned material (sharing textures with base material)
        if (disposeAuthoredMaterials && node.material) {
          const cloneMats = Array.isArray(node.material) ? node.material : [node.material];
          for (const m of cloneMats) {
            if (m && !isPooledProceduralMaterial(m)) {
              collectMaterialTextures(m, uniqueAuthoredTextures);
              uniqueAuthoredMaterials.add(m);
            }
          }
        }
        return;
      }

      if (node.geometry) {
        uniqueGeometries.add(node.geometry);
      }

      if (node.material) {
        const mats = Array.isArray(node.material) ? node.material : [node.material];
        for (const m of mats) {
          if (!m || isPooledProceduralMaterial(m)) continue;
          if (disposeAuthoredMaterials) {
            collectMaterialTextures(m, uniqueAuthoredTextures);
            uniqueAuthoredMaterials.add(m);
          } else {
            // Even for procedural proxy GLBs that were never bound, clean up unreplaced placeholder mats safely
            uniqueAuthoredMaterials.add(m);
          }
        }
      }
    });

    for (const clone of featherClones) {
      clone.parent?.remove(clone);
    }

    for (const tex of uniqueAuthoredTextures) {
      if (!this.disposedObjects.has(tex)) {
        this.disposedObjects.add(tex);
        tex.dispose();
      }
    }

    for (const mat of uniqueAuthoredMaterials) {
      if (!this.disposedObjects.has(mat)) {
        this.disposedObjects.add(mat);
        if (mat.userData && '__prontoAuthoredFeatherMat' in mat.userData) {
          delete mat.userData.__prontoAuthoredFeatherMat;
        }
        clearMaterialTextureRefs(mat);
        mat.dispose();
      }
    }

    for (const geo of uniqueGeometries) {
      if (!this.disposedObjects.has(geo)) {
        this.disposedObjects.add(geo);
        geo.dispose();
      }
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.inFlight.clear();

    for (const entry of this.cache.values()) {
      if (entry.asset.scene.parent) {
        entry.asset.scene.parent.remove(entry.asset.scene);
      }
      this.disposeCachedScene(entry.asset);
    }
    this.cache.clear();
  }
}

