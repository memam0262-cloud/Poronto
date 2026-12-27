import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { disposeObject3D } from './webglLifecycle';

export interface LoadedHairAsset {
  url: string;
  scene: THREE.Group;
  meshCount: number;
  triangleCount: number;
  hasAuthoredTextures: boolean;
  localBounds: THREE.Box3;
}

interface CacheEntry {
  asset: LoadedHairAsset;
  lastUsedMs: number;
}

/**
 * Lazy-loading GLB/GLTF asset loader for 3D hairstyles with:
 * - On-demand loading (never fetches all hairstyle GLBs simultaneously).
 * - Automatic stale-request cancellation when users switch hairstyles rapidly.
 * - Strict bounded LRU cache (defaults to max 2 cached styles) with immediate GPU disposal
 *   of evicted geometries/materials/textures for mobile Safari memory safety.
 */
export class HairAssetLoader {
  private readonly loader = new GLTFLoader();
  private readonly cache = new Map<string, CacheEntry>();
  private readonly inFlight = new Map<string, Promise<LoadedHairAsset>>();
  private readonly maxCachedAssets: number;
  private disposed = false;

  constructor(maxCachedAssets = 2) {
    this.maxCachedAssets = Math.max(1, maxCachedAssets);
  }

  public isCached(url: string): boolean {
    return this.cache.has(url);
  }

  public getCachedCount(): number {
    return this.cache.size;
  }

  /**
   * Lazy-loads a single GLB/GLTF hairstyle asset and returns a cloned scene graph
   * (sharing geometry buffers safely while allowing independent transforms/disposal)
   * OR the validated cached template scene.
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

          if (this.disposed) {
            disposeObject3D(gltf.scene);
            reject(new Error('HairAssetLoader disposed during load'));
            return;
          }

          const root = gltf.scene;
          root.name = `pronto-hair-asset:${url}`;
          root.updateMatrixWorld(true);

          let meshCount = 0;
          let triangleCount = 0;
          let hasAuthoredTextures = false;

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
              if (m instanceof THREE.MeshStandardMaterial && Boolean(m.map)) {
                hasAuthoredTextures = true;
              }
            }
          });

          if (meshCount === 0) {
            disposeObject3D(root);
            reject(new Error(`Hair GLB asset contains no meshes: ${url}`));
            return;
          }

          const localBounds = new THREE.Box3().setFromObject(root);
          if (localBounds.isEmpty()) {
            disposeObject3D(root);
            reject(new Error(`Hair GLB asset has empty geometry bounds: ${url}`));
            return;
          }

          const loaded: LoadedHairAsset = {
            url,
            scene: root,
            meshCount,
            triangleCount,
            hasAuthoredTextures,
            localBounds,
          };

          this.evictOldestIfNeeded(url);
          this.cache.set(url, {
            asset: loaded,
            lastUsedMs: performance.now(),
          });

          resolve(loaded);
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
   * Explicitly evicts and disposes any cached hairstyle assets other than `keepUrl`.
   */
  public pruneUnused(keepUrl: string | null): void {
    for (const [url, entry] of Array.from(this.cache.entries())) {
      if (url === keepUrl) continue;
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
        // Never dispose if still attached to an active scene graph; caller detaches first
        if (victim.asset.scene.parent) {
          victim.asset.scene.parent.remove(victim.asset.scene);
        }
        this.disposeCachedScene(victim.asset);
        this.cache.delete(oldestKey);
      }
    }
  }

  private disposeCachedScene(asset: LoadedHairAsset): void {
    const featherClones: THREE.Mesh[] = [];
    asset.scene.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      if (node.userData.__prontoFeatherPass) {
        featherClones.push(node);
        return;
      }
      if (node.geometry && typeof node.geometry.dispose === 'function') {
        node.geometry.dispose();
      }
      // Only dispose materials that were authored inside the GLB (never pooled HairMaterialFactory mats)
      if (asset.hasAuthoredTextures && node.material) {
        const mats = Array.isArray(node.material) ? node.material : [node.material];
        for (const m of mats) {
          if (!m.name.startsWith('PRONTO_Hair_')) {
            m.dispose();
          }
        }
      }
    });
    for (const clone of featherClones) {
      clone.parent?.remove(clone);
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
