import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import {
  LOW_FADE_SCALP_FIT_PARAMS,
  computeTempleTransitionWeight,
} from '../src/utils/smart-mirror/HairFitCalibration.ts';

/**
 * PRONTO Smart Mirror — Phase 3.4 Anti-Helmet Scalp-Fitted 3D Hair Generator.
 *
 * Key upgrades over v2.1:
 * 1. Smooth barycentric vertex-normal sampling on `public/models/head_proxy_v1.glb`
 *    (`CraniumFace` + `EarRightSubject` + `EarLeftSubject`) so every root sits flush
 *    along the true scalp surface normal (+0.002..+0.0035) with ZERO floating gaps.
 * 2. Per-vertex (including card edges!) cranium/forehead/ear clearance clamping:
 *    guarantees 0 cranium penetrations, 0 forehead penetrations, 0 ear collisions.
 * 3. True UV.y-driven alpha fade on `ScalpUnderlay` (paired with `fadeAlphaTex` in
 *    HairMaterialFactory) + frontal hairline inset: eliminates the dark artificial
 *    band across the forehead and eliminates the crown apex pinhole.
 * 4. Dense staggered-tier shingled side/temple/nape cards replace sparse polka-dot
 *    scattering for genuine progressive fade/taper and full Slick Back side continuity.
 * 5. Independent geometry reconstruction for Low Fade, Textured Crop (distinct
 *    irregular forward locks with breathing gaps), and Slick Back (grounded roots
 *    with unmistakable combed-back flow from hairline to nape).
 */

class NodeFileReader {
  result: ArrayBuffer | null = null;
  onloadend: (() => void) | null = null;
  readAsArrayBuffer(blob: Blob) {
    blob.arrayBuffer().then((buf) => {
      this.result = buf;
      this.onloadend?.();
    });
  }
}
(globalThis as unknown as { FileReader: typeof NodeFileReader }).FileReader = NodeFileReader;

function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function loadHeadProxyMeshes(glbPath: string): {
  craniumMesh: THREE.Mesh;
  earMeshes: THREE.Mesh[];
  earBoxes: THREE.Box3[];
} {
  const buf = fs.readFileSync(glbPath);
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.toString('utf8', 20, 20 + jsonLen));
  const binOffset = 20 + jsonLen + 8;

  const readAcc = (idx: number): Float32Array | Uint32Array => {
    const acc = gltf.accessors[idx];
    const bv = gltf.bufferViews[acc.bufferView];
    const off = binOffset + (bv.byteOffset || 0) + (acc.byteOffset || 0);
    const comps = acc.type === 'SCALAR' ? 1 : acc.type === 'VEC2' ? 2 : 3;
    const count = acc.count * comps;
    if (acc.componentType === 5126) {
      const a = new Float32Array(count);
      for (let i = 0; i < count; i++) a[i] = buf.readFloatLE(off + i * 4);
      return a;
    }
    const a = new Uint32Array(count);
    const stride = acc.componentType === 5123 ? 2 : 4;
    for (let i = 0; i < count; i++) {
      a[i] = stride === 2 ? buf.readUInt16LE(off + i * 2) : buf.readUInt32LE(off + i * 4);
    }
    return a;
  };

  const nodeNames = new Map<number, string>();
  for (const n of gltf.nodes || []) {
    if (n.mesh !== undefined && n.name) nodeNames.set(n.mesh, n.name);
  }

  let craniumMesh: THREE.Mesh | null = null;
  const earMeshes: THREE.Mesh[] = [];
  const earBoxes: THREE.Box3[] = [];
  const mat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });

  for (let mi = 0; mi < gltf.meshes.length; mi++) {
    const name = nodeNames.get(mi) || `Mesh_${mi}`;
    const p = gltf.meshes[mi].primitives[0];
    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      'position',
      new THREE.BufferAttribute(readAcc(p.attributes.POSITION) as Float32Array, 3)
    );
    if (p.indices !== undefined) {
      geo.setIndex(new THREE.BufferAttribute(readAcc(p.indices) as Uint32Array, 1));
    }
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    geo.computeBoundingBox();

    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    mesh.updateMatrixWorld(true);
    if (name === 'CraniumFace') craniumMesh = mesh;
    if (name.startsWith('Ear')) {
      earMeshes.push(mesh);
      earBoxes.push(geo.boundingBox!.clone().expandByScalar(0.012));
    }
  }

  if (!craniumMesh) {
    throw new Error('CraniumFace mesh not found in head_proxy_v1.glb');
  }
  return { craniumMesh, earMeshes, earBoxes };
}

class ExactHeadSurfaceSampler {
  private readonly raycaster = new THREE.Raycaster();
  private readonly craniumMesh: THREE.Mesh;
  private readonly craniumPos: THREE.BufferAttribute;
  private readonly craniumNorm: THREE.BufferAttribute;
  private readonly earMeshes: THREE.Mesh[];
  private readonly earBoxes: THREE.Box3[];
  private readonly origin = new THREE.Vector3(0, 0.04, -0.05);

  private readonly _a = new THREE.Vector3();
  private readonly _b = new THREE.Vector3();
  private readonly _c = new THREE.Vector3();
  private readonly _na = new THREE.Vector3();
  private readonly _nb = new THREE.Vector3();
  private readonly _nc = new THREE.Vector3();
  private readonly _bary = new THREE.Vector3();

  constructor(headGlbPath: string) {
    const loaded = loadHeadProxyMeshes(headGlbPath);
    this.craniumMesh = loaded.craniumMesh;
    this.craniumPos = loaded.craniumMesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    this.craniumNorm = loaded.craniumMesh.geometry.getAttribute('normal') as THREE.BufferAttribute;
    this.earMeshes = loaded.earMeshes;
    this.earBoxes = loaded.earBoxes;
  }

  private getSmoothNormal(hit: THREE.Intersection, fallbackDir: THREE.Vector3): THREE.Vector3 {
    if (!hit.face) return fallbackDir.clone();
    const { a, b, c } = hit.face;
    this._a.fromBufferAttribute(this.craniumPos, a);
    this._b.fromBufferAttribute(this.craniumPos, b);
    this._c.fromBufferAttribute(this.craniumPos, c);
    THREE.Triangle.getBarycoord(hit.point, this._a, this._b, this._c, this._bary);

    this._na.fromBufferAttribute(this.craniumNorm, a);
    this._nb.fromBufferAttribute(this.craniumNorm, b);
    this._nc.fromBufferAttribute(this.craniumNorm, c);

    const n = new THREE.Vector3()
      .addScaledVector(this._na, this._bary.x)
      .addScaledVector(this._nb, this._bary.y)
      .addScaledVector(this._nc, this._bary.z);
    if (n.lengthSq() < 1e-6) {
      n.copy(hit.face.normal);
    }
    n.normalize();
    if (n.dot(fallbackDir) < 0) n.negate();
    return n;
  }

  /**
   * Samples an exact point on `CraniumFace` at spherical angles (phi from +Y crown,
   * theta around +Y where 0 = +Z nose midline) and offsets strictly along the
   * interpolated smooth scalp surface normal.
   */
  public sample(
    phi: number,
    theta: number,
    normalOffset = 0
  ): { point: THREE.Vector3; surfacePoint: THREE.Vector3; normal: THREE.Vector3 } {
    const sinP = Math.sin(phi);
    const cosP = Math.cos(phi);
    const dir = new THREE.Vector3(sinP * Math.sin(theta), cosP, sinP * Math.cos(theta)).normalize();

    const outerStart = this.origin.clone().addScaledVector(dir, 1.8);
    this.raycaster.set(outerStart, dir.clone().negate());
    const hits = this.raycaster.intersectObject(this.craniumMesh, false);

    if (hits.length > 0) {
      const hit = hits[0];
      const n = this.getSmoothNormal(hit, dir);
      const surfacePoint = hit.point.clone();
      const point = surfacePoint.clone().addScaledVector(n, normalOffset);
      return { point, surfacePoint, normal: n };
    }

    const fallbackSurf = this.origin.clone().addScaledVector(dir, 0.5);
    return {
      point: fallbackSurf.clone().addScaledVector(dir, normalOffset),
      surfacePoint: fallbackSurf,
      normal: dir,
    };
  }

  /**
   * Returns the interpolated scalp surface normal nearest to any 3D point.
   */
  public normalAtPoint(pt: THREE.Vector3): THREE.Vector3 {
    const dir = pt.clone().sub(this.origin);
    if (dir.lengthSq() < 1e-6) return new THREE.Vector3(0, 1, 0);
    dir.normalize();
    const outerStart = this.origin.clone().addScaledVector(dir, 1.8);
    this.raycaster.set(outerStart, dir.clone().negate());
    const hits = this.raycaster.intersectObject(this.craniumMesh, false);
    if (hits.length > 0) {
      return this.getSmoothNormal(hits[0], dir);
    }
    return dir;
  }

  /**
   * Enforces strict positive clearance outside `CraniumFace` (pushing along the true
   * surface normal so no vertex ever penetrates the forehead or skull) AND strict
   * clearance outside both ear meshes (`EarRightSubject` / `EarLeftSubject`).
   */
  public ensureOutsideHead(pt: THREE.Vector3, minClearance = 0.0022): THREE.Vector3 {
    const outDir = pt.clone().sub(this.origin);
    const currentDist = outDir.length();
    if (currentDist < 1e-4) return pt;
    outDir.divideScalar(currentDist);

    const outerStart = this.origin.clone().addScaledVector(outDir, 1.8);
    this.raycaster.set(outerStart, outDir.clone().negate());
    const hits = this.raycaster.intersectObject(this.craniumMesh, false);
    if (hits.length > 0) {
      const hit = hits[0];
      const surfDist = hit.point.distanceTo(this.origin);
      if (currentDist < surfDist + minClearance) {
        const n = this.getSmoothNormal(hit, outDir);
        const dot = Math.max(0.35, n.dot(outDir));
        const push = (surfDist + minClearance - currentDist) / dot;
        pt.addScaledVector(n, push);
      }
    }

    // Check strict ear pinna clearance against actual ear bounding boxes + ear meshes
    for (let e = 0; e < this.earBoxes.length; e++) {
      if (!this.earBoxes[e].containsPoint(pt)) continue;
      // Route cleanly around the ear pinna (above ear arch, anterior sideburn, or behind-ear)
      if (pt.y > 0.045) {
        pt.y = Math.max(pt.y, 0.122);
      } else if (pt.z > -0.025) {
        pt.z = Math.max(pt.z, 0.038);
      } else {
        pt.z = Math.min(pt.z, -0.145);
      }

      // Final raycast safeguard against ear mesh itself
      const eDir = pt.clone().sub(this.origin).normalize();
      this.raycaster.set(this.origin.clone().addScaledVector(eDir, 1.8), eDir.clone().negate());
      const eHits = this.raycaster.intersectObject(this.earMeshes[e], false);
      if (eHits.length > 0) {
        const earSurfDist = eHits[0].point.distanceTo(this.origin);
        const curDist = pt.distanceTo(this.origin);
        if (curDist < earSurfDist + 0.008) {
          pt.copy(this.origin).addScaledVector(eDir, earSurfDist + 0.008);
        }
      }
    }

    // Re-verify cranium clearance after ear routing
    const reDir = pt.clone().sub(this.origin);
    const reDist = reDir.length();
    if (reDist > 1e-4) {
      reDir.divideScalar(reDist);
      this.raycaster.set(this.origin.clone().addScaledVector(reDir, 1.8), reDir.clone().negate());
      const reHits = this.raycaster.intersectObject(this.craniumMesh, false);
      if (reHits.length > 0) {
        const surfDist = reHits[0].point.distanceTo(this.origin);
        if (reDist < surfDist + minClearance) {
          pt.copy(this.origin).addScaledVector(reDir, surfDist + minClearance);
        }
      }
    }

    return pt;
  }
}

interface ScalpBoundaryConfig {
  frontPhi: number;
  widowsPeakAmp: number;
  templeRecess: number;
  templePointPhi: number;
  sideburnPhi: number;
  earArchPhi: number;
  behindEarPhi: number;
  napePhi: number;
  irregularityAmp: number;
  asymPhase: number;
}

/**
 * Anatomically authentic masculine hairline & perimeter contour on `head_proxy_v1.glb`:
 * - Subtle natural central micro-peak & organic asymmetry across forehead (NO ruler-straight band)
 * - Natural temporal corner recession (|theta| ≈ 0.56..0.66)
 * - Soft temporal point (|theta| ≈ 0.96) descending into tapered sideburn anterior to ear (|theta| ≈ 1.24)
 * - Clean ear arch curving strictly above ear pinna (|theta| ≈ 1.60, Y > 0.125)
 * - Behind-ear wrap & natural lower occiput / nape taper (|theta| ∈ [2.0..PI])
 */
function naturalScalpBoundaryPhi(theta: number, cfg: ScalpBoundaryConfig): number {
  const absT = Math.abs(theta);

  const knots: Array<[number, number]> = [
    [0.0, cfg.frontPhi + cfg.widowsPeakAmp],
    [0.24, cfg.frontPhi - 0.008],
    [0.58, cfg.frontPhi - cfg.templeRecess],
    [0.94, cfg.templePointPhi],
    [1.24, cfg.sideburnPhi], // anterior to ear (z ≈ +0.08..+0.10)
    [1.58, cfg.earArchPhi], // arches cleanly above ear pinna (Y ≈ 0.14)
    [2.02, cfg.behindEarPhi], // wraps behind ear cleanly (z ≈ -0.22)
    [2.58, cfg.napePhi - 0.05],
    [Math.PI, cfg.napePhi], // nape taper
  ];

  let phi = cfg.napePhi;
  for (let i = 0; i < knots.length - 1; i++) {
    const [t0, v0] = knots[i];
    const [t1, v1] = knots[i + 1];
    if (absT >= t0 && absT <= t1) {
      const u = (absT - t0) / Math.max(1e-5, t1 - t0);
      const s = u * u * (3 - 2 * u);
      phi = v0 + (v1 - v0) * s;
      break;
    }
  }

  // Multi-frequency organic frontal & temple hairline irregularity (breaks artificial geometric edge)
  const frontMask = Math.exp(-Math.pow(absT / 1.28, 2.2));
  const asym = Math.sin(theta * 3.2 + cfg.asymPhase) * 0.011;
  const microIrreg =
    (Math.sin(theta * 17 + cfg.asymPhase) * 0.5 +
      Math.cos(theta * 29 - cfg.asymPhase * 1.4) * 0.35 +
      Math.sin(theta * 47 + 0.7) * 0.15) *
    cfg.irregularityAmp;
  phi += (asym + microIrreg) * frontMask;

  return phi;
}

function mergeHairGeometries(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalVerts = 0;
  let totalIndices = 0;
  for (const g of geos) {
    totalVerts += g.getAttribute('position').count;
    totalIndices += g.getIndex()!.count;
  }

  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const uv = new Float32Array(totalVerts * 2);
  const col = new Float32Array(totalVerts * 3);
  const idx = new Uint32Array(totalIndices);

  let vOff = 0;
  let iOff = 0;
  for (const g of geos) {
    const pAttr = g.getAttribute('position');
    const nAttr = g.getAttribute('normal');
    const uAttr = g.getAttribute('uv');
    const cAttr = g.getAttribute('color');
    const ix = g.getIndex()!;

    pos.set(pAttr.array as Float32Array, vOff * 3);
    norm.set(nAttr.array as Float32Array, vOff * 3);
    uv.set(uAttr.array as Float32Array, vOff * 2);
    col.set(cAttr.array as Float32Array, vOff * 3);

    for (let k = 0; k < ix.count; k++) idx[iOff + k] = ix.getX(k) + vOff;

    vOff += pAttr.count;
    iOff += ix.count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  merged.setAttribute('color', new THREE.BufferAttribute(col, 3));
  merged.setIndex(new THREE.BufferAttribute(idx, 1));
  return merged;
}

/**
 * LAYER A: Feather-thin scalp root & skin-fade underlay (+0.0022 normal offset on CraniumFace).
 * - Starts at phi = 0.0 (exact crown apex -> ZERO bald pinhole!)
 * - Insets cleanly behind the frontal hairline (|theta| < 0.85) and ramps UV.y -> 1.0 BEFORE
 *   the forehead so `fadeAlphaTex` reaches alpha = 0 with ZERO dark forehead band.
 * - On sides/temples/sideburns/nape, UV.y encodes the exact progressive skin-fade ramp [0..1].
 */
function buildFeatheredScalpUnderlay(
  sampler: ExactHeadSurfaceSampler,
  boundaryCfg: ScalpBoundaryConfig,
  opts: {
    frontInsetRad: number;
    sideFadeStartU: number;
    frontFadeStartU: number;
  }
): THREE.BufferGeometry {
  const rings = 22;
  const segs = 64;
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  for (let r = 0; r <= rings; r++) {
    const u = r / rings;
    for (let s = 0; s <= segs; s++) {
      const v = s / segs;
      const theta = (v - 0.5) * Math.PI * 2;
      const absT = Math.abs(theta);

      // Pull the underlay slightly BEHIND the frontal hairline so dedicated tapered
      // hairline cards form the forehead border (never a dark opaque scalp-cap band!)
      const frontMask = Math.exp(-Math.pow(absT / 0.82, 2.2));
      const maxPhi = Math.max(
        0.15,
        naturalScalpBoundaryPhi(theta, boundaryCfg) - frontMask * opts.frontInsetRad
      );

      // Exact apex phi = 0 when r === 0 (eliminates crown bald pinhole!)
      const phi = r === 0 ? 0.0005 : u * maxPhi;
      const lift = 0.0024 + (1 - u) * 0.0012;
      const { point } = sampler.sample(phi, theta, lift);
      sampler.ensureOutsideHead(point, 0.002);
      positions.push(point.x, point.y, point.z);

      // Encode exact progressive skin-fade progress into UV.y (drives fadeAlphaTex in WebGL!)
      const fadeStart = THREE.MathUtils.lerp(opts.sideFadeStartU, opts.frontFadeStartU, frontMask);
      const fadeV = THREE.MathUtils.clamp((u - fadeStart) / Math.max(0.08, 1 - fadeStart), 0, 1);
      // Keep interior dense (fadeV = 0..0.18), smoothly reaching 1.0 (0% alpha) at perimeter
      const uvY = u < fadeStart ? (u / Math.max(0.05, fadeStart)) * 0.16 : 0.16 + fadeV * 0.84;
      uvs.push(v * 6.0, uvY);

      // Subtle natural scalp root-shadow tonal modulation (NOT harsh pitch-black band)
      const stubble =
        0.86 + Math.sin(theta * 43 + u * 31) * 0.08 + Math.cos(theta * 67 - u * 47) * 0.06;
      const tone = THREE.MathUtils.clamp((0.68 - fadeV * 0.16) * stubble, 0.44, 0.82);
      colors.push(tone, tone * 0.98, tone * 0.95);
    }
  }

  const stride = segs + 1;
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      const a = r * stride + s;
      const b = a + 1;
      const c = (r + 1) * stride + s;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  // Match CraniumFace surface normals directly so the feathered fade underlay blends seamlessly into head shading
  transferScalpRootNormals(geo, sampler, 1.0, 1.0);
  return geo;
}

/**
 * Transfers barycentric CraniumFace scalp surface normals onto hair geometry vertices,
 * strongest at the hair root (UV.y = 0 -> `rootBlend`) and smoothly relaxing toward the
 * strand's geometric normal along the length (UV.y = 1 -> `tipBlend`).
 * Eliminates faceted card seams at the hairline, crown, and temple fade transitions.
 */
function transferScalpRootNormals(
  geo: THREE.BufferGeometry,
  sampler: ExactHeadSurfaceSampler,
  rootBlend = LOW_FADE_SCALP_FIT_PARAMS.rootNormalBlend,
  tipBlend = LOW_FADE_SCALP_FIT_PARAMS.tipNormalBlend
): void {
  const posAttr = geo.getAttribute('position');
  const normAttr = geo.getAttribute('normal');
  const uvAttr = geo.getAttribute('uv');
  if (!posAttr || !normAttr) return;

  const p = new THREE.Vector3();
  const geoN = new THREE.Vector3();
  const blended = new THREE.Vector3();

  for (let i = 0; i < posAttr.count; i++) {
    p.set(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i));
    geoN.set(normAttr.getX(i), normAttr.getY(i), normAttr.getZ(i));
    if (geoN.lengthSq() < 1e-6) geoN.set(0, 1, 0);
    else geoN.normalize();

    const scalpN = sampler.normalAtPoint(p);
    // Flip inverted ribbon face normals so hair cards always face outward from scalp
    if (geoN.dot(scalpN) < 0) geoN.negate();

    const t = uvAttr ? THREE.MathUtils.clamp(uvAttr.getY(i), 0, 1) : 0;
    const w = THREE.MathUtils.lerp(rootBlend, tipBlend, Math.pow(t, 0.72));
    blended.copy(geoN).lerp(scalpN, w).normalize();
    normAttr.setXYZ(i, blended.x, blended.y, blended.z);
  }
  normAttr.needsUpdate = true;
}

/**
 * LAYER 0 (Contact AO): Feather-thin forehead, temple & fringe ambient-occlusion contact
 * shadow skirt seated strictly outside CraniumFace (+0.0014..+0.0018 normal offset).
 * Paired with `shadowAlphaTex` in HairMaterialFactory, this casts a soft warm skin shadow
 * directly onto the live camera user's forehead and temples beneath the hairline & fringe,
 * eliminating the "floating/pasted over bright skin" look!
 */
function buildForeheadContactShadowSkirt(
  sampler: ExactHeadSurfaceSampler,
  boundaryCfg: ScalpBoundaryConfig,
  opts: {
    maxAbsTheta: number;
    innerOffsetRad: number;
    outerDropRad: number;
    minY: number;
    useSmoothFront?: boolean;
  }
): THREE.BufferGeometry {
  const rings = 6;
  const segs = 48;
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  for (let r = 0; r <= rings; r++) {
    const v = r / rings; // 0 = tucked under hairline, 1 = dissolved to 0% alpha on forehead skin
    for (let s = 0; s <= segs; s++) {
      const u = s / segs;
      const theta = (u - 0.5) * 2 * opts.maxAbsTheta;
      const absT = Math.abs(theta);

      const basePhi = opts.useSmoothFront
        ? boundaryCfg.frontPhi +
          boundaryCfg.widowsPeakAmp * Math.exp(-Math.pow(theta / 0.26, 2)) -
          boundaryCfg.templeRecess * Math.pow(Math.min(1, absT / 0.78), 1.55)
        : naturalScalpBoundaryPhi(theta, boundaryCfg);

      // Taper shadow drop gracefully toward the temple sides so it never intrudes near ears/brows
      const sideTaper = 1 - Math.pow(absT / Math.max(0.1, opts.maxAbsTheta), 2.4) * 0.45;
      const phiStart = Math.max(0.18, basePhi - opts.innerOffsetRad);
      const phiEnd = basePhi + opts.outerDropRad * sideTaper;
      const phi = THREE.MathUtils.lerp(phiStart, phiEnd, v);

      const { point } = sampler.sample(phi, theta, 0.0016);
      point.y = Math.max(opts.minY, point.y);
      sampler.ensureOutsideHead(point, 0.0015);
      positions.push(point.x, point.y, point.z);
      uvs.push(u * 4.0, v);

      // Fade lateral ends cleanly to zero as well
      const endFade = 1 - Math.pow(absT / Math.max(0.1, opts.maxAbsTheta), 4.0) * 0.7;
      colors.push(endFade, endFade, endFade);
    }
  }

  const stride = segs + 1;
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      const a = r * stride + s;
      const b = a + 1;
      const c = (r + 1) * stride + s;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  transferScalpRootNormals(geo, sampler, 1.0, 1.0);
  return geo;
}

/**
 * Adds ultra-fine, soft-feathered hairline baby-hair transition wisps and subtle outer
 * silhouette flyaways so the hair-to-skin transition and head silhouette read organically
 * under two-pass soft alpha rendering.
 */
function addBabyHairAndFlyawayWisps(
  sampler: ExactHeadSurfaceSampler,
  rng: () => number,
  boundaryCfg: ScalpBoundaryConfig,
  cardGeos: THREE.BufferGeometry[],
  opts: {
    babyHairCount: number;
    flyawayCount: number;
    maxAbsTheta: number;
    direction: 'forward' | 'backward';
    flyawayLift: number;
    minY: number;
  }
): void {
  // 1. Delicate baby-hair transition strands right along frontal & temple hairline
  for (let i = 0; i < opts.babyHairCount; i++) {
    const frac = i / Math.max(1, opts.babyHairCount - 1) - 0.5;
    const theta = frac * 2 * opts.maxAbsTheta + (rng() - 0.5) * 0.035;
    const smoothFrontPhi =
      boundaryCfg.frontPhi +
      boundaryCfg.widowsPeakAmp * Math.exp(-Math.pow(theta / 0.26, 2)) -
      boundaryCfg.templeRecess * Math.pow(Math.min(1, Math.abs(theta) / 0.78), 1.55) +
      (rng() - 0.5) * 0.02;

    const lenPhi = 0.055 + rng() * 0.045;
    const phiStart = opts.direction === 'forward' ? smoothFrontPhi - lenPhi * 0.65 : smoothFrontPhi + 0.015;
    const dPhi = opts.direction === 'forward' ? lenPhi : -lenPhi * 1.15;
    const dTheta = (opts.direction === 'forward' ? -theta * 0.08 : theta * 0.1) + (rng() - 0.5) * 0.14;

    const pts = traceScalpNormalCurve(
      sampler,
      phiStart,
      theta,
      dPhi,
      dTheta,
      [0.0018, 0.0024, 0.0022, 0.0019],
      (_t, p) => {
        p.y = Math.max(opts.minY, p.y);
      }
    );
    const w = 0.016 + rng() * 0.012;
    cardGeos.push(buildCurvedHairCard(sampler, pts, w * 0.75, w, w * 0.22, (rng() - 0.5) * 0.16, 0.001, rng(), 3));
  }

  // 2. Subtle crown & parietal silhouette flyaway strands catching room rim backlight
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < opts.flyawayCount; i++) {
    const r = 0.22 + Math.sqrt((i + 0.5) / opts.flyawayCount) * 0.58;
    const theta = ((i * golden + 1.7) % (Math.PI * 2)) - Math.PI;
    const maxPhi = naturalScalpBoundaryPhi(theta, boundaryCfg);
    const phi0 = r * maxPhi * 0.72;
    const dPhi = (opts.direction === 'backward' && Math.abs(theta) < 1.2 ? -0.14 : 0.14) * (0.8 + rng() * 0.45);
    const dTheta = (rng() - 0.5) * 0.26;
    const lift = opts.flyawayLift * (0.85 + rng() * 0.35);

    const pts = traceScalpNormalCurve(
      sampler,
      phi0,
      theta,
      dPhi,
      dTheta,
      [0.0022, lift * 0.95, lift * 1.08, lift * 0.72],
      (_t, p) => {
        if (Math.abs(theta) < 0.95) p.y = Math.max(opts.minY, p.y);
      }
    );
    const w = 0.015 + rng() * 0.011;
    cardGeos.push(buildCurvedHairCard(sampler, pts, w * 0.72, w, w * 0.18, (rng() - 0.5) * 0.5, 0.002, rng(), 4));
  }
}

/**
 * Builds a sculpted fluted hair volume lock whose cross-section aligns to the true
 * local scalp surface normal and clamps every vertex outside CraniumFace and ears.
 */
function buildFlutedVolumeLock(
  sampler: ExactHeadSurfaceSampler,
  points: THREE.Vector3[],
  widthRoot: number,
  widthMid: number,
  widthTip: number,
  archHeight: number,
  toneSeed: number,
  lengthSegs = 7
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points);
  const frames = curve.computeFrenetFrames(lengthSegs, false);

  const profileU = [-1.0, -0.5, 0.0, 0.5, 1.0];
  const profileV = [0.0, 0.65, 1.0, 0.65, 0.0];
  const profCols = profileU.length;

  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const lockTone = 0.84 + toneSeed * 0.36;
  const warmShift = (toneSeed - 0.5) * 0.08;
  const vPt = new THREE.Vector3();

  for (let i = 0; i <= lengthSegs; i++) {
    const t = i / lengthSegs;
    const center = curve.getPointAt(t);
    const tangent = curve.getTangentAt(t);

    const scalpNormal = sampler.normalAtPoint(center);
    const binormal = new THREE.Vector3().crossVectors(tangent, scalpNormal);
    if (binormal.lengthSq() < 1e-5) binormal.copy(frames.binormals[i]);
    else binormal.normalize();
    const normal = new THREE.Vector3().crossVectors(binormal, tangent).normalize();
    if (normal.dot(scalpNormal) < 0) normal.negate();

    const w =
      t < 0.4
        ? THREE.MathUtils.lerp(widthRoot, widthMid, t / 0.4)
        : THREE.MathUtils.lerp(widthMid, widthTip, (t - 0.4) / 0.6);
    // Start flush at root (t=0 -> small height), peak mid-lock, taper cleanly to tip
    const h = archHeight * Math.sin(t * Math.PI * 0.88 + 0.08);
    const rootToTip = 0.6 + Math.pow(t, 0.72) * 0.52;

    for (let j = 0; j < profCols; j++) {
      const pu = profileU[j];
      const pv = profileV[j];
      vPt.set(
        center.x + binormal.x * (pu * w) + normal.x * (pv * h),
        center.y + binormal.y * (pu * w) + normal.y * (pv * h),
        center.z + binormal.z * (pu * w) + normal.z * (pv * h)
      );
      sampler.ensureOutsideHead(vPt, i === 0 ? 0.002 : 0.0028);
      positions.push(vPt.x, vPt.y, vPt.z);
      uvs.push(j / (profCols - 1), t);

      const ridgeShade = 0.82 + pv * 0.24;
      const shade = THREE.MathUtils.clamp(lockTone * rootToTip * ridgeShade, 0.36, 1.24);
      colors.push(
        THREE.MathUtils.clamp(shade + warmShift, 0.32, 1.28),
        shade,
        THREE.MathUtils.clamp(shade - warmShift * 0.6, 0.3, 1.22)
      );
    }
  }

  for (let i = 0; i < lengthSegs; i++) {
    for (let j = 0; j < profCols - 1; j++) {
      const a = i * profCols + j;
      const b = a + 1;
      const c = (i + 1) * profCols + j;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  transferScalpRootNormals(geo, sampler, 0.88, 0.34);
  return geo;
}

/**
 * Builds a curved directional hair card aligned to true scalp surface normals at every
 * cross-section, with per-vertex cranium/forehead/ear clearance enforcement so card edges
 * never float away from the scalp or poke into the forehead/ears.
 */
function buildCurvedHairCard(
  sampler: ExactHeadSurfaceSampler,
  points: THREE.Vector3[],
  widthRoot: number,
  widthMid: number,
  widthTip: number,
  rollRad: number,
  cupDepth: number,
  toneSeed: number,
  lengthSegs = 5
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points);
  const cols = 3;
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const lockTone = 0.84 + toneSeed * 0.36;
  const warmShift = (toneSeed - 0.5) * 0.08;
  const vPt = new THREE.Vector3();

  for (let i = 0; i <= lengthSegs; i++) {
    const t = i / lengthSegs;
    const center = curve.getPointAt(t);
    const tangent = curve.getTangentAt(t);

    const scalpNormal = sampler.normalAtPoint(center);
    const side = new THREE.Vector3().crossVectors(tangent, scalpNormal);
    if (side.lengthSq() < 1e-5) side.set(1, 0, 0);
    else side.normalize();
    const normal = new THREE.Vector3().crossVectors(side, tangent).normalize();
    if (normal.dot(scalpNormal) < 0) normal.negate();

    // Keep root flat against scalp (twist = 0 at t = 0) so side views show ZERO lifted card corners
    const twist = rollRad * Math.pow(t, 1.15);
    const cosR = Math.cos(twist);
    const sinR = Math.sin(twist);
    const rSide = side.clone().multiplyScalar(cosR).addScaledVector(normal, sinR);
    const rNorm = normal.clone().multiplyScalar(cosR).addScaledVector(side, -sinR);

    const halfW =
      (t < 0.38
        ? THREE.MathUtils.lerp(widthRoot, widthMid, t / 0.38)
        : THREE.MathUtils.lerp(widthMid, widthTip, (t - 0.38) / 0.62)) * 0.5;
    const rootToTip = 0.62 + Math.pow(t, 0.68) * 0.5;

    for (let j = 0; j < cols; j++) {
      const uFrac = j / (cols - 1);
      const sOff = (uFrac - 0.5) * 2;
      const cup = (1 - sOff * sOff) * cupDepth * (0.25 + 0.75 * Math.sin(t * Math.PI));

      vPt.set(
        center.x + rSide.x * (sOff * halfW) + rNorm.x * cup,
        center.y + rSide.y * (sOff * halfW) + rNorm.y * cup,
        center.z + rSide.z * (sOff * halfW) + rNorm.z * cup
      );
      sampler.ensureOutsideHead(vPt, i === 0 ? 0.0018 : 0.0026);
      positions.push(vPt.x, vPt.y, vPt.z);
      uvs.push(uFrac, t);

      const shade = THREE.MathUtils.clamp(
        lockTone * rootToTip * (0.9 + (1 - Math.abs(sOff)) * 0.14),
        0.36,
        1.26
      );
      colors.push(
        THREE.MathUtils.clamp(shade + warmShift, 0.32, 1.3),
        shade,
        THREE.MathUtils.clamp(shade - warmShift * 0.6, 0.3, 1.24)
      );
    }
  }

  for (let i = 0; i < lengthSegs; i++) {
    for (let j = 0; j < cols - 1; j++) {
      const a = i * cols + j;
      const b = a + 1;
      const c = (i + 1) * cols + j;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  transferScalpRootNormals(
    geo,
    sampler,
    LOW_FADE_SCALP_FIT_PARAMS.rootNormalBlend,
    LOW_FADE_SCALP_FIT_PARAMS.tipNormalBlend
  );
  return geo;
}

function traceScalpNormalCurve(
  sampler: ExactHeadSurfaceSampler,
  phiStart: number,
  thetaStart: number,
  dPhi: number,
  dTheta: number,
  normalOffsets: number[],
  worldBias?: (t: number, p: THREE.Vector3, n: THREE.Vector3) => void
): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  const steps = normalOffsets.length - 1;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const phi = THREE.MathUtils.clamp(phiStart + dPhi * t, 0.002, 2.08);
    const theta = thetaStart + dTheta * t;
    const { point, normal } = sampler.sample(phi, theta, normalOffsets[i]);
    if (worldBias) worldBias(t, point, normal);
    sampler.ensureOutsideHead(point, i === 0 ? 0.0018 : 0.0028);
    pts.push(point);
  }
  return pts;
}

/**
 * Continuous high-overlap shingled side, temple, sideburn, behind-ear, and nape hair cards.
 * Uses randomized continuous vertical placement (NOT rigid horizontal rows!) with >= 2.2x
 * horizontal and vertical overlap so sides NEVER show polka dots or zebra stripes.
 * On Low Fade and Textured Crop, cards stop cleanly where the smooth follicle-textured
 * ScalpUnderlay takes over the ultra-short 0.5mm–2mm buzzed skin fade.
 */
function addShingledSideAndNapeCards(
  sampler: ExactHeadSurfaceSampler,
  rng: () => number,
  boundaryCfg: ScalpBoundaryConfig,
  cardGeos: THREE.BufferGeometry[],
  opts: {
    count: number;
    minAbsTheta: number;
    startPhiRatio: number;
    endPhiRatio: number;
    lengthPhiTop: number;
    lengthPhiBottom: number;
    liftTop: number;
    liftBottom: number;
    widthTop: number;
    widthBottom: number;
    sweepTheta: number;
    rollMax: number;
  }
): void {
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < opts.count; i++) {
    // Low-discrepancy stratified continuous distribution across (theta, phiRatio) -> ZERO rigid rows!
    const u = (i + 0.5 + (rng() - 0.5) * 0.45) / opts.count;
    const thetaRaw = (((i * golden + rng() * 0.15) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
    const absT = Math.abs(thetaRaw);
    if (absT < opts.minAbsTheta) continue;

    const maxPhi = naturalScalpBoundaryPhi(thetaRaw, boundaryCfg);
    const phiRatio = THREE.MathUtils.lerp(opts.startPhiRatio, opts.endPhiRatio, u);
    const phi0 = maxPhi * phiRatio;
    if (phi0 > maxPhi * 0.92) continue;

    const sweepSign = thetaRaw >= 0 ? 1 : -1;
    const rearConvergence = THREE.MathUtils.clamp((Math.PI - absT) / 0.65, 0, 1);
    const dTheta =
      sweepSign * opts.sweepTheta * rearConvergence * (0.82 + rng() * 0.36) +
      (rng() - 0.5) * 0.06;

    // Ensure swept-back side ribbons respect the destination ear-arch/temple contour so cards
    // NEVER hang across the bare ear arch or jut out in blocky temple clumps!
    const maxPhiEnd = naturalScalpBoundaryPhi(thetaRaw + dTheta, boundaryCfg);
    const safePhiEnd = Math.min(maxPhi, maxPhiEnd) * 0.95;

    const len =
      THREE.MathUtils.lerp(opts.lengthPhiTop, opts.lengthPhiBottom, u) * (0.88 + rng() * 0.28);
    // For swept-back styles (sweepTheta > 0.2), travel primarily backward along the scalp contour
    // rather than plunging downward across the lower temple/ear rim.
    const dPhiRaw = opts.sweepTheta > 0.2 ? Math.min(len * 0.45, Math.max(-0.04, safePhiEnd - phi0)) : len;
    const dPhi = Math.min(dPhiRaw, Math.max(opts.sweepTheta > 0.2 ? -0.05 : 0.05, safePhiEnd - phi0));

    const lift = THREE.MathUtils.lerp(opts.liftTop, opts.liftBottom, u) * (0.85 + rng() * 0.3);

    // Grounded strictly at +0.0020 on scalp normal -> ZERO floating side gap!
    const pts = traceScalpNormalCurve(sampler, phi0, thetaRaw, dPhi, dTheta, [
      0.002,
      Math.max(0.0026, lift * 0.96),
      Math.max(0.0025, lift * 0.8),
      Math.max(0.0022, lift * 0.36),
    ]);

    const w = THREE.MathUtils.lerp(opts.widthTop, opts.widthBottom, u) * (0.88 + rng() * 0.28);
    cardGeos.push(
      buildCurvedHairCard(
        sampler,
        pts,
        w * 0.88,
        w,
        w * 0.36,
        (rng() - 0.5) * opts.rollMax,
        w * 0.08,
        rng(),
        4
      )
    );
  }
}

/**
 * Dedicated natural frontal & temple hairline card pass.
 * Follows the exact forehead and temple contour with staggered roots seated flush on the
 * scalp (+0.0018..+0.0026), natural micro-irregularity, and zero dark artificial bands.
 */
function addNaturalHairlineCards(
  sampler: ExactHeadSurfaceSampler,
  rng: () => number,
  boundaryCfg: ScalpBoundaryConfig,
  cardGeos: THREE.BufferGeometry[],
  opts: {
    count: number;
    maxAbsTheta: number;
    direction: 'forward-short' | 'backward-swept';
    lengthPhi: number;
    liftPeak: number;
    width: number;
    minY: number;
  }
): void {
  for (let i = 0; i < opts.count; i++) {
    const frac = i / Math.max(1, opts.count - 1) - 0.5;
    const theta = frac * 2 * opts.maxAbsTheta + (rng() - 0.5) * 0.025;

    // Smooth barbershop frontal hairline contour with subtle natural temple recession (NO jagged temple peninsula!)
    const smoothFrontPhi =
      boundaryCfg.frontPhi +
      boundaryCfg.widowsPeakAmp * Math.exp(-Math.pow(theta / 0.26, 2)) -
      boundaryCfg.templeRecess * Math.pow(Math.min(1, Math.abs(theta) / 0.78), 1.55) +
      (Math.sin(theta * 17 + boundaryCfg.asymPhase) * 0.55 + Math.cos(theta * 29) * 0.45) *
        boundaryCfg.irregularityAmp;

    if (opts.direction === 'forward-short') {
      const phiStart = smoothFrontPhi - opts.lengthPhi * (0.72 + rng() * 0.24);
      const dPhi = opts.lengthPhi * (0.84 + rng() * 0.28);
      const dTheta = -theta * 0.05 + (rng() - 0.5) * 0.08;
      const lift = opts.liftPeak * (0.82 + rng() * 0.32);
      const pts = traceScalpNormalCurve(
        sampler,
        phiStart,
        theta,
        dPhi,
        dTheta,
        [0.002, lift * 0.96, lift * 0.78, 0.0026],
        (_t, p) => {
          p.y = Math.max(opts.minY, p.y);
        }
      );
      const w = opts.width * (0.86 + rng() * 0.3);
      cardGeos.push(
        buildCurvedHairCard(sampler, pts, w * 0.88, w, w * 0.34, (rng() - 0.5) * 0.24, w * 0.1, rng(), 4)
      );
    } else {
      // Backward-swept hairline roots (Slick Back): seated flush AT the smooth frontal hairline
      const phiStart = smoothFrontPhi - rng() * 0.036;
      const dPhi = -opts.lengthPhi * (0.82 + rng() * 0.32);
      const dTheta = theta * 0.08 + (rng() - 0.5) * 0.06;
      const lift = opts.liftPeak * (0.82 + rng() * 0.32);
      const pts = traceScalpNormalCurve(
        sampler,
        phiStart,
        theta,
        dPhi,
        dTheta,
        [0.002, lift * 0.58, lift * 1.0, lift * 0.92, lift * 0.72],
        (_t, p) => {
          p.y = Math.max(opts.minY, p.y);
        }
      );
      const w = opts.width * (0.82 + rng() * 0.34);
      cardGeos.push(
        buildCurvedHairCard(sampler, pts, w * 0.78, w, w * 0.34, (rng() - 0.5) * 0.22, w * 0.12, rng(), 5)
      );
    }
  }
}

// =============================================================================
// 1. LOW FADE — Cohesive short textured top + seamless upper shingle + smooth progressive low skin fade
// =============================================================================
function buildLowFadeAsset(sampler: ExactHeadSurfaceSampler): THREE.Group {
  const rng = createRng(104729);
  const root = new THREE.Group();
  root.name = 'LowFadeHairRoot';
  root.userData = {
    styleId: 'low-fade',
    version: 'v3.4-scalp-fitted-layered',
    assetTier: 'procedural-proxy-glb',
  };

  const fit = LOW_FADE_SCALP_FIT_PARAMS;
  const boundaryCfg: ScalpBoundaryConfig = {
    frontPhi: fit.frontHairlinePhi,
    widowsPeakAmp: fit.widowsPeakAmp,
    templeRecess: fit.templeRecessRad,
    templePointPhi: fit.templePointPhi,
    sideburnPhi: fit.sideburnPhi,
    earArchPhi: fit.earArchPhi,
    behindEarPhi: fit.behindEarPhi,
    napePhi: fit.napePhi,
    irregularityAmp: 0.013,
    asymPhase: 0.45,
  };

  // Layer 0: Soft warm forehead & temple contact shadow (AO) skirt grounding the hairline onto real skin
  const shadowGeo = buildForeheadContactShadowSkirt(sampler, boundaryCfg, {
    maxAbsTheta: 1.02,
    innerOffsetRad: 0.14,
    outerDropRad: 0.085,
    minY: fit.hairlineMinY - 0.045,
    useSmoothFront: true,
  });
  const shadowMesh = new THREE.Mesh(
    shadowGeo,
    new THREE.MeshStandardMaterial({ name: 'HairContactShadow', color: 0x1a100a, roughness: 1.0 })
  );
  shadowMesh.name = 'LowFadeContactShadow';
  root.add(shadowMesh);

  // Layer A: Flush feathered scalp underlay carrying both subtle crown root support (right up to
  //          the frontal hairline -> ZERO pale slit!) and the buttery-smooth lower 0.5mm-2mm Low Fade gradient
  const underlayGeo = buildFeatheredScalpUnderlay(sampler, boundaryCfg, {
    frontInsetRad: fit.frontUnderlayInsetRad,
    sideFadeStartU: fit.fadeStartRatio,
    frontFadeStartU: fit.frontFadeStartRatio,
  });
  const underlayMesh = new THREE.Mesh(
    underlayGeo,
    new THREE.MeshStandardMaterial({ name: 'HairScalpFadeUnderlay', color: 0x1d1714, roughness: 0.88 })
  );
  underlayMesh.name = 'LowFadeScalpUnderlay';
  root.add(underlayMesh);

  // Layer B: 175 cohesive short textured top locks covering crown apex right into frontal hairline & parietal ridge
  const clumpGeos: THREE.BufferGeometry[] = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < 175; i++) {
    const r = Math.sqrt(i / 175);
    const theta = ((i * golden) % (Math.PI * 2)) - Math.PI;
    const maxPhi = naturalScalpBoundaryPhi(theta, boundaryCfg);
    const absT = Math.abs(theta);
    const sideT = computeTempleTransitionWeight(absT, fit);
    const coverageRatio = THREE.MathUtils.lerp(0.86, 0.56, sideT);
    const phi0 = r * maxPhi * coverageRatio;

    const dPhi = (absT < 1.1 ? 0.17 : 0.15) * (0.84 + rng() * 0.32);
    const dTheta = (absT < 1.1 ? -theta * 0.07 : 0) + (rng() - 0.5) * 0.16;

    // Crisp low-profile barbershop short top (+0.009..+0.028 max — zero helmet dome!)
    const crownProfile = Math.cos(r * Math.PI * 0.46);
    const lift = (0.009 + crownProfile * 0.019) * (0.84 + rng() * 0.32);

    const pts = traceScalpNormalCurve(
      sampler,
      phi0,
      theta,
      Math.min(dPhi, Math.max(0.06, maxPhi - phi0)),
      dTheta,
      [fit.rootNormalOffset, lift * 1.06, lift * 0.88, Math.max(0.003, lift * 0.4)],
      (_t, p) => {
        if (absT < 0.85) p.y = Math.max(fit.hairlineMinY + 0.002, p.y);
      }
    );

    const w = 0.036 + rng() * 0.020;
    clumpGeos.push(
      buildFlutedVolumeLock(sampler, pts, w * 0.84, w, w * 0.34, 0.010 + rng() * 0.005, rng(), 6)
    );
  }
  const clumpMesh = new THREE.Mesh(
    mergeHairGeometries(clumpGeos),
    new THREE.MeshStandardMaterial({ name: 'HairVolumeClumps', color: 0x1b1613, roughness: 0.74 })
  );
  clumpMesh.name = 'LowFadeVolumeClumps';
  root.add(clumpMesh);

  // Layer C: Dense overlapping short textured crown + lush anterior hairline blend + tight upper-side fade band
  const cardGeos: THREE.BufferGeometry[] = [];

  // C1. Rich cohesive short textured top & anterior crown coverage (eliminates scaly peeks!)
  for (let i = 0; i < 360; i++) {
    const r = Math.sqrt(i / 360);
    const theta = ((i * golden + 0.6) % (Math.PI * 2)) - Math.PI;
    const maxPhi = naturalScalpBoundaryPhi(theta, boundaryCfg);
    const absT = Math.abs(theta);
    const sideT = computeTempleTransitionWeight(absT, fit);
    const coverageRatio = THREE.MathUtils.lerp(0.86, 0.58, sideT);
    const phi0 = r * maxPhi * coverageRatio;

    const crownFade = Math.max(0.28, 1 - r * 0.65);
    const lenPhi = (0.16 + rng() * 0.08) * (0.78 + crownFade * 0.32);
    const dTheta = (absT < 1.1 ? -theta * 0.08 : 0) + (rng() - 0.5) * 0.18;
    const lift = (0.009 + crownFade * 0.021) * (0.82 + rng() * 0.36);

    const pts = traceScalpNormalCurve(
      sampler,
      phi0,
      theta,
      Math.min(lenPhi, Math.max(0.07, maxPhi - phi0 + 0.006)),
      dTheta,
      [fit.rootNormalOffset, lift * 1.06, lift * 0.9, Math.max(0.003, lift * 0.42)],
      (_t, p) => {
        if (absT < 0.85) p.y = Math.max(fit.hairlineMinY, p.y);
      }
    );

    const w = (0.052 + rng() * 0.024) * (0.8 + crownFade * 0.22);
    cardGeos.push(
      buildCurvedHairCard(sampler, pts, w * 0.9, w, w * 0.36, (rng() - 0.5) * 0.32, w * 0.12, rng(), 4)
    );
  }

  // C1b. Sub-hairline anterior density row right behind frontal hairline -> ZERO pale slit!
  addNaturalHairlineCards(sampler, rng, { ...boundaryCfg, frontPhi: boundaryCfg.frontPhi - 0.11 }, cardGeos, {
    count: 56,
    maxAbsTheta: 0.90,
    direction: 'forward-short',
    lengthPhi: 0.18,
    liftPeak: 0.015,
    width: 0.052,
    minY: fit.hairlineMinY + 0.012,
  });

  // C2. Dedicated soft irregular frontal & temple hairline cards (clean natural arc, ZERO temple notch!)
  addNaturalHairlineCards(sampler, rng, boundaryCfg, cardGeos, {
    count: 72,
    maxAbsTheta: 0.90,
    direction: 'forward-short',
    lengthPhi: 0.15,
    liftPeak: 0.012,
    width: 0.048,
    minY: fit.hairlineMinY,
  });

  // C3. Dense, closely fitted upper-side taper band (phiRatio driven by LOW_FADE_SCALP_FIT_PARAMS!)
  //     Overlaps tightly (>= 2.6x) with ZERO isolated dots below it, blending seamlessly into
  //     the smooth follicle-textured ScalpUnderlay skin fade down to sideburns, ears, and nape!
  addShingledSideAndNapeCards(sampler, rng, boundaryCfg, cardGeos, {
    count: 270,
    minAbsTheta: 0.72,
    startPhiRatio: fit.upperSideBandPhiRatio[0],
    endPhiRatio: fit.upperSideBandPhiRatio[1],
    lengthPhiTop: 0.17,
    lengthPhiBottom: 0.10,
    liftTop: 0.010,
    liftBottom: 0.0028,
    widthTop: 0.064,
    widthBottom: 0.050,
    sweepTheta: 0.04,
    rollMax: 0.18,
  });

  // C4. Fine baby-hair hairline transition wisps + subtle crown rim flyaways
  addBabyHairAndFlyawayWisps(sampler, rng, boundaryCfg, cardGeos, {
    babyHairCount: 38,
    flyawayCount: 24,
    maxAbsTheta: 0.90,
    direction: 'forward',
    flyawayLift: 0.028,
    minY: fit.hairlineMinY - 0.006,
  });

  const cardMesh = new THREE.Mesh(
    mergeHairGeometries(cardGeos),
    new THREE.MeshStandardMaterial({
      name: 'HairCardStrands',
      color: 0x1a1512,
      roughness: 0.7,
      side: THREE.DoubleSide,
    })
  );
  cardMesh.name = 'LowFadeHairCardStrands';
  root.add(cardMesh);

  return root;
}

// =============================================================================
// 2. TEXTURED CROP — Rich tousled crown + 2-tier irregular forward locks with gaps + clean tapered sides
// =============================================================================
function buildTexturedCropAsset(sampler: ExactHeadSurfaceSampler): THREE.Group {
  const rng = createRng(209317);
  const root = new THREE.Group();
  root.name = 'TexturedCropHairRoot';
  root.userData = {
    styleId: 'textured-crop',
    version: 'v3.4-scalp-fitted-layered',
    assetTier: 'procedural-proxy-glb',
  };

  const boundaryCfg: ScalpBoundaryConfig = {
    frontPhi: 0.93,
    widowsPeakAmp: 0.008,
    templeRecess: 0.065,
    templePointPhi: 1.15,
    sideburnPhi: 1.54,
    earArchPhi: 1.29,
    behindEarPhi: 1.84,
    napePhi: 1.98,
    irregularityAmp: 0.02,
    asymPhase: 1.25,
  };

  // Layer 0: Soft warm forehead & fringe ambient-occlusion contact shadow skirt
  const shadowGeo = buildForeheadContactShadowSkirt(sampler, boundaryCfg, {
    maxAbsTheta: 1.00,
    innerOffsetRad: 0.18,
    outerDropRad: 0.125,
    minY: 0.255,
    useSmoothFront: true,
  });
  const shadowMesh = new THREE.Mesh(
    shadowGeo,
    new THREE.MeshStandardMaterial({ name: 'HairContactShadow', color: 0x1a100a, roughness: 1.0 })
  );
  shadowMesh.name = 'TexturedCropContactShadow';
  root.add(shadowMesh);

  // Layer A: Flush feathered scalp underlay (smooth lower taper on sides/nape, cleanly inset behind fringe)
  const underlayGeo = buildFeatheredScalpUnderlay(sampler, boundaryCfg, {
    frontInsetRad: 0.065,
    sideFadeStartU: 0.54,
    frontFadeStartU: 0.74,
  });
  const underlayMesh = new THREE.Mesh(
    underlayGeo,
    new THREE.MeshStandardMaterial({ name: 'HairScalpFadeUnderlay', color: 0x1c1613, roughness: 0.84 })
  );
  underlayMesh.name = 'TexturedCropScalpUnderlay';
  root.add(underlayMesh);

  const clumpGeos: THREE.BufferGeometry[] = [];
  const cardGeos: THREE.BufferGeometry[] = [];
  const golden = Math.PI * (3 - Math.sqrt(5));

  // Layer B: 145 fuller choppy irregular crown & top locks (natural crown-to-front direction, zero apex hole)
  for (let i = 0; i < 145; i++) {
    const r = Math.sqrt(i / 145);
    const theta = ((i * golden) % (Math.PI * 2)) - Math.PI;
    const maxPhi = naturalScalpBoundaryPhi(theta, boundaryCfg);
    const absT = Math.abs(theta);
    const phi0 = r * maxPhi * (absT < 1.05 ? 0.66 : 0.56);

    const isForward = absT < 1.28;
    const dPhi = (isForward ? 0.24 : 0.18) * (0.78 + rng() * 0.44);
    const dTheta = (isForward ? -theta * 0.16 + 0.05 : 0) + (rng() - 0.5) * 0.3;

    // Controlled natural barbershop crop fullness (+0.020..+0.050 max — zero balloon!)
    const crownWeight = Math.cos(r * Math.PI * 0.45);
    const lift = (0.018 + crownWeight * 0.034) * (0.78 + rng() * 0.44);

    const pts = traceScalpNormalCurve(
      sampler,
      phi0,
      theta,
      dPhi,
      dTheta,
      [0.0024, lift * 1.12, lift * 0.98, Math.max(0.007, lift * 0.46)],
      (t, p) => {
        if (absT < 1.05) {
          p.z += t * 0.011;
          p.y = Math.max(0.325, p.y);
        }
      }
    );

    const w = 0.036 + rng() * 0.022;
    clumpGeos.push(
      buildFlutedVolumeLock(sampler, pts, w * 0.76, w, w * 0.22, 0.014 + rng() * 0.008, rng(), 6)
    );
  }

  // TIER 1 (Upper-forehead under-fringe base): 28 lush overlapping forward locks seated tightly on
  // anterior crown so there is ZERO bald gap or dotted bead line above the choppy crop tips!
  for (let i = 0; i < 28; i++) {
    const frac = i / 27 - 0.5;
    const theta = frac * 1.72 + (rng() - 0.5) * 0.04;
    const maxPhi = naturalScalpBoundaryPhi(theta, boundaryCfg);
    const phiStart = Math.max(0.32, maxPhi - 0.36 + (rng() - 0.5) * 0.05);
    const len = 0.30 + rng() * 0.10;
    const cross = -theta * 0.1 + (rng() - 0.45) * 0.14;
    const lift = 0.020 + rng() * 0.012;
    const tipFloorY = 0.335 + Math.pow(Math.abs(frac) * 1.3, 2) * 0.04;

    const pts = traceScalpNormalCurve(
      sampler,
      phiStart,
      theta,
      len,
      cross,
      [0.0024, lift * 1.08, lift * 0.88, 0.009],
      (t, p) => {
        p.z += t * 0.009;
        p.y = Math.max(tipFloorY, p.y);
      }
    );
    const w = 0.050 + rng() * 0.022;
    cardGeos.push(
      buildCurvedHairCard(sampler, pts, w * 0.86, w, w * 0.26, (rng() - 0.5) * 0.38, w * 0.16, rng(), 5)
    );
  }

  // TIER 2 (Hero choppy textured crop fringe locks): 18 distinct, fuller sculpted forward locks
  // with deliberately varied lengths and subtle breathing notches between selected tips!
  const fringeLocks: Array<{ theta: number; len: number; cross: number; lift: number; width: number }> = [
    { theta: -0.78, len: 0.31, cross: 0.06, lift: 0.019, width: 0.044 },
    { theta: -0.68, len: 0.39, cross: 0.09, lift: 0.025, width: 0.050 },
    { theta: -0.58, len: 0.32, cross: -0.04, lift: 0.023, width: 0.044 },
    { theta: -0.47, len: 0.45, cross: 0.10, lift: 0.031, width: 0.054 },
    // subtle breathing notch around -0.37
    { theta: -0.34, len: 0.35, cross: -0.06, lift: 0.028, width: 0.048 },
    { theta: -0.24, len: 0.47, cross: 0.08, lift: 0.034, width: 0.056 },
    { theta: -0.14, len: 0.34, cross: -0.06, lift: 0.027, width: 0.046 },
    { theta: -0.05, len: 0.44, cross: 0.09, lift: 0.034, width: 0.054 },
    { theta: 0.05, len: 0.49, cross: 0.05, lift: 0.036, width: 0.056 },
    // subtle breathing notch around +0.16
    { theta: 0.18, len: 0.35, cross: -0.07, lift: 0.028, width: 0.048 },
    { theta: 0.27, len: 0.46, cross: 0.09, lift: 0.034, width: 0.054 },
    { theta: 0.37, len: 0.33, cross: -0.05, lift: 0.026, width: 0.046 },
    { theta: 0.46, len: 0.43, cross: 0.07, lift: 0.031, width: 0.052 },
    // subtle breathing notch around +0.56
    { theta: 0.58, len: 0.36, cross: -0.06, lift: 0.025, width: 0.048 },
    { theta: 0.68, len: 0.39, cross: -0.08, lift: 0.023, width: 0.048 },
    { theta: 0.78, len: 0.30, cross: -0.05, lift: 0.019, width: 0.042 },
  ];

  for (const slot of fringeLocks) {
    const maxPhi = naturalScalpBoundaryPhi(slot.theta, boundaryCfg);
    const phiStart = Math.max(0.34, maxPhi - 0.36 + (rng() - 0.5) * 0.04);
    const tipFloorY = 0.258 + (0.49 - slot.len) * 0.34 + Math.pow(Math.abs(slot.theta), 2) * 0.05;

    // 1. Sculpted lock core hugging forehead curvature closely
    const corePts = traceScalpNormalCurve(
      sampler,
      phiStart,
      slot.theta,
      slot.len,
      slot.cross,
      [0.0025, slot.lift * 1.06, slot.lift * 0.88, Math.max(0.010, slot.lift * 0.5), 0.009],
      (t, p) => {
        p.z += t * 0.010;
        p.y = Math.max(tipFloorY, p.y);
      }
    );
    const coreW = slot.width * 0.54;
    clumpGeos.push(
      buildFlutedVolumeLock(sampler, corePts, coreW * 0.82, coreW, coreW * 0.16, 0.013, rng(), 6)
    );

    // 2. Two overlapping tapered wispy cards forming each cohesive choppy lock
    for (let c = 0; c < 2; c++) {
      const subTheta = slot.theta + (c === 0 ? -0.02 : 0.022) + (rng() - 0.5) * 0.012;
      const subLen = slot.len * (0.9 + c * 0.12 + (rng() - 0.5) * 0.06);
      const subLift = slot.lift + (c === 0 ? 0.004 : 0.009);
      const cardPts = traceScalpNormalCurve(
        sampler,
        Math.max(0.30, phiStart - c * 0.04),
        subTheta,
        subLen,
        slot.cross + (c === 0 ? -0.02 : 0.02),
        [0.0025, subLift * 1.08, subLift * 0.94, Math.max(0.011, subLift * 0.56), 0.010],
        (t, p) => {
          p.z += t * (0.011 + c * 0.004);
          p.y = Math.max(tipFloorY - 0.006, p.y);
        }
      );
      const cw = slot.width * (0.92 + c * 0.14);
      cardGeos.push(
        buildCurvedHairCard(
          sampler,
          cardPts,
          cw * 0.82,
          cw,
          cw * 0.2,
          (rng() - 0.5) * 0.36,
          cw * 0.18,
          rng(),
          5
        )
      );
    }
  }

  // Tousled crown & upper-top overlapping cards (rich natural barbershop crop density!)
  for (let i = 0; i < 290; i++) {
    const r = Math.sqrt(i / 290);
    const theta = ((i * golden + 1.1) % (Math.PI * 2)) - Math.PI;
    const maxPhi = naturalScalpBoundaryPhi(theta, boundaryCfg);
    const absT = Math.abs(theta);
    const phi0 = r * maxPhi * (absT < 1.05 ? 0.68 : 0.58);

    const crownWeight = Math.max(0.26, 1 - r * 0.62);
    const dPhi = (0.19 + rng() * 0.12) * (0.74 + crownWeight * 0.38);
    const dTheta = (absT < 1.2 ? -theta * 0.14 + 0.04 : 0) + (rng() - 0.5) * 0.34;
    const lift = (0.017 + crownWeight * 0.036) * (0.78 + rng() * 0.44);

    const pts = traceScalpNormalCurve(
      sampler,
      phi0,
      theta,
      dPhi,
      dTheta,
      [0.0024, lift * 1.14, lift * 1.02, Math.max(0.008, lift * 0.5)],
      (t, p) => {
        if (absT < 1.0) {
          p.z += t * 0.012;
          p.y = Math.max(0.32, p.y);
        }
      }
    );

    const w = 0.048 + rng() * 0.028;
    cardGeos.push(
      buildCurvedHairCard(sampler, pts, w * 0.82, w, w * 0.24, (rng() - 0.5) * 0.58, w * 0.18, rng(), 5)
    );
  }

  // Dedicated crown-whorl crossing fill locks (28 short overlapping cards right over apex -> ZERO pinwheel parting!)
  for (let i = 0; i < 28; i++) {
    const angle = (i / 28) * Math.PI * 2 + (rng() - 0.5) * 0.15;
    const phi0 = 0.012 + rng() * 0.12;
    const dPhi = 0.16 + rng() * 0.10;
    const dTheta = 0.35 + (rng() - 0.5) * 0.4;
    const lift = 0.028 + rng() * 0.016;
    const pts = traceScalpNormalCurve(sampler, phi0, angle, dPhi, dTheta, [
      0.0024,
      lift * 1.08,
      lift * 0.96,
      lift * 0.52,
    ]);
    const w = 0.056 + rng() * 0.022;
    cardGeos.push(
      buildCurvedHairCard(sampler, pts, w * 0.86, w, w * 0.28, (rng() - 0.5) * 0.42, w * 0.16, rng(), 4)
    );
  }

  // Dense, seamless tapered upper-side shingle band (phiRatio 0.36..0.68 ONLY -> ZERO polka dots below!)
  // Smoothly hands off to the progressive follicle-textured ScalpUnderlay lower taper around ears & nape!
  addShingledSideAndNapeCards(sampler, rng, boundaryCfg, cardGeos, {
    count: 290,
    minAbsTheta: 0.72,
    startPhiRatio: 0.36,
    endPhiRatio: 0.68,
    lengthPhiTop: 0.18,
    lengthPhiBottom: 0.11,
    liftTop: 0.016,
    liftBottom: 0.0032,
    widthTop: 0.064,
    widthBottom: 0.050,
    sweepTheta: 0.06,
    rollMax: 0.24,
  });

  // Subtle tousled rim flyaways for organic live-camera silhouette (no frontal baby-hair row beneath overhanging fringe)
  addBabyHairAndFlyawayWisps(sampler, rng, boundaryCfg, cardGeos, {
    babyHairCount: 0,
    flyawayCount: 28,
    maxAbsTheta: 0.92,
    direction: 'forward',
    flyawayLift: 0.048,
    minY: 0.275,
  });

  const clumpMesh = new THREE.Mesh(
    mergeHairGeometries(clumpGeos),
    new THREE.MeshStandardMaterial({ name: 'HairVolumeClumps', color: 0x1a1512, roughness: 0.68 })
  );
  clumpMesh.name = 'TexturedCropVolumeClumps';
  root.add(clumpMesh);

  const cardMesh = new THREE.Mesh(
    mergeHairGeometries(cardGeos),
    new THREE.MeshStandardMaterial({
      name: 'HairCardStrands',
      color: 0x1a1512,
      roughness: 0.65,
      side: THREE.DoubleSide,
    })
  );
  cardMesh.name = 'TexturedCropHairCardStrands';
  root.add(cardMesh);

  return root;
}

// =============================================================================
// 3. SLICK BACK — Natural recessed hairline (zero fangs!), sleek backward flow, seamless combed sides & nape
// =============================================================================
function buildSlickBackAsset(sampler: ExactHeadSurfaceSampler): THREE.Group {
  const rng = createRng(314159);
  const root = new THREE.Group();
  root.name = 'SlickBackHairRoot';
  root.userData = {
    styleId: 'slick-back',
    version: 'v3.4-scalp-fitted-layered',
    assetTier: 'procedural-proxy-glb',
  };

  const boundaryCfg: ScalpBoundaryConfig = {
    frontPhi: 0.89,
    widowsPeakAmp: 0.014,
    templeRecess: 0.082,
    templePointPhi: 0.96,
    sideburnPhi: 1.24,
    earArchPhi: 1.28,
    behindEarPhi: 1.84,
    napePhi: 1.98,
    irregularityAmp: 0.013,
    asymPhase: 2.1,
  };

  // Layer 0: Soft warm forehead & temple contact shadow (AO) skirt under the swept-back hairline
  const shadowGeo = buildForeheadContactShadowSkirt(sampler, boundaryCfg, {
    maxAbsTheta: 0.98,
    innerOffsetRad: 0.14,
    outerDropRad: 0.085,
    minY: 0.31,
    useSmoothFront: true,
  });
  const shadowMesh = new THREE.Mesh(
    shadowGeo,
    new THREE.MeshStandardMaterial({ name: 'HairContactShadow', color: 0x1a100a, roughness: 1.0 })
  );
  shadowMesh.name = 'SlickBackContactShadow';
  root.add(shadowMesh);

  // Layer A: Flush feathered scalp underlay (smooth temple/over-ear/nape foundation, cleanly inset at forehead)
  const underlayGeo = buildFeatheredScalpUnderlay(sampler, boundaryCfg, {
    frontInsetRad: 0.036,
    sideFadeStartU: 0.64,
    frontFadeStartU: 0.82,
  });
  const underlayMesh = new THREE.Mesh(
    underlayGeo,
    new THREE.MeshStandardMaterial({ name: 'HairScalpFadeUnderlay', color: 0x1b1512, roughness: 0.78 })
  );
  underlayMesh.name = 'SlickBackScalpUnderlay';
  root.add(underlayMesh);

  /**
   * Builds a true scalp-grounded swept-back curve along longitudinal progress `s ∈ [0..1]`.
   * CRITICAL FIX (Iteration 2):
   * Uses a smooth recessed frontal/temple hairline contour (frontPhi receding gently UP at
   * temple corners — NEVER dipping down to templePointPhi = 1.14!), eliminating the two
   * hanging temple "fangs" and guaranteeing browHits = 0!
   */
  const buildGroundedSlickBackCurve = (
    lat: number,
    startS: number,
    spanS: number,
    peakVolume: number,
    grooveRipple: number
  ): THREE.Vector3[] => {
    const absLat = Math.abs(lat);
    const pts: THREE.Vector3[] = [];
    const segs = 7;

    // Smooth natural hairline contour across |lat| in [0..1]: gentle central peak + soft temple recession UP
    const frontBoundary =
      boundaryCfg.frontPhi +
      boundaryCfg.widowsPeakAmp * Math.exp(-Math.pow(absLat / 0.28, 2)) -
      boundaryCfg.templeRecess * Math.pow(absLat, 1.55) +
      (Math.sin(lat * 15 + boundaryCfg.asymPhase) * 0.55 + Math.cos(lat * 25) * 0.45) *
        boundaryCfg.irregularityAmp;

    for (let k = 0; k <= segs; k++) {
      const t = k / segs;
      const s = THREE.MathUtils.clamp(startS + t * spanS, 0, 1.0);

      // Signed sagittal angle: +frontBoundary (forehead/temple) -> 0 (crown) -> -rearMax (nape)
      const rearMax = 1.90 - absLat * 0.22;
      const sagittal = THREE.MathUtils.lerp(frontBoundary, -rearMax, s);

      // Lateral spread covering top & upper temples cleanly, tapering smoothly into nape
      const lateralAngle =
        lat * THREE.MathUtils.lerp(0.80, 0.56, s * s) * (1 - 0.06 * Math.sin(s * Math.PI));

      const dir = new THREE.Vector3(
        Math.sin(lateralAngle),
        Math.cos(sagittal) * Math.cos(lateralAngle),
        Math.sin(sagittal) * Math.cos(lateralAngle)
      ).normalize();

      const phi = Math.acos(THREE.MathUtils.clamp(dir.y, -0.999, 0.999));
      const theta = Math.atan2(dir.x, dir.z);

      // GROUNDED ROOT ENVELOPE: t=0 is ALWAYS flush on scalp (+0.0022..+0.0032)!
      const rootGroundRamp = Math.sin(Math.min(1, t / 0.34) * Math.PI * 0.5);
      const tipSettle = 1 - Math.pow(Math.max(0, (t - 0.68) / 0.32), 1.6) * 0.55;

      const topArchMask = Math.exp(-Math.pow(absLat / 0.88, 2.5));
      const frontWave = Math.exp(-Math.pow((s - 0.22) / 0.30, 2));
      const rearTaper = 1 - Math.pow(Math.max(0, (s - 0.55) / 0.45), 1.4) * 0.68;

      const bodyLift =
        (0.010 + topArchMask * (0.022 + frontWave * peakVolume) + grooveRipple * 0.006) *
        rearTaper;
      const normalOffset = 0.0024 + bodyLift * rootGroundRamp * tipSettle;

      const { point } = sampler.sample(phi, theta, normalOffset);
      if (s < 0.16) {
        point.y = Math.max(0.35, point.y);
      }
      sampler.ensureOutsideHead(point, k === 0 ? 0.002 : 0.003);
      pts.push(point);
    }

    return pts;
  };

  // Layer B: 136 grounded combed-back fluted ribbon locks arranged in 4 staggered rows front-to-nape
  const clumpGeos: THREE.BufferGeometry[] = [];
  for (let row = 0; row < 4; row++) {
    const count = 34;
    for (let i = 0; i < count; i++) {
      const baseLat = (i / (count - 1)) * 2 - 1;
      const lat = THREE.MathUtils.clamp(baseLat + (rng() - 0.5) * 0.035, -0.98, 0.98);
      const startS = row === 0 ? rng() * 0.025 : row * 0.22 + (rng() - 0.5) * 0.05;
      const spanS = row === 3 ? 1.0 - startS : 0.48 + rng() * 0.2;
      const groove = (i % 2 === 0 ? 1 : -0.4) * (0.6 + rng() * 0.4);

      const pts = buildGroundedSlickBackCurve(lat, startS, spanS, 0.026 + rng() * 0.012, groove);
      const w = 0.028 + rng() * 0.014;
      clumpGeos.push(
        buildFlutedVolumeLock(sampler, pts, w * 0.74, w, w * 0.3, 0.011 + rng() * 0.005, rng(), 8)
      );
    }
  }
  const clumpMesh = new THREE.Mesh(
    mergeHairGeometries(clumpGeos),
    new THREE.MeshStandardMaterial({ name: 'HairVolumeClumps', color: 0x17120f, roughness: 0.54 })
  );
  clumpMesh.name = 'SlickBackVolumeClumps';
  root.add(clumpMesh);

  // Layer C: Overlapping swept-back top ribbons + grounded hairline + continuous combed-back sides & nape
  const cardGeos: THREE.BufferGeometry[] = [];

  // C1. Dedicated grounded frontal hairline swept-back transition cards
  addNaturalHairlineCards(sampler, rng, boundaryCfg, cardGeos, {
    count: 58,
    maxAbsTheta: 0.86,
    direction: 'backward-swept',
    lengthPhi: 0.28,
    liftPeak: 0.025,
    width: 0.034,
    minY: 0.355,
  });

  // C2. Three layered combed-back top & rear-occiput ribbon tiers
  for (let tier = 0; tier < 3; tier++) {
    const count = 66;
    for (let i = 0; i < count; i++) {
      const baseLat = (i / (count - 1)) * 2 - 1;
      const lat = THREE.MathUtils.clamp(baseLat + (rng() - 0.5) * 0.035, -0.98, 0.98);
      const startS = tier === 0 ? rng() * 0.03 : tier === 1 ? 0.24 + rng() * 0.12 : 0.50 + rng() * 0.14;
      const spanS = tier === 2 ? Math.max(0.28, 1.0 - startS) : 0.50 + rng() * 0.2;
      const groove = Math.sin(i * 1.9 + tier) * 0.8;

      const pts = buildGroundedSlickBackCurve(
        lat,
        startS,
        spanS,
        0.028 + tier * 0.005 + rng() * 0.01,
        groove
      );
      const w = 0.036 + rng() * 0.018;
      cardGeos.push(
        buildCurvedHairCard(sampler, pts, w * 0.78, w, w * 0.28, (rng() - 0.5) * 0.22, w * 0.14, rng(), 6)
      );
    }
  }

  // C3. Continuous high-overlap combed-back side, temple, ear-arch, behind-ear & nape ribbons!
  //     Smoothly follows the temple -> over-ear -> behind-ear contour with ZERO blocky temple clumps!
  addShingledSideAndNapeCards(sampler, rng, boundaryCfg, cardGeos, {
    count: 460,
    minAbsTheta: 0.62,
    startPhiRatio: 0.26,
    endPhiRatio: 0.76,
    lengthPhiTop: 0.16,
    lengthPhiBottom: 0.10,
    liftTop: 0.013,
    liftBottom: 0.0032,
    widthTop: 0.064,
    widthBottom: 0.042,
    sweepTheta: 0.36, // unmistakable smooth backward comb flow along temples & sides!
    rollMax: 0.14,
  });

  // C4. Swept-back hairline baby hairs + subtle combed silhouette flyaways
  addBabyHairAndFlyawayWisps(sampler, rng, boundaryCfg, cardGeos, {
    babyHairCount: 36,
    flyawayCount: 22,
    maxAbsTheta: 0.86,
    direction: 'backward',
    flyawayLift: 0.044,
    minY: 0.345,
  });

  const cardMesh = new THREE.Mesh(
    mergeHairGeometries(cardGeos),
    new THREE.MeshStandardMaterial({
      name: 'HairCardStrands',
      color: 0x17120f,
      roughness: 0.52,
      side: THREE.DoubleSide,
    })
  );
  cardMesh.name = 'SlickBackHairCardStrands';
  root.add(cardMesh);

  return root;
}

async function main() {
  const headGlb = path.resolve('public/models/head_proxy_v1.glb');
  const sampler = new ExactHeadSurfaceSampler(headGlb);
  const outDir = path.resolve('public/models/hair');
  fs.mkdirSync(outDir, { recursive: true });

  const exporter = new GLTFExporter();
  const styles = [
    { file: 'low_fade_proxy_v1.glb', build: () => buildLowFadeAsset(sampler) },
    { file: 'textured_crop_proxy_v1.glb', build: () => buildTexturedCropAsset(sampler) },
    { file: 'slick_back_proxy_v1.glb', build: () => buildSlickBackAsset(sampler) },
  ];

  for (const s of styles) {
    const group = s.build();
    const box = new THREE.Box3().setFromObject(group);
    const size = new THREE.Vector3();
    box.getSize(size);
    let tris = 0;
    let meshCount = 0;
    group.traverse((o) => {
      if (o instanceof THREE.Mesh && o.geometry.index) {
        meshCount++;
        tris += o.geometry.index.count / 3;
      }
    });

    const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      exporter.parse(group, (res) => resolve(res as ArrayBuffer), reject, { binary: true });
    });

    const outPath = path.join(outDir, s.file);
    fs.writeFileSync(outPath, Buffer.from(buffer));
    console.log('Generated Phase 3.4', s.file, {
      bytes: buffer.byteLength,
      meshes: meshCount,
      triangles: Math.round(tris),
      min: box.min.toArray().map((v) => +v.toFixed(3)),
      max: box.max.toArray().map((v) => +v.toFixed(3)),
      size: size.toArray().map((v) => +v.toFixed(3)),
    });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
