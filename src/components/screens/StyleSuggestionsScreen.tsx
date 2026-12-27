import React, { useMemo, useState } from 'react';
import { CalendarCheck, ScanFace } from 'lucide-react';
import { usePronto } from '../../context/ProntoContext';
import { HAIRSTYLES } from '../../data/prontoData';
import { FaceShape } from '../../types/pronto';
import { AppHeader } from '../AppHeader';
import { SafeImage } from '../SafeImage';

const FACE_SHAPES: Array<{ id: FaceShape; en: string; ar: string }> = [
  { id: 'oval', en: 'Oval', ar: 'بيضاوي' },
  { id: 'square', en: 'Square', ar: 'مربع' },
  { id: 'round', en: 'Round', ar: 'دائري' },
  { id: 'long', en: 'Long', ar: 'طويل' },
];

export const StyleSuggestionsScreen: React.FC = () => {
  const { lang, navigate, state, selectStyle, startBooking } = usePronto();
  const isAr = lang === 'ar';
  const [faceShape, setFaceShape] = useState<FaceShape>(() => state.detectedFaceShape ?? 'oval');

  const rankedStyles = useMemo(() => {
    return [...HAIRSTYLES].sort(
      (a, b) => b.faceMatch[faceShape].percent - a.faceMatch[faceShape].percent
    );
  }, [faceShape]);

  const detectedLabel = state.detectedFaceShape
    ? FACE_SHAPES.find((s) => s.id === state.detectedFaceShape)
    : null;

  return (
    <div className="min-h-screen w-full flex flex-col bg-light-surface">
      <AppHeader title={isAr ? 'اقتراحات القصات' : 'Style Suggestions'} showBack />

      <main className="flex-1 w-full max-w-5xl mx-auto px-5 md:px-8 pt-6 pb-28 lg:pb-12 flex flex-col gap-6 animate-pronto-in">
        {/* Face Shape Selector */}
        <section className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-headline text-headline-lg-mobile md:text-headline-lg font-bold text-light-on-surface">
                {isAr ? 'اختر شكل وجهك' : 'Select your face shape'}
              </h2>
              <p className="font-body text-body-md text-light-on-surface-variant mt-0.5">
                {detectedLabel
                  ? isAr
                    ? `تم رصد شكل وجهك تلقائياً عبر المرآة الذكية: ${detectedLabel.ar}`
                    : `Auto-detected via Smart Mirror: ${detectedLabel.en} face`
                  : isAr
                    ? 'قصات شعر مختارة بعناية لتحقيق التوازن المثالي لملامحك.'
                    : 'Curated haircuts tailored to balance your features.'}
              </p>
            </div>

            <button
              type="button"
              onClick={() => navigate('mirror')}
              className="min-h-[42px] px-4 py-2 rounded-md bg-light-surface-container border border-light-outline-variant text-light-primary font-label text-label-sm font-semibold inline-flex items-center gap-2 hover:border-light-primary transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ScanFace className="w-4 h-4 text-light-primary-container shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span>
                {detectedLabel
                  ? isAr
                    ? 'إعادة القياس بالمرآة'
                    : 'Re-scan in Mirror'
                  : isAr
                    ? 'اكتشف شكل وجهك بالكاميرا'
                    : 'Detect shape with camera'}
              </span>
            </button>
          </div>

          <div className="grid grid-cols-4 max-w-lg gap-2 pt-1">
            {FACE_SHAPES.map((shape) => {
              const active = shape.id === faceShape;
              const isDetected = state.detectedFaceShape === shape.id;
              return (
                <button
                  key={shape.id}
                  type="button"
                  onClick={() => setFaceShape(shape.id)}
                  className={`min-h-[44px] px-3 py-2 rounded-md font-label text-label-sm font-medium border transition-colors cursor-pointer ${
                    active
                      ? 'bg-light-primary text-light-on-primary border-light-primary'
                      : 'bg-light-surface-container border-light-outline-variant text-light-on-surface hover:border-light-primary'
                  }`}
                >
                  {isAr ? shape.ar : shape.en}
                  {isDetected ? ' · ✓' : ''}
                </button>
              );
            })}
          </div>
        </section>

        {/* Recommended Styles Grid */}
        <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {rankedStyles.map((style) => {
            const match = style.faceMatch[faceShape];
            return (
              <article
                key={style.id}
                className="rounded-xl bg-light-surface-container border border-light-outline-variant p-4 md:p-5 flex flex-col justify-between gap-4 hover:border-light-primary transition-colors"
              >
                <div className="flex items-start gap-4">
                  <SafeImage
                    src={style.image}
                    fallbackSrc={style.fallbackImage}
                    alt={style.name[lang]}
                    className="w-20 h-20 rounded-lg object-cover object-top shrink-0 border border-light-outline-variant"
                  />
                  <div className="flex-1 min-w-0 flex flex-col gap-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="font-title text-title-md font-semibold text-light-on-surface">
                        {style.name[lang]}
                      </h3>
                      <span className="font-mono text-label-sm font-medium text-light-primary shrink-0 tabular-nums">
                        {isAr ? `${match.percent}% توافق` : `${match.percent}% match`}
                      </span>
                    </div>
                    <p className="font-body text-body-md text-light-on-surface-variant">
                      {match.tip[lang]}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      selectStyle(style.id);
                      navigate('mirror');
                    }}
                    className="min-h-[44px] px-3 py-2 rounded-md bg-light-surface-container-high border border-light-outline-variant text-light-primary font-label text-label-lg font-medium flex items-center justify-center gap-1.5 hover:border-light-primary transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <ScanFace className="w-4 h-4 text-light-primary-container shrink-0" strokeWidth={1.75} aria-hidden="true" />
                    <span>{isAr ? 'جرّب بالمرآة' : 'Try in Mirror'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      startBooking({
                        serviceIds: ['haircut'],
                        isFullPackage: false,
                        styleId: style.id,
                      })
                    }
                    className="min-h-[44px] px-3 py-2 rounded-md bg-light-primary text-light-on-primary font-label text-label-lg font-medium flex items-center justify-center gap-1.5 hover:bg-light-primary-container transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <span>{isAr ? 'اختر واحجز' : 'Select & Book'}</span>
                  </button>
                </div>
              </article>
            );
          })}
        </section>
      </main>

      {/* Sticky Bottom CTA (Mobile) */}
      <div className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-light-surface-container-low/95 backdrop-blur-sm border-t border-light-outline-variant px-5 py-3">
        <button
          type="button"
          onClick={() => startBooking()}
          className="w-full inline-flex items-center justify-center gap-2 min-h-[48px] px-6 py-3 rounded-md bg-light-primary text-light-on-primary font-label text-label-lg font-semibold hover:bg-light-primary-container transition-colors cursor-pointer"
        >
          <CalendarCheck className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
          <span>{isAr ? 'احجز الآن' : 'Book now'}</span>
        </button>
      </div>
    </div>
  );
};
