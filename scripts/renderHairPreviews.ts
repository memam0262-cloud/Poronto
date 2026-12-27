import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import * as THREE from 'three';

/**
 * Fixed-camera 3D GLB inspection & diagnostic renderer (Phase 3.4).
 * Uses identical camera, head model (public/models/head_proxy_v1.glb), lighting, and framing
 * across all before/after comparisons:
 *  - Full-head 6-angle sheet: Front 0°, Left 45°, Right 45°, Left 90°, Right 90°, Rear 180°
 *  - Close-up 5-zone sheet: Frontal hairline, Left temple, Right temple, Ear transition, Crown
 * Also computes exact signed scalp/forehead/ear clearances per mesh layer.
 */

export interface ParsedPrim {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array | null;
  colors: Float32Array | null;
  indices: Uint32Array;
  name: string;
  isHairCard: boolean;
  isFadeZone: boolean;
  isContactShadow: boolean;
  isHead: boolean;
  doubleSided: boolean;
}

export function readGlbPrimitives(glbPath: string, isHead: boolean): ParsedPrim[] {
  const buf = fs.readFileSync(glbPath);
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.toString('utf8', 20, 20 + jsonLen));
  const binChunkOffset = 20 + jsonLen + 8;

  const getAccessorArray = (accessorIndex: number): Float32Array | Uint32Array => {
    const acc = gltf.accessors[accessorIndex];
    const bv = gltf.bufferViews[acc.bufferView];
    const byteOffset = binChunkOffset + (bv.byteOffset || 0) + (acc.byteOffset || 0);
    const numComponents =
      acc.type === 'SCALAR' ? 1 : acc.type === 'VEC2' ? 2 : acc.type === 'VEC3' ? 3 : 4;
    const total = acc.count * numComponents;

    if (acc.componentType === 5126) {
      const out = new Float32Array(total);
      for (let i = 0; i < total; i++) out[i] = buf.readFloatLE(byteOffset + i * 4);
      return out;
    }
    if (acc.componentType === 5123) {
      const out = new Uint32Array(total);
      for (let i = 0; i < total; i++) out[i] = buf.readUInt16LE(byteOffset + i * 2);
      return out;
    }
    if (acc.componentType === 5125) {
      const out = new Uint32Array(total);
      for (let i = 0; i < total; i++) out[i] = buf.readUInt32LE(byteOffset + i * 4);
      return out;
    }
    if (acc.componentType === 5121) {
      const out = new Float32Array(total);
      for (let i = 0; i < total; i++) out[i] = buf.readUInt8(byteOffset + i) / 255;
      return out;
    }
    throw new Error(`Unsupported accessor componentType ${acc.componentType}`);
  };

  const prims: ParsedPrim[] = [];
  const nodeNameByMesh = new Map<number, string>();
  for (const node of gltf.nodes || []) {
    if (node.mesh !== undefined && node.name) {
      nodeNameByMesh.set(node.mesh, node.name);
    }
  }

  for (let mi = 0; mi < (gltf.meshes || []).length; mi++) {
    const mesh = gltf.meshes[mi];
    const name = nodeNameByMesh.get(mi) || mesh.name || `Mesh_${mi}`;
    const lower = name.toLowerCase();
    for (const p of mesh.primitives || []) {
      const positions = getAccessorArray(p.attributes.POSITION) as Float32Array;
      const normals =
        p.attributes.NORMAL !== undefined
          ? (getAccessorArray(p.attributes.NORMAL) as Float32Array)
          : new Float32Array(positions.length);
      const uvs =
        p.attributes.TEXCOORD_0 !== undefined
          ? (getAccessorArray(p.attributes.TEXCOORD_0) as Float32Array)
          : null;
      const colors =
        p.attributes.COLOR_0 !== undefined
          ? (getAccessorArray(p.attributes.COLOR_0) as Float32Array)
          : null;
      const indices =
        p.indices !== undefined
          ? (getAccessorArray(p.indices) as Uint32Array)
          : Uint32Array.from({ length: positions.length / 3 }, (_, i) => i);

      const isShadow = lower.includes('contactshadow') || lower.includes('shadowskirt');
      const isCard =
        !isShadow &&
        (lower.includes('card') ||
          lower.includes('strand') ||
          lower.includes('wisp') ||
          lower.includes('hairline'));
      prims.push({
        positions,
        normals,
        uvs,
        colors,
        indices,
        name,
        isHairCard: isCard,
        isFadeZone:
          !isShadow &&
          !isCard &&
          (lower.includes('fade') || lower.includes('scalp') || lower.includes('underlay')),
        isContactShadow: isShadow,
        isHead,
        doubleSided: isCard,
      });
    }
  }

  return prims;
}

// Match the exact procedural multi-strand hair-card alpha & luminance pattern from HairMaterialFactory
function sampleHairCardTex(u: number, v: number): { alpha: number; strandShade: number } {
  const uu = ((u % 1) + 1) % 1;
  const vv = Math.max(0, Math.min(1, v));

  const centerDist = Math.abs(uu - 0.5) * 2;
  const edgeTaper = 1 - Math.pow(centerDist, 1.85) * (0.28 + vv * 0.72);

  const strandCount = 36;
  const strandIdx = Math.min(strandCount - 1, Math.floor(uu * strandCount));
  const h1 = Math.sin(strandIdx * 12.9898 + 4.1414) * 43758.5453;
  const rnd = h1 - Math.floor(h1);
  const h2 = Math.sin(strandIdx * 78.233 + 1.919) * 19341.231;
  const rnd2 = h2 - Math.floor(h2);
  const h3 = Math.sin(strandIdx * 39.346 + 11.135) * 24634.6345;
  const rnd3 = h3 - Math.floor(h3);

  const wave = Math.sin(vv * 4.6 + rnd * Math.PI * 2) * 0.02;
  const strandCoord = ((uu + wave) * strandCount) % 1;
  const strandPos = strandCoord < 0 ? strandCoord + 1 : strandCoord;
  const cylProfile = Math.sin(strandPos * Math.PI);
  const fineFiber = Math.sin(((uu - wave * 0.4) * 76) * Math.PI * 2) * 0.5 + 0.5;

  const tipEnd = 0.64 + rnd3 * 0.34 - Math.pow(centerDist, 1.55) * 0.28;
  const tipMask = vv < tipEnd ? 1 - Math.max(0, (vv - (tipEnd - 0.18)) / 0.18) : 0;
  const rootGround = 0.68 + 0.32 * Math.min(1, vv / 0.03);

  const fiberDensity = cylProfile * 0.72 + fineFiber * 0.28;
  const alpha = Math.max(0, Math.min(1, fiberDensity * 1.55 * edgeTaper * tipMask * rootGround));

  const rootToTip = 0.68 + vv * 0.34;
  const strandShade = rootToTip * (0.78 + rnd2 * 0.32) * (0.8 + cylProfile * 0.28);
  return { alpha, strandShade };
}

// Match the exact progressive scalp-fade alpha map from HairMaterialFactory (`fadeAlphaTex`)
function sampleFadeAlphaTex(u: number, v: number): number {
  const uu = ((u % 1) + 1) % 1;
  const vv = Math.max(0, Math.min(1, v));
  const microStrand =
    Math.sin(uu * Math.PI * 2 * 96 + Math.sin(vv * 18) * 0.4) * 0.5 +
    Math.sin(uu * Math.PI * 2 * 168 + vv * 28) * 0.35 +
    Math.cos(uu * Math.PI * 2 * 53 - vv * 37) * 0.15;
  const fadeT = THREE.MathUtils.clamp((vv - 0.18) / 0.78, 0, 1);
  const smoothFalloff = 1 - fadeT * fadeT * (3 - 2 * fadeT);
  const grainStrength = 0.08 + fadeT * 0.18;
  const follicleMod = 1 - grainStrength * 0.5 + microStrand * grainStrength;
  const edgeZero = vv > 0.94 ? Math.max(0, (1 - vv) / 0.06) : 1;
  return THREE.MathUtils.clamp(smoothFalloff * follicleMod * edgeZero * 0.95 * 0.93, 0, 0.93);
}

function sampleShadowAlphaTex(_u: number, v: number): number {
  const vv = Math.max(0, Math.min(1, v));
  return THREE.MathUtils.clamp(
    Math.pow(1 - THREE.MathUtils.smoothstep(vv, 0.18, 0.98), 1.65) * 0.26,
    0,
    0.26
  );
}

function encodePng(width: number, height: number, rgba: Uint8Array): Buffer {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    const srcStart = y * width * 4;
    const dstStart = y * (width * 4 + 1) + 1;
    for (let i = 0; i < width * 4; i++) raw[dstStart + i] = rgba[srcStart + i];
  }

  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (b: Buffer) => {
    let c = 0xffffffff;
    for (let i = 0; i < b.length; i++) c = crcTable[(c ^ b[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crcBuf]);
  };

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 6 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

interface CameraSpec {
  label: string;
  position: [number, number, number];
  target: [number, number, number];
  fov: number;
}

function orbitCamera(
  label: string,
  yawDeg: number,
  pitchDeg: number,
  dist: number,
  target: [number, number, number],
  fov = 36
): CameraSpec {
  const yaw = THREE.MathUtils.degToRad(yawDeg);
  const pitch = THREE.MathUtils.degToRad(pitchDeg);
  return {
    label,
    position: [
      target[0] + Math.sin(yaw) * Math.cos(pitch) * dist,
      target[1] + Math.sin(pitch) * dist,
      target[2] + Math.cos(yaw) * Math.cos(pitch) * dist,
    ],
    target,
    fov,
  };
}

function renderPanel(
  headPrims: ParsedPrim[],
  hairPrims: ParsedPrim[],
  camSpec: CameraSpec,
  w: number,
  h: number,
  isSlickBack: boolean
): Uint8Array {
  const rgba = new Uint8Array(w * h * 4);
  const zbuf = new Float32Array(w * h);
  zbuf.fill(Infinity);

  for (let y = 0; y < h; y++) {
    const t = y / h;
    const bgR = Math.round(238 - t * 22);
    const bgG = Math.round(236 - t * 20);
    const bgB = Math.round(232 - t * 18);
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      rgba[idx] = bgR;
      rgba[idx + 1] = bgG;
      rgba[idx + 2] = bgB;
      rgba[idx + 3] = 255;
    }
  }

  const cam = new THREE.PerspectiveCamera(camSpec.fov, w / h, 0.05, 20);
  cam.position.set(camSpec.position[0], camSpec.position[1], camSpec.position[2]);
  cam.lookAt(camSpec.target[0], camSpec.target[1], camSpec.target[2]);
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();

  const vpMat = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
  const keyDir = new THREE.Vector3(0.45, 0.72, 0.52).normalize();
  const fillDir = new THREE.Vector3(-0.62, 0.32, 0.36).normalize();
  const rimDir = new THREE.Vector3(-0.25, 0.45, -0.85).normalize();

  // Render order matching runtime: Head occluder -> Contact shadow -> Scalp underlay -> Volume clumps -> Hair cards
  const orderedHair = [
    ...hairPrims.filter((p) => p.isContactShadow),
    ...hairPrims.filter((p) => p.isFadeZone),
    ...hairPrims.filter((p) => !p.isContactShadow && !p.isFadeZone && !p.isHairCard),
    ...hairPrims.filter((p) => p.isHairCard),
  ];
  const allPrims = [...headPrims, ...orderedHair];

  const v0 = new THREE.Vector3();
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  const p0 = new THREE.Vector4();
  const p1 = new THREE.Vector4();
  const p2 = new THREE.Vector4();
  const n0 = new THREE.Vector3();
  const n1 = new THREE.Vector3();
  const n2 = new THREE.Vector3();
  const triN = new THREE.Vector3();
  const viewDir = new THREE.Vector3();
  const halfVec = new THREE.Vector3();

  for (const prim of allPrims) {
    const {
      positions,
      normals,
      uvs,
      colors,
      indices,
      isHead,
      isHairCard,
      isFadeZone,
      isContactShadow,
      doubleSided,
    } = prim;
    for (let i = 0; i < indices.length; i += 3) {
      const i0 = indices[i];
      const i1 = indices[i + 1];
      const i2 = indices[i + 2];

      v0.set(positions[i0 * 3], positions[i0 * 3 + 1], positions[i0 * 3 + 2]);
      v1.set(positions[i1 * 3], positions[i1 * 3 + 1], positions[i1 * 3 + 2]);
      v2.set(positions[i2 * 3], positions[i2 * 3 + 1], positions[i2 * 3 + 2]);

      p0.set(v0.x, v0.y, v0.z, 1).applyMatrix4(vpMat);
      p1.set(v1.x, v1.y, v1.z, 1).applyMatrix4(vpMat);
      p2.set(v2.x, v2.y, v2.z, 1).applyMatrix4(vpMat);
      if (p0.w <= 0.05 || p1.w <= 0.05 || p2.w <= 0.05) continue;

      const sx0 = (p0.x / p0.w * 0.5 + 0.5) * w;
      const sy0 = (0.5 - p0.y / p0.w * 0.5) * h;
      const sz0 = p0.z / p0.w;
      const sx1 = (p1.x / p1.w * 0.5 + 0.5) * w;
      const sy1 = (0.5 - p1.y / p1.w * 0.5) * h;
      const sz1 = p1.z / p1.w;
      const sx2 = (p2.x / p2.w * 0.5 + 0.5) * w;
      const sy2 = (0.5 - p2.y / p2.w * 0.5) * h;
      const sz2 = p2.z / p2.w;

      const area = (sx1 - sx0) * (sy2 - sy0) - (sy1 - sy0) * (sx2 - sx0);
      if (!doubleSided && area >= 0) continue;
      if (Math.abs(area) < 1e-4) continue;
      const invArea = 1 / area;

      const minX = Math.max(0, Math.floor(Math.min(sx0, sx1, sx2)));
      const maxX = Math.min(w - 1, Math.ceil(Math.max(sx0, sx1, sx2)));
      const minY = Math.max(0, Math.floor(Math.min(sy0, sy1, sy2)));
      const maxY = Math.min(h - 1, Math.ceil(Math.max(sy0, sy1, sy2)));

      n0.set(normals[i0 * 3], normals[i0 * 3 + 1], normals[i0 * 3 + 2]);
      n1.set(normals[i1 * 3], normals[i1 * 3 + 1], normals[i1 * 3 + 2]);
      n2.set(normals[i2 * 3], normals[i2 * 3 + 1], normals[i2 * 3 + 2]);

      const c0r = colors ? colors[i0 * 3] : 1;
      const c0g = colors ? colors[i0 * 3 + 1] : 1;
      const c0b = colors ? colors[i0 * 3 + 2] : 1;
      const c1r = colors ? colors[i1 * 3] : 1;
      const c1g = colors ? colors[i1 * 3 + 1] : 1;
      const c1b = colors ? colors[i1 * 3 + 2] : 1;
      const c2r = colors ? colors[i2 * 3] : 1;
      const c2g = colors ? colors[i2 * 3 + 1] : 1;
      const c2b = colors ? colors[i2 * 3 + 2] : 1;

      const u0 = uvs ? uvs[i0 * 2] : 0;
      const tv0 = uvs ? uvs[i0 * 2 + 1] : 0;
      const u1 = uvs ? uvs[i1 * 2] : 0;
      const tv1 = uvs ? uvs[i1 * 2 + 1] : 0;
      const u2 = uvs ? uvs[i2 * 2] : 0;
      const tv2 = uvs ? uvs[i2 * 2 + 1] : 0;

      for (let py = minY; py <= maxY; py++) {
        for (let px = minX; px <= maxX; px++) {
          const cx = px + 0.5;
          const cy = py + 0.5;
          const w0 = ((sx1 - cx) * (sy2 - cy) - (sy1 - cy) * (sx2 - cx)) * invArea;
          const w1 = ((sx2 - cx) * (sy0 - cy) - (sy2 - cy) * (sx0 - cx)) * invArea;
          const w2 = 1 - w0 - w1;
          if (w0 < -1e-4 || w1 < -1e-4 || w2 < -1e-4) continue;

          const z = w0 * sz0 + w1 * sz1 + w2 * sz2;
          const pidx = py * w + px;
          // Mirror polygonOffset on contact shadow & fade underlay so flush scalp contact never Z-fights
          const depthBias = isContactShadow ? -0.0005 : isFadeZone ? -0.0004 : 0;
          if (z + depthBias >= zbuf[pidx]) continue;

          let strandShade = 1.0;
          let blendAlpha = 1.0;
          let writeDepth = !isFadeZone && !isContactShadow;
          if (isContactShadow && uvs) {
            const uu = w0 * u0 + w1 * u1 + w2 * u2;
            const vv = w0 * tv0 + w1 * tv1 + w2 * tv2;
            const vr = w0 * c0r + w1 * c1r + w2 * c2r;
            blendAlpha = sampleShadowAlphaTex(uu, vv) * vr;
            if (blendAlpha <= 0.01) continue;
          } else if (isHairCard && uvs) {
            const uu = w0 * u0 + w1 * u1 + w2 * u2;
            const vv = w0 * tv0 + w1 * tv1 + w2 * tv2;
            const sample = sampleHairCardTex(uu, vv);
            if (sample.alpha < 0.04) continue;
            // Mirror two-pass hair cards: crisp core writes Z, soft feathered tips alpha-blend smoothly!
            blendAlpha = sample.alpha >= 0.48 ? 1.0 : Math.min(0.94, sample.alpha * 1.45);
            writeDepth = sample.alpha >= 0.48;
            strandShade = sample.strandShade;
          } else if (isFadeZone && uvs) {
            const uu = w0 * u0 + w1 * u1 + w2 * u2;
            const vv = w0 * tv0 + w1 * tv1 + w2 * tv2;
            blendAlpha = sampleFadeAlphaTex(uu, vv);
            if (blendAlpha <= 0.02) continue;
          }

          if (writeDepth) {
            zbuf[pidx] = z;
          }

          triN
            .set(
              w0 * n0.x + w1 * n1.x + w2 * n2.x,
              w0 * n0.y + w1 * n1.y + w2 * n2.y,
              w0 * n0.z + w1 * n1.z + w2 * n2.z
            )
            .normalize();
          if (doubleSided && area > 0) triN.negate();

          const wx = w0 * v0.x + w1 * v1.x + w2 * v2.x;
          const wy = w0 * v0.y + w1 * v1.y + w2 * v2.y;
          const wz = w0 * v0.z + w1 * v1.z + w2 * v2.z;
          viewDir.set(cam.position.x - wx, cam.position.y - wy, cam.position.z - wz).normalize();

          const ndlKey = Math.max(0, triN.dot(keyDir));
          const ndlFill = Math.max(0, triN.dot(fillDir));
          const ndlRim =
            Math.pow(1 - Math.max(0, triN.dot(viewDir)), 2.6) *
            Math.max(0.15, triN.dot(rimDir) * 0.5 + 0.5);

          let r: number;
          let g: number;
          let b: number;
          if (isHead) {
            const light = 0.34 + ndlKey * 0.56 + ndlFill * 0.18 + ndlRim * 0.08;
            r = 216 * light;
            g = 176 * light;
            b = 148 * light;
          } else if (isContactShadow) {
            // Warm skin-ambient shadow tint right under hairline & fringe
            r = 32;
            g = 19;
            b = 12;
          } else {
            const vr = w0 * c0r + w1 * c1r + w2 * c2r;
            const vg = w0 * c0g + w1 * c1g + w2 * c2g;
            const vb = w0 * c0b + w1 * c1b + w2 * c2b;

            halfVec.copy(keyDir).add(viewDir).normalize();
            const ndh = Math.max(0, triN.dot(halfVec));
            const specPower = isSlickBack ? 24 : 14;
            const specStrength = isSlickBack ? 0.24 : isFadeZone ? 0.04 : 0.15;
            const spec = Math.pow(ndh, specPower) * specStrength * strandShade;

            const baseR = isFadeZone ? 46 : 36;
            const baseG = isFadeZone ? 39 : 30;
            const baseB = isFadeZone ? 34 : 25;
            const diff = 0.38 + ndlKey * 0.58 + ndlFill * 0.22;

            r = baseR * vr * strandShade * diff + spec * 155 + ndlRim * 24 * strandShade;
            g = baseG * vg * strandShade * diff + spec * 136 + ndlRim * 20 * strandShade;
            b = baseB * vb * strandShade * diff + spec * 118 + ndlRim * 16 * strandShade;
          }

          const oidx = pidx * 4;
          if (blendAlpha < 0.999) {
            const invA = 1 - blendAlpha;
            rgba[oidx] = Math.max(0, Math.min(255, Math.round(r * blendAlpha + rgba[oidx] * invA)));
            rgba[oidx + 1] = Math.max(
              0,
              Math.min(255, Math.round(g * blendAlpha + rgba[oidx + 1] * invA))
            );
            rgba[oidx + 2] = Math.max(
              0,
              Math.min(255, Math.round(b * blendAlpha + rgba[oidx + 2] * invA))
            );
          } else {
            rgba[oidx] = Math.max(0, Math.min(255, Math.round(r)));
            rgba[oidx + 1] = Math.max(0, Math.min(255, Math.round(g)));
            rgba[oidx + 2] = Math.max(0, Math.min(255, Math.round(b)));
          }
          rgba[oidx + 3] = 255;
        }
      }
    }
  }

  return rgba;
}

function composeSheet(
  headPrims: ParsedPrim[],
  hairPrims: ParsedPrim[],
  cameras: CameraSpec[],
  panelW: number,
  panelH: number,
  outPng: string,
  isSlickBack: boolean
): void {
  const sheetW = panelW * cameras.length;
  const sheetH = panelH;
  const sheet = new Uint8Array(sheetW * sheetH * 4);

  cameras.forEach((camSpec, idx) => {
    const panel = renderPanel(headPrims, hairPrims, camSpec, panelW, panelH, isSlickBack);
    for (let y = 0; y < panelH; y++) {
      for (let x = 0; x < panelW; x++) {
        const src = (y * panelW + x) * 4;
        const dst = (y * sheetW + idx * panelW + x) * 4;
        sheet[dst] = panel[src];
        sheet[dst + 1] = panel[src + 1];
        sheet[dst + 2] = panel[src + 2];
        sheet[dst + 3] = 255;
      }
    }
    if (idx > 0) {
      for (let y = 0; y < panelH; y++) {
        const dst = (y * sheetW + idx * panelW) * 4;
        sheet[dst] = 175;
        sheet[dst + 1] = 175;
        sheet[dst + 2] = 175;
      }
    }
  });

  fs.mkdirSync(path.dirname(outPng), { recursive: true });
  fs.writeFileSync(outPng, encodePng(sheetW, sheetH, sheet));
  console.log('Rendered sheet:', outPng, `(${sheetW}x${sheetH})`, cameras.map((c) => c.label).join(' | '));
}

/**
 * Exact signed surface-clearance audit against CraniumFace and Ears of head_proxy_v1.glb.
 */
function runClearanceAudit(headPrims: ParsedPrim[], hairPrims: ParsedPrim[], styleId: string): void {
  const cranium = headPrims.find((p) => p.name === 'CraniumFace')!;
  const ears = headPrims.filter((p) => p.name.startsWith('Ear'));

  const buildMesh = (p: ParsedPrim) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(p.positions, 3));
    geo.setIndex(new THREE.BufferAttribute(p.indices, 1));
    geo.computeVertexNormals();
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    m.updateMatrixWorld(true);
    return m;
  };

  const craniumMesh = buildMesh(cranium);
  const earMeshes = ears.map(buildMesh);
  const earBoxes = ears.map((e) => {
    const b = new THREE.Box3();
    for (let i = 0; i < e.positions.length; i += 3) {
      b.expandByPoint(new THREE.Vector3(e.positions[i], e.positions[i + 1], e.positions[i + 2]));
    }
    return b;
  });

  const raycaster = new THREE.Raycaster();
  const origin = new THREE.Vector3(0, 0.04, -0.05);
  const pt = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const outer = new THREE.Vector3();

  console.log(`\n=== CLEARANCE AUDIT: ${styleId} ===`);
  for (const prim of hairPrims) {
    const vCount = prim.positions.length / 3;
    const allClearances: number[] = [];
    const rootClearances: number[] = [];
    const sideRootClearances: number[] = [];
    const frontClearances: number[] = [];
    let penetratingCranium = 0;
    let penetratingForehead = 0;
    let earCollisions = 0;
    let browViolations = 0; // z > 0.30 && y < 0.22

    const step = Math.max(1, Math.floor(vCount / 3000));
    for (let i = 0; i < vCount; i += step) {
      pt.set(prim.positions[i * 3], prim.positions[i * 3 + 1], prim.positions[i * 3 + 2]);
      dir.copy(pt).sub(origin);
      const dist = dir.length();
      if (dist < 1e-4) continue;
      dir.divideScalar(dist);
      outer.copy(origin).addScaledVector(dir, 1.8);
      raycaster.set(outer, dir.clone().negate());
      const hits = raycaster.intersectObject(craniumMesh, false);
      if (hits.length === 0) continue;

      const surfDist = hits[0].point.distanceTo(origin);
      const clearance = dist - surfDist;
      allClearances.push(clearance);

      if (clearance < -0.0005) {
        penetratingCranium++;
        if (pt.z > 0.25 && pt.y > 0.18 && pt.y < 0.56) {
          penetratingForehead++;
        }
      }
      if (pt.z > 0.3 && pt.y < 0.22) {
        browViolations++;
      }

      // Check ear box penetration
      for (let eb = 0; eb < earBoxes.length; eb++) {
        if (earBoxes[eb].containsPoint(pt)) {
          // Confirm inside ear surface via raycast
          const earHits = raycaster.intersectObject(earMeshes[eb], false);
          if (earHits.length > 0 && dist < earHits[0].point.distanceTo(origin) - 0.001) {
            earCollisions++;
          }
        }
      }

      const vCoord = prim.uvs ? prim.uvs[i * 2 + 1] : 0.5;
      if (prim.isHairCard && vCoord <= 0.05) {
        rootClearances.push(clearance);
        if (Math.abs(pt.x) > 0.28 && pt.z < 0.28) {
          sideRootClearances.push(clearance);
        }
      }
      if (pt.z > 0.28 && pt.y > 0.22 && pt.y < 0.55) {
        frontClearances.push(clearance);
      }
    }

    const pct = (arr: number[], q: number) => {
      if (arr.length === 0) return 'n/a';
      const s = [...arr].sort((a, b) => a - b);
      return s[Math.min(s.length - 1, Math.floor(s.length * q))].toFixed(4);
    };

    console.log(
      `  [${prim.name}] verts=${vCount} | all(min/p50/p95/max)=${pct(allClearances, 0)}/${pct(allClearances, 0.5)}/${pct(allClearances, 0.95)}/${pct(allClearances, 1)} | roots(p50/p95/max)=${pct(rootClearances, 0.5)}/${pct(rootClearances, 0.95)}/${pct(rootClearances, 1)} | sideRoots(p50/p95/max)=${pct(sideRootClearances, 0.5)}/${pct(sideRootClearances, 0.95)}/${pct(sideRootClearances, 1)} | front(min/p50/max)=${pct(frontClearances, 0)}/${pct(frontClearances, 0.5)}/${pct(frontClearances, 1)} | penCranium=${penetratingCranium} penForehead=${penetratingForehead} earHits=${earCollisions} browHits=${browViolations}`
    );
  }
}

const [mode = 'before', outDir = 'tmp_previews'] = process.argv.slice(2);
const headGlb = path.resolve('public/models/head_proxy_v1.glb');
const headPrims = readGlbPrimitives(headGlb, true);

// 6 fixed full-head views (identical across all styles & before/after)
const FULL_HEAD_CAMERAS: CameraSpec[] = [
  orbitCamera('Front 0°', 0, 4, 2.55, [0, 0.14, -0.04], 36),
  orbitCamera('Left 45°', -45, 5, 2.55, [0, 0.14, -0.04], 36),
  orbitCamera('Right 45°', 45, 5, 2.55, [0, 0.14, -0.04], 36),
  orbitCamera('Left 90°', -90, 3, 2.55, [0, 0.14, -0.04], 36),
  orbitCamera('Right 90°', 90, 3, 2.55, [0, 0.14, -0.04], 36),
  orbitCamera('Rear 180°', 180, 5, 2.55, [0, 0.14, -0.04], 36),
];

// 5 fixed close-up inspection views (Frontal hairline, Left temple, Right temple, Ear transition, Crown)
const CLOSEUP_CAMERAS: CameraSpec[] = [
  orbitCamera('Frontal Hairline', 0, 8, 1.32, [0, 0.42, 0.25], 34),
  orbitCamera('Left Temple', -52, 6, 1.28, [-0.26, 0.30, 0.14], 34),
  orbitCamera('Right Temple', 52, 6, 1.28, [0.26, 0.30, 0.14], 34),
  orbitCamera('Ear Transition', -88, 2, 1.26, [-0.36, 0.08, -0.05], 34),
  orbitCamera('Crown', 24, 58, 1.55, [0, 0.50, -0.04], 36),
];

const styles = [
  { id: 'low_fade', file: 'public/models/hair/low_fade_proxy_v1.glb', slick: false },
  { id: 'textured_crop', file: 'public/models/hair/textured_crop_proxy_v1.glb', slick: false },
  { id: 'slick_back', file: 'public/models/hair/slick_back_proxy_v1.glb', slick: true },
];

for (const s of styles) {
  const hairPrims = readGlbPrimitives(path.resolve(s.file), false);
  runClearanceAudit(headPrims, hairPrims, `${mode}:${s.id}`);
  composeSheet(
    headPrims,
    hairPrims,
    FULL_HEAD_CAMERAS,
    240,
    290,
    path.resolve(outDir, `phase34_${mode}_full_${s.id}.png`),
    s.slick
  );
  composeSheet(
    headPrims,
    hairPrims,
    CLOSEUP_CAMERAS,
    260,
    260,
    path.resolve(outDir, `phase34_${mode}_closeup_${s.id}.png`),
    s.slick
  );
}
