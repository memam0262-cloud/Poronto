import React, { useState } from 'react';
import { CheckCircle2, Star } from 'lucide-react';
import { usePronto } from '../../context/ProntoContext';
import { BARBER_MAP, HAIRSTYLES } from '../../data/prontoData';
import { AppHeader } from '../AppHeader';
import { SafeImage } from '../SafeImage';

const RATING_LABELS = {
  en: ['', 'Poor (1 of 5)', 'Fair (2 of 5)', 'Good (3 of 5)', 'Very Good (4 of 5)', 'Excellent (5 of 5)'],
  ar: ['', 'ضعيف (١ من ٥)', 'مقبول (٢ من ٥)', 'جيد (٣ من ٥)', 'جيد جداً (٤ من ٥)', 'ممتاز (٥ من ٥)'],
};

export const ReviewScreen: React.FC = () => {
  const { lang, navigate, activeBooking, submitReview } = usePronto();
  const isAr = lang === 'ar';

  const [rating, setRating] = useState(activeBooking.review?.rating ?? 5);
  const [saveStyle, setSaveStyle] = useState(activeBooking.review?.savedStyle ?? true);
  const [note, setNote] = useState(activeBooking.review?.note ?? '');
  const [submitted, setSubmitted] = useState(false);

  const barber = BARBER_MAP[activeBooking.barberId];
  const style =
    HAIRSTYLES.find((h) => h.id === (activeBooking.attachedStyleId ?? 'crop')) ?? HAIRSTYLES[0];

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    submitReview(activeBooking.id, rating, note.trim(), saveStyle);
    setSubmitted(true);
  };

  return (
    <div className="min-h-screen w-full flex flex-col bg-light-surface">
      <AppHeader title={isAr ? 'قيّم زيارتك' : 'Rate Your Visit'} showBack />

      <main className="flex-1 w-full max-w-lg mx-auto px-5 pt-6 pb-12 flex flex-col gap-6 animate-pronto-in">
        {/* Visit Summary */}
        <section className="rounded-lg bg-light-surface-container border border-light-outline-variant p-4 flex items-center gap-4">
          <SafeImage
            src={barber.image}
            fallbackSrc={barber.fallbackImage}
            alt={barber.name[lang]}
            className="w-14 h-14 rounded-full object-cover object-top shrink-0 border border-light-outline-variant"
          />
          <div className="flex flex-col">
            <h2 className="font-title text-title-md font-semibold text-light-on-surface">
              {isAr
                ? `كيف كانت تجربتك مع ${barber.firstName.ar}؟`
                : `How was your visit with ${barber.firstName.en}?`}
            </h2>
            <p className="font-body text-body-md text-light-on-surface-variant">
              {style.name[lang]} · {activeBooking.dayLabel[lang]}
            </p>
          </div>
        </section>

        <form onSubmit={handleSubmit} className="flex flex-col gap-6">
          {/* Star Rating */}
          <section className="flex flex-col items-center gap-2 py-2">
            <div className="flex items-center gap-3">
              {[1, 2, 3, 4, 5].map((value) => {
                const filled = value <= rating;
                return (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setRating(value)}
                    aria-label={isAr ? `${value} نجوم` : `${value} stars`}
                    className={`min-w-[44px] min-h-[44px] flex items-center justify-center transition-transform active:scale-95 cursor-pointer ${
                      filled ? 'text-accent' : 'text-light-outline-variant'
                    }`}
                  >
                    <Star
                      className={`w-9 h-9 ${filled ? 'fill-accent' : ''}`}
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                  </button>
                );
              })}
            </div>
            <span className="font-label text-label-lg font-semibold text-light-primary">
              {RATING_LABELS[lang][rating]}
            </span>
          </section>

          {/* Keep Style for Next Time */}
          <label className="rounded-lg bg-light-surface-container border border-light-outline-variant p-4 flex items-center justify-between gap-3 cursor-pointer">
            <div className="flex items-center gap-3">
              <SafeImage
                src={style.image}
                fallbackSrc={style.fallbackImage}
                alt={style.name[lang]}
                className="w-12 h-12 rounded-md object-cover object-top shrink-0"
              />
              <div className="flex flex-col">
                <span className="font-title text-title-md font-semibold text-light-on-surface">
                  {isAr ? 'احفظ هذه القصة للمرة القادمة' : 'Save this style for next time'}
                </span>
                <span className="font-body text-body-md text-light-on-surface-variant">
                  {isAr ? 'تظهر جاهزة في حجزك القادم' : 'Pre-selected on your next booking'}
                </span>
              </div>
            </div>
            <input
              type="checkbox"
              checked={saveStyle}
              onChange={(e) => setSaveStyle(e.target.checked)}
              className="w-6 h-6 rounded-sm accent-[#123D2B] cursor-pointer shrink-0"
            />
          </label>

          {/* Optional Note */}
          <label className="flex flex-col gap-2">
            <span className="font-label text-label-lg font-medium text-light-on-surface">
              {isAr ? 'ملاحظة سريعة (اختياري)' : 'Quick Note (Optional)'}
            </span>
            <textarea
              rows={3}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={
                isAr
                  ? 'شاركنا رأيك في القصة أو الخدمة...'
                  : 'Share how you liked the cut or service...'
              }
              className="w-full p-4 rounded-md bg-light-surface-container border border-light-outline-variant text-light-on-surface placeholder:text-light-outline font-body text-body-md focus:border-light-primary focus:ring-1 focus:ring-light-primary outline-none"
            />
          </label>

          {submitted && (
            <div
              role="status"
              className="rounded-md bg-success-container text-on-success-container px-4 py-3 flex items-center gap-2"
            >
              <CheckCircle2 className="w-5 h-5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span className="font-body text-body-md">
                {isAr
                  ? 'شكراً لك! تم حفظ تقييمك وتفضيل القصة.'
                  : 'Thank you! Your review and style preference are saved.'}
              </span>
            </div>
          )}

          <button
            type="submit"
            className="w-full min-h-[52px] px-6 py-3 rounded-md bg-light-primary text-light-on-primary font-label text-label-lg font-semibold hover:bg-light-primary-container transition-colors cursor-pointer"
          >
            {isAr ? 'إرسال التقييم' : 'Submit Review'}
          </button>

          {submitted && (
            <button
              type="button"
              onClick={() => navigate('home')}
              className="w-full min-h-[48px] px-6 py-3 rounded-md bg-light-surface-container border border-light-outline-variant text-light-primary font-label text-label-lg font-medium hover:border-light-primary transition-colors cursor-pointer"
            >
              {isAr ? 'العودة للرئيسية' : 'Back to Home'}
            </button>
          )}
        </form>
      </main>
    </div>
  );
};
