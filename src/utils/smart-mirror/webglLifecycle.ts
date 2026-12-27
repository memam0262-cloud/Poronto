import * as THREE from 'three';

let cachedSoftwareGl: boolean | null = null;

/**
 * Detects software WebGL rasterizers (SwiftShader, llvmpipe, WARP) via the WebGL renderer
 * string (never user-agent) so rendering cost scales safely without changing scene logic.
 */
export function detectSoftwareWebGL(): boolean {
  if (cachedSoftwareGl !== null) return cachedSoftwareGl;
  if (typeof document === 'undefined') {
    cachedSoftwareGl = false;
    return false;
  }

  try {
    const probeCanvas = document.createElement('canvas');
    const gl =
      probeCanvas.getContext('webgl2') ||
      probeCanvas.getContext('webgl') ||
      probeCanvas.getContext('experimental-webgl');

    if (!gl) {
      cachedSoftwareGl = true;
      return true;
    }

    const webgl = gl as WebGLRenderingContext;
    const ext = webgl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : webgl.RENDERER;
    const gpu = String(webgl.getParameter(param) ?? '');
    webgl.getExtension('WEBGL_lose_context')?.loseContext();

    cachedSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    return cachedSoftwareGl;
  } catch {
    cachedSoftwareGl = false;
    return false;
  }
}

export function isMobileOrAppleTouchDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isAppleTouch = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return isAppleTouch || /Android/i.test(ua) || navigator.maxTouchPoints > 0;
}

/**
 * Caps WebGL pixel ratio aggressively on iPhone/iPad/Android to prevent iOS Safari
 * GPU memory pressure, thermal throttling, and WebGL context eviction.
 */
export function getOptimalMirrorPixelRatio(isSoftwareGl: boolean): number {
  if (isSoftwareGl) return 1;
  const rawDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  const cap = isMobileOrAppleTouchDevice() ? 1.5 : 2;
  return Math.min(rawDpr, cap);
}

/**
 * Schedules the next animation frame: uses requestAnimationFrame on real GPUs and
 * WebGL2 GPU fence synchronization on software WebGL so the main thread never stalls.
 */
export function scheduleNextMirrorFrame(
  renderer: THREE.WebGLRenderer,
  isSoftwareGl: boolean,
  callback: () => void,
  onHandle: (handle: { type: 'raf' | 'timeout'; id: number }) => void
): void {
  if (!isSoftwareGl) {
    const id = window.requestAnimationFrame(callback);
    onHandle({ type: 'raf', id });
    return;
  }

  const gl = renderer.getContext();
  if (typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext) {
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();

    const poll = () => {
      const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
      if (state === gl.UNSIGNALED) {
        const id = window.setTimeout(poll, 5);
        onHandle({ type: 'timeout', id });
      } else {
        if (sync) gl.deleteSync(sync);
        const id = window.setTimeout(callback, 80);
        onHandle({ type: 'timeout', id });
      }
    };

    const id = window.setTimeout(poll, 5);
    onHandle({ type: 'timeout', id });
    return;
  }

  const id = window.setTimeout(callback, 80);
  onHandle({ type: 'timeout', id });
}

export function cancelScheduledMirrorFrame(
  handle: { type: 'raf' | 'timeout'; id: number } | null
): void {
  if (!handle) return;
  if (handle.type === 'raf') {
    window.cancelAnimationFrame(handle.id);
  } else {
    window.clearTimeout(handle.id);
  }
}

const MATERIAL_TEXTURE_KEYS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'aoMap',
  'emissiveMap',
  'alphaMap',
  'bumpMap',
  'displacementMap',
  'envMap',
] as const;

export function disposeMaterial(material: THREE.Material): void {
  const rec = material as unknown as Record<string, unknown>;
  for (const key of MATERIAL_TEXTURE_KEYS) {
    const tex = rec[key];
    if (tex && typeof (tex as THREE.Texture).dispose === 'function') {
      (tex as THREE.Texture).dispose();
    }
  }
  material.dispose();
}

export function disposeObject3D(root: THREE.Object3D): void {
  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (mesh.geometry && typeof mesh.geometry.dispose === 'function') {
      mesh.geometry.dispose();
    }
    if (mesh.material) {
      if (Array.isArray(mesh.material)) {
        mesh.material.forEach(disposeMaterial);
      } else {
        disposeMaterial(mesh.material);
      }
    }
  });
}

/**
 * Releases WebGL renderer buffers and explicitly hints context release on mobile Safari
 * where simultaneous WebGL contexts are strictly capped.
 */
export function disposeRendererSafely(renderer: THREE.WebGLRenderer): void {
  renderer.renderLists.dispose();
  renderer.dispose();
  try {
    const gl = renderer.getContext();
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    // Context may already be lost or unavailable
  }
}
