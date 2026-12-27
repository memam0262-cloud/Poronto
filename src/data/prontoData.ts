import {
  BarberId,
  BarberItem,
  BookingRecord,
  BranchItem,
  HairstyleItem,
  InventoryItem,
  LedgerEntry,
  LocalizedText,
  ServiceItem,
} from '../types/pronto';

// Primary local bundled photography generated via generate_image
export const LOCAL_IMAGES = {
  heroLounge: '/src/assets/images/hero_barber_lounge_1798324827661.jpg',
  texturedCrop: '/src/assets/images/style_textured_crop_1798324826986.jpg',
  classicPompadour: '/src/assets/images/style_classic_pompadour_1798324828034.jpg',
  beardGrooming: '/src/assets/images/service_beard_grooming_1798324828457.jpg',
  barberTariq: '/src/assets/images/barber_tariq_1798324828719.jpg',
  barberKarim: '/src/assets/images/barber_karim_1798324829390.jpg',
} as const;

// Secondary Stitch HTML hotlinks with guaranteed local fallbacks in <SafeImage>
const STITCH_HOTLINKS = {
  blowdry:
    'https://lh3.googleusercontent.com/aida/ALJJyrDnYGu_Pxt9lxmx1pE4FHKx5MpisxGJXsihQIhaigfwkPgl6HEUk798vG-Fk6rmvcDRjmPKtdSM3CDUuumKsscNub-5an9jkIGDg39Ag1zpNK7zLkrfUc618Ds6yHdq6AZ3Jlc3eGGVtE3TisAo1e1Cr83Ljkh-PUVapXlMD3DMVtVROo-i9QFX_ndVMD2H0rjC_zMCgPuFLrUVRg12FihT86sMYrzPVKfJ1ozOfVkCHFeRJS0k_Irk384',
  skincare:
    'https://lh3.googleusercontent.com/aida/ALJJyrCch80HYNyCkpH6GTj3c1iYm1EkppDUZx5HeXPaRA3hBXe9kvIQePV3rr--HCRQtcb2r2O7gz6C4zqAGTtvpRrAQmT3QAHcsJdA-2sJLMvgRukQbnJgjoLMruA_VC5fHG_z8n9ixAmR9mE3d2ZVq8PKSHzGKlLOWctKRBevhgCqX5aNjyZ_k7iV3aaOGWRa2dimn0iR-TuUsJ392eu6Leva2cluXmoWtzmHzO8rql3Mx4mOYNFFCP80A-lv',
  promoBg:
    'https://lh3.googleusercontent.com/aida/ALJJyrBqY_bvU9u60wdNZ_GScM6xTOVBEJu0VPGIIeshkH_VOxwX3PLN3LG4S1QyFJ_hd-zXZ_mhOKdfPMlu-XjAgJ1k6n7Fd0WNJ7el218mIFBOm5k_9hyxUN_ptn2EarHifyeZ3pTYzt2N5ueo2CYzgRUvh2Z8zaTlZpRZN0dfT5FpNYziJQHK5GNxH_JA0JcbV-v2C0cNZ5BHvu4uP6eXRLerBYx22adEaLtr6LcWhKEX0HISWplSJwjC-HA-ajc',
  barberZaid:
    'https://lh3.googleusercontent.com/aida/ALJJyrAmNW9T_Ws7DMbX06iSjsnt7saZ0bwwm3206RbEf0RBtOb7CAB0V9IFf4L5H9T9JweTDatpI8kNdLCugbHbFoxWNZEjUY7P4AfXi2wy-X5RZTAjBY1Pukxue3YuyQwRcwCW3t69jhDMmvPrnoNvylUqT8oe2YqQna5UUD7inDEuaGdHH70ETeFekrTVmpX_GMdW6q1cGMgz9bva6Ulbz0TPH0s1ZjFv-824dJSEE-i4IW4tidUg',
  buzzTaper:
    'https://lh3.googleusercontent.com/aida/ALJJyrBQxmPPTBIo74pZW8FKfonzAfv2CURNCHOnSuNe6ljwBh3G8Uq9QIz3uPbqCY9AD8QW4HGjPdt7Yov0hZsY6nxPlZkZ7qsYoNqPfRd6BNUjy-V5av34POPKGhIT5sNkBVdjS24bN05Icv1Yus8VVW9-XsZ8KHHeb4pyFXjo1lBZL63EOj8gH9JdglqHbGmncGI7aHVzF_IPIPjghIvu3SgXaXwaJIs7pdVAv3ApXWBjZ8y0o5mHyHPWLOVm',
  curlyTop:
    'https://lh3.googleusercontent.com/aida/ALJJyrDqgGP_dmfhSSTyOI_ptl0rmdwMVi0Su5a4FaKi3o9z0OGppWL7rAQ1YCWCML2P5RJ_MGNC-fO6HTQcjxZmdaud5AH8zJPjSYBcTcnl-ecwifofzy66A0b3U0WnXXJ2Vo29MPmTPb9GmnjhZ1iYgYswE9oi_CCx21LfuqkYRfn7gsqnlBgbh5HRhNm5_W626mt8FLFftuUnWi4nQlHQpCokG0EQOD2OI_QwtZDw-vUjrddtaQcqjExCxg',
  mirrorBefore:
    'https://lh3.googleusercontent.com/aida/ALJJyrDN_-Zu39tBN7TuvCyzrkajSvZaKxk-PLkVmQfjc3TOAH4w22xlM8nP4_bg0jR-t2PgA7pPg8Hcme1CZfZ1n8kdbQjzyMeRT12eAmnv2T7lHDAQXZ1uZKRA4A_iLPh0OY1XkG1t1GwOR-PJfSMBVhIx4pKl2fNJUGgnrOBIwvfEr3sneBDu9bHJDRFeywqhXL_ouSBsxH_6SSjV7EOVQvgNXu2icNd0WPIkVov8dFTJfl4BNw0a61H3BPDdN5T5vw',
  mirrorAfter:
    'https://lh3.googleusercontent.com/aida/ALJJyrAdBdtyHM4gKMuaug4SOqOrs3hagcDwkyPyvXF72OKCu-OajGJQtQ6JW_4x2DfnwjWUUaq0rtL-VgZNJE338BS23RArGPaO3UzhEgOSixbywcGQw6pRGKn0zEfaiy3zBZK64JQn_4f4bIYlHnjWvWLMpbFIytJVrI0qnbEDk1U0EhlMgsVcd9bRdG68d_l0eUV8EvAMe4LlxJ7DN9lSfYDzV-eERXTymfqXvUGal3EYb5_obR7-1ry4CwDH9A',
} as const;

export const PROMO_IMAGE = {
  src: STITCH_HOTLINKS.promoBg,
  fallback: LOCAL_IMAGES.heroLounge,
};

export const FULL_PACKAGE_PRICE = 230;
export const FULL_PACKAGE_DURATION = 90;
export const FULL_PACKAGE_SAVINGS = 45;
export const FULL_PACKAGE_CONSUMABLES = ['blade', 'towel', 'mask'];

export const BRANCHES: BranchItem[] = [
  {
    id: 'olaya',
    name: { en: 'Olaya Flagship', ar: 'فرع العليا الرئيسي' },
    address: { en: 'Tahlia St, Riyadh · Open until 11 PM', ar: 'شارع التحلية، الرياض · مفتوح حتى ١١ م' },
    hours: { en: '10:00 AM – 11:00 PM', ar: '١٠:٠٠ ص – ١١:٠٠ م' },
  },
  {
    id: 'park',
    name: { en: 'North Park Lounge', ar: 'فرع الحديقة الشمالية' },
    address: { en: 'King Fahd Rd · Open until 11 PM', ar: 'طريق الملك فهد · مفتوح حتى ١١ م' },
    hours: { en: '10:00 AM – 11:00 PM', ar: '١٠:٠٠ ص – ١١:٠٠ م' },
  },
];

export const SERVICES: ServiceItem[] = [
  {
    id: 'haircut',
    roman: 'I',
    name: { en: 'Haircut', ar: 'قصة شعر' },
    shortName: { en: 'Haircut', ar: 'قصة شعر' },
    description: { en: 'Precision cut & fade', ar: 'قص وتدريج احترافي' },
    durationMin: 40,
    priceSar: 95,
    supportsMirror: true,
    image: LOCAL_IMAGES.texturedCrop,
    fallbackImage: LOCAL_IMAGES.texturedCrop,
    consumables: ['blade', 'towel'],
  },
  {
    id: 'blowdry',
    roman: 'II',
    name: { en: 'Blow-Dry & Styling', ar: 'سشوار وتصفيف' },
    shortName: { en: 'Blow-Dry', ar: 'سشوار' },
    description: { en: 'Wash, style & hold', ar: 'غسيل وتصفيف وثبات' },
    durationMin: 15,
    priceSar: 35,
    supportsMirror: false,
    image: STITCH_HOTLINKS.blowdry,
    fallbackImage: LOCAL_IMAGES.classicPompadour,
    consumables: [],
  },
  {
    id: 'skincare',
    roman: 'III',
    name: { en: 'Skin Care', ar: 'العناية بالبشرة' },
    shortName: { en: 'Skin Care', ar: 'بشرة' },
    description: { en: 'Deep cleanse & steam', ar: 'تنظيف عميق بالبخار' },
    durationMin: 30,
    priceSar: 80,
    supportsMirror: false,
    image: STITCH_HOTLINKS.skincare,
    fallbackImage: LOCAL_IMAGES.beardGrooming,
    consumables: ['mask'],
  },
  {
    id: 'beard',
    roman: 'IV',
    name: { en: 'Beard Trim & Shape', ar: 'تحديد اللحية' },
    shortName: { en: 'Beard', ar: 'اللحية' },
    description: { en: 'Precision trim & hot towel', ar: 'تشذيب دقيق ومنشفة ساخنة' },
    durationMin: 25,
    priceSar: 65,
    supportsMirror: true,
    image: LOCAL_IMAGES.beardGrooming,
    fallbackImage: LOCAL_IMAGES.beardGrooming,
    consumables: ['blade', 'oil'],
  },
];

export const HAIRSTYLES: HairstyleItem[] = [
  {
    id: 'crop',
    name: { en: 'Textured Crop Fade', ar: 'كروب متدرج بملمس طبيعي' },
    shortName: { en: 'Textured Crop', ar: 'كروب متدرج' },
    image: LOCAL_IMAGES.texturedCrop,
    fallbackImage: LOCAL_IMAGES.texturedCrop,
    beforeImage: STITCH_HOTLINKS.mirrorBefore,
    beforeFallbackImage: LOCAL_IMAGES.classicPompadour,
    faceMatch: {
      oval: {
        percent: 96,
        tip: {
          en: 'Defines the jawline with clean, effortless balance.',
          ar: 'يبرز خط الفك بتوازن نظيف وسهل التصفيف.',
        },
      },
      square: {
        percent: 93,
        tip: {
          en: 'Softens sharp corners while keeping crisp temple fades.',
          ar: 'يلطّف الزوايا الحادة مع تدريج جانبي أنيق.',
        },
      },
      round: {
        percent: 87,
        tip: {
          en: 'Creates clean top texture with tighter tapered sides.',
          ar: 'يمنح كثافة علوية مع جوانب مشذبة تقلل الاستدارة.',
        },
      },
      long: {
        percent: 94,
        tip: {
          en: 'Cropped fringe shortens proportions naturally.',
          ar: 'الغرة القصيرة توازن طول الوجه بشكل طبيعي.',
        },
      },
    },
  },
  {
    id: 'pompadour',
    name: { en: 'Classic Pompadour', ar: 'بومبادور كلاسيكي' },
    shortName: { en: 'Pompadour', ar: 'بومبادور' },
    image: LOCAL_IMAGES.classicPompadour,
    fallbackImage: LOCAL_IMAGES.classicPompadour,
    beforeImage: STITCH_HOTLINKS.mirrorBefore,
    beforeFallbackImage: LOCAL_IMAGES.texturedCrop,
    faceMatch: {
      oval: {
        percent: 92,
        tip: {
          en: 'Tailored top volume paired with crisp tapered sides.',
          ar: 'حجم علوي أنيق مع جوانب متدرجة بدقة.',
        },
      },
      square: {
        percent: 95,
        tip: {
          en: 'Vertical lift highlights strong bone structure.',
          ar: 'الارتفاع العلوي يبرز ملامح الفك القوية.',
        },
      },
      round: {
        percent: 97,
        tip: {
          en: 'Added crown height elongates the facial profile.',
          ar: 'الارتفاع العلوي يمنح الوجه طولاً وتوازناً مثالياً.',
        },
      },
      long: {
        percent: 82,
        tip: {
          en: 'Keep top volume moderate with fuller sides.',
          ar: 'يفضل تقليل الارتفاع العلوي مع جوانب ممتلئة.',
        },
      },
    },
  },
  {
    id: 'buzz',
    name: { en: 'Buzz Cut Taper', ar: 'باز كت بتدريج ناعم' },
    shortName: { en: 'Buzz Taper', ar: 'باز كت' },
    image: STITCH_HOTLINKS.buzzTaper,
    fallbackImage: LOCAL_IMAGES.texturedCrop,
    beforeImage: STITCH_HOTLINKS.mirrorBefore,
    beforeFallbackImage: LOCAL_IMAGES.classicPompadour,
    faceMatch: {
      oval: {
        percent: 89,
        tip: {
          en: 'Low-maintenance precision with a sharp hairline.',
          ar: 'دقة عالية وسهلة العناية مع خط شعر حاد.',
        },
      },
      square: {
        percent: 96,
        tip: {
          en: 'Ultra-clean proportions emphasize the jawline.',
          ar: 'قصة حادة ونظيفة تبرز خط الفك بوضوح.',
        },
      },
      round: {
        percent: 84,
        tip: {
          en: 'Pair with a sculpted beard fade for definition.',
          ar: 'ينصح بتنسيقها مع تحديد اللحية لمزيد من التوازن.',
        },
      },
      long: {
        percent: 90,
        tip: {
          en: 'Even uniform length avoids adding extra height.',
          ar: 'طول موحد يحافظ على تناسق ملامح الوجه.',
        },
      },
    },
  },
  {
    id: 'curly',
    name: { en: 'Curly Top Fade', ar: 'كيرلي علوي مع فيد' },
    shortName: { en: 'Curly Fade', ar: 'كيرلي فيد' },
    image: STITCH_HOTLINKS.curlyTop,
    fallbackImage: LOCAL_IMAGES.classicPompadour,
    beforeImage: STITCH_HOTLINKS.mirrorBefore,
    beforeFallbackImage: LOCAL_IMAGES.texturedCrop,
    faceMatch: {
      oval: {
        percent: 91,
        tip: {
          en: 'Natural curls framed by a smooth drop fade.',
          ar: 'تموجات طبيعية مؤطرة بتدريج منسدل ناعم.',
        },
      },
      square: {
        percent: 88,
        tip: {
          en: 'Adds organic movement above strong cheekbones.',
          ar: 'يضيف حيوية وانسيابية طبيعية أعلى الوجه.',
        },
      },
      round: {
        percent: 92,
        tip: {
          en: 'Focused top curls draw attention vertically.',
          ar: 'تركيز الكثافة بالأعلى يمنح توازناً رأسياً أنيقاً.',
        },
      },
      long: {
        percent: 95,
        tip: {
          en: 'Relaxed curls balance length with effortless texture.',
          ar: 'تموجات مرنة توازن طول الوجه بمظهر عصري.',
        },
      },
    },
  },
];

export const MIRROR_AFTER_PREVIEW = {
  src: STITCH_HOTLINKS.mirrorAfter,
  fallback: LOCAL_IMAGES.texturedCrop,
};

export const BARBERS: BarberItem[] = [
  {
    id: 'tariq',
    name: { en: 'Tariq Al-Mansour', ar: 'طارق المنصور' },
    firstName: { en: 'Tariq', ar: 'طارق' },
    specialty: { en: 'Skin fades & classic cuts', ar: 'سكين فيد وقصات كلاسيكية' },
    yearsExp: 9,
    rating: 4.9,
    rate: 0.45,
    baseSalary: 6000,
    image: LOCAL_IMAGES.barberTariq,
    fallbackImage: LOCAL_IMAGES.barberTariq,
    initialCommission: 850,
    initialServicesCount: 5,
  },
  {
    id: 'karim',
    name: { en: 'Karim Al-Hassan', ar: 'كريم الحسن' },
    firstName: { en: 'Karim', ar: 'كريم' },
    specialty: { en: 'Beard sculpting & royal care', ar: 'نحت اللحية والعناية الملكية' },
    yearsExp: 7,
    rating: 4.8,
    rate: 0.42,
    baseSalary: 5500,
    image: LOCAL_IMAGES.barberKarim,
    fallbackImage: LOCAL_IMAGES.barberKarim,
    initialCommission: 520,
    initialServicesCount: 2,
  },
  {
    id: 'zaid',
    name: { en: 'Zaid Al-Otaibi', ar: 'زيد العتيبي' },
    firstName: { en: 'Zaid', ar: 'زيد' },
    specialty: { en: 'Modern textured & curly styles', ar: 'قصات عصرية ومجعدة' },
    yearsExp: 5,
    rating: 4.9,
    rate: 0.45,
    baseSalary: 6000,
    image: STITCH_HOTLINKS.barberZaid,
    fallbackImage: LOCAL_IMAGES.texturedCrop,
    initialCommission: 490,
    initialServicesCount: 2,
  },
];

export const BARBER_MAP: Record<BarberId, BarberItem> = {
  tariq: BARBERS[0],
  karim: BARBERS[1],
  zaid: BARBERS[2],
};

export const BOOKING_DAYS: Array<{ tag: LocalizedText; date: LocalizedText }> = [
  { tag: { en: 'Today', ar: 'اليوم' }, date: { en: 'Fri 25', ar: 'الجمعة ٢٥' } },
  { tag: { en: 'Tomorrow', ar: 'غداً' }, date: { en: 'Sat 26', ar: 'السبت ٢٦' } },
  { tag: { en: 'Sunday', ar: 'الأحد' }, date: { en: 'Dec 27', ar: '٢٧ ديسمبر' } },
];

export function getSlotsForDuration(durationMin: number): string[] {
  if (durationMin <= 45) {
    return ['4:30 PM', '5:15 PM', '6:00 PM', '7:30 PM', '8:15 PM', '9:00 PM'];
  }
  if (durationMin <= 75) {
    return ['4:30 PM', '6:00 PM', '7:30 PM', '9:00 PM'];
  }
  return ['4:30 PM', '6:30 PM', '8:30 PM'];
}

export const INITIAL_INVENTORY: InventoryItem[] = [
  {
    id: 'blade',
    name: { en: 'Japanese Steel Blades', ar: 'شفرات حلاقة يابانية' },
    qty: 42,
    min: 15,
    unit: { en: 'pcs', ar: 'قطعة' },
  },
  {
    id: 'towel',
    name: { en: 'Scented Hot Towels', ar: 'فوط ساخنة معطرة' },
    qty: 18,
    min: 20,
    unit: { en: 'towels', ar: 'فوطة' },
  },
  {
    id: 'mask',
    name: { en: 'Charcoal Detox Mask', ar: 'ماسك الفحم الأسود' },
    qty: 14,
    min: 10,
    unit: { en: 'doses', ar: 'جرعة' },
  },
  {
    id: 'oil',
    name: { en: 'Organic Argan Beard Oil', ar: 'زيت لحية أرجان طبيعي' },
    qty: 24,
    min: 8,
    unit: { en: 'uses', ar: 'استخدام' },
  },
];

export const INITIAL_BOOKINGS: BookingRecord[] = [
  {
    id: 'PR-4092',
    branchId: 'olaya',
    customerName: 'Faisal Al-Harbi',
    customerPhone: '+966 50 482 1190',
    serviceIds: ['haircut', 'beard'],
    isFullPackage: false,
    barberId: 'tariq',
    dayLabel: { en: 'Today', ar: 'اليوم' },
    timeSlot: '5:15 PM',
    totalPrice: 160,
    totalDurationMin: 65,
    attachedStyleId: 'crop',
    status: 'confirmed',
    financePosted: false,
    reminderOn: true,
    createdAt: '2026-12-26T10:20:00Z',
  },
  {
    id: 'PR-4091',
    branchId: 'olaya',
    customerName: 'Ahmed Mahmoud',
    customerPhone: '+966 55 319 8842',
    serviceIds: ['haircut'],
    isFullPackage: false,
    barberId: 'tariq',
    dayLabel: { en: 'Today', ar: 'اليوم' },
    timeSlot: '2:30 PM',
    totalPrice: 95,
    totalDurationMin: 40,
    attachedStyleId: 'pompadour',
    status: 'confirmed',
    financePosted: false,
    reminderOn: true,
    createdAt: '2026-12-26T09:15:00Z',
  },
  {
    id: 'PR-4093',
    branchId: 'park',
    customerName: 'Omar Tariq',
    customerPhone: '+966 54 771 2049',
    serviceIds: ['haircut', 'blowdry', 'beard', 'skincare'],
    isFullPackage: true,
    barberId: 'zaid',
    dayLabel: { en: 'Today', ar: 'اليوم' },
    timeSlot: '3:30 PM',
    totalPrice: 230,
    totalDurationMin: 90,
    attachedStyleId: 'curly',
    status: 'confirmed',
    financePosted: false,
    reminderOn: true,
    createdAt: '2026-12-26T09:45:00Z',
  },
  {
    id: 'PR-4090',
    branchId: 'olaya',
    customerName: 'Youssef Hassan',
    customerPhone: '+966 56 902 4418',
    serviceIds: ['haircut'],
    isFullPackage: false,
    barberId: 'karim',
    dayLabel: { en: 'Today', ar: 'اليوم' },
    timeSlot: '1:15 PM',
    totalPrice: 95,
    totalDurationMin: 40,
    attachedStyleId: 'buzz',
    status: 'completed',
    financePosted: true,
    reminderOn: false,
    createdAt: '2026-12-26T08:00:00Z',
  },
];

export const INITIAL_LEDGER: LedgerEntry[] = [
  {
    id: 'TX-booking_PR-4090',
    type: 'income',
    title: {
      en: 'Completed #PR-4090 · Haircut',
      ar: 'إتمام حجز #PR-4090 · قصة شعر',
    },
    amount: 95,
    timeLabel: { en: '1:55 PM', ar: '01:55 م' },
    note: {
      en: 'Atomic post · Commission 40 SAR',
      ar: 'ترحيل ذري · عمولة 40 ر.س',
    },
    branchId: 'olaya',
  },
  {
    id: 'TX-exp_102',
    type: 'expense',
    title: {
      en: 'Operating expense · Espresso lounge supply',
      ar: 'مصروف تشغيلي · ضيافة إسبريسو',
    },
    amount: -145,
    timeLabel: { en: '11:20 AM', ar: '11:20 ص' },
    note: {
      en: 'Deducted from Olaya cashbox',
      ar: 'خصم من خزينة العليا',
    },
    branchId: 'olaya',
  },
];

export const CONSUMPTION_RULE_CARDS: Array<{
  service: LocalizedText;
  rule: LocalizedText;
}> = [
  {
    service: { en: 'Haircut & Fade', ar: 'قصة شعر وتدريج' },
    rule: { en: '-1 blade · -1 towel', ar: '-١ شفرة · -١ فوطة' },
  },
  {
    service: { en: 'Beard Trim & Hot Towel', ar: 'اللحية مع المنشفة الساخنة' },
    rule: { en: '-1 blade · -1 beard oil', ar: '-١ شفرة · -١ زيت لحية' },
  },
  {
    service: { en: 'Deep Steam Skin Care', ar: 'تنظيف بشرة عميق بالبخار' },
    rule: { en: '-1 charcoal mask', ar: '-١ ماسك فحم' },
  },
  {
    service: { en: 'Full Royal Package', ar: 'الباقة الملكية الكاملة' },
    rule: { en: '-1 blade · -1 mask · -1 towel', ar: '-١ شفرة · -١ ماسك · -١ فوطة' },
  },
];

export function formatCurrency(amount: number, lang: 'en' | 'ar'): string {
  const formatted = Math.abs(amount).toLocaleString('en-US');
  const sign = amount < 0 ? '-' : '';
  return lang === 'ar' ? `${sign}${formatted} ر.س` : `${sign}${formatted} SAR`;
}

export function computeBookingTotals(
  serviceIds: Exclude<'haircut' | 'blowdry' | 'beard' | 'skincare' | 'full', 'full'>[],
  isFullPackage: boolean
): { totalPrice: number; totalDurationMin: number; count: number } {
  if (isFullPackage) {
    return { totalPrice: FULL_PACKAGE_PRICE, totalDurationMin: FULL_PACKAGE_DURATION, count: 4 };
  }
  const chosen = SERVICES.filter((s) => serviceIds.includes(s.id));
  return {
    totalPrice: chosen.reduce((sum, s) => sum + s.priceSar, 0),
    totalDurationMin: chosen.reduce((sum, s) => sum + s.durationMin, 0),
    count: chosen.length,
  };
}

/**
 * Parses a 12-hour slot label like "5:15 PM" into minutes since midnight.
 */
export function parseTimeSlotToMinutes(slot: string): number {
  const match = slot.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!match) return -1;
  let hour = parseInt(match[1], 10);
  const minute = parseInt(match[2], 10);
  const period = match[3].toUpperCase();
  if (period === 'PM' && hour !== 12) hour += 12;
  if (period === 'AM' && hour === 12) hour = 0;
  return hour * 60 + minute;
}

/**
 * Returns true if two appointment intervals [startA, startA+durA) and [startB, startB+durB) overlap.
 */
export function doTimeRangesOverlap(
  startA: number,
  durA: number,
  startB: number,
  durB: number
): boolean {
  if (startA < 0 || startB < 0) return false;
  return startA < startB + Math.max(15, durB) && startB < startA + Math.max(15, durA);
}

/**
 * Finds an active (non-cancelled) booking that conflicts with a candidate barber appointment slot.
 * Blocks double-booking the same barber on the same day across overlapping service durations.
 */
export function getSlotConflictBooking(
  bookings: BookingRecord[],
  params: {
    barberId: BarberId;
    dayTagEn: string;
    timeSlot: string;
    durationMin: number;
    excludeBookingId?: string | null;
  }
): BookingRecord | null {
  const candidateStart = parseTimeSlotToMinutes(params.timeSlot);
  if (candidateStart < 0) return null;

  for (const booking of bookings) {
    if (booking.status === 'cancelled') continue;
    if (params.excludeBookingId && booking.id === params.excludeBookingId) continue;
    if (booking.barberId !== params.barberId) continue;
    if (booking.dayLabel.en !== params.dayTagEn) continue;

    const existingStart = parseTimeSlotToMinutes(booking.timeSlot);
    if (doTimeRangesOverlap(candidateStart, params.durationMin, existingStart, booking.totalDurationMin)) {
      return booking;
    }
  }
  return null;
}

/**
 * Counts how many candidate time slots remain open for a given barber, day, and service duration.
 */
export function countAvailableSlotsForBarber(
  bookings: BookingRecord[],
  params: {
    barberId: BarberId;
    dayTagEn: string;
    durationMin: number;
    excludeBookingId?: string | null;
  }
): number {
  const slots = getSlotsForDuration(params.durationMin);
  return slots.filter(
    (slot) =>
      !getSlotConflictBooking(bookings, {
        barberId: params.barberId,
        dayTagEn: params.dayTagEn,
        timeSlot: slot,
        durationMin: params.durationMin,
        excludeBookingId: params.excludeBookingId,
      })
  ).length;
}
