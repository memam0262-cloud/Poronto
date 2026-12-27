import React from 'react';
import { ArrowLeft, ArrowRight, Bell, LayoutDashboard, Scissors, UserRound } from 'lucide-react';
import { usePronto } from '../context/ProntoContext';

interface AppHeaderProps {
  title?: string;
  showBack?: boolean;
  onBack?: () => void;
  variant?: 'home' | 'subpage' | 'confirmation';
}

export const AppHeader: React.FC<AppHeaderProps> = ({
  title,
  showBack = false,
  onBack,
  variant = 'subpage',
}) => {
  const { lang, toggleLang, navigate, state } = usePronto();
  const isAr = lang === 'ar';
  const BackIcon = isAr ? ArrowRight : ArrowLeft;

  const handleBack = () => {
    if (onBack) onBack();
    else navigate('home');
  };

  if (variant === 'home') {
    return (
      <header className="sticky top-0 z-30 bg-light-surface-container-low/95 backdrop-blur-sm border-b border-light-outline-variant">
        <div className="max-w-7xl mx-auto px-5 md:px-8 h-16 flex items-center justify-between gap-4 md:gap-8">
          {/* Brand Zone */}
          <button
            type="button"
            onClick={() => navigate('home')}
            className="flex items-center gap-2.5 shrink-0 cursor-pointer"
          >
            <span className="w-9 h-9 rounded-full bg-light-secondary-container border border-light-primary-container flex items-center justify-center text-light-primary-container">
              <Scissors className="w-4 h-4" strokeWidth={1.8} aria-hidden="true" />
            </span>
            <span className="font-title text-title-md font-semibold tracking-tight text-light-primary whitespace-nowrap">
              PRONTO
            </span>
          </button>

          {/* Desktop Navigation Links */}
          <nav
            aria-label={isAr ? 'التنقل الرئيسي' : 'Primary navigation'}
            className="hidden lg:flex items-center gap-6 text-body-md font-medium text-light-on-surface-variant"
          >
            <button
              type="button"
              onClick={() => navigate('mirror')}
              className="hover:text-light-primary transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isAr ? 'المرآة الذكية' : 'Smart Mirror'}
            </button>
            <button
              type="button"
              onClick={() => navigate('suggestions')}
              className="hover:text-light-primary transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isAr ? 'مستشار الستايل' : 'Style Advisor'}
            </button>
            <button
              type="button"
              onClick={() => navigate('follow')}
              className="hover:text-light-primary transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isAr ? 'تتبع الحجز' : 'Track Booking'}
            </button>
            <button
              type="button"
              onClick={() => navigate('owner')}
              className="hover:text-light-primary transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isAr ? 'بوابة المالك' : 'Owner Portal'}
            </button>
          </nav>

          {/* Action Zone */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => navigate('follow')}
              aria-label={isAr ? 'تتبع الحجز' : 'Track Booking'}
              className="lg:hidden inline-flex items-center justify-center w-10 h-10 rounded-full bg-light-surface-container border border-light-outline-variant text-light-primary-container hover:border-light-primary transition-colors cursor-pointer"
            >
              <Bell className="w-[18px] h-[18px]" strokeWidth={1.75} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => navigate('owner')}
              aria-label={isAr ? 'بوابة المالك' : 'Owner Portal'}
              className="lg:hidden inline-flex items-center justify-center w-10 h-10 rounded-full bg-light-surface-container border border-light-outline-variant text-light-primary-container hover:border-light-primary transition-colors cursor-pointer"
            >
              <LayoutDashboard className="w-[18px] h-[18px]" strokeWidth={1.75} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => navigate('login')}
              aria-label={isAr ? 'تسجيل الدخول' : 'Sign In'}
              className={`inline-flex items-center justify-center w-10 h-10 rounded-full border transition-colors cursor-pointer ${
                state.userPhone
                  ? 'bg-light-secondary-container border-light-primary text-light-primary'
                  : 'bg-light-surface-container border-light-outline-variant text-light-primary-container hover:border-light-primary'
              }`}
            >
              <UserRound className="w-[18px] h-[18px]" strokeWidth={1.75} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={toggleLang}
              className="inline-flex items-center justify-center min-h-[40px] px-3 py-1.5 rounded-full bg-light-surface-container border border-light-outline-variant text-light-primary font-label text-label-sm font-medium hover:border-light-primary transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isAr ? 'EN / عربي' : 'عربي / EN'}
            </button>
          </div>
        </div>
      </header>
    );
  }

  return (
    <header className="sticky top-0 z-30 bg-light-surface-container-low/95 backdrop-blur-sm border-b border-light-outline-variant">
      <div className="max-w-5xl mx-auto px-5 md:px-8 h-16 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          {showBack ? (
            <button
              type="button"
              onClick={handleBack}
              aria-label={isAr ? 'العودة للرئيسية' : 'Back to home'}
              className="inline-flex items-center justify-center w-10 h-10 shrink-0 rounded-full bg-light-surface-container border border-light-outline-variant text-light-primary-container hover:border-light-primary transition-colors cursor-pointer"
            >
              <BackIcon className="w-[18px] h-[18px]" strokeWidth={1.75} aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => navigate('home')}
              className="inline-flex items-center justify-center w-9 h-9 shrink-0 rounded-full bg-light-secondary-container border border-light-primary-container text-light-primary-container cursor-pointer"
              aria-label="PRONTO Home"
            >
              <Scissors className="w-4 h-4" strokeWidth={1.8} aria-hidden="true" />
            </button>
          )}
          <h1 className="font-title text-title-md font-semibold text-light-on-surface truncate">
            {title ?? 'PRONTO'}
          </h1>
        </div>

        <button
          type="button"
          onClick={toggleLang}
          className="inline-flex items-center justify-center min-h-[40px] px-3 py-1.5 rounded-full bg-light-surface-container border border-light-outline-variant text-light-primary font-label text-label-sm font-medium hover:border-light-primary transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {isAr ? 'EN / عربي' : 'عربي / EN'}
        </button>
      </div>
    </header>
  );
};
