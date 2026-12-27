import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, MapPin, Phone } from 'lucide-react';
import { usePronto } from '../../context/ProntoContext';
import {
  BARBERS,
  BOOKING_DAYS,
  BRANCHES,
  computeBookingTotals,
  countAvailableSlotsForBarber,
  formatCurrency,
  FULL_PACKAGE_DURATION,
  FULL_PACKAGE_PRICE,
  FULL_PACKAGE_SAVINGS,
  getSlotConflictBooking,
  getSlotsForDuration,
  HAIRSTYLES,
  SERVICES,
} from '../../data/prontoData';
import { ServiceId } from '../../types/pronto';
import { AppHeader } from '../AppHeader';
import { SafeImage } from '../SafeImage';

export const BookingScreen: React.FC = () => {
  const {
    lang,
    navigate,
    state,
    draft,
    updateDraft,
    createOrUpdateBooking,
  } = usePronto();
  const isAr = lang === 'ar';

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [phone, setPhone] = useState(state.userPhone ?? '');
  const [serviceError, setServiceError] = useState(false);
  const [slotConflictError, setSlotConflictError] = useState(false);
  const [phoneError, setPhoneError] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [mirrorAttached, setMirrorAttached] = useState(Boolean(draft.attachedStyleId));

  const totals = useMemo(
    () => computeBookingTotals(draft.serviceIds, draft.isFullPackage),
    [draft.serviceIds, draft.isFullPackage]
  );

  const slots = useMemo(
    () => getSlotsForDuration(totals.totalDurationMin),
    [totals.totalDurationMin]
  );

  const selectedDay = BOOKING_DAYS[draft.dayIndex] ?? BOOKING_DAYS[0];

  const slotAvailability = useMemo(() => {
    return slots.map((slot) => {
      const conflict = getSlotConflictBooking(state.bookings, {
        barberId: draft.barberId,
        dayTagEn: selectedDay.tag.en,
        timeSlot: slot,
        durationMin: totals.totalDurationMin,
        excludeBookingId: draft.rescheduleBookingId,
      });
      return { slot, isBooked: Boolean(conflict), conflict };
    });
  }, [
    slots,
    state.bookings,
    draft.barberId,
    selectedDay.tag.en,
    totals.totalDurationMin,
    draft.rescheduleBookingId,
  ]);

  const availableSlots = useMemo(
    () => slotAvailability.filter((entry) => !entry.isBooked).map((entry) => entry.slot),
    [slotAvailability]
  );

  const isSelectedSlotAvailable = availableSlots.includes(draft.timeSlot);

  useEffect(() => {
    if (!isSelectedSlotAvailable && availableSlots.length > 0) {
      updateDraft({ timeSlot: availableSlots[0] });
      setSlotConflictError(false);
    }
  }, [isSelectedSlotAvailable, availableSlots, updateDraft]);

  const hasHaircutOrBeard =
    draft.isFullPackage ||
    draft.serviceIds.includes('haircut') ||
    draft.serviceIds.includes('beard');

  const attachedStyle =
    HAIRSTYLES.find((h) => h.id === (draft.attachedStyleId ?? state.selectedStyleId)) ??
    HAIRSTYLES[0];

  const toggleSingleService = (id: Exclude<ServiceId, 'full'>) => {
    setServiceError(false);
    const exists = draft.serviceIds.includes(id);
    const nextIds = exists
      ? draft.serviceIds.filter((s) => s !== id)
      : [...draft.serviceIds, id];
    const allFour = SERVICES.every((svc) => nextIds.includes(svc.id));
    updateDraft({ serviceIds: nextIds, isFullPackage: allFour });
  };

  const toggleFullPackage = () => {
    setServiceError(false);
    if (draft.isFullPackage) {
      updateDraft({ serviceIds: [], isFullPackage: false });
    } else {
      updateDraft({
        serviceIds: SERVICES.map((s) => s.id),
        isFullPackage: true,
      });
    }
  };

  const toggleMirrorAttachment = () => {
    const next = !mirrorAttached;
    setMirrorAttached(next);
    updateDraft({ attachedStyleId: next ? attachedStyle.id : null });
  };

  const goStep = (target: 1 | 2 | 3) => {
    if (target > 1 && totals.count === 0) {
      setServiceError(true);
      return;
    }
    if (target === 3 && !isSelectedSlotAvailable) {
      setSlotConflictError(true);
      return;
    }
    setServiceError(false);
    setSlotConflictError(false);
    setStep(target);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleConfirm = () => {
    if (!isSelectedSlotAvailable) {
      setSlotConflictError(true);
      setStep(2);
      return;
    }
    if (phone.trim().length < 8) {
      setPhoneError(true);
      return;
    }
    setPhoneError(false);
    const created = createOrUpdateBooking(phone.trim());
    if (!created) {
      setSlotConflictError(true);
      setStep(2);
      return;
    }
    setSlotConflictError(false);
    setConfirmed(true);
    navigate('confirmation');
  };

  const handleBottomCta = () => {
    if (step === 1) goStep(2);
    else if (step === 2) goStep(3);
    else handleConfirm();
  };

  const stepMeta: Record<1 | 2 | 3, { label: string; pct: string; cta: string }> = {
    1: {
      label: isAr ? 'الخطوة ١ من ٣ · الخدمات والحلاق' : 'Step 1 of 3 · Services & Barber',
      pct: '33%',
      cta: isAr ? 'التالي: الوقت' : 'Next: Time',
    },
    2: {
      label: isAr ? 'الخطوة ٢ من ٣ · اليوم والوقت' : 'Step 2 of 3 · Date & Time',
      pct: '66%',
      cta: isAr ? 'التالي: التأكيد' : 'Next: Confirm',
    },
    3: {
      label: isAr ? 'الخطوة ٣ من ٣ · تأكيد الحجز' : 'Step 3 of 3 · Confirm Booking',
      pct: '100%',
      cta: isAr ? 'تأكيد الحجز' : 'Confirm Booking',
    },
  };

  const countText =
    totals.count === 0
      ? isAr
        ? 'لم يتم اختيار خدمات'
        : 'No services selected'
      : totals.count === 1
        ? isAr
          ? 'خدمة واحدة مختارة'
          : '1 service selected'
        : isAr
          ? `${totals.count} خدمات مختارة`
          : `${totals.count} services selected`;

  return (
    <div className="min-h-screen w-full flex flex-col bg-light-surface">
      <AppHeader title={isAr ? 'حجز موعد' : 'Book Appointment'} showBack />

      <main className="flex-1 w-full max-w-3xl mx-auto px-5 md:px-8 pt-6 pb-28 flex flex-col gap-6 animate-pronto-in">
        {/* 3-Step Progress Bar */}
        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-label text-label-lg font-semibold text-light-primary">
              {stepMeta[step].label}
            </span>
            <span className="font-mono text-mono-md text-light-on-surface-variant tabular-nums">
              {stepMeta[step].pct}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {[1, 2, 3].map((idx) => (
              <div
                key={idx}
                className={`h-1.5 rounded-full transition-colors ${
                  idx <= step ? 'bg-light-primary' : 'bg-light-surface-container-highest'
                }`}
              />
            ))}
          </div>
        </section>

        {/* Optional Attached Style from Smart Mirror */}
        {hasHaircutOrBeard && (
          <section className="rounded-xl bg-light-surface-container-low border border-light-primary p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-label text-label-sm font-medium text-light-primary">
                {isAr
                  ? 'المرآة الذكية (اختيارية للشعر أو اللحية)'
                  : 'Smart Mirror (optional for haircut or beard)'}
              </span>
              <button
                type="button"
                onClick={toggleMirrorAttachment}
                className="font-label text-label-sm text-light-on-surface-variant underline hover:text-light-primary cursor-pointer"
              >
                {mirrorAttached ? (isAr ? 'إزالة' : 'Remove') : isAr ? 'إرفاق' : 'Attach'}
              </button>
            </div>

            {mirrorAttached ? (
              <div className="flex items-center gap-3.5">
                <SafeImage
                  src={attachedStyle.image}
                  fallbackSrc={attachedStyle.fallbackImage}
                  alt={attachedStyle.name[lang]}
                  className="w-14 h-14 rounded-md object-cover object-top shrink-0"
                />
                <div className="flex-1 min-w-0 flex flex-col gap-0.5">
                  <p className="font-title text-title-md font-semibold text-light-on-surface truncate">
                    {attachedStyle.name[lang]}
                  </p>
                  <span className="font-body text-body-md text-light-on-surface-variant">
                    {isAr ? 'مرفقة مع الحجز' : 'Attached to booking'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('mirror')}
                  className="font-label text-label-sm font-medium text-light-primary underline shrink-0 cursor-pointer"
                >
                  {isAr ? 'تغيير' : 'Change'}
                </button>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3">
                <span className="font-body text-body-md text-light-on-surface-variant">
                  {isAr
                    ? 'لا توجد قصة مرفقة. يمكنك المتابعة بدونها.'
                    : 'No style attached. You can continue without one.'}
                </span>
                <button
                  type="button"
                  onClick={() => navigate('mirror')}
                  className="font-label text-label-sm font-medium text-light-primary underline shrink-0 cursor-pointer"
                >
                  {isAr ? 'جرّب المرآة' : 'Try Mirror'}
                </button>
              </div>
            )}
          </section>
        )}

        {/* STEP 1: Services, Branch & Barber */}
        {step === 1 && (
          <section className="flex flex-col gap-6">
            {/* Branch Selection (from AR Stitch journey) */}
            <div className="flex flex-col gap-2.5">
              <h2 className="font-title text-title-md font-semibold text-light-on-surface">
                {isAr ? 'اختر الفرع' : 'Choose Branch'}
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {BRANCHES.map((branch) => {
                  const active = draft.branchId === branch.id;
                  return (
                    <button
                      key={branch.id}
                      type="button"
                      onClick={() => updateDraft({ branchId: branch.id })}
                      className={`text-start rounded-lg p-3.5 border transition-colors cursor-pointer flex items-start gap-2.5 ${
                        active
                          ? 'bg-light-surface-container-high border-light-primary'
                          : 'bg-light-surface-container border-light-outline-variant hover:border-light-primary'
                      }`}
                    >
                      <MapPin
                        className="w-4 h-4 mt-1 shrink-0 text-light-primary"
                        strokeWidth={1.75}
                        aria-hidden="true"
                      />
                      <div className="flex flex-col">
                        <span className="font-title text-body-md font-semibold text-light-on-surface">
                          {branch.name[lang]}
                        </span>
                        <span className="font-body text-label-sm text-light-on-surface-variant">
                          {branch.address[lang]}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Services Multi-Select */}
            <div className="flex flex-col gap-2.5">
              <div className="flex items-center justify-between">
                <h2 className="font-title text-title-md font-semibold text-light-on-surface">
                  {isAr ? 'اختر الخدمات' : 'Choose Services'}
                </h2>
                <span className="font-label text-label-sm text-light-on-surface-variant">
                  {isAr ? 'اختر خدمة أو أكثر' : 'Select one or more'}
                </span>
              </div>

              <div className="flex flex-col gap-2.5">
                {SERVICES.map((svc) => {
                  const checked = draft.serviceIds.includes(svc.id);
                  return (
                    <label
                      key={svc.id}
                      className={`rounded-lg p-4 border flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                        checked
                          ? 'bg-light-surface-container-high border-light-primary'
                          : 'bg-light-surface-container border-light-outline-variant hover:border-light-primary'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleSingleService(svc.id)}
                          className="w-5 h-5 rounded accent-[#123D2B] cursor-pointer"
                        />
                        <div className="flex flex-col">
                          <span className="font-title text-title-md font-semibold text-light-on-surface">
                            {svc.name[lang]}
                          </span>
                          <span className="font-body text-body-md text-light-on-surface-variant">
                            {isAr ? `${svc.durationMin} دقيقة` : `${svc.durationMin} min`}
                          </span>
                        </div>
                      </div>
                      <span className="font-mono text-mono-md font-medium text-light-primary tabular-nums shrink-0">
                        {formatCurrency(svc.priceSar, lang)}
                      </span>
                    </label>
                  );
                })}

                {/* Full Package */}
                <label
                  className={`rounded-lg p-4 border flex items-center justify-between gap-3 cursor-pointer transition-colors ${
                    draft.isFullPackage
                      ? 'bg-light-surface-container-high border-light-primary'
                      : 'bg-light-surface-container border-light-outline-variant hover:border-light-primary'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <input
                      type="checkbox"
                      checked={draft.isFullPackage}
                      onChange={toggleFullPackage}
                      className="w-5 h-5 rounded accent-[#123D2B] cursor-pointer"
                    />
                    <div className="flex flex-col">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-title text-title-md font-semibold text-light-on-surface">
                          {isAr ? 'الباقة الكاملة' : 'Full Package'}
                        </span>
                        <span className="font-label text-label-sm font-medium text-light-primary">
                          · {isAr ? `وفّر ${FULL_PACKAGE_SAVINGS} ر.س` : `Save ${FULL_PACKAGE_SAVINGS} SAR`}
                        </span>
                      </div>
                      <span className="font-body text-body-md text-light-on-surface-variant">
                        {isAr
                          ? `${FULL_PACKAGE_DURATION} دقيقة · تشمل جميع الخدمات الـ ٤`
                          : `${FULL_PACKAGE_DURATION} min · Includes all 4 services`}
                      </span>
                    </div>
                  </div>
                  <span className="font-mono text-mono-md font-medium text-light-primary tabular-nums shrink-0">
                    {formatCurrency(FULL_PACKAGE_PRICE, lang)}
                  </span>
                </label>
              </div>

              {serviceError && (
                <div
                  role="alert"
                  className="rounded-md bg-light-error-container text-light-on-error-container px-4 py-3 flex items-center gap-2"
                >
                  <AlertCircle className="w-5 h-5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span className="font-body text-body-md">
                    {isAr
                      ? 'يرجى اختيار خدمة واحدة على الأقل للمتابعة.'
                      : 'Please select at least one service to continue.'}
                  </span>
                </div>
              )}
            </div>

            {/* Choose Barber */}
            <div className="flex flex-col gap-2.5">
              <h2 className="font-title text-title-md font-semibold text-light-on-surface">
                {isAr ? 'اختر الحلاق' : 'Choose Barber'}
              </h2>
              <div className="grid grid-cols-3 gap-2.5">
                {BARBERS.map((barber) => {
                  const selected = draft.barberId === barber.id;
                  const openCount = countAvailableSlotsForBarber(state.bookings, {
                    barberId: barber.id,
                    dayTagEn: selectedDay.tag.en,
                    durationMin: Math.max(30, totals.totalDurationMin),
                    excludeBookingId: draft.rescheduleBookingId,
                  });
                  return (
                    <button
                      key={barber.id}
                      type="button"
                      onClick={() => updateDraft({ barberId: barber.id })}
                      className={`rounded-lg p-3 border flex flex-col items-center gap-1.5 transition-colors cursor-pointer ${
                        selected
                          ? 'bg-light-surface-container-high border-light-primary'
                          : 'bg-light-surface-container border-light-outline-variant hover:border-light-primary'
                      }`}
                    >
                      <SafeImage
                        src={barber.image}
                        fallbackSrc={barber.fallbackImage}
                        alt={barber.firstName[lang]}
                        className="w-12 h-12 rounded-full object-cover object-top"
                      />
                      <span className="font-label text-label-sm font-medium text-light-on-surface">
                        {barber.firstName[lang]}
                      </span>
                      <span className="font-label text-[11px] text-light-on-surface-variant tabular-nums">
                        {openCount > 0
                          ? isAr
                            ? `${openCount} متاح`
                            : `${openCount} open`
                          : isAr
                            ? 'مكتمل'
                            : 'Full'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        {/* STEP 2: Date & Time */}
        {step === 2 && (
          <section className="flex flex-col gap-6">
            <div className="flex flex-col gap-2.5">
              <h2 className="font-title text-title-md font-semibold text-light-on-surface">
                {isAr ? 'اختر اليوم' : 'Choose Day'}
              </h2>
              <div className="grid grid-cols-3 gap-2.5">
                {BOOKING_DAYS.map((day, idx) => {
                  const selected = draft.dayIndex === idx;
                  return (
                    <button
                      key={day.tag.en}
                      type="button"
                      onClick={() => updateDraft({ dayIndex: idx })}
                      className={`min-h-[60px] rounded-lg p-2.5 border flex flex-col items-center justify-center transition-colors cursor-pointer ${
                        selected
                          ? 'bg-light-surface-container-high border-light-primary'
                          : 'bg-light-surface-container border-light-outline-variant hover:border-light-primary'
                      }`}
                    >
                      <span
                        className={`font-label text-label-sm ${
                          selected ? 'text-light-primary font-medium' : 'text-light-on-surface-variant'
                        }`}
                      >
                        {day.tag[lang]}
                      </span>
                      <span className="font-title text-title-md font-semibold text-light-on-surface">
                        {day.date[lang]}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-title text-title-md font-semibold text-light-on-surface">
                  {isAr ? 'الأوقات المتاحة' : 'Available Times'}
                </h2>
                <span className="font-label text-label-sm font-medium text-light-primary tabular-nums">
                  {isAr
                    ? `يناسب ${totals.totalDurationMin} دقيقة`
                    : `Fits ${totals.totalDurationMin} min`}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                {slotAvailability.map(({ slot, isBooked }) => {
                  const active = !isBooked && draft.timeSlot === slot;
                  return (
                    <button
                      key={slot}
                      type="button"
                      disabled={isBooked}
                      aria-disabled={isBooked}
                      onClick={() => {
                        if (isBooked) return;
                        setSlotConflictError(false);
                        updateDraft({ timeSlot: slot });
                      }}
                      className={`min-h-[54px] px-2 py-2 rounded-md border flex flex-col items-center justify-center gap-0.5 transition-colors ${
                        isBooked
                          ? 'bg-light-surface-dim/70 border-light-outline-variant/60 text-light-outline cursor-not-allowed'
                          : active
                            ? 'bg-light-surface-container-high border-light-primary text-light-primary cursor-pointer'
                            : 'bg-light-surface-container border-light-outline-variant text-light-on-surface hover:border-light-primary cursor-pointer'
                      }`}
                    >
                      <span
                        className={`font-mono text-mono-md font-medium tabular-nums ${
                          isBooked ? 'line-through opacity-70' : ''
                        }`}
                      >
                        {slot}
                      </span>
                      {isBooked && (
                        <span className="font-label text-[11px] font-medium text-light-outline">
                          {isAr ? 'محجوز' : 'Booked'}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {(slotConflictError || availableSlots.length === 0) && (
                <div
                  role="alert"
                  className="rounded-md bg-light-error-container text-light-on-error-container px-4 py-3 flex items-center gap-2"
                >
                  <AlertCircle className="w-5 h-5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span className="font-body text-body-md">
                    {availableSlots.length === 0
                      ? isAr
                        ? 'جميع مواعيد هذا الحلاق مكتملة في هذا اليوم. اختر يوماً آخر أو حلاقاً آخر.'
                        : 'All slots for this barber are booked on this day. Choose another day or barber.'
                      : isAr
                        ? 'هذا الموعد محجوز مسبقاً لهذا الحلاق. يرجى اختيار وقت متاح آخر.'
                        : 'This slot is already booked for this barber. Please select another available time.'}
                  </span>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => goStep(1)}
              className="w-full min-h-[48px] rounded-md bg-light-surface-container border border-light-outline-variant text-light-on-surface font-label text-label-lg font-medium hover:border-light-primary transition-colors cursor-pointer"
            >
              {isAr ? 'العودة إلى الخدمات' : 'Back to Services'}
            </button>
          </section>
        )}

        {/* STEP 3: Confirm with Phone */}
        {step === 3 && (
          <section className="flex flex-col gap-5">
            <label className="flex flex-col gap-2">
              <span className="font-label text-label-lg font-medium text-light-on-surface">
                {isAr ? 'رقم الجوال لتأكيد الموعد' : 'Phone Number to Confirm'}
              </span>
              <div className="relative flex items-center">
                <Phone
                  className="w-5 h-5 absolute start-4 text-light-primary-container pointer-events-none"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <input
                  type="tel"
                  dir="ltr"
                  inputMode="tel"
                  value={phone}
                  onChange={(e) => {
                    setPhone(e.target.value);
                    setPhoneError(false);
                  }}
                  placeholder="+966 50 123 4567"
                  className="w-full min-h-[52px] ps-12 pe-4 py-3 rounded-md bg-light-surface-container border border-light-outline-variant text-light-on-surface placeholder:text-light-outline font-mono text-mono-md focus:border-light-primary focus:ring-1 focus:ring-light-primary outline-none"
                />
              </div>
              <span className="font-body text-body-md text-light-on-surface-variant">
                {isAr
                  ? 'نرسل رمز الحجز وتذكير الرسالة النصية إلى هذا الرقم.'
                  : 'We send your booking code and SMS reminder here.'}
              </span>
            </label>

            {phoneError && (
              <div
                role="alert"
                className="rounded-md bg-light-error-container text-light-on-error-container px-4 py-3 flex items-center gap-2"
              >
                <AlertCircle className="w-5 h-5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span className="font-body text-body-md">
                  {isAr
                    ? 'يرجى إدخال رقم جوال صحيح لتأكيد الحجز.'
                    : 'Please enter a valid phone number to confirm.'}
                </span>
              </div>
            )}

            {confirmed && (
              <div
                role="status"
                className="rounded-md bg-success-container text-on-success-container px-4 py-3 flex items-center gap-2"
              >
                <CheckCircle2 className="w-5 h-5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span className="font-body text-body-md">
                  {isAr ? 'تم تأكيد الحجز!' : 'Booking confirmed!'}
                </span>
              </div>
            )}

            <button
              type="button"
              onClick={() => goStep(2)}
              className="w-full min-h-[48px] rounded-md bg-light-surface-container border border-light-outline-variant text-light-on-surface font-label text-label-lg font-medium hover:border-light-primary transition-colors cursor-pointer"
            >
              {isAr ? 'العودة إلى اليوم والوقت' : 'Back to Date & Time'}
            </button>
          </section>
        )}
      </main>

      {/* Sticky Bottom Summary & Action Bar */}
      <div className="fixed bottom-0 inset-x-0 z-30 bg-light-surface-container-low/95 backdrop-blur-sm border-t border-light-outline-variant">
        <div className="max-w-3xl mx-auto px-5 md:px-8 py-3 flex items-center justify-between gap-3">
          <div className="flex flex-col">
            <div className="flex items-baseline gap-2">
              <span className="font-title text-title-md font-semibold text-light-primary tabular-nums">
                {formatCurrency(totals.totalPrice, lang)}
              </span>
              <span className="font-label text-label-sm text-light-on-surface-variant tabular-nums">
                · {isAr ? `${totals.totalDurationMin} د` : `${totals.totalDurationMin} min`}
              </span>
            </div>
            <span className="font-label text-label-sm text-light-on-surface-variant">{countText}</span>
          </div>

          <button
            type="button"
            onClick={handleBottomCta}
            className="min-h-[48px] px-5 py-2.5 rounded-md bg-light-primary text-light-on-primary font-label text-label-lg font-semibold inline-flex items-center justify-center shrink-0 hover:bg-light-primary-container transition-colors whitespace-nowrap cursor-pointer"
          >
            {stepMeta[step].cta}
          </button>
        </div>
      </div>
    </div>
  );
};
