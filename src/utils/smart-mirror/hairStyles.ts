import { LOCAL_IMAGES } from '../../data/prontoData';
import type { LocalizedText, StyleId } from '../../types/pronto';
import type { HairFitCalibrationProfile } from './HairFitCalibration';

export type HairStyle3DId = 'low-fade' | 'textured-crop' | 'slick-back';

export type HairAssetTier = 'production-artist-glb' | 'procedural-proxy-glb';

export interface HairMaterialPreset {
  /** Base surface roughness [0..1] (0.35 = groomed pomade sheen, 0.72 = matte natural) */
  roughness: number;
  /** Secondary roughness for short tapered fade zones */
  fadeZoneRoughness: number;
  /** Subtle dielectric specular reflection strength [0..1] */
  specularIntensity: number;
  /** Soft cloth/hair grazing sheen [0..1] for realistic silhouette rim response */
  sheen: number;
  sheenRoughness: number;
  /** Optional clearcoat [0..1] for styled/pomade finishes (e.g., Slick Back) */
  clearcoat: number;
  clearcoatRoughness: number;
  /** Procedural directional strand bump intensity */
  bumpScale: number;
  /** Studio environment map reflection contribution */
  envMapIntensity: number;
}

export interface HairAssetSpec {
  targetTrianglesMax: number;
  coordinateSystem: string;
  pivotOrigin: string;
  recommendedMaps: string[];
  notes: string;
}

export interface HairStyle3DDefinition {
  id: HairStyle3DId;
  name: LocalizedText;
  shortName: LocalizedText;
  subtitle: LocalizedText;
  /** Linked legacy 2D StyleId so PRONTO Save & Book flows stay 100% compatible */
  linkedLegacyStyleId: StyleId;
  /** Front preview thumbnail path */
  thumbnail: string;
  fallbackThumbnail: string;
  /** Lazy-loaded binary glTF (.glb) 3D hairstyle asset URL */
  assetUrl: string;
  /** Explicit honesty label: distinguishes procedural volumetric proxies from studio artist scans */
  assetTier: HairAssetTier;
  /** Calibrated local attachment transform relative to hairMountSlot / head_proxy_v1.glb */
  calibration: HairFitCalibrationProfile;
  /** Physically-based hair shading preset */
  material: HairMaterialPreset;
  /** Authoring specification for swapping in a studio-sculpted GLB asset */
  assetSpec: HairAssetSpec;
}

/**
 * Shared authoring contract for production 3D artist GLB replacements.
 * Any GLB exported to these exact specs can drop directly into `assetUrl` with zero code changes.
 */
export const PRODUCTION_HAIR_ASSET_SPEC: HairAssetSpec = {
  targetTrianglesMax: 18000,
  coordinateSystem: 'Right-handed glTF 2.0 (+X viewer-right, +Y up, +Z nose-forward), width=1.0 ear-to-ear',
  pivotOrigin: 'Anatomical ear-axis cranial pivot (0, 0, 0) matching public/models/head_proxy_v1.glb',
  recommendedMaps: [
    'BaseColor sRGB (1024x1024 KTX2/WebP, strand melanin variation)',
    'Normal linear tangent-space (1024x1024, directional hair flow)',
    'Roughness/AO linear (1024x1024, root AO + tip highlight)',
    'Alpha/Opacity card mask (optional if using layered hair cards)',
  ],
  notes:
    'Inner scalp cap must hug head_proxy_v1.glb (X in [-0.47, 0.47], Crown Y=0.67, Forehead Z=0.43, Ears Y in [-0.19, 0.11]) with <= 0.015m tolerance and zero brow/ear intersection.',
};

export const DEFAULT_HAIR_STYLE_3D_ID: HairStyle3DId = 'textured-crop';

/**
 * Three initial 3D hairstyle definitions for PRONTO Smart Mirror Phase 3.
 * Each style loads its own dedicated volumetric 3D `.glb` file on demand.
 */
export const HAIR_STYLES_3D: readonly HairStyle3DDefinition[] = [
  {
    id: 'low-fade',
    name: { en: 'Low Fade', ar: 'تدريج سفلي (Low Fade)' },
    shortName: { en: 'Low Fade', ar: 'تدريج سفلي' },
    subtitle: { en: 'Clean tapered sides & crisp crown', ar: 'جوانب متدرجة بدقة وتاج مرتب' },
    linkedLegacyStyleId: 'buzz',
    thumbnail: LOCAL_IMAGES.texturedCrop,
    fallbackThumbnail: LOCAL_IMAGES.texturedCrop,
    assetUrl: '/models/hair/low_fade_proxy_v1.glb',
    assetTier: 'procedural-proxy-glb',
    calibration: {
      offset: [0, 0.004, 0.002],
      rotationDeg: [0, 0, 0],
      scale: [1.015, 1.01, 1.015],
      scalpCrownTarget: [0, 0.68, -0.06],
      foreheadAnchor: [0, 0.36, 0.43],
    },
    material: {
      roughness: 0.66,
      fadeZoneRoughness: 0.82,
      specularIntensity: 0.32,
      sheen: 0.34,
      sheenRoughness: 0.68,
      clearcoat: 0.0,
      clearcoatRoughness: 0.6,
      bumpScale: 0.006,
      envMapIntensity: 0.72,
    },
    assetSpec: {
      ...PRODUCTION_HAIR_ASSET_SPEC,
      notes:
        'Low Fade: short tapered temporal/occipital blend clearing ears above Y=+0.11, tight natural hairline at Y=+0.35, structured crown volume +0.06 units.',
    },
  },
  {
    id: 'textured-crop',
    name: { en: 'Textured Crop', ar: 'كروب متدرج بملمس طبيعي' },
    shortName: { en: 'Textured Crop', ar: 'كروب متدرج' },
    subtitle: { en: 'Layered matte fringe & tapered temples', ar: 'غرة متدرجة بملمس طبيعي وجوانب مشذبة' },
    linkedLegacyStyleId: 'crop',
    thumbnail: LOCAL_IMAGES.texturedCrop,
    fallbackThumbnail: LOCAL_IMAGES.texturedCrop,
    assetUrl: '/models/hair/textured_crop_proxy_v1.glb',
    assetTier: 'procedural-proxy-glb',
    calibration: {
      offset: [0, 0.006, 0.005],
      rotationDeg: [0, 0, 0],
      scale: [1.02, 1.018, 1.02],
      scalpCrownTarget: [0, 0.68, -0.06],
      foreheadAnchor: [0, 0.35, 0.44],
    },
    material: {
      roughness: 0.62,
      fadeZoneRoughness: 0.78,
      specularIntensity: 0.38,
      sheen: 0.42,
      sheenRoughness: 0.62,
      clearcoat: 0.04,
      clearcoatRoughness: 0.55,
      bumpScale: 0.0075,
      envMapIntensity: 0.78,
    },
    assetSpec: {
      ...PRODUCTION_HAIR_ASSET_SPEC,
      notes:
        'Textured Crop: choppy forward-layered volumetric fringe locks terminating safely above brow ridge (Y >= +0.28) with matte clay finish.',
    },
  },
  {
    id: 'slick-back',
    name: { en: 'Slick Back', ar: 'سليك باك كلاسيكي' },
    shortName: { en: 'Slick Back', ar: 'سليك باك' },
    subtitle: { en: 'Swept-back volume with satin sheen', ar: 'تصفيف للخلف بحجم متوازن ولمعة خفيفة' },
    linkedLegacyStyleId: 'pompadour',
    thumbnail: LOCAL_IMAGES.classicPompadour,
    fallbackThumbnail: LOCAL_IMAGES.classicPompadour,
    assetUrl: '/models/hair/slick_back_proxy_v1.glb',
    assetTier: 'procedural-proxy-glb',
    calibration: {
      offset: [0, 0.008, -0.004],
      rotationDeg: [-1.5, 0, 0],
      scale: [1.022, 1.025, 1.02],
      scalpCrownTarget: [0, 0.68, -0.06],
      foreheadAnchor: [0, 0.37, 0.42],
    },
    material: {
      roughness: 0.42,
      fadeZoneRoughness: 0.64,
      specularIntensity: 0.58,
      sheen: 0.52,
      sheenRoughness: 0.44,
      clearcoat: 0.28,
      clearcoatRoughness: 0.32,
      bumpScale: 0.0055,
      envMapIntensity: 0.92,
    },
    assetSpec: {
      ...PRODUCTION_HAIR_ASSET_SPEC,
      notes:
        'Slick Back: elevated hairline lift sweeping smoothly rearward over the crown toward the occiput with satin pomade specular highlights and combed sides clearing ears.',
    },
  },
] as const;

export function getHairStyle3DById(id: HairStyle3DId): HairStyle3DDefinition {
  return HAIR_STYLES_3D.find((item) => item.id === id) ?? HAIR_STYLES_3D[1];
}

export function mapLegacyStyleToHair3D(legacyId: StyleId): HairStyle3DId {
  switch (legacyId) {
    case 'buzz':
      return 'low-fade';
    case 'pompadour':
      return 'slick-back';
    case 'crop':
    case 'curly':
    default:
      return 'textured-crop';
  }
}
