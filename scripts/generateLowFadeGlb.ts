import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import {
  LOW_FADE_REGIONS,
  LOW_FADE_SCALP_FIT_PARAMS,
  computeTempleTransitionWeight,
  type LowFadeRegionConfig,
  type LowFadeRegionId,
} from '../src/utils/smart-mirror/HairFitCalibration.ts';

/**
 * PRONTO Smart Mirror — Single Hairstyle Production Generator (LOW FADE ONLY)
 *
 * Outputs ONLY: public/models/hair/low_fade_proxy_v1.glb
 * Never modifies Textured Crop, Slick Back, or head_proxy_v1.glb.
 *
 * Architecture:
 * 1. Strict THREE.Raycaster surface sampling against `CraniumFace` in `head_proxy_v1.glb`
 *    with strict rejection of failed raycasts (ZERO ellipsoid/invented fallback samples).
 * 2. Six independently configurable hair regions matching `LOW_FADE_REGIONS`:
 *    - LowFade_Crown
 *    - LowFade_FrontHairline
 *    - LowFade_LeftSide
 *    - LowFade_RightSide
 *    - LowFade_Back
 *    - LowFade_Sideburns
 *    Plus:
 *    - LowFade_ScalpFadeUnderlay (60x104 dense zero-hole stippled skin-fade base)
 *    - LowFade_ContactShadow (soft warm hairline/temple AO feather)
 * 3. Every hair card uses a curved 3-column arch cross-section with scalp-normal transfer
 *    and per-vertex cranium/forehead/ear clearance clamping.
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

interface ScalpSample {
  point: THREE.Vector3;
  surfacePoint: THREE.Vector3;
  normal: THREE.Vector3;
}

interface RaycastStats {
  attempts: number;
  hits: number;
  rejected: number;
  earRejected: number;
  browRejected: number;
}

function loadHeadProxyMeshes(glbPath: string): {
  craniumMesh: THREE.Mesh;
  earMeshes: THREE.Mesh[];
  earBoxes: THREE.Box3[];
  earTightBoxes: THREE.Box3[];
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
  const earTightBoxes: THREE.Box3[] = [];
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
      earTightBoxes.push(geo.boundingBox!.clone().expandByScalar(0.006));
      earBoxes.push(geo.boundingBox!.clone().expandByScalar(0.014));
    }
  }

  if (!craniumMesh) {
    throw new Error('CraniumFace mesh not found in head_proxy_v1.glb');
  }
  return { craniumMesh, earMeshes, earBoxes, earTightBoxes };
}

class StrictHeadScalpSampler {
  private readonly raycaster = new THREE.Raycaster();
  public readonly craniumMesh: THREE.Mesh;
  private readonly craniumPos: THREE.BufferAttribute;
  private readonly craniumNorm: THREE.BufferAttribute;
  public readonly earMeshes: THREE.Mesh[];
  public readonly earBoxes: THREE.Box3[];
  public readonly earTightBoxes: THREE.Box3[];
  public readonly origin = new THREE.Vector3(0, 0.06, -0.04);
  public readonly stats: RaycastStats = {
    attempts: 0,
    hits: 0,
    rejected: 0,
    earRejected: 0,
    browRejected: 0,
  };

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
    this.earTightBoxes = loaded.earTightBoxes;
  }

  private getSmoothNormal(hit: THREE.Intersection, outwardDir: THREE.Vector3): THREE.Vector3 {
    if (!hit.face) return outwardDir.clone();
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
    if (n.dot(outwardDir) < 0) n.negate();
    return n;
  }

  /**
   * STRICT scalp raycast sampling against CraniumFace.
   * Rejects any missed raycast (returns null) — ZERO invented ellipsoid fallback!
   */
  public raycastScalpStrict(
    phi: number,
    theta: number,
    normalOffset = 0,
    options?: { rejectInsideEar?: boolean; rejectBelowBrow?: boolean }
  ): ScalpSample | null {
    this.stats.attempts++;
    const sinP = Math.sin(phi);
    const cosP = Math.cos(phi);
    const dir = new THREE.Vector3(sinP * Math.sin(theta), cosP, sinP * Math.cos(theta)).normalize();

    const outerStart = this.origin.clone().addScaledVector(dir, 1.9);
    this.raycaster.set(outerStart, dir.clone().negate());
    const hits = this.raycaster.intersectObject(this.craniumMesh, false);

    if (hits.length === 0) {
      this.stats.rejected++;
      return null;
    }

    const hit = hits[0];
    const normal = this.getSmoothNormal(hit, dir);
    const surfacePoint = hit.point.clone();
    const point = surfacePoint.clone().addScaledVector(normal, normalOffset);

    if (options?.rejectInsideEar) {
      for (const box of this.earBoxes) {
        if (box.containsPoint(surfacePoint) || box.containsPoint(point)) {
          this.stats.rejected++;
          this.stats.earRejected++;
          return null;
        }
      }
    }

    if (options?.rejectBelowBrow) {
      if (surfacePoint.z > 0.24 && Math.abs(surfacePoint.x) < 0.28 && surfacePoint.y < 0.345) {
        this.stats.rejected++;
        this.stats.browRejected++;
        return null;
      }
    }

    this.stats.hits++;
    return { point, surfacePoint, normal };
  }

  /**
   * Strict raycast query along an arbitrary 3D point's radial ray from cranial origin.
   * Returns null if missed (no invented fallback).
   */
  public raycastFromPointStrict(pt: THREE.Vector3): {
    surfacePoint: THREE.Vector3;
    normal: THREE.Vector3;
    signedRadialDist: number;
  } | null {
    const outDir = pt.clone().sub(this.origin);
    const ptDist = outDir.length();
    if (ptDist < 1e-4) return null;
    outDir.divideScalar(ptDist);

    const outerStart = this.origin.clone().addScaledVector(outDir, 1.9);
    this.raycaster.set(outerStart, outDir.clone().negate());
    const hits = this.raycaster.intersectObject(this.craniumMesh, false);
    if (hits.length === 0) return null;

    const hit = hits[0];
    const normal = this.getSmoothNormal(hit, outDir);
    const surfDist = hit.point.distanceTo(this.origin);
    return {
      surfacePoint: hit.point.clone(),
      normal,
      signedRadialDist: ptDist - surfDist,
    };
  }

  /**
   * Enforces positive surface clearance outside CraniumFace and outside both ears.
   * Returns false if the point cannot be resolved via strict raycast.
   */
  public enforceStrictClearance(pt: THREE.Vector3, minClearance: number): boolean {
    const q = this.raycastFromPointStrict(pt);
    if (!q) return false;

    if (q.signedRadialDist < minClearance) {
      const outDir = pt.clone().sub(this.origin).normalize();
      const dot = Math.max(0.35, q.normal.dot(outDir));
      const push = (minClearance - q.signedRadialDist) / dot;
      pt.addScaledVector(q.normal, push);
    }

    for (let e = 0; e < this.earBoxes.length; e++) {
      if (!this.earBoxes[e].containsPoint(pt)) continue;
      // Route cleanly around the ear pinna (above ear arch, anterior sideburn, or behind-ear)
      if (pt.y > 0.048) {
        pt.y = Math.max(pt.y, 0.128);
      } else if (pt.z > -0.025) {
        pt.z = Math.max(pt.z, 0.044);
      } else {
        pt.z = Math.min(pt.z, -0.148);
      }
      // Re-verify cranium clearance after ear routing
      const q2 = this.raycastFromPointStrict(pt);
      if (q2 && q2.signedRadialDist < minClearance) {
        pt.addScaledVector(q2.normal, minClearance - q2.signedRadialDist);
      }
    }

    return true;
  }

  public isInsideEarTight(pt: THREE.Vector3): boolean {
    for (const box of this.earTightBoxes) {
      if (box.containsPoint(pt)) return true;
    }
    return false;
  }
}

class MeshAccumulator {
  public readonly positions: number[] = [];
  public readonly normals: number[] = [];
  public readonly uvs: number[] = [];
  public readonly colors: number[] = [];
  public readonly indices: number[] = [];
  public rootPositions: THREE.Vector3[] = [];
  public strandCount = 0;

  public addVertex(
    pos: THREE.Vector3,
    norm: THREE.Vector3,
    u: number,
    v: number,
    color: THREE.Color,
    alpha = 1.0
  ): number {
    const idx = this.positions.length / 3;
    this.positions.push(pos.x, pos.y, pos.z);
    this.normals.push(norm.x, norm.y, norm.z);
    this.uvs.push(u, v);
    this.colors.push(color.r, color.g, color.b, THREE.MathUtils.clamp(alpha, 0, 1));
    return idx;
  }

  public addTriangle(a: number, b: number, c: number): void {
    this.indices.push(a, b, c);
  }

  public toGeometry(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 4));
    geo.setIndex(this.indices);
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    return geo;
  }
}

/**
 * Computes the anatomically calibrated outer Low Fade perimeter polar angle `maxPhi(theta)`
 * fitted directly to `head_proxy_v1.glb` landmarks:
 * - Natural frontal hairline (`phi ~ 0.945`, Y ~ 0.40) with subtle natural wave (never a straight ruler)
 * - Graceful temple corner recession (`|theta| ~ 0.62`, `phi ~ 0.875`)
 * - Crisp-yet-natural temporal point (`|theta| ~ 0.96`, `phi ~ 1.03`)
 * - Tapered anterior sideburn (`|theta| ~ 1.18`, `phi ~ 1.54`, strictly anterior to ear Z > 0.046)
 * - Clean ear arch clearing ear pinna (`|theta| ~ 1.58`, `phi ~ 1.34`, Y > 0.145)
 * - Behind-ear wrap (`|theta| ~ 2.02`, `phi ~ 1.78`)
 * - Low nape taper (`|theta| = PI`, `phi ~ 1.94`, Y ~ -0.13)
 */
function lowFadeOuterPerimeterPhi(theta: number): number {
  const p = LOW_FADE_SCALP_FIT_PARAMS;
  const absT = Math.abs(theta);

  // Subtle organic hairline micro-asymmetry so forehead border never looks stamped
  const organicMicro =
    Math.sin(theta * 5.0 + 0.4) * 0.005 +
    Math.cos(theta * 9.0 - 0.7) * 0.003;

  // 1. Frontal forehead + soft subtle widow's curve + temple recession
  const widows = p.widowsPeakAmp * Math.exp(-Math.pow(absT / 0.24, 2));
  const templeRecess = p.templeRecessRad * Math.exp(-Math.pow((absT - 0.63) / 0.20, 2));
  const frontalBase = p.frontHairlinePhi + widows - templeRecess + organicMicro * (1 - THREE.MathUtils.smoothstep(absT, 0.45, 0.85));

  // 2. Smooth temple point (C-cup) transitioning to sideburn
  const templeBlend = computeTempleTransitionWeight(absT, p);
  const sideburnBell = Math.exp(-Math.pow((absT - 1.18) / 0.18, 2));
  const sideburnTarget = THREE.MathUtils.lerp(p.templePointPhi, p.sideburnPhi, sideburnBell);

  // 3. Ear arch clearing the top of the ear pinna (strictly above Y = 0.1103)
  const earArchWeight = Math.exp(-Math.pow((absT - 1.58) / 0.24, 2));

  // 4. Behind-ear to low occiput / nape fade
  const rearWeight = THREE.MathUtils.smoothstep(absT, 1.66, 2.38);
  const napeCurve = THREE.MathUtils.lerp(
    p.behindEarPhi,
    p.napePhi,
    THREE.MathUtils.smoothstep(absT, 2.02, Math.PI)
  );

  let phi = THREE.MathUtils.lerp(frontalBase, sideburnTarget, templeBlend);
  phi = THREE.MathUtils.lerp(phi, p.earArchPhi, earArchWeight * 0.92);
  phi = THREE.MathUtils.lerp(phi, napeCurve, rearWeight);
  return phi;
}

/**
 * Adds a single curved 3-column arch hair card (3 columns x (segs+1) rows) anchored strictly
 * onto the raycasted scalp surface with scalp-normal transfer and strict per-vertex clearance.
 *
 * The 3-column arch cross-section eliminates flat mirror-like quad flashes while staying
 * lightweight (16 triangles per card).
 */
function addArchedHairCard(
  acc: MeshAccumulator,
  sampler: StrictHeadScalpSampler,
  opts: {
    phi: number;
    theta: number;
    length: number;
    width: number;
    rootOffset: number;
    midLift: number;
    tipLift: number;
    flowDir: THREE.Vector3;
    twistRad?: number;
    archRatio?: number;
    segments?: number;
    rootBrightness: number;
    tipBrightness: number;
    rootAlpha?: number;
    tipAlpha?: number;
    hueShift?: number;
    rejectInsideEar?: boolean;
    rejectBelowBrow?: boolean;
    clampMinY?: number;
    clampMinZ?: number;
  }
): boolean {
  const sample = sampler.raycastScalpStrict(opts.phi, opts.theta, opts.rootOffset, {
    rejectInsideEar: opts.rejectInsideEar ?? true,
    rejectBelowBrow: opts.rejectBelowBrow ?? false,
  });
  if (!sample) return false;

  const segs = opts.segments ?? 4;
  const archRatio = opts.archRatio ?? 0.16;
  const twistRad = opts.twistRad ?? 0;

  // Orthonormal tangent frame on the scalp at the root
  const n0 = sample.normal.clone().normalize();
  const tang = opts.flowDir.clone().addScaledVector(n0, -opts.flowDir.dot(n0));
  if (tang.lengthSq() < 1e-5) {
    tang.set(0, 0, 1).addScaledVector(n0, -n0.z);
  }
  tang.normalize();
  const side0 = new THREE.Vector3().crossVectors(n0, tang).normalize();

  const pts: THREE.Vector3[][] = [];
  const norms: THREE.Vector3[][] = [];

  let cursor = sample.surfacePoint.clone();
  let curNormal = n0.clone();
  let curTang = tang.clone();
  const stepLen = opts.length / segs;

  for (let s = 0; s <= segs; s++) {
    const t = s / segs;

    if (s > 0) {
      // Advance along curved scalp tangent so long cards hug cranial curvature naturally
      const candidate = cursor.clone().addScaledVector(curTang, stepLen);
      const q = sampler.raycastFromPointStrict(candidate);
      if (!q) return false; // strict rejection — never invent a fallback point!
      cursor.copy(q.surfacePoint);
      curNormal.copy(q.normal);
      curTang.addScaledVector(curNormal, -curTang.dot(curNormal));
      if (curTang.lengthSq() < 1e-5) return false;
      curTang.normalize();
    }

    // Smooth parabolic lift profile: flush at root (t=0) -> gentle natural arch -> soft tip taper
    const lift =
      (1 - t) * (1 - t) * opts.rootOffset +
      2 * (1 - t) * t * opts.midLift +
      t * t * opts.tipLift;

    const spineCenter = cursor.clone().addScaledVector(curNormal, lift);

    // Optional anatomical safety bounds:
    // - NEVER lift the root vertex (s === 0) vertically off the scalp (reject instead!)
    // - Only enforce brow safety ceiling on center forehead (NEVER guillotine the lateral temples!)
    if (opts.clampMinY !== undefined && spineCenter.z > 0.24 && Math.abs(spineCenter.x) < 0.27) {
      if (s === 0 && spineCenter.y < opts.clampMinY) {
        return false;
      }
      if (spineCenter.y < opts.clampMinY) {
        spineCenter.y = opts.clampMinY;
      }
    }
    if (opts.clampMinZ !== undefined && spineCenter.z < opts.clampMinZ) {
      if (s === 0) return false;
      spineCenter.z = opts.clampMinZ;
    }

    // Smooth pointed-quill width taper (0.76 root -> 1.02 mid -> 0.28 tip) prevents blunt square card ends!
    const widthFactor = 0.76 + Math.sin(t * Math.PI * 0.76) * 0.26 - t * t * 0.48;
    const halfW = opts.width * 0.5 * Math.max(0.24, widthFactor);

    const twist = twistRad * t;
    const baseSide = new THREE.Vector3().crossVectors(curNormal, curTang).normalize();
    const tiltedSide = baseSide
      .clone()
      .multiplyScalar(Math.cos(twist))
      .addScaledVector(curNormal, Math.sin(twist))
      .normalize();
    const archNormal = new THREE.Vector3().crossVectors(curTang, tiltedSide).normalize();
    if (archNormal.dot(curNormal) < 0) archNormal.negate();

    const archBulge = opts.width * archRatio * Math.sin(Math.min(1, t * 1.15) * Math.PI);

    const pL = spineCenter.clone().addScaledVector(tiltedSide, -halfW);
    const pC = spineCenter.clone().addScaledVector(archNormal, archBulge);
    const pR = spineCenter.clone().addScaledVector(tiltedSide, halfW);

    const clearance = LOW_FADE_SCALP_FIT_PARAMS.edgeSafetyClearance;
    if (
      !sampler.enforceStrictClearance(pL, clearance) ||
      !sampler.enforceStrictClearance(pC, clearance) ||
      !sampler.enforceStrictClearance(pR, clearance)
    ) {
      return false;
    }

    // Reject if any vertex ended up inside a tight ear box
    if (
      sampler.isInsideEarTight(pL) ||
      sampler.isInsideEarTight(pC) ||
      sampler.isInsideEarTight(pR)
    ) {
      return false;
    }

    // Smooth scalp-normal transfer (rootNormalBlend -> tipNormalBlend) prevents flat mosaic flashes!
    const scalpBlend = THREE.MathUtils.lerp(
      LOW_FADE_SCALP_FIT_PARAMS.rootNormalBlend,
      LOW_FADE_SCALP_FIT_PARAMS.tipNormalBlend,
      t
    );
    const cardNormL = archNormal.clone().addScaledVector(tiltedSide, -0.35).normalize();
    const cardNormC = archNormal.clone();
    const cardNormR = archNormal.clone().addScaledVector(tiltedSide, 0.35).normalize();

    const nL = cardNormL.lerp(curNormal, scalpBlend).normalize();
    const nC = cardNormC.lerp(curNormal, scalpBlend).normalize();
    const nR = cardNormR.lerp(curNormal, scalpBlend).normalize();

    pts.push([pL, pC, pR]);
    norms.push([nL, nC, nR]);
  }

  // Commit geometry only after all vertices passed strict raycast & clearance checks
  const baseIdx = acc.positions.length / 3;
  const hueShift = opts.hueShift ?? 0;
  const rAlpha = opts.rootAlpha ?? 1.0;
  const tAlpha = opts.tipAlpha ?? rAlpha;

  for (let s = 0; s <= segs; s++) {
    const t = s / segs;
    const lum = THREE.MathUtils.lerp(opts.rootBrightness, opts.tipBrightness, Math.pow(t, 0.85));
    const vAlpha = THREE.MathUtils.lerp(rAlpha, tAlpha, t);
    const cEdge = new THREE.Color(
      THREE.MathUtils.clamp(lum * (0.94 + hueShift), 0.18, 1.0),
      THREE.MathUtils.clamp(lum * (0.93 + hueShift * 0.4), 0.18, 1.0),
      THREE.MathUtils.clamp(lum * (0.91 - hueShift * 0.4), 0.17, 1.0)
    );
    const cMid = new THREE.Color(
      THREE.MathUtils.clamp(lum * (1.03 + hueShift), 0.20, 1.0),
      THREE.MathUtils.clamp(lum * (1.01 + hueShift * 0.4), 0.20, 1.0),
      THREE.MathUtils.clamp(lum * (0.98 - hueShift * 0.4), 0.19, 1.0)
    );

    acc.addVertex(pts[s][0], norms[s][0], 0.0, t, cEdge, vAlpha);
    acc.addVertex(pts[s][1], norms[s][1], 0.5, t, cMid, vAlpha);
    acc.addVertex(pts[s][2], norms[s][2], 1.0, t, cEdge, vAlpha);
  }

  for (let s = 0; s < segs; s++) {
    const r0 = baseIdx + s * 3;
    const r1 = baseIdx + (s + 1) * 3;
    // Left sub-quad
    acc.addTriangle(r0, r1, r0 + 1);
    acc.addTriangle(r0 + 1, r1, r1 + 1);
    // Right sub-quad
    acc.addTriangle(r0 + 1, r1 + 1, r0 + 2);
    acc.addTriangle(r0 + 2, r1 + 1, r1 + 2);
  }

  acc.rootPositions.push(pts[0][1].clone());
  acc.strandCount++;
  return true;
}

/**
 * Computes natural barbershop Low Fade directional flow vector at (phi, theta):
 * - Crown top flows forward and softly right-biased from a natural posterior-left whorl
 * - Sides sweep gently down-and-slightly-back into the taper
 * - Sideburns sweep straight down and slightly forward
 * - Back sweeps downward and gently inward toward the center nape
 */
function computeCrownFlowDir(
  phi: number,
  theta: number,
  region: LowFadeRegionConfig,
  jitterRad: number
): THREE.Vector3 {
  // Subtle natural posterior-left barbershop crown whorl (cowlick) blending into forward-right sweep
  const whorlPhi = 0.24;
  const whorlTheta = -2.35;
  const dPhi = phi - whorlPhi;
  const dTheta = Math.atan2(Math.sin(theta - whorlTheta), Math.cos(theta - whorlTheta));
  const whorlDist = Math.hypot(dPhi, dTheta * 0.45);
  const whorlInfluence = Math.exp(-whorlDist * whorlDist * 14.0) * 0.42;

  const swirlX = -Math.sin(theta - whorlTheta) * whorlInfluence;
  const swirlZ = Math.cos(theta - whorlTheta) * whorlInfluence;

  const baseDir = new THREE.Vector3(
    region.directionBias[0] +
      Math.sin(theta) * 0.18 * THREE.MathUtils.smoothstep(phi, 0.35, 0.85) +
      swirlX,
    region.directionBias[2],
    region.directionBias[1] + swirlZ
  ).normalize();

  const cosJ = Math.cos(jitterRad);
  const sinJ = Math.sin(jitterRad);
  return new THREE.Vector3(
    baseDir.x * cosJ - baseDir.z * sinJ,
    baseDir.y,
    baseDir.x * sinJ + baseDir.z * cosJ
  ).normalize();
}

/**
 * REGION 1: LowFade_Crown (Short textured barbershop top, cleanly recessed behind frontal hairline & temples)
 */
function buildCrownRegion(sampler: StrictHeadScalpSampler, rng: () => number): MeshAccumulator {
  const acc = new MeshAccumulator();
  const cfg = LOW_FADE_REGIONS.crown;

  // Layer A: Cohesive root-foundation directional locks across top
  const ringCountA = 15;
  for (let r = 0; r < ringCountA; r++) {
    const ringT = (r + 0.3) / ringCountA;
    const phiBase = 0.015 + Math.pow(ringT, 0.90) * 0.74;
    const circumference = Math.max(1, Math.round((10 + r * 5.2) * cfg.density));

    for (let k = 0; k < circumference; k++) {
      const theta = ((k + (r % 2) * 0.5 + (rng() - 0.5) * 0.50) / circumference) * Math.PI * 2 - Math.PI;
      const phi = phiBase + (rng() - 0.5) * 0.040;
      const absT = Math.abs(theta);
      const maxP = lowFadeOuterPerimeterPhi(theta);

      // Keep Z-writing crown cards cleanly behind the frontal hairline tips while maintaining rich top volume
      const frontAndTempleInset = (1 - THREE.MathUtils.smoothstep(absT, 0.72, 1.35)) * 0.09;
      const crownMaxRatio = 0.78 - frontAndTempleInset;
      if (phi > maxP * crownMaxRatio) continue;

      const frontWeight = THREE.MathUtils.smoothstep(Math.cos(theta), -0.4, 0.85);
      const ridgeTaper = 1 - THREE.MathUtils.smoothstep(phi / maxP, 0.48, crownMaxRatio) * 0.52;
      const len =
        THREE.MathUtils.lerp(0.088, 0.132, 0.25 + rng() * 0.65) *
        (0.88 + frontWeight * 0.15) *
        (0.82 + ridgeTaper * 0.18);
      const width = THREE.MathUtils.lerp(0.026, 0.038, 0.25 + rng() * 0.65);

      const topVol = (0.036 + frontWeight * 0.015 + rng() * 0.010) * ridgeTaper;
      const flowDir = computeCrownFlowDir(phi, theta, cfg, (rng() - 0.5) * 0.42);

      addArchedHairCard(acc, sampler, {
        phi,
        theta,
        length: len,
        width,
        rootOffset: cfg.liftRange[0],
        midLift: topVol * 0.86,
        tipLift: topVol * (0.58 + rng() * 0.30),
        flowDir,
        twistRad: (rng() - 0.5) * 0.26,
        archRatio: 0.18,
        segments: 4,
        rootBrightness: 0.84 + rng() * 0.10,
        tipBrightness: 0.92 + rng() * 0.08,
        hueShift: (rng() - 0.5) * 0.04,
        rejectBelowBrow: true,
      });
    }
  }

  // Layer B: Fine slender surface texture locks & silhouette breakup wisps
  const ringCountB = 12;
  for (let r = 0; r < ringCountB; r++) {
    const ringT = (r + 0.45) / ringCountB;
    const phiBase = 0.02 + Math.pow(ringT, 0.92) * 0.70;
    const circumference = Math.max(1, Math.round((9 + r * 4.4) * cfg.density));

    for (let k = 0; k < circumference; k++) {
      const theta = ((k + (r % 2) * 0.37 + (rng() - 0.5) * 0.58) / circumference) * Math.PI * 2 - Math.PI;
      const phi = phiBase + (rng() - 0.5) * 0.042;
      const absT = Math.abs(theta);
      const maxP = lowFadeOuterPerimeterPhi(theta);

      const frontAndTempleInset = (1 - THREE.MathUtils.smoothstep(absT, 0.72, 1.35)) * 0.09;
      const crownMaxRatio = 0.72 - frontAndTempleInset;
      if (phi > maxP * crownMaxRatio) continue;

      const frontWeight = THREE.MathUtils.smoothstep(Math.cos(theta), -0.3, 0.85);
      const ridgeTaper = 1 - THREE.MathUtils.smoothstep(phi / maxP, 0.44, crownMaxRatio) * 0.52;
      const len = THREE.MathUtils.lerp(0.088, 0.134, 0.30 + rng() * 0.65) * (0.86 + frontWeight * 0.15);
      const width = THREE.MathUtils.lerp(0.020, 0.030, rng());

      const topVol = (0.044 + frontWeight * 0.016 + rng() * 0.011) * ridgeTaper;
      const flowDir = computeCrownFlowDir(phi, theta, cfg, (rng() - 0.5) * 0.54);

      addArchedHairCard(acc, sampler, {
        phi,
        theta,
        length: len,
        width,
        rootOffset: cfg.liftRange[0] + 0.001,
        midLift: topVol,
        tipLift: topVol * (0.72 + rng() * 0.34),
        flowDir,
        twistRad: (rng() - 0.5) * 0.36,
        archRatio: 0.21,
        segments: 4,
        rootBrightness: 0.85 + rng() * 0.09,
        tipBrightness: 0.93 + rng() * 0.07,
        hueShift: (rng() - 0.5) * 0.05,
        rejectBelowBrow: true,
      });
    }
  }

  return acc;
}

/**
 * REGION 2: LowFade_FrontHairline (Lush, organic, wispy feathered frontal hairline)
 * Bridges smoothly from the anterior crown across the entire forehead and temple corners
 * with rich root coverage and fine irregular hair tips meeting forehead skin naturally.
 */
function buildFrontHairlineRegion(
  sampler: StrictHeadScalpSampler,
  rng: () => number
): MeshAccumulator {
  const acc = new MeshAccumulator();
  const cfg = LOW_FADE_REGIONS['front-hairline'];

  const rows = [
    // Lush layered anterior hairline seated cleanly over the feathered forehead scalp edge
    { offsetBehind: 0.255, count: 80, lenMin: 0.088, lenMax: 0.114, width: 0.032, lift: 0.022, sweepY: -0.15, alpha: 1.0, jitter: 0.022 },
    { offsetBehind: 0.198, count: 90, lenMin: 0.078, lenMax: 0.104, width: 0.030, lift: 0.016, sweepY: -0.12, alpha: 0.98, jitter: 0.022 },
    { offsetBehind: 0.146, count: 98, lenMin: 0.068, lenMax: 0.090, width: 0.026, lift: 0.011, sweepY: -0.09, alpha: 0.94, jitter: 0.024 },
    { offsetBehind: 0.100, count: 102, lenMin: 0.052, lenMax: 0.072, width: 0.022, lift: 0.0064, sweepY: -0.05, alpha: 0.86, jitter: 0.025 },
    { offsetBehind: 0.064, count: 96, lenMin: 0.038, lenMax: 0.056, width: 0.017, lift: 0.0036, sweepY: -0.02, alpha: 0.70, jitter: 0.026 },
    // Row 6: Ultra-fine irregular follicular baby-hair feather edge melting seamlessly into forehead skin
    { offsetBehind: 0.038, count: 88, lenMin: 0.024, lenMax: 0.038, width: 0.012, lift: 0.0022, sweepY: 0.02, alpha: 0.44, jitter: 0.028 },
  ];

  for (const row of rows) {
    const count = Math.round(row.count * cfg.density);
    for (let i = 0; i < count; i++) {
      const u = (i + 0.5 + (rng() - 0.5) * 0.68) / count;
      const theta = THREE.MathUtils.lerp(-0.98, 0.98, u);
      const absT = Math.abs(theta);
      const maxP = lowFadeOuterPerimeterPhi(theta);

      // Subtle organic micro-irregularity along the frontal hairline border (never a ruler-straight band)
      const organicWave =
        Math.sin(theta * 11.5 + 0.4) * 0.007 + Math.cos(theta * 23.0 - 0.9) * 0.004;
      const rootJitter = (rng() - 0.5) * row.jitter + organicWave;
      const phi = maxP - row.offsetBehind + rootJitter;
      if (phi < 0.08) continue;

      const templeSoft = THREE.MathUtils.smoothstep(absT, 0.52, 0.98);
      const len = THREE.MathUtils.lerp(row.lenMin, row.lenMax, rng()) * (1 - templeSoft * 0.22);
      const width = row.width * (0.84 + rng() * 0.30) * (1 - templeSoft * 0.18);

      const sideBlend = Math.sin(theta * 1.15);
      const gentlePartBias = 0.24 * (1 - templeSoft);
      const flowX = sideBlend * 0.52 + gentlePartBias + (rng() - 0.5) * 0.24;
      const flowY = row.sweepY - templeSoft * 0.64;
      const flowZ = 0.78 - templeSoft * 0.48;
      const flowDir = new THREE.Vector3(flowX, flowY, flowZ).normalize();

      const lift = row.lift * (1 - templeSoft * 0.44) * (0.84 + rng() * 0.30);
      const alphaScale = 1 - templeSoft * 0.12;

      addArchedHairCard(acc, sampler, {
        phi,
        theta,
        length: len,
        width,
        rootOffset: cfg.liftRange[0],
        midLift: lift,
        tipLift: Math.max(0.0022, lift * (0.42 + rng() * 0.22)),
        flowDir,
        twistRad: (rng() - 0.5) * 0.18,
        archRatio: 0.12,
        segments: 4,
        rootBrightness: 0.82 + rng() * 0.10,
        tipBrightness: 0.93 + rng() * 0.07,
        rootAlpha: row.alpha * alphaScale,
        tipAlpha: row.alpha * 0.68 * alphaScale,
        hueShift: (rng() - 0.5) * 0.045,
        rejectBelowBrow: true,
        clampMinY: LOW_FADE_SCALP_FIT_PARAMS.hairlineMinY,
      });
    }
  }

  return acc;
}

/**
 * REGIONS 3 & 4: LowFade_LeftSide (+X, theta > 0) and LowFade_RightSide (-X, theta < 0)
 * Slender, pointed, feathered directional locks blending the parietal ridge (#3 -> #1.5)
 * seamlessly into the silky stippled clipper skin-fade underlay (#1 -> #0.5 -> #0).
 */
function buildSideFadeRegion(
  sampler: StrictHeadScalpSampler,
  rng: () => number,
  sideSign: 1 | -1
): MeshAccumulator {
  const acc = new MeshAccumulator();
  const cfg = sideSign === 1 ? LOW_FADE_REGIONS['left-side'] : LOW_FADE_REGIONS['right-side'];

  const tiers = [
    // Tier 1: Parietal ridge blend (#3 guard) — sleek slender locks
    { ratioMin: 0.40, ratioMax: 0.52, count: 124, len: 0.078, width: 0.018, lift: 0.0165, bright: 0.88, alpha: 0.82 },
    // Tier 2: Upper side taper (#2 guard) — closely fitted directional strands
    { ratioMin: 0.49, ratioMax: 0.61, count: 136, len: 0.066, width: 0.0155, lift: 0.0106, bright: 0.87, alpha: 0.64 },
    // Tier 3: Mid-low taper (#1.5 guard) — fine feathered wisps melting into underlay
    { ratioMin: 0.57, ratioMax: 0.70, count: 130, len: 0.054, width: 0.013, lift: 0.0064, bright: 0.86, alpha: 0.44 },
    // Tier 4: Low taper (#1 guard) — close micro-strands approaching ear arch
    { ratioMin: 0.66, ratioMax: 0.78, count: 110, len: 0.040, width: 0.0108, lift: 0.0038, bright: 0.85, alpha: 0.26 },
    // Tier 5: Skin-fade bridge (#0.5 guard) — ultra-short directional fade wisps down to ear arch
    { ratioMin: 0.74, ratioMax: 0.86, count: 92, len: 0.028, width: 0.0092, lift: 0.0026, bright: 0.85, alpha: 0.16 },
  ];

  const thetaMin = 0.58;
  const thetaMax = 1.92;

  for (const tier of tiers) {
    const count = Math.round(tier.count * cfg.density);
    for (let i = 0; i < count; i++) {
      const u = (i + (rng() - 0.5) * 0.85) / count;
      const absT = THREE.MathUtils.lerp(thetaMin, thetaMax, THREE.MathUtils.clamp(u, 0, 1));
      const theta = sideSign * absT;
      const maxP = lowFadeOuterPerimeterPhi(theta);

      const ratio = THREE.MathUtils.lerp(tier.ratioMin, tier.ratioMax, rng());
      const phi = maxP * ratio;

      if (absT > 1.02 && absT < 1.38 && phi > 1.02) continue;

      const len = tier.len * (0.86 + rng() * 0.28);
      const width = tier.width * (0.84 + rng() * 0.30);

      const backSweep = -0.16 - THREE.MathUtils.smoothstep(absT, 0.95, 1.75) * 0.22;
      const flowDir = new THREE.Vector3(
        sideSign * (-0.08 + (rng() - 0.5) * 0.14),
        -0.92,
        backSweep + (rng() - 0.5) * 0.14
      ).normalize();

      addArchedHairCard(acc, sampler, {
        phi,
        theta,
        length: len,
        width,
        rootOffset: cfg.liftRange[0],
        midLift: tier.lift * (0.86 + rng() * 0.26),
        tipLift: Math.max(0.0022, tier.lift * 0.52),
        flowDir,
        twistRad: (rng() - 0.5) * 0.10,
        archRatio: 0.11,
        segments: 3,
        rootBrightness: tier.bright * (0.94 + rng() * 0.06),
        tipBrightness: tier.bright * (0.98 + rng() * 0.06),
        rootAlpha: tier.alpha,
        tipAlpha: tier.alpha * 0.55,
        hueShift: (rng() - 0.5) * 0.03,
        rejectInsideEar: true,
      });
    }
  }

  return acc;
}

/**
 * REGION 5: LowFade_Sideburns (Sleek tapered barbershop sideburns anterior to ears)
 * Ultra-slender feathered micro-tufts melting cleanly into the tapered sideburn skin fade.
 */
function buildSideburnsRegion(
  sampler: StrictHeadScalpSampler,
  rng: () => number
): MeshAccumulator {
  const acc = new MeshAccumulator();
  const cfg = LOW_FADE_REGIONS.sideburns;

  for (const sideSign of [1, -1] as const) {
    const totalPerSide = Math.round(108 * cfg.density);
    for (let i = 0; i < totalPerSide; i++) {
      const uStrat = (i + rng()) / totalPerSide;
      const tDown = Math.pow(uStrat, 1.05);
      // Descend from temple point (phi 0.92, Y ~ 0.37) cleanly anterior to ear pinna (phi 1.54, Y ~ 0.07)
      const phi = THREE.MathUtils.lerp(0.92, 1.54, tDown);

      const centerAbsT = THREE.MathUtils.lerp(1.06, 1.18, tDown);
      const halfSpanT = THREE.MathUtils.lerp(0.14, 0.040, Math.pow(tDown, 0.85));
      const absT = centerAbsT + (rng() - 0.5) * 2 * halfSpanT;
      const theta = sideSign * absT;

      const len = THREE.MathUtils.lerp(0.048, 0.024, tDown) * (0.86 + rng() * 0.28);
      const width = THREE.MathUtils.lerp(0.0135, 0.0082, tDown) * (0.84 + rng() * 0.30);
      const lift = THREE.MathUtils.lerp(0.0054, 0.0024, tDown);

      const baseAlpha = THREE.MathUtils.lerp(0.62, 0.14, Math.pow(tDown, 0.88));

      const flowDir = new THREE.Vector3(
        sideSign * -0.04,
        -0.98,
        0.16 + (rng() - 0.5) * 0.08
      ).normalize();

      addArchedHairCard(acc, sampler, {
        phi,
        theta,
        length: len,
        width,
        rootOffset: cfg.liftRange[0],
        midLift: lift,
        tipLift: Math.max(0.0022, lift * 0.56),
        flowDir,
        twistRad: (rng() - 0.5) * 0.08,
        archRatio: 0.09,
        segments: 3,
        rootBrightness: THREE.MathUtils.lerp(0.85, 0.90, tDown) + rng() * 0.05,
        tipBrightness: THREE.MathUtils.lerp(0.90, 0.96, tDown) + rng() * 0.04,
        rootAlpha: baseAlpha,
        tipAlpha: baseAlpha * 0.52,
        hueShift: (rng() - 0.5) * 0.03,
        rejectInsideEar: true,
        clampMinZ: 0.052,
      });
    }
  }

  return acc;
}

/**
 * REGION 6: LowFade_Back (Occiput-to-low-nape slender tapered hair locks melting into stippled nape fade)
 */
function buildBackRegion(sampler: StrictHeadScalpSampler, rng: () => number): MeshAccumulator {
  const acc = new MeshAccumulator();
  const cfg = LOW_FADE_REGIONS.back;

  const tiers = [
    // Tier 1: Crown-occiput bridge (#3 guard)
    { ratioMin: 0.38, ratioMax: 0.50, count: 148, len: 0.082, width: 0.0185, lift: 0.019, bright: 0.88, alpha: 0.82 },
    // Tier 2: Upper occiput (#2 guard)
    { ratioMin: 0.47, ratioMax: 0.59, count: 156, len: 0.068, width: 0.016, lift: 0.012, bright: 0.87, alpha: 0.62 },
    // Tier 3: Mid occiput taper (#1.5 guard)
    { ratioMin: 0.55, ratioMax: 0.67, count: 144, len: 0.054, width: 0.0135, lift: 0.0068, bright: 0.86, alpha: 0.42 },
    // Tier 4: Low occiput taper (#1 guard)
    { ratioMin: 0.64, ratioMax: 0.76, count: 122, len: 0.040, width: 0.011, lift: 0.0038, bright: 0.85, alpha: 0.24 },
    // Tier 5: Lower nape bridge (#0.5 guard melting into stippled nape underlay)
    { ratioMin: 0.73, ratioMax: 0.85, count: 100, len: 0.029, width: 0.0095, lift: 0.0026, bright: 0.85, alpha: 0.15 },
  ];

  const halfSpan = Math.PI - 1.70;

  for (const tier of tiers) {
    const count = Math.round(tier.count * cfg.density);
    for (let i = 0; i < count; i++) {
      const u = (i + (rng() - 0.5) * 0.82) / count;
      const offsetFromBack = THREE.MathUtils.lerp(-halfSpan, halfSpan, THREE.MathUtils.clamp(u, 0, 1));
      let theta = Math.PI + offsetFromBack;
      if (theta > Math.PI) theta -= Math.PI * 2;
      if (theta < -Math.PI) theta += Math.PI * 2;

      const maxP = lowFadeOuterPerimeterPhi(theta);
      const ratio = THREE.MathUtils.lerp(tier.ratioMin, tier.ratioMax, rng());
      const phi = maxP * ratio;

      const len = tier.len * (0.86 + rng() * 0.28);
      const width = tier.width * (0.84 + rng() * 0.30);

      const inwardBias = -Math.sign(offsetFromBack) * Math.min(0.16, Math.abs(offsetFromBack) * 0.12);
      const flowDir = new THREE.Vector3(
        inwardBias + (rng() - 0.5) * 0.12,
        -0.95,
        -0.22 + (rng() - 0.5) * 0.12
      ).normalize();

      addArchedHairCard(acc, sampler, {
        phi,
        theta,
        length: len,
        width,
        rootOffset: cfg.liftRange[0],
        midLift: tier.lift * (0.86 + rng() * 0.26),
        tipLift: Math.max(0.0022, tier.lift * 0.52),
        flowDir,
        twistRad: (rng() - 0.5) * 0.10,
        archRatio: 0.12,
        segments: 3,
        rootBrightness: tier.bright * (0.94 + rng() * 0.06),
        tipBrightness: tier.bright * (0.98 + rng() * 0.06),
        rootAlpha: tier.alpha,
        tipAlpha: tier.alpha * 0.52,
        hueShift: (rng() - 0.5) * 0.03,
        rejectInsideEar: true,
      });
    }
  }

  return acc;
}

/**
 * Strictly raycasted stippled skin-fade scalp underlay (`48 rings x 88 sectors`).
 * Tone-matched directly to the 6 hair-card regions so the progressive #1.5 -> #0.5 -> #0 skin fade
 * transitions seamlessly with ZERO rear skin holes and balanced mobile WebGL performance.
 */
function buildScalpFadeUnderlay(sampler: StrictHeadScalpSampler): MeshAccumulator {
  const acc = new MeshAccumulator();
  const rings = 48;
  const sectors = 88;
  const grid: number[][] = [];

  for (let r = 0; r <= rings; r++) {
    const t = r / rings;
    const row: number[] = [];

    for (let s = 0; s <= sectors; s++) {
      const u = s / sectors;
      const theta = u * Math.PI * 2 - Math.PI;
      const absT = Math.abs(theta);
      const outerP = lowFadeOuterPerimeterPhi(theta);

      const frontMask = 1 - THREE.MathUtils.smoothstep(absT, 0.52, 0.94);
      // Organic hairline micro-wave on forehead edge so underlay stays recessed invisibly behind baby-hair tips
      const hairlineMicroBreakup =
        (Math.sin(theta * 17.0 + 0.8) * 0.007 + Math.cos(theta * 29.0 - 0.5) * 0.005) * frontMask;
      const maxP = outerP - frontMask * 0.015 + hairlineMicroBreakup;
      const phi = r === 0 ? 0.0005 : Math.max(0.001, Math.pow(t, 0.96) * maxP);

      const normalOff = THREE.MathUtils.lerp(0.0050, 0.0030, Math.pow(t, 1.4));
      const sample = sampler.raycastScalpStrict(phi, theta, normalOff, {
        rejectInsideEar: false,
      });
      if (!sample) {
        row.push(-1);
        continue;
      }

      const pt = sample.point.clone();
      sampler.enforceStrictClearance(pt, 0.0026);

      // True progressive Low Fade alpha ramp:
      // - On forehead: full lush root coverage through t = 0.79, then softly feathered into skin right behind wispy baby-hair tips
      // - On sides/back: stays rich through t = 0.65 then fades smoothly to 0% bare skin
      const sideFadeStart = THREE.MathUtils.lerp(0.79, 0.65, 1 - frontMask);
      const uvV =
        t < sideFadeStart
          ? (t / sideFadeStart) * 0.14
          : 0.14 + Math.pow((t - sideFadeStart) / (1 - sideFadeStart), 1.15) * 0.86;

      // Melanin-tone match with hair cards (0.76..0.88)
      const lum = THREE.MathUtils.lerp(0.76, 0.88, Math.pow(t, 1.1));
      const col = new THREE.Color(lum, lum * 0.98, lum * 0.96);
      const idx = acc.addVertex(pt, sample.normal, u * 4.0, THREE.MathUtils.clamp(uvV, 0, 1), col);
      row.push(idx);
    }
    grid.push(row);
  }

  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < sectors; s++) {
      const a = grid[r][s];
      const b = grid[r + 1][s];
      const c = grid[r + 1][s + 1];
      const d = grid[r][s + 1];
      if (a < 0 || b < 0 || c < 0 || d < 0) continue;
      acc.addTriangle(a, b, d);
      acc.addTriangle(d, b, c);
    }
  }

  return acc;
}

/**
 * Subtle warm forehead & temple contact-shadow feather grounded right underneath the frontal hairline.
 */
function buildContactShadow(sampler: StrictHeadScalpSampler): MeshAccumulator {
  const acc = new MeshAccumulator();
  const rings = 8;
  const cols = 48;
  const grid: number[][] = [];

  for (let r = 0; r <= rings; r++) {
    const t = r / rings; // 0 = hidden under hairline roots, 1 = 0% fade onto forehead skin
    const row: number[] = [];

    for (let c = 0; c <= cols; c++) {
      const u = c / cols;
      const theta = THREE.MathUtils.lerp(-0.92, 0.92, u);
      const absT = Math.abs(theta);
      const edgeP = lowFadeOuterPerimeterPhi(theta);

      // Span softly from 0.04 rad inside hairline to 0.048 rad below hairline
      const phi = edgeP - 0.040 + t * 0.088;
      const sample = sampler.raycastScalpStrict(phi, theta, 0.0024);
      if (!sample) {
        row.push(-1);
        continue;
      }

      const pt = sample.point.clone();
      sampler.enforceStrictClearance(pt, 0.0020);

      // Feather both radially (t) and laterally near temples (absT)
      const lateralFade = THREE.MathUtils.smoothstep(absT, 0.68, 0.92);
      const uvV = THREE.MathUtils.clamp(0.24 + t * 0.76 + lateralFade * 0.45, 0, 1);
      const col = new THREE.Color(1, 1, 1);
      row.push(acc.addVertex(pt, sample.normal, u, uvV, col));
    }
    grid.push(row);
  }

  for (let r = 0; r < rings; r++) {
    for (let c = 0; c < cols; c++) {
      const a = grid[r][c];
      const b = grid[r + 1][c];
      const cIdx = grid[r + 1][c + 1];
      const d = grid[r][c + 1];
      if (a < 0 || b < 0 || cIdx < 0 || d < 0) continue;
      acc.addTriangle(a, b, d);
      acc.addTriangle(d, b, cIdx);
    }
  }

  return acc;
}

interface RegionValidationResult {
  name: string;
  strands: number;
  vertices: number;
  triangles: number;
  craniumPenetrations: number;
  foreheadPenetrations: number;
  earIntersections: number;
  browViolations: number;
  minClearance: number;
  maxRootGap: number;
  meanRootGap: number;
}

function validateRegionGeometry(
  name: string,
  acc: MeshAccumulator,
  sampler: StrictHeadScalpSampler
): RegionValidationResult {
  const vCount = acc.positions.length / 3;
  const tCount = acc.indices.length / 3;
  const pt = new THREE.Vector3();

  let craniumPenetrations = 0;
  let foreheadPenetrations = 0;
  let earIntersections = 0;
  let browViolations = 0;
  let minClearance = Infinity;

  for (let i = 0; i < vCount; i++) {
    pt.set(acc.positions[i * 3], acc.positions[i * 3 + 1], acc.positions[i * 3 + 2]);
    const q = sampler.raycastFromPointStrict(pt);
    if (q) {
      if (q.signedRadialDist < minClearance) minClearance = q.signedRadialDist;
      if (q.signedRadialDist < 0.0005) {
        craniumPenetrations++;
        if (pt.z > 0.20 && pt.y > 0.18) {
          foreheadPenetrations++;
        }
      }
    }
    if (sampler.isInsideEarTight(pt)) {
      earIntersections++;
    }
    if (pt.z > 0.30 && Math.abs(pt.x) < 0.25 && pt.y < 0.31) {
      browViolations++;
    }
  }

  let maxRootGap = 0;
  let sumRootGap = 0;
  for (const rPt of acc.rootPositions) {
    const q = sampler.raycastFromPointStrict(rPt);
    if (q) {
      const gap = Math.max(0, q.signedRadialDist);
      if (gap > maxRootGap) maxRootGap = gap;
      sumRootGap += gap;
    }
  }
  const meanRootGap = acc.rootPositions.length > 0 ? sumRootGap / acc.rootPositions.length : 0;

  return {
    name,
    strands: acc.strandCount,
    vertices: vCount,
    triangles: tCount,
    craniumPenetrations,
    foreheadPenetrations,
    earIntersections,
    browViolations,
    minClearance: Number.isFinite(minClearance) ? minClearance : 0,
    maxRootGap,
    meanRootGap,
  };
}

async function exportSceneToGlb(scene: THREE.Scene, outPath: string): Promise<number> {
  const exporter = new GLTFExporter();
  const arrayBuffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    exporter.parse(
      scene,
      (res) => {
        if (res instanceof ArrayBuffer) resolve(res);
        else reject(new Error('Expected binary GLB ArrayBuffer'));
      },
      (err) => reject(err),
      { binary: true }
    );
  });
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, Buffer.from(arrayBuffer));
  return arrayBuffer.byteLength;
}

async function main(): Promise<void> {
  const rootDir = process.cwd();
  const headGlbPath = path.join(rootDir, 'public/models/head_proxy_v1.glb');
  const outGlbPath = path.join(rootDir, 'public/models/hair/low_fade_proxy_v1.glb');

  console.log('=== PRONTO Single Hairstyle Production Generator: LOW FADE ONLY ===');
  const sampler = new StrictHeadScalpSampler(headGlbPath);
  const rng = createRng(20260417);

  const regionOrder: Array<{ id: LowFadeRegionId; acc: MeshAccumulator }> = [
    { id: 'crown', acc: buildCrownRegion(sampler, rng) },
    { id: 'front-hairline', acc: buildFrontHairlineRegion(sampler, rng) },
    { id: 'left-side', acc: buildSideFadeRegion(sampler, rng, 1) },
    { id: 'right-side', acc: buildSideFadeRegion(sampler, rng, -1) },
    { id: 'sideburns', acc: buildSideburnsRegion(sampler, rng) },
    { id: 'back', acc: buildBackRegion(sampler, rng) },
  ];

  const scalpUnderlay = buildScalpFadeUnderlay(sampler);
  const contactShadow = buildContactShadow(sampler);

  const scene = new THREE.Scene();
  scene.name = 'LowFadeHairRoot';

  const makePlaceholderMat = (name: string, colorHex: number, roughness: number) =>
    new THREE.MeshStandardMaterial({
      name,
      color: colorHex,
      roughness,
      metalness: 0,
      vertexColors: true,
    });

  // Add ContactShadow + ScalpFadeUnderlay + 6 independent hair regions
  const shadowMesh = new THREE.Mesh(
    contactShadow.toGeometry(),
    makePlaceholderMat('LowFade_ContactShadow_Mat', 0x1d110a, 1.0)
  );
  shadowMesh.name = 'LowFade_ContactShadow';
  scene.add(shadowMesh);

  const underlayMesh = new THREE.Mesh(
    scalpUnderlay.toGeometry(),
    makePlaceholderMat('LowFade_ScalpFadeUnderlay_Mat', 0x26201c, 0.88)
  );
  underlayMesh.name = 'LowFade_ScalpFadeUnderlay';
  scene.add(underlayMesh);

  const validations: RegionValidationResult[] = [
    validateRegionGeometry('LowFade_ContactShadow', contactShadow, sampler),
    validateRegionGeometry('LowFade_ScalpFadeUnderlay', scalpUnderlay, sampler),
  ];

  for (const item of regionOrder) {
    const cfg = LOW_FADE_REGIONS[item.id];
    const mesh = new THREE.Mesh(
      item.acc.toGeometry(),
      makePlaceholderMat(`${cfg.meshName}_Mat`, 0x1b1613, cfg.material.roughness)
    );
    mesh.name = cfg.meshName;
    scene.add(mesh);
    validations.push(validateRegionGeometry(cfg.meshName, item.acc, sampler));
  }

  const byteLen = await exportSceneToGlb(scene, outGlbPath);

  console.log('\n--- Strict Raycast Scalp Sampling Report (ZERO Fallbacks) ---');
  console.log(
    `Attempts: ${sampler.stats.attempts} | Hits: ${sampler.stats.hits} | Rejected: ${sampler.stats.rejected} (ear: ${sampler.stats.earRejected}, brow: ${sampler.stats.browRejected}) | Fallback Samples: 0`
  );

  console.log('\n--- Per-Region Geometry & Clearance Validation ---');
  let totalTris = 0;
  let totalCraniumPen = 0;
  let totalForeheadPen = 0;
  let totalEarHits = 0;
  let totalBrowHits = 0;
  let worstRootGap = 0;

  for (const v of validations) {
    totalTris += v.triangles;
    totalCraniumPen += v.craniumPenetrations;
    totalForeheadPen += v.foreheadPenetrations;
    totalEarHits += v.earIntersections;
    totalBrowHits += v.browViolations;
    if (v.maxRootGap > worstRootGap) worstRootGap = v.maxRootGap;

    console.log(
      `${v.name.padEnd(26)} | strands=${String(v.strands).padStart(4)} | tris=${String(v.triangles).padStart(5)} | penCran=${v.craniumPenetrations} penFore=${v.foreheadPenetrations} ear=${v.earIntersections} brow=${v.browViolations} | minClr=${v.minClearance.toFixed(4)} | rootGap(mean/max)=${v.meanRootGap.toFixed(4)}/${v.maxRootGap.toFixed(4)}`
    );
  }

  console.log(
    `\nTOTAL: ${validations.length} meshes (6 hair regions + fade underlay + contact shadow) | ${totalTris.toLocaleString()} tris | ${(byteLen / 1024).toFixed(1)} KB`
  );
  console.log(
    `SUMMARY CLEARANCE: craniumPen=${totalCraniumPen}, foreheadPen=${totalForeheadPen}, earHits=${totalEarHits}, browHits=${totalBrowHits}, maxRootGap=${worstRootGap.toFixed(4)}`
  );

  if (totalCraniumPen > 0 || totalForeheadPen > 0 || totalEarHits > 0 || totalBrowHits > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
