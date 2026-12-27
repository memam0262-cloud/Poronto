import React from 'react';
import { CheckCircle2, Clock } from 'lucide-react';
import { usePronto } from '../../context/ProntoContext';
import {
  BARBER_MAP,
  BRANCHES,
  formatCurrency,
  HAIRSTYLES,
  SERVICES,
} from '../../data/prontoData';
import { AppHeader } from '../AppHeader';
import { SafeImage } from '../SafeImage';

export const ConfirmationScreen: React.FC = () => {
  const { lang, navigate, activeBooking } = usePronto();
  const isAr = lang === 'ar';

  const barber = BARBER_MAP[activeBooking.barberId];
  const branch = BRANCHES.find((b) => b.id === activeBooking.branchId) ?? BRANCHES[0];
  const attachedStyle = activeBooking.attachedStyleId
    ? HAIRSTYLES.find((h) => h.id === activeBooking.attachedStyleId)
    : null;
  const chosenServices = SERVICES.filter((s) => activeBooking.serviceIds.includes(s.id));

  return (
    <div className="min-h-screen w-full flex flex-col bg-light-surface">
      <AppHeader title="PRONTO" variant="confirmation" />

      <main className="flex-1 w-full max-w-lg mx-auto px-5 pt-8 pb-12 flex flex-col gap-6 animate-pronto-in">
        {/* Success Hero */}
        <section className="flex flex-col items-center text-center gap-2.5">
          <span className="w-16 h-16 rounded-full bg-success-container text-on-success-container flex items-center justify-center">
            <CheckCircle2 className="w-8 h-8" strokeWidth={1.75} aria-hidden="true" />
          </span>
          <h1 className="font-headline text-headline-lg-mobile font-bold text-light-on-surface">
            {isAr ? 'تم تأكيد الحجز' : 'Booking Confirmed'}
          </h1>
          <p className="font-body text-body-md text-light-on-surface-variant">
            {isAr
              ? 'أرسلنا تفاصيل موعدك عبر رسالة نصية.'
              : 'We sent your appointment details via SMS.'}
          </p>
          <span className="font-mono text-mono-md font-medium px-4 py-1.5 rounded-full bg-light-surface-container border border-light-outline-variant text-light-primary tabular-nums">
            #{activeBooking.id}
          </span>
        </section>

        {/* Appointment Summary Card */}
        <section className="rounded-xl bg-light-surface-container border border-light-outline-variant p-6 flex flex-col gap-4">
          <div className="flex items-center justify-between border-b border-light-outline-variant pb-3">
            <span className="font-label text-label-sm text-light-on-surface-variant">
              {isAr ? 'ملخص الموعد' : 'Appointment Summary'}
            </span>
            <span className="font-label text-label-sm font-semibold text-on-success-container">
              {isAr ? 'مؤكد' : 'Confirmed'}
            </span>
          </div>

          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-2 pb-3 border-b border-light-outline-variant">
              <span className="font-body text-body-md text-light-on-surface-variant">
                {isAr ? 'الخدمات المختارة' : 'Selected Services'}
              </span>
              {activeBooking.isFullPackage ? (
                <div className="flex items-center justify-between gap-2">
                  <span className="font-title text-title-md font-semibold text-light-on-surface">
                    {isAr ? 'الباقة الملكية الكاملة · 90 د' : 'Full Royal Package · 90 min'}
                  </span>
                  <span className="font-mono text-mono-md font-medium text-light-primary tabular-nums">
                    {formatCurrency(activeBooking.totalPrice, lang)}
                  </span>
                </div>
              ) : (
                chosenServices.map((svc) => (
                  <div key={svc.id} className="flex items-center justify-between gap-2">
                    <span className="font-title text-title-md font-semibold text-light-on-surface">
                      {svc.name[lang]} · {isAr ? `${svc.durationMin} د` : `${svc.durationMin} min`}
                    </span>
                    <span className="font-mono text-mono-md font-medium text-light-primary tabular-nums">
                      {formatCurrency(svc.priceSar, lang)}
                    </span>
                  </div>
                ))
              )}
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="font-body text-body-md text-light-on-surface-variant">
                {isAr ? 'الفرع' : 'Branch'}
              </span>
              <span className="font-title text-body-md font-semibold text-light-on-surface">
                {branch.name[lang]}
              </span>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="font-body text-body-md text-light-on-surface-variant">
                {isAr ? 'الحلاق' : 'Barber'}
              </span>
              <span className="font-title text-body-md font-semibold text-light-on-surface">
                {barber.name[lang]}
              </span>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="font-body text-body-md text-light-on-surface-variant">
                {isAr ? 'التاريخ والمدة' : 'Date & Duration'}
              </span>
              <span className="font-mono text-mono-md font-medium text-light-primary tabular-nums">
                {activeBooking.dayLabel[lang]} · {activeBooking.timeSlot} ({activeBooking.totalDurationMin}m)
              </span>
            </div>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-light-outline-variant">
              <span className="font-body text-body-md text-light-on-surface-variant">
                {isAr ? 'الإجمالي' : 'Total'}
              </span>
              <span className="font-mono text-title-md font-semibold text-light-primary tabular-nums">
                {formatCurrency(activeBooking.totalPrice, lang)}
              </span>
            </div>
          </div>

          {attachedStyle && (
            <div className="rounded-lg bg-light-surface-container-high border border-light-outline-variant p-3 flex items-center gap-3">
              <SafeImage
                src={attachedStyle.image}
                fallbackSrc={attachedStyle.fallbackImage}
                alt={attachedStyle.name[lang]}
                className="w-12 h-12 rounded-md object-cover object-top shrink-0"
              />
              <div className="flex flex-col">
                <span className="font-label text-label-sm font-medium text-light-primary">
                  {isAr ? 'القصة المرفقة للحلاق' : 'Attached Style for Barber'}
                </span>
                <span className="font-title text-title-md font-semibold text-light-on-surface">
                  {attachedStyle.name[lang]}
                </span>
              </div>
            </div>
          )}
        </section>

        {/* Actions */}
        <section className="flex flex-col gap-2.5">
          <button
            type="button"
            onClick={() => navigate('follow')}
            className="w-full min-h-[52px] px-6 py-3 rounded-md bg-light-primary text-light-on-primary font-label text-label-lg font-semibold inline-flex items-center justify-center gap-2 hover:bg-light-primary-container transition-colors cursor-pointer"
          >
            <Clock className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
            <span>{isAr ? 'تتبع حجزك' : 'Follow your booking'}</span>
          </button>
          <button
            type="button"
            onClick={() => navigate('home')}
            className="w-full min-h-[48px] px-6 py-3 rounded-md bg-light-surface-container border border-light-outline-variant text-light-primary font-label text-label-lg font-medium inline-flex items-center justify-center hover:border-light-primary transition-colors cursor-pointer"
          >
            {isAr ? 'العودة للرئيسية' : 'Back to Home'}
          </button>
        </section>
      </main>
    </div>
  );
};
