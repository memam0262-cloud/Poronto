import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, LayoutDashboard, LogOut, Phone } from 'lucide-react';
import { usePronto } from '../../context/ProntoContext';
import { AppHeader } from '../AppHeader';

export const LoginScreen: React.FC = () => {
  const { lang, navigate, state, signInPhone, signOut } = usePronto();
  const isAr = lang === 'ar';

  const [phone, setPhone] = useState(state.userPhone ?? '');
  const [error, setError] = useState(false);
  const [sent, setSent] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = phone.trim();
    if (cleaned.length < 8) {
      setError(true);
      setSent(false);
      return;
    }
    setError(false);
    setSent(true);
    signInPhone(cleaned);
  };

  return (
    <div className="min-h-screen w-full flex flex-col bg-light-surface">
      <AppHeader title="PRONTO" showBack />

      <main className="flex-1 w-full max-w-md mx-auto px-5 pt-10 pb-12 flex flex-col justify-center gap-6 animate-pronto-in">
        <section className="flex flex-col gap-2">
          <h2 className="font-headline text-headline-lg-mobile font-bold text-light-on-surface">
            {isAr ? 'تسجيل دخول العميل' : 'Returning Client Sign In'}
          </h2>
          <p className="font-body text-body-md text-light-on-surface-variant">
            {isAr
              ? 'أدخل رقم جوالك لعرض مواعيدك والقصات المحفوظة. يمكنك أيضاً التصفح وتجربة المرآة الذكية كضيف.'
              : 'Enter your phone number to view your appointments and saved styles. You can also browse and try the Smart Mirror as a guest.'}
          </p>
        </section>

        <form
          onSubmit={handleSubmit}
          className="rounded-xl bg-light-surface-container border border-light-outline-variant p-6 flex flex-col gap-4"
        >
          <label className="flex flex-col gap-2">
            <span className="font-label text-label-lg font-medium text-light-on-surface">
              {isAr ? 'رقم الجوال' : 'Phone Number'}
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
                  setError(false);
                }}
                placeholder="+966 50 123 4567"
                className="w-full min-h-[52px] ps-12 pe-4 py-3 rounded-md bg-light-surface-container-low border border-light-outline-variant text-light-on-surface placeholder:text-light-outline font-mono text-mono-md focus:border-light-primary focus:ring-1 focus:ring-light-primary outline-none"
              />
            </div>
          </label>

          {error && (
            <div
              role="alert"
              className="rounded-md bg-light-error-container text-light-on-error-container px-4 py-3 flex items-center gap-2"
            >
              <AlertCircle className="w-5 h-5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span className="font-body text-body-md">
                {isAr ? 'يرجى إدخال رقم جوال صحيح.' : 'Please enter a valid phone number.'}
              </span>
            </div>
          )}

          {sent && (
            <div
              role="status"
              className="rounded-md bg-success-container text-on-success-container px-4 py-3 flex items-center gap-2"
            >
              <CheckCircle2 className="w-5 h-5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span className="font-body text-body-md">
                {isAr ? 'تم إرسال رمز التحقق وتفعيل حسابك.' : 'Verification code sent and client profile active.'}
              </span>
            </div>
          )}

          <button
            type="submit"
            className="w-full min-h-[52px] px-6 py-3 rounded-md bg-light-primary text-light-on-primary font-label text-label-lg font-semibold hover:bg-light-primary-container transition-colors cursor-pointer"
          >
            {isAr ? 'متابعة برقم الجوال' : 'Continue with Phone'}
          </button>

          {state.userPhone && (
            <button
              type="button"
              onClick={() => {
                signOut();
                setPhone('');
                setSent(false);
              }}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] rounded-md border border-light-outline-variant text-light-on-surface-variant font-label text-label-sm hover:border-light-primary transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
              <span>{isAr ? 'تسجيل الخروج' : 'Sign Out'}</span>
            </button>
          )}
        </form>

        <div className="flex flex-col items-center gap-3">
          <button
            type="button"
            onClick={() => navigate('mirror')}
            className="text-center font-label text-label-lg font-medium text-light-primary py-1.5 hover:underline cursor-pointer"
          >
            {isAr ? 'تصفح وتجربة القصات كضيف' : 'Browse & Try Styles as Guest'}
          </button>

          <button
            type="button"
            onClick={() => navigate('owner')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full border border-light-outline-variant bg-light-surface-container text-light-on-surface-variant font-label text-label-sm hover:border-light-primary hover:text-light-primary transition-colors cursor-pointer"
          >
            <LayoutDashboard className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
            <span>{isAr ? 'الدخول إلى بوابة المالك' : 'Open Owner Portal'}</span>
          </button>
        </div>
      </main>
    </div>
  );
};
