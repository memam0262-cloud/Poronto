import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  BARBER_MAP,
  BARBERS,
  BOOKING_DAYS,
  computeBookingTotals,
  FULL_PACKAGE_CONSUMABLES,
  getSlotConflictBooking,
  INITIAL_BOOKINGS,
  INITIAL_INVENTORY,
  INITIAL_LEDGER,
  SERVICES,
} from '../data/prontoData';
import {
  BarberId,
  BookingDraft,
  BookingRecord,
  BranchId,
  FaceShape,
  FaceShapeRatios,
  Language,
  PersistedState,
  ScreenRoute,
  ServiceId,
  StyleId,
} from '../types/pronto';

const STORAGE_KEY = 'pronto_barbershop_state_v1';

const DEFAULT_PERSISTED_STATE: PersistedState = {
  cashbox: 14850,
  revenueToday: 1380,
  completedCount: 9,
  expensesToday: 145,
  bookings: INITIAL_BOOKINGS,
  barberStats: {
    tariq: {
      commission: BARBERS[0].initialCommission,
      servicesCount: BARBERS[0].initialServicesCount,
      ratingSum: 4.9 * 42,
      ratingCount: 42,
    },
    karim: {
      commission: BARBERS[1].initialCommission,
      servicesCount: BARBERS[1].initialServicesCount,
      ratingSum: 4.8 * 31,
      ratingCount: 31,
    },
    zaid: {
      commission: BARBERS[2].initialCommission,
      servicesCount: BARBERS[2].initialServicesCount,
      ratingSum: 4.9 * 28,
      ratingCount: 28,
    },
  },
  inventory: INITIAL_INVENTORY,
  ledger: INITIAL_LEDGER,
  savedStyles: ['crop'],
  userPhone: null,
  selectedStyleId: 'crop',
  detectedFaceShape: null,
  detectedFaceRatios: null,
};

const DEFAULT_DRAFT: BookingDraft = {
  branchId: 'olaya',
  serviceIds: ['haircut', 'beard'],
  isFullPackage: false,
  barberId: 'tariq',
  attachedStyleId: 'crop',
  dayIndex: 0,
  timeSlot: '5:15 PM',
  rescheduleBookingId: null,
};

function loadInitialState(): PersistedState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PERSISTED_STATE;
    const parsed = JSON.parse(raw) as Partial<PersistedState>;
    return {
      ...DEFAULT_PERSISTED_STATE,
      ...parsed,
      bookings: Array.isArray(parsed.bookings) && parsed.bookings.length > 0 ? parsed.bookings : INITIAL_BOOKINGS,
      inventory: Array.isArray(parsed.inventory) && parsed.inventory.length > 0 ? parsed.inventory : INITIAL_INVENTORY,
      ledger: Array.isArray(parsed.ledger) && parsed.ledger.length > 0 ? parsed.ledger : INITIAL_LEDGER,
    };
  } catch {
    return DEFAULT_PERSISTED_STATE;
  }
}

interface ProntoContextValue {
  lang: Language;
  dir: 'ltr' | 'rtl';
  toggleLang: () => void;
  route: ScreenRoute;
  navigate: (next: ScreenRoute) => void;
  state: PersistedState;
  activeBookingId: string;
  activeBooking: BookingRecord;
  setActiveBookingId: (id: string) => void;
  draft: BookingDraft;
  updateDraft: (patch: Partial<BookingDraft>) => void;
  startBooking: (opts?: {
    serviceIds?: Exclude<ServiceId, 'full'>[];
    isFullPackage?: boolean;
    styleId?: StyleId | null;
    barberId?: BarberId;
    rescheduleBookingId?: string;
  }) => void;
  selectStyle: (styleId: StyleId) => void;
  setDetectedFaceShape: (shape: FaceShape | null, ratios: FaceShapeRatios | null) => void;
  toggleSaveStyle: (styleId: StyleId) => boolean;
  createOrUpdateBooking: (phone: string) => BookingRecord | null;
  completeBooking: (bookingId: string) => void;
  cancelBooking: (bookingId: string) => void;
  toggleBookingReminder: (bookingId: string) => void;
  submitReview: (bookingId: string, rating: number, note: string, saveStyle: boolean) => void;
  addExpense: (title: string, amount: number, branchId: BranchId) => void;
  signInPhone: (phone: string) => void;
  signOut: () => void;
  getBarberRating: (barberId: BarberId) => string;
}

const ProntoContext = createContext<ProntoContextValue | null>(null);

export const ProntoProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLang] = useState<Language>(() => {
    try {
      const saved = localStorage.getItem('pronto_lang');
      return saved === 'ar' ? 'ar' : 'en';
    } catch {
      return 'en';
    }
  });

  const [route, setRoute] = useState<ScreenRoute>('home');
  const [state, setState] = useState<PersistedState>(loadInitialState);
  const [activeBookingId, setActiveBookingId] = useState<string>(() => state.bookings[0]?.id ?? 'PR-4092');
  const [draft, setDraft] = useState<BookingDraft>({
    ...DEFAULT_DRAFT,
    attachedStyleId: state.selectedStyleId,
  });

  const dir: 'ltr' | 'rtl' = lang === 'ar' ? 'rtl' : 'ltr';

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = dir;
    try {
      localStorage.setItem('pronto_lang', lang);
    } catch {
      // ignore storage errors
    }
  }, [lang, dir]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore storage errors
    }
  }, [state]);

  const toggleLang = useCallback(() => {
    setLang((prev) => (prev === 'en' ? 'ar' : 'en'));
  }, []);

  const navigate = useCallback((next: ScreenRoute) => {
    setRoute(next);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const updateDraft = useCallback((patch: Partial<BookingDraft>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
  }, []);

  const selectStyle = useCallback((styleId: StyleId) => {
    setState((prev) => ({ ...prev, selectedStyleId: styleId }));
    setDraft((prev) => ({ ...prev, attachedStyleId: styleId }));
  }, []);

  const setDetectedFaceShape = useCallback(
    (shape: FaceShape | null, ratios: FaceShapeRatios | null) => {
      setState((prev) => ({
        ...prev,
        detectedFaceShape: shape,
        detectedFaceRatios: ratios,
      }));
    },
    []
  );

  const toggleSaveStyle = useCallback((styleId: StyleId) => {
    let isNowSaved = false;
    setState((prev) => {
      const exists = prev.savedStyles.includes(styleId);
      isNowSaved = !exists;
      return {
        ...prev,
        selectedStyleId: styleId,
        savedStyles: exists
          ? prev.savedStyles.filter((id) => id !== styleId)
          : [...prev.savedStyles, styleId],
      };
    });
    return isNowSaved;
  }, []);

  const startBooking = useCallback(
    (opts?: {
      serviceIds?: Exclude<ServiceId, 'full'>[];
      isFullPackage?: boolean;
      styleId?: StyleId | null;
      barberId?: BarberId;
      rescheduleBookingId?: string;
    }) => {
      setDraft((prev) => {
        if (opts?.rescheduleBookingId) {
          const existing = state.bookings.find((b) => b.id === opts.rescheduleBookingId);
          if (existing) {
            return {
              branchId: existing.branchId,
              serviceIds: existing.serviceIds,
              isFullPackage: existing.isFullPackage,
              barberId: existing.barberId,
              attachedStyleId: existing.attachedStyleId,
              dayIndex: 0,
              timeSlot: existing.timeSlot,
              rescheduleBookingId: existing.id,
            };
          }
        }

        const isFullPackage = opts?.isFullPackage ?? false;
        const serviceIds = isFullPackage
          ? (['haircut', 'blowdry', 'beard', 'skincare'] as Exclude<ServiceId, 'full'>[])
          : opts?.serviceIds ?? prev.serviceIds;

        return {
          ...prev,
          isFullPackage,
          serviceIds,
          barberId: opts?.barberId ?? prev.barberId,
          attachedStyleId: opts?.styleId !== undefined ? opts.styleId : state.selectedStyleId,
          rescheduleBookingId: null,
        };
      });
      if (opts?.styleId) {
        setState((prev) => ({ ...prev, selectedStyleId: opts.styleId! }));
      }
      navigate('booking');
    },
    [navigate, state.bookings, state.selectedStyleId]
  );

  const createOrUpdateBooking = useCallback(
    (phone: string): BookingRecord | null => {
      const totals = computeBookingTotals(draft.serviceIds, draft.isFullPackage);
      const day = BOOKING_DAYS[draft.dayIndex] ?? BOOKING_DAYS[0];

      // Strict double-booking guard across active appointments for the same barber & day
      const conflict = getSlotConflictBooking(state.bookings, {
        barberId: draft.barberId,
        dayTagEn: day.tag.en,
        timeSlot: draft.timeSlot,
        durationMin: totals.totalDurationMin,
        excludeBookingId: draft.rescheduleBookingId,
      });
      if (conflict) {
        return null;
      }

      const hasMirrorService =
        draft.isFullPackage || draft.serviceIds.includes('haircut') || draft.serviceIds.includes('beard');

      const record: BookingRecord = {
        id: draft.rescheduleBookingId ?? `PR-${Math.floor(4100 + Math.random() * 890)}`,
        branchId: draft.branchId,
        customerName: state.userPhone ? 'Returning Guest' : lang === 'ar' ? 'عميل برونتو' : 'Walk-In Guest',
        customerPhone: phone.trim(),
        serviceIds: draft.isFullPackage ? ['haircut', 'blowdry', 'beard', 'skincare'] : draft.serviceIds,
        isFullPackage: draft.isFullPackage,
        barberId: draft.barberId,
        dayLabel: day.tag,
        timeSlot: draft.timeSlot,
        totalPrice: totals.totalPrice,
        totalDurationMin: totals.totalDurationMin,
        attachedStyleId: hasMirrorService ? draft.attachedStyleId : null,
        status: 'confirmed',
        financePosted: false,
        reminderOn: true,
        createdAt: new Date().toISOString(),
      };

      setState((prev) => {
        const exists = prev.bookings.some((b) => b.id === record.id);
        return {
          ...prev,
          userPhone: phone.trim(),
          bookings: exists
            ? prev.bookings.map((b) => (b.id === record.id ? record : b))
            : [record, ...prev.bookings],
        };
      });

      setActiveBookingId(record.id);
      setDraft((prev) => ({ ...prev, rescheduleBookingId: null }));
      return record;
    },
    [draft, lang, state.bookings, state.userPhone]
  );

  const completeBooking = useCallback((bookingId: string) => {
    setState((prev) => {
      const target = prev.bookings.find((b) => b.id === bookingId);
      if (!target || target.financePosted || target.status === 'cancelled') return prev;

      const barber = BARBER_MAP[target.barberId];
      const commissionEarned = Math.round(target.totalPrice * barber.rate);

      const consumablesToDeduct = target.isFullPackage
        ? FULL_PACKAGE_CONSUMABLES
        : target.serviceIds.flatMap((id) => SERVICES.find((s) => s.id === id)?.consumables ?? []);

      const nextInventory = prev.inventory.map((item) => {
        const count = consumablesToDeduct.filter((c) => c === item.id).length;
        if (count === 0) return item;
        return { ...item, qty: Math.max(0, item.qty - count) };
      });

      const primaryServiceNameEn = target.isFullPackage
        ? 'Full Royal Package'
        : SERVICES.filter((s) => target.serviceIds.includes(s.id))
            .map((s) => s.shortName.en)
            .join(' + ');
      const primaryServiceNameAr = target.isFullPackage
        ? 'الباقة الملكية الكاملة'
        : SERVICES.filter((s) => target.serviceIds.includes(s.id))
            .map((s) => s.shortName.ar)
            .join(' + ');

      return {
        ...prev,
        cashbox: prev.cashbox + target.totalPrice,
        revenueToday: prev.revenueToday + target.totalPrice,
        completedCount: prev.completedCount + 1,
        bookings: prev.bookings.map((b) =>
          b.id === bookingId ? { ...b, status: 'completed', financePosted: true } : b
        ),
        barberStats: {
          ...prev.barberStats,
          [target.barberId]: {
            ...prev.barberStats[target.barberId],
            commission: prev.barberStats[target.barberId].commission + commissionEarned,
            servicesCount: prev.barberStats[target.barberId].servicesCount + 1,
          },
        },
        inventory: nextInventory,
        ledger: [
          {
            id: `TX-booking_${target.id}`,
            type: 'income',
            title: {
              en: `Completed #${target.id} · ${primaryServiceNameEn}`,
              ar: `إتمام #${target.id} · ${primaryServiceNameAr}`,
            },
            amount: target.totalPrice,
            timeLabel: { en: 'Just now', ar: 'الآن' },
            note: {
              en: `Atomic post · Commission ${commissionEarned} SAR · Stock deducted`,
              ar: `ترحيل ذري · عمولة ${commissionEarned} ر.س · خصم مخزون`,
            },
            branchId: target.branchId,
          },
          ...prev.ledger,
        ],
      };
    });
  }, []);

  const cancelBooking = useCallback((bookingId: string) => {
    setState((prev) => ({
      ...prev,
      bookings: prev.bookings.map((b) =>
        b.id === bookingId && !b.financePosted ? { ...b, status: 'cancelled' } : b
      ),
    }));
  }, []);

  const toggleBookingReminder = useCallback((bookingId: string) => {
    setState((prev) => ({
      ...prev,
      bookings: prev.bookings.map((b) =>
        b.id === bookingId ? { ...b, reminderOn: !b.reminderOn } : b
      ),
    }));
  }, []);

  const submitReview = useCallback(
    (bookingId: string, rating: number, note: string, saveStyle: boolean) => {
      setState((prev) => {
        const target = prev.bookings.find((b) => b.id === bookingId);
        if (!target) return prev;

        const nextSaved =
          saveStyle && target.attachedStyleId && !prev.savedStyles.includes(target.attachedStyleId)
            ? [...prev.savedStyles, target.attachedStyleId]
            : prev.savedStyles;

        const stat = prev.barberStats[target.barberId];
        return {
          ...prev,
          savedStyles: nextSaved,
          selectedStyleId: saveStyle && target.attachedStyleId ? target.attachedStyleId : prev.selectedStyleId,
          barberStats: {
            ...prev.barberStats,
            [target.barberId]: {
              ...stat,
              ratingSum: stat.ratingSum + rating,
              ratingCount: stat.ratingCount + 1,
            },
          },
          bookings: prev.bookings.map((b) =>
            b.id === bookingId
              ? {
                  ...b,
                  review: {
                    rating,
                    note,
                    savedStyle: saveStyle,
                    submittedAt: new Date().toISOString(),
                  },
                }
              : b
          ),
        };
      });
    },
    []
  );

  const addExpense = useCallback((title: string, amount: number, branchId: BranchId) => {
    if (!title.trim() || amount <= 0) return;
    setState((prev) => ({
      ...prev,
      cashbox: prev.cashbox - amount,
      expensesToday: prev.expensesToday + amount,
      ledger: [
        {
          id: `TX-exp_${Date.now().toString().slice(-5)}`,
          type: 'expense',
          title: {
            en: `Operating expense · ${title.trim()}`,
            ar: `مصروف تشغيلي · ${title.trim()}`,
          },
          amount: -amount,
          timeLabel: { en: 'Just now', ar: 'الآن' },
          note: {
            en: 'Deducted directly from cashbox',
            ar: 'خصم مباشر من الخزينة',
          },
          branchId,
        },
        ...prev.ledger,
      ],
    }));
  }, []);

  const signInPhone = useCallback((phone: string) => {
    setState((prev) => ({ ...prev, userPhone: phone.trim() }));
  }, []);

  const signOut = useCallback(() => {
    setState((prev) => ({ ...prev, userPhone: null }));
  }, []);

  const getBarberRating = useCallback(
    (barberId: BarberId) => {
      const stat = state.barberStats[barberId];
      if (!stat || stat.ratingCount === 0) return BARBER_MAP[barberId].rating.toFixed(1);
      return (stat.ratingSum / stat.ratingCount).toFixed(1);
    },
    [state.barberStats]
  );

  const activeBooking = useMemo(() => {
    return state.bookings.find((b) => b.id === activeBookingId) ?? state.bookings[0] ?? INITIAL_BOOKINGS[0];
  }, [activeBookingId, state.bookings]);

  const value = useMemo<ProntoContextValue>(
    () => ({
      lang,
      dir,
      toggleLang,
      route,
      navigate,
      state,
      activeBookingId,
      activeBooking,
      setActiveBookingId,
      draft,
      updateDraft,
      startBooking,
      selectStyle,
      setDetectedFaceShape,
      toggleSaveStyle,
      createOrUpdateBooking,
      completeBooking,
      cancelBooking,
      toggleBookingReminder,
      submitReview,
      addExpense,
      signInPhone,
      signOut,
      getBarberRating,
    }),
    [
      lang,
      dir,
      toggleLang,
      route,
      navigate,
      state,
      activeBookingId,
      activeBooking,
      draft,
      updateDraft,
      startBooking,
      selectStyle,
      setDetectedFaceShape,
      toggleSaveStyle,
      createOrUpdateBooking,
      completeBooking,
      cancelBooking,
      toggleBookingReminder,
      submitReview,
      addExpense,
      signInPhone,
      signOut,
      getBarberRating,
    ]
  );

  return <ProntoContext.Provider value={value}>{children}</ProntoContext.Provider>;
};

export function usePronto() {
  const ctx = useContext(ProntoContext);
  if (!ctx) throw new Error('usePronto must be used inside ProntoProvider');
  return ctx;
}
