import React, { useMemo, useState } from 'react';
import {
  BadgeDollarSign,
  ExternalLink,
  Scissors,
  TrendingUp,
  Users,
  Vault,
} from 'lucide-react';
import { usePronto } from '../../context/ProntoContext';
import {
  BARBER_MAP,
  BARBERS,
  BRANCHES,
  CONSUMPTION_RULE_CARDS,
  formatCurrency,
  SERVICES,
} from '../../data/prontoData';
import { BookingRecord, BranchId, OwnerTab } from '../../types/pronto';
import { SafeImage } from '../SafeImage';

export const OwnerDashboard: React.FC = () => {
  const {
    lang,
    toggleLang,
    navigate,
    state,
    completeBooking,
    addExpense,
  } = usePronto();
  const isAr = lang === 'ar';

  const [tab, setTab] = useState<OwnerTab>('overview');
  const [branchFilter, setBranchFilter] = useState<'all' | BranchId>('all');
  const [expTitle, setExpTitle] = useState('');
  const [expAmount, setExpAmount] = useState('');

  const tabs: Array<{ id: OwnerTab; en: string; ar: string }> = [
    { id: 'overview', en: 'Overview', ar: 'نظرة عامة' },
    { id: 'bookings', en: 'Bookings', ar: 'إدارة الحجوزات' },
    { id: 'finance', en: 'Finance & Ledger', ar: 'الخزينة والقيود' },
    { id: 'payroll', en: 'Payroll', ar: 'الرواتب والعمولات' },
    { id: 'inventory', en: 'Inventory', ar: 'المخزون' },
  ];

  const filteredBookings = useMemo(() => {
    if (branchFilter === 'all') return state.bookings;
    return state.bookings.filter((b) => b.branchId === branchFilter);
  }, [state.bookings, branchFilter]);

  const pendingBookings = useMemo(
    () => filteredBookings.filter((b) => !b.financePosted && b.status !== 'cancelled'),
    [filteredBookings]
  );

  const filteredLedger = useMemo(() => {
    if (branchFilter === 'all') return state.ledger;
    return state.ledger.filter((tx) => tx.branchId === branchFilter);
  }, [state.ledger, branchFilter]);

  const totalCommissions = useMemo(
    () =>
      Object.values(state.barberStats).reduce((sum, stat) => sum + stat.commission, 0),
    [state.barberStats]
  );

  const netProfit = state.revenueToday - totalCommissions - state.expensesToday;

  const getServiceSummary = (b: BookingRecord) => {
    if (b.isFullPackage) {
      return isAr ? 'الباقة الملكية الكاملة' : 'Full Royal Package';
    }
    return SERVICES.filter((s) => b.serviceIds.includes(s.id))
      .map((s) => s.shortName[lang])
      .join(' + ');
  };

  const handleExpenseSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const numericAmount = parseInt(expAmount, 10);
    if (!expTitle.trim() || Number.isNaN(numericAmount) || numericAmount <= 0) return;
    addExpense(expTitle.trim(), numericAmount, branchFilter === 'all' ? 'olaya' : branchFilter);
    setExpTitle('');
    setExpAmount('');
  };

  const renderStatusLabel = (b: BookingRecord) => {
    if (b.status === 'cancelled') {
      return (
        <span className="font-label text-label-sm font-medium text-light-on-error-container">
          {isAr ? 'ملغي' : 'Cancelled'}
        </span>
      );
    }
    if (b.financePosted) {
      return (
        <span className="font-label text-label-sm font-medium text-on-success-container">
          {isAr ? 'مكتمل ومرحل' : 'Completed & Posted'}
        </span>
      );
    }
    return (
      <span className="font-label text-label-sm font-medium text-light-primary">
        {isAr ? 'مؤكد' : 'Confirmed'}
      </span>
    );
  };

  return (
    <div className="min-h-screen w-full overflow-x-hidden flex flex-col bg-light-surface">
      {/* Owner Top Header */}
      <header className="sticky top-0 z-40 bg-light-surface-container-low/95 backdrop-blur-sm border-b border-light-outline-variant">
        <div className="max-w-7xl mx-auto px-5 md:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => navigate('home')}
              className="flex items-center gap-2.5 cursor-pointer"
            >
              <span className="w-9 h-9 rounded-full bg-light-primary text-light-on-primary flex items-center justify-center">
                <Scissors className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
              </span>
              <span className="font-title text-title-md font-semibold tracking-tight text-light-primary whitespace-nowrap">
                PRONTO
              </span>
            </button>
            <span className="hidden sm:inline font-label text-label-sm text-light-on-surface-variant whitespace-nowrap">
              / {isAr ? 'بوابة المالك' : 'Owner Portal'}
            </span>
          </div>

          {/* Desktop Navigation Tabs */}
          <nav
            aria-label={isAr ? 'أقسام لوحة المالك' : 'Owner dashboard sections'}
            className="hidden lg:flex items-center gap-1 p-1 rounded-lg bg-light-surface-container-high border border-light-outline-variant/60"
          >
            {tabs.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`px-3 py-1.5 rounded-md font-label text-label-sm font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  tab === item.id
                    ? 'bg-light-primary text-light-on-primary'
                    : 'text-light-on-surface-variant hover:text-light-primary'
                }`}
              >
                {isAr ? item.ar : item.en}
              </button>
            ))}
          </nav>

          {/* Header Controls */}
          <div className="flex items-center gap-2 shrink-0">
            <select
              aria-label={isAr ? 'تصفية الفرع' : 'Filter by branch'}
              value={branchFilter}
              onChange={(e) => setBranchFilter(e.target.value as 'all' | BranchId)}
              className="hidden sm:block min-h-[38px] rounded-md bg-light-surface-container border border-light-outline-variant px-2.5 py-1.5 font-label text-label-sm text-light-on-surface outline-none focus:border-light-primary"
            >
              <option value="all">{isAr ? 'كل الفروع' : 'All Branches'}</option>
              {BRANCHES.map((br) => (
                <option key={br.id} value={br.id}>
                  {br.name[lang]}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={toggleLang}
              className="inline-flex items-center justify-center min-h-[38px] px-3 py-1.5 rounded-md bg-light-surface-container border border-light-outline-variant text-light-primary font-label text-label-sm font-medium hover:border-light-primary transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isAr ? 'EN' : 'عربي'}
            </button>

            <button
              type="button"
              onClick={() => navigate('home')}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-md border border-light-outline-variant bg-light-surface-container-low text-light-primary font-label text-label-sm font-medium whitespace-nowrap shrink-0 hover:border-light-primary transition-colors cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
              <span className="hidden md:inline">{isAr ? 'الموقع العام' : 'Public Site'}</span>
            </button>
          </div>
        </div>

        {/* Mobile Scrollable Tab Bar */}
        <div className="lg:hidden border-t border-light-outline-variant/60 px-5 py-2 flex items-center gap-2 overflow-x-auto no-scrollbar">
          {tabs.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`shrink-0 px-3.5 py-1.5 rounded-md font-label text-label-sm font-medium whitespace-nowrap transition-colors cursor-pointer ${
                tab === item.id
                  ? 'bg-light-primary text-light-on-primary'
                  : 'bg-light-surface-container border border-light-outline-variant text-light-on-surface-variant'
              }`}
            >
              {isAr ? item.ar : item.en}
            </button>
          ))}
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-5 md:px-8 py-6 md:py-8 flex flex-col gap-6 md:gap-8 animate-pronto-in">
        {/* Live KPI Summary Row */}
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-5">
          <article className="rounded-xl bg-light-surface-container border border-light-outline-variant p-4 md:p-5 flex flex-col gap-2">
            <div className="flex items-center justify-between text-light-on-surface-variant">
              <span className="font-label text-label-sm font-medium">
                {isAr ? 'رصيد الخزينة الفعلي' : 'Cashbox Balance'}
              </span>
              <Vault className="w-4 h-4 text-light-primary shrink-0" strokeWidth={1.75} aria-hidden="true" />
            </div>
            <span className="font-headline text-headline-md md:text-headline-lg font-bold text-light-primary tabular-nums">
              {formatCurrency(state.cashbox, lang)}
            </span>
            <span className="font-label text-label-sm text-light-on-surface-variant">
              {isAr ? 'نقدي + بطاقات بنكية' : 'Cash + card settlements'}
            </span>
          </article>

          <article className="rounded-xl bg-light-surface-container border border-light-outline-variant p-4 md:p-5 flex flex-col gap-2">
            <div className="flex items-center justify-between text-light-on-surface-variant">
              <span className="font-label text-label-sm font-medium">
                {isAr ? 'إيراد اليوم المكتمل' : "Today's Revenue"}
              </span>
              <TrendingUp className="w-4 h-4 text-light-primary shrink-0" strokeWidth={1.75} aria-hidden="true" />
            </div>
            <span className="font-headline text-headline-md md:text-headline-lg font-bold text-light-on-surface tabular-nums">
              {formatCurrency(state.revenueToday, lang)}
            </span>
            <span className="font-label text-label-sm text-light-on-surface-variant tabular-nums">
              {isAr ? `${state.completedCount} حجوزات مكتملة` : `${state.completedCount} completed visits`}
            </span>
          </article>

          <article className="rounded-xl bg-light-surface-container border border-light-outline-variant p-4 md:p-5 flex flex-col gap-2">
            <div className="flex items-center justify-between text-light-on-surface-variant">
              <span className="font-label text-label-sm font-medium">
                {isAr ? 'عمولات الحلاقين' : 'Barber Commissions'}
              </span>
              <Users className="w-4 h-4 text-light-primary shrink-0" strokeWidth={1.75} aria-hidden="true" />
            </div>
            <span className="font-headline text-headline-md md:text-headline-lg font-bold text-light-on-surface tabular-nums">
              {formatCurrency(totalCommissions, lang)}
            </span>
            <span className="font-label text-label-sm text-light-on-surface-variant">
              {isAr ? 'محتسبة آلياً حسب النسبة' : 'Auto-calculated by rate'}
            </span>
          </article>

          <article className="rounded-xl bg-light-surface-container border border-light-outline-variant p-4 md:p-5 flex flex-col gap-2">
            <div className="flex items-center justify-between text-light-on-surface-variant">
              <span className="font-label text-label-sm font-medium">
                {isAr ? 'صافي ربح اليوم' : 'Net Profit Today'}
              </span>
              <BadgeDollarSign className="w-4 h-4 text-light-primary shrink-0" strokeWidth={1.75} aria-hidden="true" />
            </div>
            <span className="font-headline text-headline-md md:text-headline-lg font-bold text-light-primary tabular-nums">
              {formatCurrency(netProfit, lang)}
            </span>
            <span className="font-label text-label-sm text-light-on-surface-variant tabular-nums">
              {isAr
                ? `بعد خصم ${formatCurrency(state.expensesToday, lang)} مصروفات`
                : `After ${formatCurrency(state.expensesToday, lang)} expenses`}
            </span>
          </article>
        </section>

        {/* TAB 1: OVERVIEW */}
        {tab === 'overview' && (
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 rounded-xl bg-light-surface-container border border-light-outline-variant p-5 md:p-6 flex flex-col gap-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-title text-title-md font-semibold text-light-on-surface">
                  {isAr ? 'حجوزات بانتظار الإتمام' : 'Bookings Pending Completion'}
                </h2>
                <button
                  type="button"
                  onClick={() => setTab('bookings')}
                  className="font-label text-label-sm font-medium text-light-primary hover:underline whitespace-nowrap cursor-pointer"
                >
                  {isAr ? 'عرض الكل' : 'View all'}
                </button>
              </div>

              {pendingBookings.length === 0 ? (
                <p className="font-body text-body-md text-light-on-surface-variant py-6">
                  {isAr
                    ? 'تم ترحيل جميع حجوزات اليوم بنجاح.'
                    : 'All bookings for today have been completed and posted.'}
                </p>
              ) : (
                <div className="divide-y divide-light-outline-variant/60">
                  {pendingBookings.map((b) => {
                    const barber = BARBER_MAP[b.barberId];
                    return (
                      <div
                        key={b.id}
                        className="py-3.5 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="flex flex-col">
                          <span className="font-title text-title-md font-semibold text-light-on-surface">
                            {b.customerName} · {getServiceSummary(b)}
                          </span>
                          <span className="font-body text-body-md text-light-on-surface-variant tabular-nums">
                            {barber.name[lang]} · {b.timeSlot} · {formatCurrency(b.totalPrice, lang)}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => completeBooking(b.id)}
                          className="min-h-[40px] px-4 py-2 rounded-md bg-light-primary text-light-on-primary font-label text-label-sm font-medium shrink-0 hover:bg-light-primary-container transition-colors whitespace-nowrap cursor-pointer"
                        >
                          {isAr ? 'إتمام وترحيل' : 'Complete & Post'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="lg:col-span-5 rounded-xl bg-light-surface-container border border-light-outline-variant p-5 md:p-6 flex flex-col gap-4 h-fit">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-title text-title-md font-semibold text-light-on-surface">
                  {isAr ? 'تنبيهات المخزون' : 'Inventory Alerts'}
                </h2>
                <button
                  type="button"
                  onClick={() => setTab('inventory')}
                  className="font-label text-label-sm font-medium text-light-primary hover:underline cursor-pointer"
                >
                  {isAr ? 'التفاصيل' : 'Details'}
                </button>
              </div>

              <div className="flex flex-col gap-2.5">
                {state.inventory.map((item) => {
                  const low = item.qty <= item.min;
                  return (
                    <div
                      key={item.id}
                      className={`rounded-lg border px-4 py-3 flex items-center justify-between gap-3 ${
                        low
                          ? 'bg-light-error-container border-light-error text-light-on-error-container'
                          : 'bg-light-surface-container-low border-light-outline-variant text-light-on-surface'
                      }`}
                    >
                      <span className="font-label text-body-md font-medium">
                        {item.name[lang]}
                      </span>
                      <span className="font-mono text-mono-md font-medium tabular-nums whitespace-nowrap">
                        {item.qty} {item.unit[lang]}
                        {low ? (isAr ? ' · منخفض' : ' · Low') : ''}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        {/* TAB 2: BOOKINGS MANAGEMENT */}
        {tab === 'bookings' && (
          <section className="rounded-xl bg-light-surface-container border border-light-outline-variant p-5 md:p-6 flex flex-col gap-4">
            <div className="flex flex-col gap-1">
              <h2 className="font-title text-title-md font-semibold text-light-on-surface">
                {isAr ? 'إدارة حجوزات العملاء' : 'Client Bookings Management'}
              </h2>
              <p className="font-body text-body-md text-light-on-surface-variant">
                {isAr
                  ? 'اضغط «إتمام وترحيل» لتحويل الحجز إلى مكتمل وترحيل الإيراد والعمولة والمخزون تلقائياً.'
                  : 'Click "Complete & Post" to settle the visit, calculate barber commission, and deduct stock atomically.'}
              </p>
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-start border-collapse">
                <thead>
                  <tr className="border-b border-light-outline-variant text-light-on-surface-variant font-label text-label-sm">
                    <th className="py-3 px-3 text-start">{isAr ? 'رقم الحجز' : 'ID'}</th>
                    <th className="py-3 px-3 text-start">{isAr ? 'العميل' : 'Client'}</th>
                    <th className="py-3 px-3 text-start">{isAr ? 'الخدمة' : 'Service'}</th>
                    <th className="py-3 px-3 text-start">{isAr ? 'الحلاق' : 'Barber'}</th>
                    <th className="py-3 px-3 text-start">{isAr ? 'الموعد' : 'Time'}</th>
                    <th className="py-3 px-3 text-end">{isAr ? 'القيمة' : 'Amount'}</th>
                    <th className="py-3 px-3 text-start">{isAr ? 'الحالة' : 'Status'}</th>
                    <th className="py-3 px-3 text-end">{isAr ? 'الإجراء' : 'Action'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-outline-variant/60 font-body text-body-md">
                  {filteredBookings.map((b) => (
                    <tr key={b.id} className="hover:bg-light-surface-container-high/40 transition-colors">
                      <td className="py-3.5 px-3 font-mono text-mono-md text-light-primary tabular-nums whitespace-nowrap">
                        #{b.id}
                      </td>
                      <td className="py-3.5 px-3 whitespace-nowrap">{b.customerName}</td>
                      <td className="py-3.5 px-3">{getServiceSummary(b)}</td>
                      <td className="py-3.5 px-3 whitespace-nowrap">{BARBER_MAP[b.barberId].name[lang]}</td>
                      <td className="py-3.5 px-3 font-mono text-mono-md tabular-nums whitespace-nowrap">{b.timeSlot}</td>
                      <td className="py-3.5 px-3 font-mono text-mono-md tabular-nums text-end whitespace-nowrap">
                        {formatCurrency(b.totalPrice, lang)}
                      </td>
                      <td className="py-3.5 px-3 whitespace-nowrap">{renderStatusLabel(b)}</td>
                      <td className="py-3.5 px-3 text-end whitespace-nowrap">
                        {b.financePosted ? (
                          <span className="font-label text-label-sm text-light-on-surface-variant">
                            {isAr ? 'مقفل ضد التكرار' : 'Locked'}
                          </span>
                        ) : b.status === 'cancelled' ? (
                          <span className="font-label text-label-sm text-light-on-surface-variant">—</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => completeBooking(b.id)}
                            className="px-3.5 py-1.5 rounded-md bg-light-primary text-light-on-primary font-label text-label-sm font-medium hover:bg-light-primary-container transition-colors cursor-pointer"
                          >
                            {isAr ? 'إتمام وترحيل' : 'Complete & Post'}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Stacked Cards */}
            <div className="md:hidden flex flex-col gap-3">
              {filteredBookings.map((b) => (
                <article
                  key={b.id}
                  className="rounded-xl bg-light-surface-container-low border border-light-outline-variant p-4 flex flex-col gap-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-title text-title-md font-semibold text-light-on-surface">
                      {b.customerName}
                    </span>
                    {renderStatusLabel(b)}
                  </div>
                  <span className="font-body text-body-md text-light-on-surface-variant">
                    {getServiceSummary(b)} · {BARBER_MAP[b.barberId].name[lang]}
                  </span>
                  <div className="flex items-center justify-between pt-2 border-t border-light-outline-variant/60">
                    <span className="font-mono text-mono-md text-light-primary tabular-nums">
                      {formatCurrency(b.totalPrice, lang)} · {b.timeSlot}
                    </span>
                    {b.financePosted ? (
                      <span className="font-label text-label-sm text-light-on-surface-variant">
                        {isAr ? 'مقفل' : 'Locked'}
                      </span>
                    ) : b.status === 'cancelled' ? null : (
                      <button
                        type="button"
                        onClick={() => completeBooking(b.id)}
                        className="px-3.5 py-2 rounded-md bg-light-primary text-light-on-primary font-label text-label-sm font-medium cursor-pointer"
                      >
                        {isAr ? 'إتمام وترحيل' : 'Complete'}
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}

        {/* TAB 3: FINANCE & LEDGER */}
        {tab === 'finance' && (
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-8 rounded-xl bg-light-surface-container border border-light-outline-variant p-5 md:p-6 flex flex-col gap-4">
              <h2 className="font-title text-title-md font-semibold text-light-on-surface">
                {isAr ? 'سجل القيود المالية الذري' : 'Immutable Financial Ledger'}
              </h2>

              <div className="divide-y divide-light-outline-variant/60">
                {filteredLedger.map((tx) => (
                  <div
                    key={tx.id}
                    className="py-3.5 first:pt-0 last:pb-0 flex items-center justify-between gap-4"
                  >
                    <div className="flex flex-col min-w-0">
                      <span className="font-title text-body-lg font-semibold text-light-on-surface truncate">
                        {tx.title[lang]}
                      </span>
                      <span className="font-body text-body-md text-light-on-surface-variant">
                        {tx.id} · {tx.note[lang]} · {tx.timeLabel[lang]}
                      </span>
                    </div>
                    <span
                      className={`font-mono text-mono-md font-medium tabular-nums shrink-0 ${
                        tx.amount > 0 ? 'text-light-primary' : 'text-light-error'
                      }`}
                    >
                      {tx.amount > 0 ? '+' : ''}
                      {formatCurrency(tx.amount, lang)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-4 rounded-xl bg-light-surface-container border border-light-outline-variant p-5 md:p-6 flex flex-col gap-4 h-fit">
              <h2 className="font-title text-title-md font-semibold text-light-on-surface">
                {isAr ? 'تسجيل مصروف تشغيلي' : 'Log Operating Expense'}
              </h2>
              <form onSubmit={handleExpenseSubmit} className="flex flex-col gap-3.5">
                <label className="flex flex-col gap-1.5">
                  <span className="font-label text-label-sm text-light-on-surface-variant">
                    {isAr ? 'بند المصروف' : 'Expense Description'}
                  </span>
                  <input
                    type="text"
                    required
                    value={expTitle}
                    onChange={(e) => setExpTitle(e.target.value)}
                    placeholder={isAr ? 'مثال: شراء فوط قطنية' : 'e.g. Cotton hot towels restock'}
                    className="min-h-[44px] rounded-md bg-light-surface-container-low border border-light-outline-variant px-3 py-2 font-body text-body-md focus:border-light-primary focus:ring-1 focus:ring-light-primary outline-none"
                  />
                </label>
                <label className="flex flex-col gap-1.5">
                  <span className="font-label text-label-sm text-light-on-surface-variant">
                    {isAr ? 'المبلغ (ر.س)' : 'Amount (SAR)'}
                  </span>
                  <input
                    type="number"
                    min="1"
                    required
                    value={expAmount}
                    onChange={(e) => setExpAmount(e.target.value)}
                    placeholder="250"
                    className="min-h-[44px] rounded-md bg-light-surface-container-low border border-light-outline-variant px-3 py-2 font-mono text-mono-md tabular-nums focus:border-light-primary focus:ring-1 focus:ring-light-primary outline-none"
                  />
                </label>
                <button
                  type="submit"
                  className="min-h-[44px] rounded-md bg-light-primary text-light-on-primary font-label text-label-lg font-semibold hover:bg-light-primary-container transition-colors cursor-pointer"
                >
                  {isAr ? 'خصم من الخزينة' : 'Deduct from Cashbox'}
                </button>
              </form>
            </div>
          </section>
        )}

        {/* TAB 4: PAYROLL & COMMISSIONS */}
        {tab === 'payroll' && (
          <section className="flex flex-col gap-5">
            <div className="flex flex-col gap-1">
              <h2 className="font-title text-title-md font-semibold text-light-on-surface">
                {isAr ? 'رواتب وعمولات فريق الحلاقين' : 'Barber Payroll & Commissions'}
              </h2>
              <p className="font-body text-body-md text-light-on-surface-variant">
                {isAr
                  ? 'تُحتسب العمولات تلقائياً من الخدمات المكتملة فقط.'
                  : 'Commissions accrue automatically from completed services only.'}
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {BARBERS.map((barber) => {
                const stat = state.barberStats[barber.id];
                const totalDue = barber.baseSalary + stat.commission;
                return (
                  <article
                    key={barber.id}
                    className="rounded-xl bg-light-surface-container border border-light-outline-variant p-5 flex flex-col gap-4"
                  >
                    <div className="flex items-center gap-3">
                      <SafeImage
                        src={barber.image}
                        fallbackSrc={barber.fallbackImage}
                        alt={barber.name[lang]}
                        className="w-12 h-12 rounded-full object-cover object-top shrink-0 border border-light-outline-variant"
                      />
                      <div className="flex flex-col min-w-0">
                        <span className="font-title text-title-md font-semibold text-light-on-surface truncate">
                          {barber.name[lang]}
                        </span>
                        <span className="font-body text-label-sm text-light-on-surface-variant">
                          {isAr
                            ? `عمولة ${Math.round(barber.rate * 100)}%`
                            : `${Math.round(barber.rate * 100)}% commission rate`}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-col gap-2 pt-3 border-t border-light-outline-variant font-body text-body-md">
                      <div className="flex justify-between">
                        <span className="text-light-on-surface-variant">
                          {isAr ? 'الخدمات المكتملة' : 'Completed services'}
                        </span>
                        <span className="font-mono text-mono-md tabular-nums">
                          {stat.servicesCount}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-light-on-surface-variant">
                          {isAr ? 'الراتب الأساسي' : 'Base salary'}
                        </span>
                        <span className="font-mono text-mono-md tabular-nums">
                          {formatCurrency(barber.baseSalary, lang)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-light-on-surface-variant">
                          {isAr ? 'العمولة المكتسبة' : 'Earned commission'}
                        </span>
                        <span className="font-mono text-mono-md text-light-primary tabular-nums">
                          {formatCurrency(stat.commission, lang)}
                        </span>
                      </div>
                      <div className="flex justify-between pt-2.5 border-t border-light-outline-variant font-title text-title-md font-semibold text-light-primary">
                        <span>{isAr ? 'إجمالي المستحق' : 'Total due'}</span>
                        <span className="font-mono tabular-nums">
                          {formatCurrency(totalDue, lang)}
                        </span>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        )}

        {/* TAB 5: INVENTORY & CONSUMPTION RULES */}
        {tab === 'inventory' && (
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 rounded-xl bg-light-surface-container border border-light-outline-variant p-5 md:p-6 flex flex-col gap-4">
              <h2 className="font-title text-title-md font-semibold text-light-on-surface">
                {isAr ? 'أرصدة المخزون' : 'Stock Levels'}
              </h2>
              <div className="flex flex-col gap-3">
                {state.inventory.map((item) => {
                  const low = item.qty <= item.min;
                  return (
                    <div
                      key={item.id}
                      className={`rounded-lg border p-4 flex items-center justify-between gap-3 ${
                        low
                          ? 'bg-light-error-container/60 border-light-error'
                          : 'bg-light-surface-container-low border-light-outline-variant'
                      }`}
                    >
                      <div className="flex flex-col">
                        <span className="font-title text-title-md font-semibold text-light-on-surface">
                          {item.name[lang]}
                        </span>
                        <span className="font-body text-body-md text-light-on-surface-variant tabular-nums">
                          {isAr
                            ? `الحد الأدنى للتنبيه: ${item.min} ${item.unit.ar}`
                            : `Reorder threshold: ${item.min} ${item.unit.en}`}
                        </span>
                      </div>
                      <span
                        className={`font-mono text-mono-md font-medium tabular-nums shrink-0 ${
                          low ? 'text-light-on-error-container' : 'text-light-primary'
                        }`}
                      >
                        {item.qty} {item.unit[lang]}
                        {low ? (isAr ? ' · منخفض' : ' · Low') : ''}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="lg:col-span-5 rounded-xl bg-light-surface-container border border-light-outline-variant p-5 md:p-6 flex flex-col gap-4 h-fit">
              <h2 className="font-title text-title-md font-semibold text-light-on-surface">
                {isAr ? 'قواعد الاستهلاك التلقائي للخدمات' : 'Auto-Consumption Rules'}
              </h2>
              <div className="flex flex-col gap-3">
                {CONSUMPTION_RULE_CARDS.map((card) => (
                  <div
                    key={card.service.en}
                    className="p-3.5 rounded-lg bg-light-surface-container-low border border-light-outline-variant flex items-center justify-between gap-3"
                  >
                    <span className="font-body text-body-md text-light-on-surface">
                      {card.service[lang]}
                    </span>
                    <span className="font-label text-label-sm font-medium text-light-primary shrink-0">
                      {card.rule[lang]}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}
      </main>
    </div>
  );
};
