export type Language = 'en' | 'ar';

export type ScreenRoute =
  | 'home'
  | 'mirror'
  | 'suggestions'
  | 'booking'
  | 'confirmation'
  | 'follow'
  | 'review'
  | 'login'
  | 'owner';

export type OwnerTab = 'overview' | 'bookings' | 'finance' | 'payroll' | 'inventory';

export type FaceShape = 'oval' | 'square' | 'round' | 'long';

export type ServiceId = 'haircut' | 'blowdry' | 'beard' | 'skincare' | 'full';

export type BarberId = 'tariq' | 'karim' | 'zaid';

export type BranchId = 'olaya' | 'park';

export type StyleId = 'crop' | 'pompadour' | 'buzz' | 'curly';

export type BookingStatus = 'confirmed' | 'completed' | 'cancelled';

export interface LocalizedText {
  en: string;
  ar: string;
}

export interface ServiceItem {
  id: Exclude<ServiceId, 'full'>;
  roman: string;
  name: LocalizedText;
  shortName: LocalizedText;
  description: LocalizedText;
  durationMin: number;
  priceSar: number;
  supportsMirror: boolean;
  image: string;
  fallbackImage: string;
  consumables: string[];
}

export interface HairstyleItem {
  id: StyleId;
  name: LocalizedText;
  shortName: LocalizedText;
  image: string;
  fallbackImage: string;
  beforeImage: string;
  beforeFallbackImage: string;
  faceMatch: Record<FaceShape, { percent: number; tip: LocalizedText }>;
}

export interface BarberItem {
  id: BarberId;
  name: LocalizedText;
  firstName: LocalizedText;
  specialty: LocalizedText;
  yearsExp: number;
  rating: number;
  rate: number;
  baseSalary: number;
  image: string;
  fallbackImage: string;
  initialCommission: number;
  initialServicesCount: number;
}

export interface BranchItem {
  id: BranchId;
  name: LocalizedText;
  address: LocalizedText;
  hours: LocalizedText;
}

export interface BookingRecord {
  id: string;
  branchId: BranchId;
  customerName: string;
  customerPhone: string;
  serviceIds: Exclude<ServiceId, 'full'>[];
  isFullPackage: boolean;
  barberId: BarberId;
  dayLabel: LocalizedText;
  timeSlot: string;
  totalPrice: number;
  totalDurationMin: number;
  attachedStyleId: StyleId | null;
  status: BookingStatus;
  financePosted: boolean;
  reminderOn: boolean;
  createdAt: string;
  review?: {
    rating: number;
    note: string;
    savedStyle: boolean;
    submittedAt: string;
  };
}

export interface InventoryItem {
  id: string;
  name: LocalizedText;
  qty: number;
  min: number;
  unit: LocalizedText;
}

export interface LedgerEntry {
  id: string;
  type: 'income' | 'expense';
  title: LocalizedText;
  amount: number;
  timeLabel: LocalizedText;
  note: LocalizedText;
  branchId: BranchId;
}

export interface BookingDraft {
  branchId: BranchId;
  serviceIds: Exclude<ServiceId, 'full'>[];
  isFullPackage: boolean;
  barberId: BarberId;
  attachedStyleId: StyleId | null;
  dayIndex: number;
  timeSlot: string;
  rescheduleBookingId: string | null;
}

export interface FaceShapeRatios {
  lengthToCheek: number;
  foreheadToJaw: number;
  jawToCheek: number;
}

export interface PersistedState {
  cashbox: number;
  revenueToday: number;
  completedCount: number;
  expensesToday: number;
  bookings: BookingRecord[];
  barberStats: Record<BarberId, { commission: number; servicesCount: number; ratingSum: number; ratingCount: number }>;
  inventory: InventoryItem[];
  ledger: LedgerEntry[];
  savedStyles: StyleId[];
  userPhone: string | null;
  selectedStyleId: StyleId;
  detectedFaceShape: FaceShape | null;
  detectedFaceRatios: FaceShapeRatios | null;
}
