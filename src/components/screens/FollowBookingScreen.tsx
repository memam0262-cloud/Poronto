import React, { useState } from 'react';
import {
  Bell,
  CalendarCog,
  Check,
  Clock,
  Info,
  Star,
  XCircle,
} from 'lucide-react';
import { usePronto } from '../../context/ProntoContext';
import { BARBER_MAP, formatCurrency, SERVICES } from '../../data/prontoData';
import { AppHeader } from '../AppHeader';

export const FollowBookingScreen: React.FC = () => {
  const {
    lang,
    navigate,
    state,
    activeBooking,
    setActiveBookingId,
    toggleBookingReminder,
    cancelBooking,
    startBooking,
  } = usePronto();
  const isAr = lang === 'ar';
  const [feedback, setFeedback] = useState<string | null>(null);

  const barber = BARBER_MAP[activeBooking.barberId];
  const chosenServices = SERVICES.filter((s) => activeBooking.serviceIds.includes(s.id));

  const statusText =
    activeBooking.status === 'cancelled'
      ? isAr
        ? 'ملغي'
        : 'Cancelled'
      : activeBooking.status === 'completed'
        ? isAr
          ? 'مكتمل'
          : 'Completed'
        : isAr
          ? 'في الموعد'
          : 'On Time';

  const statusStyle =
    activeBooking.status === 'cancelled'
      ? 'bg-light-error-container text-light-on-error-container'
      : 'bg-success-container text-on-success-container';

  const handleCancel = () => {
    cancelBooking(activeBooking.id);
    setFeedback(
      isAr
        ? 'تم إلغاء موعدك. يمكنك إعادة الحجز في أي وقت.'
        : 'Your appointment has been cancelled. You can rebook anytime.'
    );
  };

  return (
    <div className="min-h-screen w-full flex flex-col bg-light-surface">
      <AppHeader title={isAr ? 'تتبع الحجز' : 'Follow Booking'} showBack />

      <main className="flex-1 w-full max-w-lg mx-auto px-5 pt-6 pb-12 flex flex-col gap-5 animate-pronto-in">
        {/* Quick Booking Selector */}
        {state.bookings.length > 1 && (
          <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
            {state.bookings.slice(0, 5).map((b) => {
              const active = b.id === activeBooking.id;
              return (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => {
                    setActiveBookingId(b.id);
                    setFeedback(null);
                  }}
                  className={`shrink-0 px-3 py-1.5 rounded-full font-mono text-label-sm border transition-colors tabular-nums cursor-pointer ${
                    active
                      ? 'bg-light-primary text-light-on-primary border-light-primary'
                      : 'bg-light-surface-container border-light-outline-variant text-light-on-surface-variant hover:border-light-primary'
                  }`}
                >
                  #{b.id}
                </button>
              );
            })}
          </div>
        )}

        {/* Booking Status Card */}
        <section className="rounded-xl bg-light-surface-container border border-light-outline-variant p-6 flex flex-col gap-4">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-mono-md font-medium text-light-primary tabular-nums">
              #{activeBooking.id}
            </span>
            <span className={`px-3 py-1 rounded-full font-label text-label-sm font-medium ${statusStyle}`}>
              {statusText}
            </span>
          </div>

          <div className="flex flex-col gap-1.5">
            <h2 className="font-headline text-headline-lg-mobile font-bold text-light-on-surface">
              {activeBooking.dayLabel[lang]} · {activeBooking.timeSlot}
            </h2>
            <p className="font-body text-body-md text-light-on-surface-variant">
              {isAr
                ? `مع ${barber.name.ar} · ${activeBooking.totalDurationMin} د · ${formatCurrency(activeBooking.totalPrice, lang)}`
                : `With ${barber.name.en} · ${activeBooking.totalDurationMin} min · ${formatCurrency(activeBooking.totalPrice, lang)}`}
            </p>
            <p className="font-label text-label-sm text-light-on-surface pt-1">
              {activeBooking.isFullPackage
                ? isAr
                  ? 'الباقة الملكية الكاملة (90 دقيقة)'
                  : 'Full Royal Package (90 min)'
                : chosenServices
                    .map((s) =>
                      isAr
                        ? `${s.shortName.ar} (${s.durationMin} د)`
                        : `${s.shortName.en} (${s.durationMin} min)`
                    )
                    .join(' · ')}
            </p>
          </div>

          {/* Status Timeline */}
          <div className="flex flex-col gap-3 pt-3 border-t border-light-outline-variant">
            <div className="flex items-center gap-3">
              <span className="w-6 h-6 rounded-full bg-light-primary text-light-on-primary flex items-center justify-center shrink-0">
                <Check className="w-3.5 h-3.5" strokeWidth={2.2} aria-hidden="true" />
              </span>
              <span className="font-body text-body-md text-light-on-surface">
                {isAr
                  ? 'تم تأكيد الموعد وحفظ تفاصيل القصة'
                  : 'Appointment confirmed & style saved'}
              </span>
            </div>
            <div className="flex items-center gap-3">
              <span className="w-6 h-6 rounded-full bg-light-secondary-container border border-light-primary-container text-light-primary-container flex items-center justify-center shrink-0">
                <Clock className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
              </span>
              <span className="font-body text-body-md text-light-on-surface">
                {activeBooking.status === 'completed'
                  ? isAr
                    ? 'تم إتمام الزيارة بنجاح'
                    : 'Visit completed successfully'
                  : activeBooking.status === 'cancelled'
                    ? isAr
                      ? 'تم إلغاء الموعد'
                      : 'Appointment cancelled'
                    : isAr
                      ? 'الكرسي جاهز قبل موعدك بـ ٥ دقائق'
                      : 'Chair ready 5 minutes before your slot'}
              </span>
            </div>
          </div>
        </section>

        {/* Reminder Toggle */}
        <section className="rounded-lg bg-light-surface-container border border-light-outline-variant p-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Bell className="w-6 h-6 text-light-primary-container shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <div className="flex flex-col">
              <span className="font-title text-title-md font-semibold text-light-on-surface">
                {isAr ? 'تذكير الموعد' : 'Appointment Reminder'}
              </span>
              <span className="font-body text-body-md text-light-on-surface-variant">
                {isAr ? 'تنبيه رسالة نصية قبل ٣٠ دقيقة' : 'SMS alert 30 minutes before'}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => toggleBookingReminder(activeBooking.id)}
            className={`shrink-0 min-h-[40px] px-4 py-2 rounded-full font-label text-label-sm font-medium transition-colors cursor-pointer ${
              activeBooking.reminderOn
                ? 'bg-light-primary text-light-on-primary'
                : 'bg-light-surface-container-high border border-light-outline-variant text-light-on-surface-variant'
            }`}
          >
            {activeBooking.reminderOn ? (isAr ? 'مفعّل' : 'On') : isAr ? 'متوقف' : 'Off'}
          </button>
        </section>

        {feedback && (
          <div
            role="status"
            className="rounded-md bg-light-error-container text-light-on-error-container px-4 py-3 flex items-center gap-2"
          >
            <Info className="w-5 h-5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span className="font-body text-body-md">{feedback}</span>
          </div>
        )}

        {/* Actions */}
        <section className="flex flex-col gap-2.5">
          <button
            type="button"
            onClick={() => startBooking({ rescheduleBookingId: activeBooking.id })}
            className="w-full min-h-[52px] px-6 py-3 rounded-md bg-light-surface-container border border-light-primary text-light-primary font-label text-label-lg font-semibold flex items-center justify-center gap-2 hover:bg-light-surface-container-high transition-colors cursor-pointer"
          >
            <CalendarCog className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
            <span>{isAr ? 'إعادة جدولة الموعد' : 'Reschedule'}</span>
          </button>

          {activeBooking.status === 'confirmed' && (
            <button
              type="button"
              onClick={handleCancel}
              className="w-full min-h-[48px] px-6 py-3 rounded-md bg-light-error-container text-light-on-error-container font-label text-label-lg font-medium flex items-center justify-center gap-2 hover:opacity-90 transition-opacity cursor-pointer"
            >
              <XCircle className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
              <span>{isAr ? 'إلغاء الحجز' : 'Cancel Booking'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => navigate('review')}
            className="w-full min-h-[48px] px-6 py-3 rounded-md bg-light-surface-container-low border border-light-outline-variant text-light-on-surface-variant font-label text-label-lg font-medium flex items-center justify-center gap-2 hover:border-light-primary transition-colors cursor-pointer"
          >
            <Star className="w-5 h-5 text-accent" strokeWidth={1.75} aria-hidden="true" />
            <span>{isAr ? 'قيّم زيارتك بعد الموعد' : 'Rate Visit After Appointment'}</span>
          </button>
        </section>
      </main>
    </div>
  );
};
