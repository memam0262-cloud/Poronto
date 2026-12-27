import * as THREE from 'three';
import { disposeMaterial } from '../../utils/smart-mirror/webglLifecycle';

const VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uTexture;
  uniform vec2 uUvScale;
  uniform vec2 uUvOffset;
  uniform float uMirror;
  uniform float uHasTexture;
  uniform vec3 uFallbackColor;
  varying vec2 vUv;

  void main() {
    if (uHasTexture < 0.5) {
      gl_FragColor = vec4(uFallbackColor, 1.0);
      return;
    }

    vec2 uv = vUv;
    if (uMirror > 0.5) {
      uv.x = 1.0 - uv.x;
    }

    // Apply exact CSS object-cover crop transform matching MediaPipe landmark mapping
    vec2 sampleUv = uv * uUvScale + uUvOffset;
    gl_FragColor = texture2D(uTexture, sampleUv);
    #include <colorspace_fragment>
  }
`;

export interface CameraBackgroundUpdateParams {
  videoEl: HTMLVideoElement | null;
  imageEl: HTMLImageElement | null;
  viewportWidth: number;
  viewportHeight: number;
  isMirrored: boolean;
  verticalAnchor: 'center' | 'top';
}

/**
 * Fullscreen Three.js background pass that displays the EXISTING HTMLVideoElement
 * (via THREE.VideoTexture) or uploaded HTMLImageElement without ever opening a second
 * camera stream or altering camera colors with tone mapping.
 */
export class CameraBackgroundLayer {
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.OrthographicCamera;

  private readonly geometry: THREE.PlaneGeometry;
  private readonly material: THREE.ShaderMaterial;
  private readonly quad: THREE.Mesh;

  private boundVideoEl: HTMLVideoElement | null = null;
  private boundVideoSrcObject: MediaProvider | null = null;
  private boundVideoWidth = 0;
  private boundVideoHeight = 0;
  private videoTexture: THREE.VideoTexture | null = null;

  private boundImageEl: HTMLImageElement | null = null;
  private imageTexture: THREE.Texture | null = null;

  private disposed = false;

  constructor() {
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    this.geometry = new THREE.PlaneGeometry(2, 2);
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      uniforms: {
        uTexture: { value: null },
        uUvScale: { value: new THREE.Vector2(1, 1) },
        uUvOffset: { value: new THREE.Vector2(0, 0) },
        uMirror: { value: 0 },
        uHasTexture: { value: 0 },
        // PRONTO deep heritage green fallback (#123D2B) while waiting for first video frame
        uFallbackColor: { value: new THREE.Color(0x123d2b) },
      },
      depthTest: false,
      depthWrite: false,
      toneMapped: false, // Preserve exact raw camera color & contrast (zero tone-map shift)
    });

    this.quad = new THREE.Mesh(this.geometry, this.material);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  private releaseVideoTexture(): void {
    if (this.videoTexture) {
      this.videoTexture.dispose();
      this.videoTexture = null;
    }
    this.boundVideoEl = null;
    this.boundVideoSrcObject = null;
    this.boundVideoWidth = 0;
    this.boundVideoHeight = 0;
  }

  private releaseImageTexture(): void {
    if (this.imageTexture) {
      this.imageTexture.dispose();
      this.imageTexture = null;
    }
    this.boundImageEl = null;
  }

  /**
   * Synchronizes the background texture and object-cover UV crop with the active
   * video or uploaded portrait element.
   */
  public syncSource(params: CameraBackgroundUpdateParams): boolean {
    if (this.disposed) return false;

    const { videoEl, imageEl, viewportWidth, viewportHeight, isMirrored, verticalAnchor } = params;
    let sourceWidth = 0;
    let sourceHeight = 0;
    let activeTexture: THREE.Texture | null = null;

    if (imageEl && imageEl.complete && imageEl.naturalWidth > 0 && imageEl.naturalHeight > 0) {
      this.releaseVideoTexture();
      if (this.boundImageEl !== imageEl) {
        this.releaseImageTexture();
        const tex = new THREE.Texture(imageEl);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.minFilter = THREE.LinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.generateMipmaps = false;
        tex.needsUpdate = true;
        this.imageTexture = tex;
        this.boundImageEl = imageEl;
      }
      activeTexture = this.imageTexture;
      sourceWidth = imageEl.naturalWidth;
      sourceHeight = imageEl.naturalHeight;
    } else if (
      videoEl &&
      videoEl.readyState >= 2 &&
      videoEl.videoWidth > 0 &&
      videoEl.videoHeight > 0
    ) {
      this.releaseImageTexture();
      const videoStreamChanged =
        this.boundVideoEl !== videoEl ||
        this.boundVideoSrcObject !== videoEl.srcObject ||
        this.boundVideoWidth !== videoEl.videoWidth ||
        this.boundVideoHeight !== videoEl.videoHeight;

      if (videoStreamChanged) {
        this.releaseVideoTexture();
        const vTex = new THREE.VideoTexture(videoEl);
        vTex.colorSpace = THREE.SRGBColorSpace;
        // Mandatory for iPhone/iPad Safari non-power-of-two video streams
        vTex.minFilter = THREE.LinearFilter;
        vTex.magFilter = THREE.LinearFilter;
        vTex.generateMipmaps = false;
        this.videoTexture = vTex;
        this.boundVideoEl = videoEl;
        this.boundVideoSrcObject = videoEl.srcObject;
        this.boundVideoWidth = videoEl.videoWidth;
        this.boundVideoHeight = videoEl.videoHeight;
      }
      activeTexture = this.videoTexture;
      sourceWidth = videoEl.videoWidth;
      sourceHeight = videoEl.videoHeight;
    }

    if (!activeTexture || sourceWidth <= 0 || sourceHeight <= 0 || viewportWidth <= 0 || viewportHeight <= 0) {
      this.material.uniforms.uHasTexture.value = 0;
      return false;
    }

    // Match CSS object-cover crop exactly:
    // scale = max(vpW / srcW, vpH / srcH) -> visible fraction of source is (vpW / renderedW, vpH / renderedH)
    const coverScale = Math.max(viewportWidth / sourceWidth, viewportHeight / sourceHeight);
    const renderedW = sourceWidth * coverScale;
    const renderedH = sourceHeight * coverScale;

    const uvScaleX = viewportWidth / renderedW;
    const uvScaleY = viewportHeight / renderedH;
    const uvOffsetX = (1 - uvScaleX) * 0.5;
    // WebGL UV v=1 is top of image, v=0 is bottom:
    // 'top' anchor keeps v in [1 - uvScaleY, 1]; 'center' keeps v centered.
    const uvOffsetY = verticalAnchor === 'top' ? 1 - uvScaleY : (1 - uvScaleY) * 0.5;

    this.material.uniforms.uTexture.value = activeTexture;
    this.material.uniforms.uUvScale.value.set(uvScaleX, uvScaleY);
    this.material.uniforms.uUvOffset.value.set(uvOffsetX, uvOffsetY);
    this.material.uniforms.uMirror.value = isMirrored ? 1 : 0;
    this.material.uniforms.uHasTexture.value = 1;

    return true;
  }

  public render(renderer: THREE.WebGLRenderer): void {
    if (this.disposed) return;
    renderer.render(this.scene, this.camera);
  }

  /**
   * Releases all GPU textures, geometry, and shader materials WITHOUT stopping
   * or mutating the shared HTMLVideoElement / MediaStream owned by SmartMirrorScreen.
   */
  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.releaseVideoTexture();
    this.releaseImageTexture();
    this.scene.remove(this.quad);
    this.geometry.dispose();
    disposeMaterial(this.material);
  }
}
