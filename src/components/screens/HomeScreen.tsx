import React from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpLeft,
  ArrowUpRight,
  CalendarCheck,
  Clock,
  ScanFace,
  Sparkles,
  Star,
} from 'lucide-react';
import { usePronto } from '../../context/ProntoContext';
import {
  BARBERS,
  formatCurrency,
  FULL_PACKAGE_PRICE,
  FULL_PACKAGE_SAVINGS,
  LOCAL_IMAGES,
  PROMO_IMAGE,
  SERVICES,
} from '../../data/prontoData';
import { SafeImage } from '../SafeImage';
import { AppHeader } from '../AppHeader';

export const HomeScreen: React.FC = () => {
  const { lang, navigate, startBooking, getBarberRating } = usePronto();
  const isAr = lang === 'ar';
  const ArrowDiag = isAr ? ArrowUpLeft : ArrowUpRight;
  const SwipeArrow = isAr ? ArrowLeft : ArrowRight;

  return (
    <div className="min-h-screen w-full flex flex-col bg-light-surface">
      <AppHeader variant="home" />

      <main className="flex-1 pb-24 lg:pb-16 flex flex-col gap-10 md:gap-14">
        {/* Full-Width Atmospheric Hero */}
        <section className="relative w-full min-h-[500px] md:min-h-[560px] flex flex-col justify-end overflow-hidden bg-light-primary border-b border-accent/35">
          <SafeImage
            src={LOCAL_IMAGES.heroLounge}
            alt={isAr ? 'صالون برونتو للحلاقة الفاخرة' : 'PRONTO Barbershop luxury lounge'}
            className="absolute inset-0 w-full h-full object-cover object-center"
          />
          <div
            className="absolute inset-0 bg-gradient-to-t from-light-primary via-light-primary/70 to-light-primary/20"
            aria-hidden="true"
          />
          <div
            className="hidden md:block absolute inset-0 bg-gradient-to-r from-light-primary/85 via-light-primary/35 to-transparent rtl:bg-gradient-to-l"
            aria-hidden="true"
          />

          <div className="relative z-10 w-full max-w-7xl mx-auto px-5 md:px-8 pb-8 md:pb-14 pt-12 flex flex-col gap-4">
            <div className="max-w-2xl flex flex-col gap-4 animate-pronto-in">
              <h1 className="font-display text-display-lg-mobile md:text-display-lg font-bold text-light-on-primary text-balance">
                {isAr ? 'شاهد إطلالتك الجديدة قبل القص' : 'See your new look before you cut'}
              </h1>

              <p className="font-body text-body-md md:text-body-lg text-light-surface/90 max-w-xl text-pretty">
                {isAr
                  ? 'جرّب قصات الشعر في المرآة الذكية، اختر حلاقك المفضل، واحجز موعدك في ٣ خطوات سريعة.'
                  : 'Preview haircuts in the Smart Mirror, choose your master barber, and book in 3 quick steps.'}
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 sm:max-w-md gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => navigate('mirror')}
                  className="inline-flex items-center justify-center gap-2 min-h-[52px] px-5 py-3 rounded-md bg-light-primary-container/90 text-light-on-primary border border-light-on-primary/70 font-label text-label-lg font-semibold hover:bg-light-primary-container transition-colors whitespace-nowrap cursor-pointer"
                >
                  <ScanFace className="w-5 h-5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span>{isAr ? 'جرّب على وجهك' : 'Try it on your face'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => startBooking()}
                  className="inline-flex items-center justify-center gap-2 min-h-[52px] px-5 py-3 rounded-md bg-light-surface text-light-primary font-label text-label-lg font-semibold hover:bg-light-surface-container-high transition-colors whitespace-nowrap cursor-pointer"
                >
                  <CalendarCheck className="w-5 h-5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span>{isAr ? 'احجز الآن' : 'Book now'}</span>
                </button>
              </div>
            </div>
          </div>
        </section>

        <div className="w-full max-w-7xl mx-auto px-5 md:px-8 flex flex-col gap-10 md:gap-14">
          {/* Quick Links: Style Advisor & Track Booking */}
          <section className="grid grid-cols-2 gap-4 md:gap-6">
            <button
              type="button"
              onClick={() => navigate('suggestions')}
              className="group text-start rounded-xl bg-light-surface-container border border-light-outline-variant p-4 md:p-6 flex flex-col justify-between gap-4 hover:border-light-primary transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between w-full">
                <span className="w-10 h-10 rounded-lg bg-light-secondary-container border border-light-outline-variant/60 flex items-center justify-center text-light-primary-container">
                  <Sparkles className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
                </span>
                <ArrowDiag
                  className="w-4 h-4 text-light-outline group-hover:text-light-primary transition-colors"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="font-title text-title-md font-semibold text-light-primary">
                  {isAr ? 'مستشار الستايل' : 'Style Advisor'}
                </span>
                <span className="font-body text-body-md text-light-on-surface-variant">
                  {isAr ? 'حسب شكل الوجه' : 'By face shape'}
                </span>
              </div>
            </button>

            <button
              type="button"
              onClick={() => navigate('follow')}
              className="group text-start rounded-xl bg-light-surface-container border border-light-outline-variant p-4 md:p-6 flex flex-col justify-between gap-4 hover:border-light-primary transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between w-full">
                <span className="w-10 h-10 rounded-lg bg-light-secondary-container border border-light-outline-variant/60 flex items-center justify-center text-light-primary-container">
                  <Clock className="w-5 h-5" strokeWidth={1.75} aria-hidden="true" />
                </span>
                <ArrowDiag
                  className="w-4 h-4 text-light-outline group-hover:text-light-primary transition-colors"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="font-title text-title-md font-semibold text-light-primary">
                  {isAr ? 'تتبع حجزك' : 'Track Booking'}
                </span>
                <span className="font-body text-body-md text-light-on-surface-variant">
                  {isAr ? 'تعديل أو إلغاء سريع' : 'Edit or cancel fast'}
                </span>
              </div>
            </button>
          </section>

          {/* Services & Prices */}
          <section className="flex flex-col gap-4 md:gap-5">
            <div className="flex items-end justify-between gap-3">
              <div className="flex flex-col gap-0.5">
                <h2 className="font-headline text-headline-lg-mobile md:text-headline-lg font-bold text-light-on-surface">
                  {isAr ? 'الخدمات والأسعار' : 'Services & Prices'}
                </h2>
                <p className="font-body text-body-md text-light-on-surface-variant">
                  {isAr
                    ? 'اختر خدمتك واحجز موعدك مباشرة'
                    : 'Select your service and book directly'}
                </p>
              </div>
              <span className="lg:hidden font-label text-label-sm font-medium text-light-primary flex items-center gap-1 pb-0.5 shrink-0">
                <span>{isAr ? 'اسحب' : 'Swipe'}</span>
                <SwipeArrow className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
              </span>
            </div>

            <div className="flex gap-4 overflow-x-auto snap-x snap-mandatory pb-2 -mx-5 px-5 lg:mx-0 lg:px-0 lg:grid lg:grid-cols-4 lg:overflow-visible no-scrollbar">
              {SERVICES.map((svc) => (
                <article
                  key={svc.id}
                  className="group snap-start shrink-0 w-[256px] lg:w-auto rounded-xl overflow-hidden bg-light-surface-container border border-light-outline-variant hover:border-light-primary transition-colors flex flex-col"
                >
                  <div className="relative h-40 overflow-hidden bg-light-surface-container-lowest">
                    <SafeImage
                      src={svc.image}
                      fallbackSrc={svc.fallbackImage}
                      alt={svc.name[lang]}
                      className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-300"
                    />
                    <div
                      className="absolute inset-0 bg-gradient-to-t from-light-primary/50 via-transparent to-transparent"
                      aria-hidden="true"
                    />
                    <span className="absolute bottom-2.5 start-2.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-light-surface-container-low/95 border border-light-outline-variant text-light-primary font-label text-label-sm font-medium tabular-nums">
                      <Clock className="w-3.5 h-3.5 text-light-primary-container" strokeWidth={1.75} aria-hidden="true" />
                      <span>{isAr ? `${svc.durationMin} د` : `${svc.durationMin} min`}</span>
                    </span>
                  </div>

                  <div className="p-4 flex-1 flex flex-col justify-between gap-4">
                    <div className="flex flex-col gap-1">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="font-headline text-headline-md font-semibold text-light-primary">
                          {svc.shortName[lang]}
                        </h3>
                        <span
                          aria-hidden="true"
                          className="font-display text-title-md font-semibold text-accent select-none"
                        >
                          {svc.roman}
                        </span>
                      </div>
                      <p className="font-body text-body-md text-light-on-surface-variant">
                        {svc.description[lang]}
                      </p>
                    </div>

                    <div className="pt-3 border-t border-light-outline-variant/60 flex items-center justify-between gap-2">
                      <span className="font-mono text-mono-md font-medium text-light-primary tabular-nums">
                        {formatCurrency(svc.priceSar, lang)}
                      </span>
                      <button
                        type="button"
                        onClick={() => startBooking({ serviceIds: [svc.id], isFullPackage: false })}
                        className="min-h-[40px] px-3.5 py-2 rounded-lg bg-light-primary text-light-on-primary font-label text-label-sm font-medium inline-flex items-center gap-1 hover:bg-light-primary-container transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <span>{isAr ? 'احجز الآن' : 'Book now'}</span>
                        <ArrowDiag className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </section>

          {/* Cinematic Promotional Banner: Full Package */}
          <section className="relative rounded-xl overflow-hidden bg-light-primary border border-accent/35">
            <SafeImage
              src={PROMO_IMAGE.src}
              fallbackSrc={PROMO_IMAGE.fallback}
              alt=""
              ariaHidden
              className="absolute inset-0 w-full h-full object-cover object-right opacity-80"
            />
            <div
              className="absolute inset-0 bg-gradient-to-r from-light-primary via-light-primary/88 to-light-primary/35 rtl:bg-gradient-to-l"
              aria-hidden="true"
            />
            <div className="relative z-10 p-6 md:p-10 flex flex-col gap-3 max-w-2xl">
              <span className="font-label text-label-sm font-medium text-accent tracking-wide">
                {isAr
                  ? `عرض خاص · الباقة الكاملة · وفّر ${formatCurrency(FULL_PACKAGE_SAVINGS, lang)}`
                  : `Special Offer · Full Package · Save ${formatCurrency(FULL_PACKAGE_SAVINGS, lang)}`}
              </span>
              <h2 className="font-headline text-headline-md md:text-headline-lg font-bold text-light-on-primary text-balance">
                {isAr ? 'تجربة العناية الملكية المتكاملة' : 'The complete royal grooming ritual'}
              </h2>
              <p className="font-body text-body-md md:text-body-lg text-light-surface/90 text-pretty">
                {isAr
                  ? `قصة شعر، سشوار، لحية، وعناية بالبشرة مع معاينة المرآة الذكية — وفّر ${FULL_PACKAGE_SAVINGS} ر.س.`
                  : `Haircut, blow-dry, beard, and skin care with Smart Mirror preview — save ${FULL_PACKAGE_SAVINGS} SAR.`}
              </p>
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => startBooking({ isFullPackage: true })}
                  className="inline-flex items-center justify-center gap-2 min-h-[48px] px-5 py-2.5 rounded-lg bg-light-surface text-light-primary font-label text-label-sm font-semibold hover:bg-light-surface-container-high transition-colors whitespace-nowrap cursor-pointer"
                >
                  <CalendarCheck className="w-4 h-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                  <span>
                    {isAr
                      ? `احجز الباقة · ${formatCurrency(FULL_PACKAGE_PRICE, lang)}`
                      : `Book Package · ${formatCurrency(FULL_PACKAGE_PRICE, lang)}`}
                  </span>
                </button>
              </div>
            </div>
          </section>

          {/* Master Barbers */}
          <section className="flex flex-col gap-4 md:gap-5">
            <h2 className="font-headline text-headline-lg-mobile md:text-headline-lg font-bold text-light-on-surface">
              {isAr ? 'كبار الحلاقين' : 'Master Barbers'}
            </h2>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 md:gap-5">
              {BARBERS.map((barber) => (
                <button
                  key={barber.id}
                  type="button"
                  onClick={() => startBooking({ barberId: barber.id })}
                  className="text-start rounded-xl bg-light-surface-container border border-light-outline-variant hover:border-light-primary p-4 flex items-center gap-4 transition-colors cursor-pointer"
                >
                  <SafeImage
                    src={barber.image}
                    fallbackSrc={barber.fallbackImage}
                    alt={barber.name[lang]}
                    className="w-16 h-16 rounded-lg object-cover object-top shrink-0 border border-light-outline-variant"
                  />
                  <div className="flex-1 min-w-0 flex flex-col gap-1">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-title text-title-md font-semibold text-light-on-surface truncate">
                        {barber.name[lang]}
                      </h3>
                      <span className="font-label text-label-sm font-medium text-light-primary flex items-center gap-1 shrink-0 tabular-nums">
                        <Star className="w-3.5 h-3.5 text-accent fill-accent" strokeWidth={1.75} aria-hidden="true" />
                        {getBarberRating(barber.id)}
                      </span>
                    </div>
                    <p className="font-body text-body-md text-light-on-surface-variant truncate">
                      {barber.specialty[lang]} · {isAr ? `${barber.yearsExp} سنوات` : `${barber.yearsExp} yrs`}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          </section>

          {/* Footer with subtle Owner Portal link */}
          <footer className="border-t border-light-outline-variant pt-6 pb-4 flex flex-col sm:flex-row items-center justify-between gap-3 text-label-sm text-light-on-surface-variant">
            <p>© {new Date().getFullYear()} PRONTO Barbershop. {isAr ? 'جميع الحقوق محفوظة.' : 'All rights reserved.'}</p>
            <div className="flex items-center gap-5">
              <button
                type="button"
                onClick={() => navigate('mirror')}
                className="hover:text-light-primary transition-colors cursor-pointer"
              >
                {isAr ? 'المرآة الذكية' : 'Smart Mirror'}
              </button>
              <button
                type="button"
                onClick={() => navigate('follow')}
                className="hover:text-light-primary transition-colors cursor-pointer"
              >
                {isAr ? 'تتبع الحجز' : 'Track Booking'}
              </button>
              <button
                type="button"
                onClick={() => navigate('owner')}
                className="font-medium text-light-primary hover:underline cursor-pointer"
              >
                {isAr ? 'بوابة المالك' : 'Owner Portal'}
              </button>
            </div>
          </footer>
        </div>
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
