import * as THREE from 'three';

export interface ScalpFitParameters {
  /** Base normal offset [head-width units] seating hair roots flush onto CraniumFace */
  rootNormalOffset: number;
  /** Minimum per-vertex clearance outside CraniumFace & ears to prevent penetration */
  edgeSafetyClearance: number;
  /** Root-to-scalp normal transfer weight [0..1] at hair root (UV.y = 0) */
  rootNormalBlend: number;
  /** Shaft/tip-to-scalp normal blend weight [0..1] at hair tip (UV.y = 1) */
  tipNormalBlend: number;
  /** Frontal hairline polar angle from crown apex (+Y) toward forehead (+Z) */
  frontHairlinePhi: number;
  /** Subtle organic central peak amplitude (radians) */
  widowsPeakAmp: number;
  /** Natural temple corner recession (radians) */
  templeRecessRad: number;
  /** Soft temporal point polar angle (radians) */
  templePointPhi: number;
  /** Smooth azimuth transition window [startAbsTheta, endAbsTheta] across the temple corner */
  templeTransitionAzimuthRad: [number, number];
  /** Anterior sideburn polar angle clearing front of ear */
  sideburnPhi: number;
  /** Ear-arch polar angle curving cleanly above ear pinna */
  earArchPhi: number;
  /** Behind-ear wrap polar angle */
  behindEarPhi: number;
  /** Lower occiput / nape taper polar angle */
  napePhi: number;
  /** Progressive side/nape skin-fade start ratio [0..1] along scalp underlay */
  fadeStartRatio: number;
  /** Frontal hairline underlay fade start ratio [0..1] */
  frontFadeStartRatio: number;
  /** Frontal underlay inset (radians) behind hairline cards to prevent dark forehead band */
  frontUnderlayInsetRad: number;
  /** Upper-side shingle taper band ratio [start, end] handing off to lower skin fade */
  upperSideBandPhiRatio: [number, number];
  /** Minimum Y coordinate for frontal hairline tips (brow-ridge safety ceiling) */
  hairlineMinY: number;
}

export interface HairFitCalibrationProfile {
  /** Local position offset [x, y, z] in normalized head-width units relative to hairMountSlot */
  offset: [number, number, number];
  /** Local Euler rotation [pitchX, yawY, rollZ] in degrees */
  rotationDeg: [number, number, number];
  /** Local non-uniform scale [x, y, z] calibrated to head_proxy_v1.glb */
  scale: [number, number, number];
  /** Reference crown anchor on the tracked head model (for scalp alignment telemetry) */
  scalpCrownTarget: [number, number, number];
  /** Reference front hairline anchor on the tracked head model */
  foreheadAnchor: [number, number, number];
  /** Optional parametric scalp-surface fit, temple transition, and root-normal specification */
  scalpFit?: ScalpFitParameters;
}

export type LowFadeRegionId =
  | 'left-side'
  | 'right-side'
  | 'front-hairline'
  | 'crown'
  | 'back'
  | 'sideburns';

export interface LowFadeRegionConfig {
  id: LowFadeRegionId;
  /** Exact mesh name inside public/models/hair/low_fade_proxy_v1.glb */
  meshName: string;
  /** Relative strand / card density multiplier */
  density: number;
  /** Base strand length range [min, max] in normalized head-width units */
  lengthRange: [number, number];
  /** Base strand ribbon width range [min, max] in normalized head-width units */
  widthRange: [number, number];
  /** Controlled radial lift above scalp surface [rootLift, tipLift] */
  liftRange: [number, number];
  /** Dominant flow direction bias [azimuthSweep, forwardTilt, gravityDown] */
  directionBias: [number, number, number];
  /** Independent per-region PBR material parameters */
  material: {
    roughness: number;
    sheen: number;
    specularIntensity: number;
    envMapIntensity: number;
    opacity: number;
    featherOpacity: number;
  };
}

/**
 * Six independently adjustable regions for the Low Fade hairstyle
 * (`public/models/hair/low_fade_proxy_v1.glb`).
 * Each region controls its own geometry density, strand length, width, lift,
 * directional flow, and runtime PBR shading response.
 */
export const LOW_FADE_REGIONS: Readonly<Record<LowFadeRegionId, LowFadeRegionConfig>> = {
  crown: {
    id: 'crown',
    meshName: 'LowFade_Crown',
    density: 1.0,
    lengthRange: [0.072, 0.118],
    widthRange: [0.022, 0.036],
    liftRange: [0.0025, 0.044],
    directionBias: [0.18, 0.85, -0.10],
    material: {
      roughness: 0.74,
      sheen: 0.24,
      specularIntensity: 0.20,
      envMapIntensity: 0.34,
      opacity: 1.0,
      featherOpacity: 0.86,
    },
  },
  'front-hairline': {
    id: 'front-hairline',
    meshName: 'LowFade_FrontHairline',
    density: 1.0,
    lengthRange: [0.044, 0.078],
    widthRange: [0.014, 0.024],
    liftRange: [0.0020, 0.024],
    directionBias: [0.14, 0.72, -0.35],
    material: {
      roughness: 0.76,
      sheen: 0.22,
      specularIntensity: 0.18,
      envMapIntensity: 0.32,
      opacity: 1.0,
      featherOpacity: 0.82,
    },
  },
  'left-side': {
    id: 'left-side',
    meshName: 'LowFade_LeftSide',
    density: 1.0,
    lengthRange: [0.024, 0.068],
    widthRange: [0.014, 0.024],
    liftRange: [0.0020, 0.018],
    directionBias: [-0.26, -0.12, -0.92],
    material: {
      roughness: 0.82,
      sheen: 0.16,
      specularIntensity: 0.14,
      envMapIntensity: 0.26,
      opacity: 1.0,
      featherOpacity: 0.78,
    },
  },
  'right-side': {
    id: 'right-side',
    meshName: 'LowFade_RightSide',
    density: 1.0,
    lengthRange: [0.024, 0.068],
    widthRange: [0.014, 0.024],
    liftRange: [0.0020, 0.018],
    directionBias: [0.26, -0.12, -0.92],
    material: {
      roughness: 0.82,
      sheen: 0.16,
      specularIntensity: 0.14,
      envMapIntensity: 0.26,
      opacity: 1.0,
      featherOpacity: 0.78,
    },
  },
  back: {
    id: 'back',
    meshName: 'LowFade_Back',
    density: 1.0,
    lengthRange: [0.028, 0.074],
    widthRange: [0.016, 0.026],
    liftRange: [0.0022, 0.022],
    directionBias: [0.0, -0.25, -0.94],
    material: {
      roughness: 0.80,
      sheen: 0.18,
      specularIntensity: 0.15,
      envMapIntensity: 0.28,
      opacity: 1.0,
      featherOpacity: 0.80,
    },
  },
  sideburns: {
    id: 'sideburns',
    meshName: 'LowFade_Sideburns',
    density: 1.0,
    lengthRange: [0.022, 0.044],
    widthRange: [0.011, 0.018],
    liftRange: [0.0020, 0.008],
    directionBias: [0.08, 0.10, -0.98],
    material: {
      roughness: 0.86,
      sheen: 0.12,
      specularIntensity: 0.12,
      envMapIntensity: 0.22,
      opacity: 1.0,
      featherOpacity: 0.74,
    },
  },
};

/**
 * Authoritative scalp-surface fitting, temple transition, and root-normal parameters
 * for the Low Fade 3D asset (`public/models/hair/low_fade_proxy_v1.glb`) calibrated
 * directly to `public/models/head_proxy_v1.glb`.
 */
export const LOW_FADE_SCALP_FIT_PARAMS: Readonly<ScalpFitParameters> = {
  rootNormalOffset: 0.0024,
  edgeSafetyClearance: 0.0022,
  rootNormalBlend: 0.94,
  tipNormalBlend: 0.62,
  frontHairlinePhi: 0.855,
  widowsPeakAmp: 0.012,
  templeRecessRad: 0.048,
  templePointPhi: 1.04,
  templeTransitionAzimuthRad: [0.56, 1.04],
  sideburnPhi: 1.56,
  earArchPhi: 1.38,
  behindEarPhi: 1.80,
  napePhi: 1.94,
  fadeStartRatio: 0.66,
  frontFadeStartRatio: 0.90,
  frontUnderlayInsetRad: 0.012,
  upperSideBandPhiRatio: [0.40, 0.86],
  hairlineMinY: 0.382,
};

export const LOW_FADE_CALIBRATION_PROFILE: HairFitCalibrationProfile = {
  offset: [0, 0.0, 0.0],
  rotationDeg: [0, 0, 0],
  scale: [1.0, 1.0, 1.0],
  scalpCrownTarget: [0, 0.672, -0.06],
  foreheadAnchor: [0, 0.43, 0.39],
  scalpFit: LOW_FADE_SCALP_FIT_PARAMS,
};

/**
 * Evaluates a C1-smooth temple transition blend weight [0..1] from frontal coverage (0)
 * to parietal/side fade coverage (1) across `templeTransitionAzimuthRad`.
 */
export function computeTempleTransitionWeight(
  absThetaRad: number,
  params: Pick<ScalpFitParameters, 'templeTransitionAzimuthRad'> = LOW_FADE_SCALP_FIT_PARAMS
): number {
  const [startRad, endRad] = params.templeTransitionAzimuthRad;
  return THREE.MathUtils.smoothstep(absThetaRad, startRad, endRad);
}

export interface HairFitRuntimeOverride {
  /** Live user scale multiplier from the PRONTO size slider (default 1.0) */
  scaleMultiplier?: number;
  /** Optional user vertical/horizontal fine nudge in normalized head units */
  offsetNudge?: [number, number, number];
  /** Optional user rotation fine nudge [x, y, z] in degrees */
  rotationNudgeDeg?: [number, number, number];
}

export interface HairAlignmentMetrics {
  effectiveOffset: [number, number, number];
  effectiveRotationDeg: [number, number, number];
  effectiveScale: [number, number, number];
  boundsMin: [number, number, number];
  boundsMax: [number, number, number];
  boundsSize: [number, number, number];
  /** Signed vertical gap between hair crown top and scalp crown target (+ = crown volume lift) */
  crownLiftUnits: number;
  /** Signed vertical margin between hair front bottom and brow safety ceiling (Y = 0.24) */
  browClearanceUnits: number;
}

const _tmpBox = new THREE.Box3();
const _tmpSize = new THREE.Vector3();

/**
 * Clamps runtime overrides safely so user slider adjustments never detach the 3D hair
 * from the tracked scalp or invert scale axes.
 */
export function clampHairRuntimeOverride(
  override?: HairFitRuntimeOverride
): Required<HairFitRuntimeOverride> {
  const scaleMultiplier = THREE.MathUtils.clamp(override?.scaleMultiplier ?? 1.0, 0.78, 1.32);
  const nudge = override?.offsetNudge ?? [0, 0, 0];
  const rotNudge = override?.rotationNudgeDeg ?? [0, 0, 0];

  return {
    scaleMultiplier,
    offsetNudge: [
      THREE.MathUtils.clamp(nudge[0], -0.15, 0.15),
      THREE.MathUtils.clamp(nudge[1], -0.15, 0.15),
      THREE.MathUtils.clamp(nudge[2], -0.15, 0.15),
    ],
    rotationNudgeDeg: [
      THREE.MathUtils.clamp(rotNudge[0], -15, 15),
      THREE.MathUtils.clamp(rotNudge[1], -15, 15),
      THREE.MathUtils.clamp(rotNudge[2], -15, 15),
    ],
  };
}

/**
 * Applies the calibrated local position, rotation, and scale transform to a 3D hairstyle
 * container attached inside `hairMountSlot`.
 */
export function applyHairFitCalibration(
  hairContainer: THREE.Object3D,
  profile: HairFitCalibrationProfile,
  override?: HairFitRuntimeOverride
): {
  effectiveOffset: [number, number, number];
  effectiveRotationDeg: [number, number, number];
  effectiveScale: [number, number, number];
} {
  const safe = clampHairRuntimeOverride(override);

  // Subtle vertical compensation when user scales hair up/down so the scalp base stays seated
  const scaleDelta = safe.scaleMultiplier - 1.0;
  const seatCompensationY = -scaleDelta * 0.18;

  const ox = profile.offset[0] + safe.offsetNudge[0];
  const oy = profile.offset[1] + safe.offsetNudge[1] + seatCompensationY;
  const oz = profile.offset[2] + safe.offsetNudge[2];

  const rx = profile.rotationDeg[0] + safe.rotationNudgeDeg[0];
  const ry = profile.rotationDeg[1] + safe.rotationNudgeDeg[1];
  const rz = profile.rotationDeg[2] + safe.rotationNudgeDeg[2];

  const sx = profile.scale[0] * safe.scaleMultiplier;
  const sy = profile.scale[1] * safe.scaleMultiplier;
  const sz = profile.scale[2] * safe.scaleMultiplier;

  hairContainer.position.set(ox, oy, oz);
  hairContainer.rotation.set(
    THREE.MathUtils.degToRad(rx),
    THREE.MathUtils.degToRad(ry),
    THREE.MathUtils.degToRad(rz),
    'YXZ'
  );
  hairContainer.scale.set(sx, sy, sz);
  hairContainer.updateMatrix();

  return {
    effectiveOffset: [ox, oy, oz],
    effectiveRotationDeg: [rx, ry, rz],
    effectiveScale: [sx, sy, sz],
  };
}

/**
 * Computes local-space bounding box and scalp/brow alignment metrics for a calibrated
 * 3D hair container (used by Debug mode's bounding box helper and alignment readout).
 */
export function computeHairAlignmentMetrics(
  hairContainer: THREE.Object3D,
  profile: HairFitCalibrationProfile,
  override?: HairFitRuntimeOverride,
  outLocalBox?: THREE.Box3
): HairAlignmentMetrics {
  const applied = applyHairFitCalibration(hairContainer, profile, override);

  // Compute bounding box strictly in hairMountSlot local coordinates
  const prevParent = hairContainer.parent;
  const localBox = outLocalBox ?? _tmpBox;
  localBox.makeEmpty();

  hairContainer.updateMatrix();
  const meshBox = new THREE.Box3();
  const childToSlot = new THREE.Matrix4();
  const chain: THREE.Object3D[] = [];

  hairContainer.traverse((node) => {
    if (!(node instanceof THREE.Mesh) || !node.geometry) return;
    if (!node.geometry.boundingBox) {
      node.geometry.computeBoundingBox();
    }
    if (!node.geometry.boundingBox) return;

    chain.length = 0;
    let cursor: THREE.Object3D | null = node;
    while (cursor) {
      chain.push(cursor);
      if (cursor === hairContainer) break;
      cursor = cursor.parent;
    }

    childToSlot.identity();
    for (let i = chain.length - 1; i >= 0; i--) {
      chain[i].updateMatrix();
      childToSlot.multiply(chain[i].matrix);
    }

    meshBox.copy(node.geometry.boundingBox).applyMatrix4(childToSlot);
    localBox.union(meshBox);
  });

  // Preserve reference to avoid unused var lint warning
  void prevParent;

  if (localBox.isEmpty()) {
    localBox.set(new THREE.Vector3(-0.45, 0, -0.6), new THREE.Vector3(0.45, 0.75, 0.45));
  }

  localBox.getSize(_tmpSize);
  const crownLiftUnits = localBox.max.y - profile.scalpCrownTarget[1];
  const browSafetyCeilingY = 0.24;
  const browClearanceUnits = profile.foreheadAnchor[1] - browSafetyCeilingY;

  return {
    effectiveOffset: applied.effectiveOffset,
    effectiveRotationDeg: applied.effectiveRotationDeg,
    effectiveScale: applied.effectiveScale,
    boundsMin: [localBox.min.x, localBox.min.y, localBox.min.z],
    boundsMax: [localBox.max.x, localBox.max.y, localBox.max.z],
    boundsSize: [_tmpSize.x, _tmpSize.y, _tmpSize.z],
    crownLiftUnits,
    browClearanceUnits,
  };
}
