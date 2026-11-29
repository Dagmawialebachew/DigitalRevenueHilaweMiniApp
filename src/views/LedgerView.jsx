import React, { useEffect, useState, useRef } from 'react';
import Chart from 'chart.js/auto';
import { api } from '../services/api';
import { generatePayoutPDF } from '../services/pdfExport';
import { useToast } from '../context/ToastContext';

const fmt = (val, decimals = 2) =>
  Number(val || 0).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });

const fmtShort = (val) =>
  Number(val || 0).toLocaleString('en-US', {
    maximumFractionDigits: 2,
  });

export default function LedgerView() {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('settlements'); // 'settlements' | 'tax'
  const [mode, setMode] = useState('payout'); // 'payout' | 'expense'
  const [expenseCategory, setExpenseCategory] = useState('infra'); // 'infra' | 'video_production'
  const [deductionsInput, setDeductionsInput] = useState('0');
  const [applyTax, setApplyTax] = useState(true);
  const [taxRatePct, setTaxRatePct] = useState('15');
  const [excludeCarryover, setExcludeCarryover] = useState(true);
  const [expenseAmount, setExpenseAmount] = useState('');
  const [memoNote, setMemoNote] = useState('');
  const [taxPayAmount, setTaxPayAmount] = useState('');
  const [taxPayNote, setTaxPayNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [pendingData, setPendingData] = useState({
    pending_revenue: 0,
    pending_deductions: 0,
    net_distributable: 0,
    coach_total_payout: 0,
    dagmawi_total_payout: 0,
    product_carryover: 0,
    last_payout_at: null,
    products_stream: { gross: 0, count: 0, deductions: 0, net: 0, coach_rate: 0.7, dagmawi_rate: 0.3 },
    club_stream: {
      gross: 0, count: 0, deductions: 0, net: 0, stage: 'initial_60_40',
      coach_rate: 0.6, dagmawi_rate: 0.4, cumulative_all_time: 0, target_milestone: 50000, progress_pct: 0,
    },
    meal_stream: {
      gross: 0, count: 0, deductions: 0, net: 0, stage: 'initial_40_60',
      coach_rate: 0.6, dagmawi_rate: 0.4, cumulative_all_time: 0, target_milestone: 100000, progress_pct: 0,
    },
    operating_expenses: { current_month_burn: 0, pending_burn: 0 },
    tax_reserve: {
      default_rate: 0.15,
      vault: { total_tax_held: 0, total_tax_paid: 0, sitting_in_account: 0, coach_tax_held: 0, dagmawi_tax_held: 0 },
    },
    lifetime_gross: 0,
    lifetime_burn: 0,
    reserve_balance: 0,
    trend_labels: [],
    trend_data: [],
  });

  const [history, setHistory] = useState([]);
  const [historyError, setHistoryError] = useState(null);
  const [historyFilter, setHistoryFilter] = useState('all'); // 'all' | 'payout' | 'expense' | 'tax'
  const chartCanvasRef = useRef(null);
  const chartInstanceRef = useRef(null);

  const fetchLedger = async () => {
    setLoading(true);
    try {
      const [pendingRes, historyRes] = await Promise.allSettled([
        api.getPendingPayout(),
        api.getPayoutHistory(),
      ]);

      if (pendingRes.status === 'fulfilled' && pendingRes.value && !pendingRes.value.error) {
        setPendingData((prev) => ({ ...prev, ...pendingRes.value }));
        setDeductionsInput(String(pendingRes.value.pending_deductions || 0));
      } else {
        const errMsg = pendingRes.status === 'rejected' ? pendingRes.reason?.message : pendingRes.value?.error;
        if (pendingRes.status === 'rejected') {
          toast(`Could not load live balances: ${errMsg || 'server unreachable'}`, 'error');
        }
      }

      if (historyRes.status === 'fulfilled' && Array.isArray(historyRes.value)) {
        setHistory(historyRes.value);
        setHistoryError(null);
      } else {
        const histErrMsg =
          historyRes.status === 'rejected'
            ? historyRes.reason?.message
            : 'Unable to load payout history';
        setHistoryError(histErrMsg || 'Unable to load payout history');
        toast(`Could not load history: ${histErrMsg || 'server unreachable'}`, 'error');
      }
    } catch (err) {
      setHistoryError(err.message || 'Unable to reach server');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchLedger();
  }, []);

  // Live stream calculations (15% tax per stream before splitting, expenses on Digital Products)
  const rawProdGross = Number(pendingData.products_stream?.gross || 0);
  const carryoverAmt = Number(pendingData.product_carryover || 0);
  const carryoverSkipped = excludeCarryover && carryoverAmt > 0 ? carryoverAmt : 0;

  const prodGross = Math.max(0, Math.round((rawProdGross - carryoverSkipped) * 100) / 100);
  const prodCount = Math.max(0, Number(pendingData.products_stream?.count || 0) - (carryoverSkipped > 0 ? 1 : 0));
  const clubGross = Number(pendingData.club_stream?.gross || 0);
  const clubCount = Number(pendingData.club_stream?.count || 0);
  const mealGross = Number(pendingData.meal_stream?.gross || 0);
  const mealCount = Number(pendingData.meal_stream?.count || 0);
  const totalPendingGross = Math.round((prodGross + clubGross + mealGross) * 100) / 100;

  const parsedTaxPct = Math.max(0, Math.min(50, parseFloat(taxRatePct) || 0));
  const taxRate = applyTax ? parsedTaxPct / 100 : 0;

  const prodTax = Math.round(prodGross * taxRate * 100) / 100;
  const clubTax = Math.round(clubGross * taxRate * 100) / 100;
  const mealTax = Math.round(mealGross * taxRate * 100) / 100;
  const totalTaxHold = Math.round((prodTax + clubTax + mealTax) * 100) / 100;

  const prodAfterTax = Math.max(0, Math.round((prodGross - prodTax) * 100) / 100);
  const clubAfterTax = Math.max(0, Math.round((clubGross - clubTax) * 100) / 100);
  const mealAfterTax = Math.max(0, Math.round((mealGross - mealTax) * 100) / 100);
  const totalAfterTax = Math.round((prodAfterTax + clubAfterTax + mealAfterTax) * 100) / 100;

  const enteredDeduction = Math.max(0, parseFloat(deductionsInput) || 0);
  const liveProdNet = Math.max(0, Math.round((prodAfterTax - enteredDeduction) * 100) / 100);
  const liveClubNet = clubAfterTax;
  const liveMealNet = mealAfterTax;

  // Partner shares
  const liveProdCoach = Math.round(liveProdNet * 0.7 * 100) / 100;
  const liveProdDag = Math.max(0, Math.round((liveProdNet - liveProdCoach) * 100) / 100);

  const clubCumul = Number(pendingData.club_stream?.cumulative_all_time || 0);
  const clubTarget = Number(pendingData.club_stream?.target_milestone || 50000);
  const isClubMature = clubCumul >= clubTarget;
  const clubCoachRate = isClubMature ? 0.65 : 0.6;
  const liveClubCoach = Math.round(liveClubNet * clubCoachRate * 100) / 100;
  const liveClubDag = Math.max(0, Math.round((liveClubNet - liveClubCoach) * 100) / 100);
  const clubProgress = pendingData.club_stream?.progress_pct || (clubTarget > 0 ? Math.round((clubCumul / clubTarget) * 1000) / 10 : 0);

  const mealCumul = Number(pendingData.meal_stream?.cumulative_all_time || 0);
  const mealTarget = Number(pendingData.meal_stream?.target_milestone || 100000);
  const isMealMature = mealCumul >= mealTarget;
  const mealCoachRate = isMealMature ? 0.65 : 0.6;
  const liveMealCoach = Math.round(liveMealNet * mealCoachRate * 100) / 100;
  const liveMealDag = Math.max(0, Math.round((liveMealNet - liveMealCoach) * 100) / 100);
  const mealProgress = pendingData.meal_stream?.progress_pct || (mealTarget > 0 ? Math.round((mealCumul / mealTarget) * 1000) / 10 : 0);

  const totalCoachShare = Math.round((liveProdCoach + liveClubCoach + liveMealCoach) * 100) / 100;
  const totalDagShare = Math.round((liveProdDag + liveClubDag + liveMealDag) * 100) / 100;
  const totalNetDistributable = Math.round((liveProdNet + liveClubNet + liveMealNet) * 100) / 100;

  // Partner tax shares
  const prodCoachTax = Math.round(prodTax * 0.7 * 100) / 100;
  const prodDagTax = Math.round((prodTax - prodCoachTax) * 100) / 100;
  const clubCoachTax = Math.round(clubTax * clubCoachRate * 100) / 100;
  const clubDagTax = Math.round((clubTax - clubCoachTax) * 100) / 100;
  const mealCoachTax = Math.round(mealTax * mealCoachRate * 100) / 100;
  const mealDagTax = Math.round((mealTax - mealCoachTax) * 100) / 100;
  const totalCoachTax = Math.round((prodCoachTax + clubCoachTax + mealCoachTax) * 100) / 100;
  const totalDagTax = Math.round((totalTaxHold - totalCoachTax) * 100) / 100;

  // Vault totals (money already sitting in bank + live pending hold)
  const vault = pendingData.tax_reserve?.vault || {};
  const recordedTaxHeld = Number(vault.total_tax_held || 0);
  const recordedTaxPaid = Number(vault.total_tax_paid || 0);
  const sittingInAccount = Number(vault.sitting_in_account || 0);
  const projectedVaultBalance = Math.round((sittingInAccount + totalTaxHold) * 100) / 100;
  const recordedCoachTax = Number(vault.coach_tax_held || 0);
  const recordedDagTax = Number(vault.dagmawi_tax_held || 0);

  // Open unsettled expense rows for itemized PDF
  const openExpenses = history.filter((item) => item.entry_type === 'expense_only' && !item.settled_by_payout_id);

  // Trend chart (re-renders cleanly when returning to Settlements tab)
  useEffect(() => {
    if (activeTab !== 'settlements' || !chartCanvasRef.current) return;
    if (chartInstanceRef.current) chartInstanceRef.current.destroy();

    const ctx = chartCanvasRef.current.getContext('2d');
    const gradient = ctx.createLinearGradient(0, 0, 0, 160);
    gradient.addColorStop(0, 'rgba(6, 182, 212, 0.25)');
    gradient.addColorStop(1, 'rgba(6, 182, 212, 0)');

    chartInstanceRef.current = new Chart(ctx, {
      type: 'line',
      data: {
        labels: pendingData.trend_labels?.length ? pendingData.trend_labels : ['Pending'],
        datasets: [
          {
            label: 'Net Payout (ETB)',
            data: pendingData.trend_data?.length ? pendingData.trend_data : [totalNetDistributable],
            borderColor: '#06b6d4',
            backgroundColor: gradient,
            borderWidth: 2.5,
            pointBackgroundColor: '#06b6d4',
            pointRadius: 4,
            pointHoverRadius: 6,
            tension: 0.35,
            fill: true,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: 'rgba(9, 10, 15, 0.95)',
            borderColor: 'rgba(255, 255, 255, 0.1)',
            borderWidth: 1,
            titleFont: { family: 'Plus Jakarta Sans', size: 12, weight: 'bold' },
            bodyFont: { family: 'JetBrains Mono', size: 11 },
            callbacks: {
              label: (context) => ` ${Number(context.raw).toLocaleString()} ETB`,
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { color: '#64748b', font: { family: 'Plus Jakarta Sans', size: 10 } },
          },
          y: {
            grid: { color: 'rgba(255,255,255,0.04)' },
            ticks: {
              color: '#64748b',
              font: { family: 'JetBrains Mono', size: 10 },
              callback: (v) => `${(v / 1000).toFixed(0)}k`,
            },
          },
        },
      },
    });

    return () => {
      if (chartInstanceRef.current) chartInstanceRef.current.destroy();
    };
  }, [pendingData, activeTab, totalNetDistributable]);

  // Execute payout or expense
  const handleExecuteSettlement = async () => {
    setSubmitting(true);
    try {
      if (mode === 'payout') {
        const payload = {
          entry_type: 'payout',
          products_amount: prodGross,
          club_amount: clubGross,
          meal_amount: mealGross,
          deductions: enteredDeduction,
          tax_rate: taxRate,
          note:
            memoNote ||
            `Partner Payout (${applyTax ? `${parsedTaxPct}% tax held per stream` : '0% tax held'}${
              carryoverSkipped > 0 ? ', excludes 4k Oct hold' : ''
            })`,
        };
        await api.confirmPayout(payload);
        toast('Payout saved and tax hold updated!', 'success');
        setMemoNote('');
        setDeductionsInput('0');
        fetchLedger();
      } else {
        const amount = parseFloat(expenseAmount) || 0;
        if (amount <= 0) {
          toast('Please enter an expense amount above 0', 'error');
          setSubmitting(false);
          return;
        }
        await api.confirmPayout({
          entry_type: 'expense_only',
          category: expenseCategory,
          amount,
          note: memoNote || (expenseCategory === 'video_production' ? 'Video Production' : 'Server & Database Hosting'),
        });
        toast('Expense saved!', 'success');
        setExpenseAmount('');
        setMemoNote('');
        fetchLedger();
      }
    } catch (err) {
      toast(err.message || 'Error saving entry', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  // Record actual payment sent to Ethiopian tax office
  const handleRecordTaxPayment = async () => {
    const amount = parseFloat(taxPayAmount) || 0;
    if (amount <= 0) {
      toast('Enter the tax amount paid to the tax office', 'error');
      return;
    }
    setSubmitting(true);
    try {
      await api.confirmPayout({
        entry_type: 'tax_payment',
        amount,
        note: taxPayNote || 'Digital Income Tax payment to tax office',
      });
      toast(`Recorded ${fmt(amount)} ETB tax payment!`, 'success');
      setTaxPayAmount('');
      setTaxPayNote('');
      fetchLedger();
    } catch (err) {
      toast(err.message || 'Error recording tax payment', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  // Download latest 1-page calculation PDF (exact match to Chrome layout)
  const handleDownloadPendingStatement = () => {
    const startLabel = pendingData.last_payout_at
      ? new Date(pendingData.last_payout_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
      : 'Start';
    const endLabel = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

    generatePayoutPDF({
      id: 'CURRENT',
      payout_date: new Date().toISOString(),
      period_label: `${startLabel} – ${endLabel}`,
      entry_type: 'payout',
      gross_revenue: totalPendingGross,
      products_gross: prodGross,
      club_gross: clubGross,
      meal_plan_gross: mealGross,
      operational_deductions: enteredDeduction,
      tax_rate: taxRate,
      tax_withheld: totalTaxHold,
      products_tax_withheld: prodTax,
      club_tax_withheld: clubTax,
      meal_tax_withheld: mealTax,
      net_profit: totalNetDistributable,
      coach_share: totalCoachShare,
      dagmawi_share: totalDagShare,
      club_stage: isClubMature ? 'mature_65_35' : 'initial_60_40',
      meal_plan_stage: isMealMature ? 'mature_35_65' : 'initial_40_60',
      carryover_excluded: carryoverSkipped,
      expense_items: openExpenses.map((e) => ({
        id: e.id,
        title: Number(e.production_deductions || 0) > 0 ? 'Video Production' : 'Server & Database Hosting',
        detail: e.expense_note || '',
        amount: Math.abs(parseFloat(e.operational_deductions || 0)),
      })),
      expense_note: memoNote || '',
    });
  };

  const sinceLabel = pendingData.last_payout_at
    ? `Since ${new Date(pendingData.last_payout_at).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })} payout`
    : 'Current cycle';

  const latestPayoutId = history.find((item) => item.entry_type === 'payout')?.id;
  const filteredHistory = history.filter((item) => {
    if (historyFilter === 'payout') return item.entry_type === 'payout';
    if (historyFilter === 'expense') return item.entry_type === 'expense_only';
    if (historyFilter === 'tax') return item.entry_type === 'tax_payment' || Number(item.tax_withheld || 0) > 0;
    return true;
  });

  const taxActivityRows = history.filter(
    (item) => item.entry_type === 'tax_payment' || (item.entry_type === 'payout' && Number(item.tax_withheld || 0) > 0)
  );

  return (
    <div className="space-y-6 md:space-y-7 animate-fade-in pb-12">
      {/* Top Control Bar & Sub-Tabs */}
      <div className="premium-card p-5 sm:p-6 bg-gradient-to-r from-slate-900/90 via-slate-900/60 to-slate-950/80 border-white/[0.08] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>
              Live
            </span>
            <span className="text-xs text-slate-400 font-mono">{sinceLabel}</span>
          </div>
          <h2 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight mt-2">
            Money &amp; Payouts
          </h2>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          {/* Sub-Tab Switcher */}
          <div
            role="tablist"
            aria-label="Financials sections"
            className="flex items-center bg-black/40 p-1 rounded-2xl border border-white/[0.08]"
          >
            <button
              role="tab"
              aria-selected={activeTab === 'settlements'}
              onClick={() => setActiveTab('settlements')}
              className={`px-4 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer flex items-center gap-2 ${
                activeTab === 'settlements'
                  ? 'bg-white/[0.12] text-white shadow-sm border border-white/[0.12]'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <i className="fa-solid fa-money-bill-transfer text-cyan-400 text-[11px]"></i>
              <span>Settlements</span>
            </button>
            <button
              role="tab"
              aria-selected={activeTab === 'tax'}
              onClick={() => setActiveTab('tax')}
              className={`px-4 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer flex items-center gap-2 ${
                activeTab === 'tax'
                  ? 'bg-amber-500/20 text-amber-300 shadow-sm border border-amber-500/30'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <i className="fa-solid fa-vault text-amber-400 text-[11px]"></i>
              <span>Tax Reserve</span>
              <span className="px-1.5 py-0.5 rounded-md text-[10px] font-mono bg-amber-500/15 text-amber-300 border border-amber-500/25 tabular-nums">
                {fmtShort(projectedVaultBalance)} Br
              </span>
            </button>
          </div>

          <button
            onClick={handleDownloadPendingStatement}
            className="px-4 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.1] text-xs font-semibold text-white flex items-center gap-2 transition-all cursor-pointer active:scale-95"
          >
            <i className="fa-solid fa-file-pdf text-rose-400"></i>
            <span>Download PDF</span>
          </button>

          <button
            onClick={fetchLedger}
            disabled={loading}
            aria-label="Refresh financials"
            className="p-2.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.1] text-xs text-slate-300 hover:text-white transition-all cursor-pointer"
            title="Refresh"
          >
            <i className={`fa-solid fa-rotate-right ${loading ? 'animate-spin text-cyan-400' : ''}`}></i>
          </button>
        </div>
      </div>

      {/* Live Calculation Controls Strip (Carryover & 15% Tax Hold Synced Across Both Tabs) */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-white/[0.02] border border-white/[0.06]">
        <div className="flex items-center gap-3 flex-wrap">
          <button
            type="button"
            onClick={() => setApplyTax((v) => !v)}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all cursor-pointer flex items-center gap-2 ${
              applyTax
                ? 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                : 'bg-white/[0.03] border-white/[0.08] text-slate-400 hover:text-white'
            }`}
          >
            <span className={`w-2 h-2 rounded-full ${applyTax ? 'bg-amber-400' : 'bg-slate-600'}`}></span>
            <span>{applyTax ? `${parsedTaxPct}% Tax Held Before Split` : 'Tax Hold Off (0%)'}</span>
          </button>

          {carryoverAmt > 0 && (
            <button
              type="button"
              onClick={() => setExcludeCarryover((v) => !v)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all cursor-pointer flex items-center gap-2 ${
                excludeCarryover
                  ? 'bg-cyan-500/15 border-cyan-500/35 text-cyan-300'
                  : 'bg-white/[0.03] border-white/[0.08] text-slate-400 hover:text-white'
              }`}
            >
              <span className={`w-2 h-2 rounded-full ${excludeCarryover ? 'bg-cyan-400' : 'bg-slate-600'}`}></span>
              <span>
                {excludeCarryover
                  ? `4,000 ETB Oct Hold: Excluded`
                  : `4,000 ETB Oct Hold: Included`}
              </span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 text-xs text-slate-400">
          <span>Tax Rate:</span>
          <input
            type="number"
            min="0"
            max="50"
            step="0.5"
            value={taxRatePct}
            disabled={!applyTax}
            onChange={(e) => setTaxRatePct(e.target.value)}
            className="w-16 bg-black/40 border border-white/[0.1] rounded-lg px-2 py-1 text-xs font-mono text-amber-300 text-center outline-none focus:border-amber-500/50 disabled:opacity-40"
          />
          <span>%</span>
        </div>
      </div>

      {/* ===================================================================== */}
      {/* SUB-TAB 1: SETTLEMENTS                                                */}
      {/* ===================================================================== */}
      {activeTab === 'settlements' && (
        <div className="space-y-6">
          {/* Top 4 KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
            <div className="premium-card p-6 border-white/[0.08]">
              <div className="flex items-center justify-between text-xs text-slate-400 font-medium">
                <span>Gross Sales</span>
                <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-cyan-500/10 text-cyan-400 border border-cyan-500/20">
                  {prodCount + clubCount + mealCount} orders
                </span>
              </div>
              <h3 className="text-2xl sm:text-3xl font-black text-white tracking-tight mt-2 font-mono tabular-nums whitespace-nowrap">
                {fmt(totalPendingGross)} <span className="text-sm font-sans font-normal text-slate-400">ETB</span>
              </h3>
              <p className="text-[11px] text-slate-400 mt-2.5 flex items-center gap-1.5 flex-wrap">
                <span className="text-emerald-400 font-medium">{fmtShort(prodGross)} Prod</span>
                <span>•</span>
                <span className="text-purple-400 font-medium">{fmtShort(clubGross)} Club</span>
                <span>•</span>
                <span className="text-amber-400 font-medium">{fmtShort(mealGross)} Meals</span>
              </p>
            </div>

            <div className="premium-card p-6 border-rose-500/20 bg-gradient-to-br from-rose-500/[0.03] to-transparent">
              <div className="flex items-center justify-between text-xs text-rose-400 font-medium">
                <span>Tax Hold &amp; Expenses</span>
                <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-rose-500/10 text-rose-300 border border-rose-500/20">
                  {applyTax ? `${parsedTaxPct}% + Burn` : 'Burn Only'}
                </span>
              </div>
              <h3 className="text-2xl sm:text-3xl font-black text-rose-400 tracking-tight mt-2 font-mono tabular-nums whitespace-nowrap">
                -{fmt(totalTaxHold + enteredDeduction)} <span className="text-sm font-sans font-normal text-slate-400">ETB</span>
              </h3>
              <p className="text-[11px] text-slate-400 mt-2.5 font-mono tabular-nums">
                Tax: -{fmt(totalTaxHold)} • Burn: -{fmt(enteredDeduction)}
              </p>
            </div>

            <div className="premium-card p-6 border-amber-500/20 bg-gradient-to-br from-amber-500/[0.03] to-transparent">
              <div className="flex items-center justify-between text-xs text-amber-400 font-medium">
                <span>Coach Hilawe Take-Home</span>
                <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-amber-500/10 text-amber-400 border border-amber-500/20">
                  {totalNetDistributable > 0 ? ((totalCoachShare / totalNetDistributable) * 100).toFixed(1) : '68.0'}% of Net
                </span>
              </div>
              <h3 className="text-2xl sm:text-3xl font-black text-white tracking-tight mt-2 font-mono tabular-nums whitespace-nowrap">
                {fmt(totalCoachShare)} <span className="text-sm font-sans font-normal text-slate-400">ETB</span>
              </h3>
              <p className="text-[11px] text-slate-400 mt-2.5 font-mono tabular-nums">
                {fmt(liveProdCoach)} + {fmt(liveClubCoach)} + {fmt(liveMealCoach)}
              </p>
            </div>

            <div className="premium-card p-6 border-cyan-500/20 bg-gradient-to-br from-cyan-500/[0.03] to-transparent">
              <div className="flex items-center justify-between text-xs text-cyan-400 font-medium">
                <span>Dagmawi Take-Home</span>
                <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-cyan-500/10 text-cyan-400 border border-cyan-500/20">
                  {totalNetDistributable > 0 ? ((totalDagShare / totalNetDistributable) * 100).toFixed(1) : '32.0'}% of Net
                </span>
              </div>
              <h3 className="text-2xl sm:text-3xl font-black text-white tracking-tight mt-2 font-mono tabular-nums whitespace-nowrap">
                {fmt(totalDagShare)} <span className="text-sm font-sans font-normal text-slate-400">ETB</span>
              </h3>
              <p className="text-[11px] text-slate-400 mt-2.5 font-mono tabular-nums">
                {fmt(liveProdDag)} + {fmt(liveClubDag)} + {fmt(liveMealDag)}
              </p>
            </div>
          </div>

          {/* 3 Stream Breakdown Cards */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 sm:gap-6">
            {/* Stream A: Digital Products */}
            <div className="premium-card p-6 sm:p-7 flex flex-col justify-between border-emerald-500/20 bg-gradient-to-br from-emerald-500/[0.03] via-slate-900/40 to-transparent">
              <div>
                <div className="flex items-center gap-3 mb-5">
                  <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
                    <i className="fa-solid fa-dumbbell text-base"></i>
                  </div>
                  <div>
                    <h4 className="text-base font-bold text-white tracking-tight">Digital Products</h4>
                    <p className="text-[11px] text-slate-400">{prodCount} paid orders • 70% / 30% split</p>
                  </div>
                </div>

                <div className="rounded-2xl bg-black/30 border border-white/[0.06] p-4 mb-5 space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-400">Gross Sales</span>
                    <span className="text-white font-bold font-mono tabular-nums">{fmt(prodGross)} ETB</span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-amber-300">{applyTax ? `${parsedTaxPct}% Tax Hold` : 'Tax Hold'}</span>
                    <span className="text-amber-300 font-bold font-mono tabular-nums">
                      {prodTax > 0 ? `-${fmt(prodTax)}` : '0.00'} ETB
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-rose-400">Expenses (Servers &amp; Video)</span>
                    <span className="text-rose-400 font-bold font-mono tabular-nums">
                      {enteredDeduction > 0 ? `-${fmt(enteredDeduction)}` : '0.00'} ETB
                    </span>
                  </div>
                  <div className="flex items-center justify-between pt-2.5 border-t border-emerald-500/20 bg-emerald-500/[0.04] -mx-4 -mb-4 p-4 rounded-b-2xl">
                    <div>
                      <p className="text-[11px] font-bold text-emerald-300 uppercase tracking-wider">Net to Split</p>
                      <p className="text-[10px] text-emerald-400/70">After tax &amp; expenses</p>
                    </div>
                    <p className="text-lg font-black text-emerald-400 font-mono tabular-nums">{fmt(liveProdNet)} ETB</p>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs p-3 rounded-xl bg-white/[0.02] border border-white/[0.05]">
                    <span className="text-slate-300 font-medium">Coach Hilawe (70%)</span>
                    <span className="text-white font-mono font-bold tabular-nums">{fmt(liveProdCoach)} ETB</span>
                  </div>
                  <div className="flex items-center justify-between text-xs p-3 rounded-xl bg-white/[0.02] border border-white/[0.05]">
                    <span className="text-slate-300 font-medium">Dagmawi (30%)</span>
                    <span className="text-cyan-400 font-mono font-bold tabular-nums">{fmt(liveProdDag)} ETB</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Stream B: Transformation Club */}
            <div className="premium-card p-6 sm:p-7 flex flex-col justify-between border-purple-500/20 bg-gradient-to-br from-purple-500/[0.03] via-slate-900/40 to-transparent">
              <div>
                <div className="flex items-center gap-3 mb-5">
                  <div className="w-10 h-10 rounded-xl bg-purple-500/15 border border-purple-500/30 flex items-center justify-center text-purple-400 shrink-0">
                    <i className="fa-solid fa-users text-base"></i>
                  </div>
                  <div>
                    <h4 className="text-base font-bold text-white tracking-tight">Transformation Club</h4>
                    <p className="text-[11px] text-slate-400">
                      {clubCount} subscriptions • {isClubMature ? '65% / 35%' : '60% / 40%'} split
                    </p>
                  </div>
                </div>

                <div className="rounded-2xl bg-black/30 border border-white/[0.06] p-4 mb-5 space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-400">Gross Subscriptions</span>
                    <span className="text-white font-bold font-mono tabular-nums">{fmt(clubGross)} ETB</span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-amber-300">{applyTax ? `${parsedTaxPct}% Tax Hold` : 'Tax Hold'}</span>
                    <span className="text-amber-300 font-bold font-mono tabular-nums">
                      {clubTax > 0 ? `-${fmt(clubTax)}` : '0.00'} ETB
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-400">Expenses</span>
                    <span className="text-slate-400 font-mono tabular-nums">0.00 ETB</span>
                  </div>
                  <div className="flex items-center justify-between pt-2.5 border-t border-purple-500/20 bg-purple-500/[0.04] -mx-4 -mb-4 p-4 rounded-b-2xl">
                    <div>
                      <p className="text-[11px] font-bold text-purple-300 uppercase tracking-wider">Net to Split</p>
                      <p className="text-[10px] text-purple-400/70">After {applyTax ? `${parsedTaxPct}%` : '0%'} tax</p>
                    </div>
                    <p className="text-lg font-black text-purple-400 font-mono tabular-nums">{fmt(liveClubNet)} ETB</p>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs p-3 rounded-xl bg-white/[0.02] border border-white/[0.05]">
                    <span className="text-slate-300 font-medium">Coach Hilawe ({Math.round(clubCoachRate * 100)}%)</span>
                    <span className="text-white font-mono font-bold tabular-nums">{fmt(liveClubCoach)} ETB</span>
                  </div>
                  <div className="flex items-center justify-between text-xs p-3 rounded-xl bg-white/[0.02] border border-white/[0.05]">
                    <span className="text-slate-300 font-medium">Dagmawi ({Math.round((1 - clubCoachRate) * 100)}%)</span>
                    <span className="text-cyan-400 font-mono font-bold tabular-nums">{fmt(liveClubDag)} ETB</span>
                  </div>
                </div>
              </div>

              <div className="mt-5 p-3.5 rounded-2xl bg-purple-950/20 border border-purple-500/20">
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <span className="text-purple-300 font-medium">50,000 ETB Milestone</span>
                  <span className="text-white font-mono font-bold tabular-nums">{clubProgress}%</span>
                </div>
                <div className="w-full bg-white/[0.06] h-2 rounded-full overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-purple-500 to-indigo-400 transition-all duration-500"
                    style={{ width: `${Math.min(100, Math.max(3, clubProgress))}%` }}
                  ></div>
                </div>
                <div className="flex items-center justify-between text-[10px] text-slate-400 mt-2 font-mono tabular-nums">
                  <span>{fmtShort(clubCumul)} ETB total</span>
                  <span>Target: 50,000 ETB</span>
                </div>
              </div>
            </div>

            {/* Stream C: Custom Meal Plans */}
            <div className="premium-card p-6 sm:p-7 flex flex-col justify-between border-amber-500/20 bg-gradient-to-br from-amber-500/[0.03] via-slate-900/40 to-transparent">
              <div>
                <div className="flex items-center gap-3 mb-5">
                  <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
                    <i className="fa-solid fa-bowl-food text-base"></i>
                  </div>
                  <div>
                    <h4 className="text-base font-bold text-white tracking-tight">Custom Meal Plans</h4>
                    <p className="text-[11px] text-slate-400">
                      {mealCount} plans • {isMealMature ? '65% / 35%' : '60% / 40%'} split
                    </p>
                  </div>
                </div>

                <div className="rounded-2xl bg-black/30 border border-white/[0.06] p-4 mb-5 space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-400">Gross Meal Plans</span>
                    <span className="text-white font-bold font-mono tabular-nums">{fmt(mealGross)} ETB</span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-amber-300">{applyTax ? `${parsedTaxPct}% Tax Hold` : 'Tax Hold'}</span>
                    <span className="text-amber-300 font-bold font-mono tabular-nums">
                      {mealTax > 0 ? `-${fmt(mealTax)}` : '0.00'} ETB
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-400">Expenses</span>
                    <span className="text-slate-400 font-mono tabular-nums">0.00 ETB</span>
                  </div>
                  <div className="flex items-center justify-between pt-2.5 border-t border-amber-500/20 bg-amber-500/[0.04] -mx-4 -mb-4 p-4 rounded-b-2xl">
                    <div>
                      <p className="text-[11px] font-bold text-amber-300 uppercase tracking-wider">Net to Split</p>
                      <p className="text-[10px] text-amber-400/70">After {applyTax ? `${parsedTaxPct}%` : '0%'} tax</p>
                    </div>
                    <p className="text-lg font-black text-amber-400 font-mono tabular-nums">{fmt(liveMealNet)} ETB</p>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs p-3 rounded-xl bg-white/[0.02] border border-white/[0.05]">
                    <span className="text-slate-300 font-medium">Coach Hilawe ({Math.round(mealCoachRate * 100)}%)</span>
                    <span className="text-white font-mono font-bold tabular-nums">{fmt(liveMealCoach)} ETB</span>
                  </div>
                  <div className="flex items-center justify-between text-xs p-3 rounded-xl bg-white/[0.02] border border-white/[0.05]">
                    <span className="text-slate-300 font-medium">Dagmawi ({Math.round((1 - mealCoachRate) * 100)}%)</span>
                    <span className="text-cyan-400 font-mono font-bold tabular-nums">{fmt(liveMealDag)} ETB</span>
                  </div>
                </div>
              </div>

              <div className="mt-5 p-3.5 rounded-2xl bg-amber-950/20 border border-amber-500/20">
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <span className="text-amber-300 font-medium">100,000 ETB Milestone</span>
                  <span className="text-white font-mono font-bold tabular-nums">{mealProgress}%</span>
                </div>
                <div className="w-full bg-white/[0.06] h-2 rounded-full overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-amber-500 to-orange-400 transition-all duration-500"
                    style={{ width: `${Math.min(100, Math.max(3, mealProgress))}%` }}
                  ></div>
                </div>
                <div className="flex items-center justify-between text-[10px] text-slate-400 mt-2 font-mono tabular-nums">
                  <span>{fmtShort(mealCumul)} ETB total</span>
                  <span>Target: 100,000 ETB</span>
                </div>
              </div>
            </div>
          </div>

          {/* Record Payout / Expense Console & Trend Chart */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6">
            <div className="lg:col-span-5 premium-card p-6 sm:p-7 space-y-5">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-base font-bold text-white tracking-tight">Save Entry</h3>
                  <p className="text-xs text-slate-400">{sinceLabel}</p>
                </div>
                <div className="flex bg-white/[0.04] p-1 rounded-xl border border-white/[0.06]">
                  <button
                    onClick={() => setMode('payout')}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                      mode === 'payout'
                        ? 'bg-cyan-500/20 text-cyan-400 border border-cyan-500/30'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Payout
                  </button>
                  <button
                    onClick={() => setMode('expense')}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                      mode === 'expense'
                        ? 'bg-rose-500/20 text-rose-400 border border-rose-500/30'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Expense
                  </button>
                </div>
              </div>

              {mode === 'payout' ? (
                <div className="space-y-4">
                  <div className="grid grid-cols-3 gap-2">
                    <div className="bg-white/[0.02] border border-white/[0.08] rounded-xl px-2.5 py-2 text-center">
                      <p className="text-[10px] text-slate-400">Products</p>
                      <p className="text-xs text-emerald-400 font-mono font-bold">{fmtShort(prodGross)}</p>
                    </div>
                    <div className="bg-white/[0.02] border border-white/[0.08] rounded-xl px-2.5 py-2 text-center">
                      <p className="text-[10px] text-slate-400">Club</p>
                      <p className="text-xs text-purple-400 font-mono font-bold">{fmtShort(clubGross)}</p>
                    </div>
                    <div className="bg-white/[0.02] border border-white/[0.08] rounded-xl px-2.5 py-2 text-center">
                      <p className="text-[10px] text-slate-400">Meals</p>
                      <p className="text-xs text-amber-400 font-mono font-bold">{fmtShort(mealGross)}</p>
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-xs font-medium text-slate-400">Expenses to Subtract (ETB)</label>
                      <span className="text-[10px] text-slate-400">{openExpenses.length} open items</span>
                    </div>
                    <input
                      type="number"
                      value={deductionsInput}
                      onChange={(e) => setDeductionsInput(e.target.value)}
                      placeholder="0.00"
                      className="w-full bg-white/[0.03] border border-white/[0.08] rounded-xl px-4 py-2.5 text-xs text-rose-400 font-mono focus:border-rose-500/50 outline-none transition-all"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-400 mb-1.5">Note</label>
                    <textarea
                      value={memoNote}
                      onChange={(e) => setMemoNote(e.target.value)}
                      placeholder="e.g. November 2026 Payout (15% income tax held in account)"
                      className="w-full bg-white/[0.03] border border-white/[0.08] rounded-xl px-4 py-2.5 text-xs text-white focus:border-cyan-500/50 outline-none h-16 resize-none transition-all"
                    ></textarea>
                  </div>

                  <div className="p-3.5 rounded-xl bg-cyan-950/20 border border-cyan-500/20 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-amber-300">Tax Reserve ({applyTax ? `${parsedTaxPct}%` : '0%'}):</span>
                      <span className="text-amber-300 font-mono font-bold">{fmt(totalTaxHold)} ETB</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-300">Coach Take-Home:</span>
                      <span className="text-white font-mono font-bold">{fmt(totalCoachShare)} ETB</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-300">Dagmawi Take-Home:</span>
                      <span className="text-cyan-400 font-mono font-bold">{fmt(totalDagShare)} ETB</span>
                    </div>
                  </div>

                  <button
                    onClick={handleExecuteSettlement}
                    disabled={submitting || totalPendingGross <= 0}
                    className="w-full py-3 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs rounded-xl shadow-lg shadow-cyan-500/15 transition-all cursor-pointer active:scale-95 disabled:opacity-50"
                  >
                    {submitting ? 'Saving payout...' : 'Record Payout'}
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={() => setExpenseCategory('infra')}
                      className={`p-2.5 rounded-xl text-xs font-medium border text-left transition-all cursor-pointer ${
                        expenseCategory === 'infra'
                          ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300'
                          : 'bg-white/[0.02] border-white/[0.06] text-slate-400 hover:text-white'
                      }`}
                    >
                      <p className="font-bold">Servers &amp; Database</p>
                      <p className="text-[10px] text-slate-400 mt-0.5">Render, Neon, hosting</p>
                    </button>
                    <button
                      onClick={() => setExpenseCategory('video_production')}
                      className={`p-2.5 rounded-xl text-xs font-medium border text-left transition-all cursor-pointer ${
                        expenseCategory === 'video_production'
                          ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                          : 'bg-white/[0.02] border-white/[0.06] text-slate-400 hover:text-white'
                      }`}
                    >
                      <p className="font-bold">Video Production</p>
                      <p className="text-[10px] text-slate-400 mt-0.5">50% split with Coach</p>
                    </button>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-400 mb-1.5">Amount (ETB)</label>
                    <input
                      type="number"
                      value={expenseAmount}
                      onChange={(e) => setExpenseAmount(e.target.value)}
                      placeholder={expenseCategory === 'video_production' ? '32500.00' : '5561.31'}
                      className="w-full bg-white/[0.03] border border-white/[0.08] rounded-xl px-4 py-2.5 text-xs text-rose-400 font-mono focus:border-rose-500/50 outline-none transition-all"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-400 mb-1.5">Details</label>
                    <textarea
                      value={memoNote}
                      onChange={(e) => setMemoNote(e.target.value)}
                      placeholder="e.g. Server & Database, $28.23 at 197 Br rate"
                      className="w-full bg-white/[0.03] border border-white/[0.08] rounded-xl px-4 py-2.5 text-xs text-white focus:border-rose-500/50 outline-none h-16 resize-none transition-all"
                    ></textarea>
                  </div>

                  <button
                    onClick={handleExecuteSettlement}
                    disabled={submitting}
                    className="w-full py-3 bg-rose-500 hover:bg-rose-400 text-slate-950 font-bold text-xs rounded-xl shadow-lg shadow-rose-500/15 transition-all cursor-pointer active:scale-95 disabled:opacity-50"
                  >
                    {submitting ? 'Saving expense...' : 'Add Expense'}
                  </button>
                </div>
              )}
            </div>

            <div className="lg:col-span-7 premium-card p-6 sm:p-7 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h4 className="text-base font-bold text-white tracking-tight">Payout History Trend</h4>
                    <p className="text-xs text-slate-400">Net partner payouts over time</p>
                  </div>
                  <span className="px-2.5 py-1 rounded-full text-[10px] font-semibold bg-cyan-500/10 text-cyan-400 border border-cyan-500/20">
                    All-Time
                  </span>
                </div>

                <div className="h-48 sm:h-52 w-full relative">
                  <canvas ref={chartCanvasRef} id="profitTrendChart"></canvas>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3 pt-4 mt-4 border-t border-white/[0.06] text-center font-mono">
                <div>
                  <p className="text-[10px] text-slate-400 font-sans">All-Time Sales</p>
                  <p className="text-sm font-bold text-white mt-0.5">{fmtShort(pendingData.lifetime_gross)} Br</p>
                </div>
                <div>
                  <p className="text-[10px] text-slate-400 font-sans">All-Time Expenses</p>
                  <p className="text-sm font-bold text-rose-400 mt-0.5">-{fmtShort(pendingData.lifetime_burn)} Br</p>
                </div>
                <div>
                  <p className="text-[10px] text-slate-400 font-sans">Tax Sitting in Account</p>
                  <p className="text-sm font-bold text-amber-400 mt-0.5">{fmtShort(sittingInAccount)} Br</p>
                </div>
              </div>
            </div>
          </div>

          {/* Payout & Expense History Table */}
          <div className="premium-card overflow-hidden">
            <div className="p-5 sm:p-6 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-white tracking-tight">Payout &amp; Expense History</h3>
                <p className="text-xs text-slate-400">Past payouts, expenses, and tax payments</p>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <div className="flex bg-white/[0.04] p-1 rounded-xl border border-white/[0.06]">
                  {[
                    { id: 'all', label: 'All' },
                    { id: 'payout', label: 'Payouts' },
                    { id: 'expense', label: 'Expenses' },
                    { id: 'tax', label: 'Tax' },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      onClick={() => setHistoryFilter(tab.id)}
                      className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                        historyFilter === tab.id
                          ? 'bg-cyan-500/20 text-cyan-400 border border-cyan-500/30'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
                <span className="text-xs font-mono text-slate-400 bg-white/[0.04] px-2.5 py-1 rounded-lg border border-white/[0.06]">
                  {filteredHistory.length} Records
                </span>
              </div>
            </div>

            {historyError && (
              <div className="px-5 py-3 bg-rose-500/10 border-b border-rose-500/20 flex items-center justify-between gap-3 text-xs">
                <span className="text-rose-300">Could not refresh history ({historyError}).</span>
                <button
                  onClick={fetchLedger}
                  className="px-3 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 font-semibold border border-rose-500/30 cursor-pointer"
                >
                  Retry
                </button>
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <thead className="border-b border-white/[0.06] bg-white/[0.01] text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                  <tr>
                    <th className="py-3.5 px-4">Date &amp; Note</th>
                    <th className="py-3.5 px-4">ID</th>
                    <th className="py-3.5 px-4">Type</th>
                    <th className="py-3.5 px-4">Products</th>
                    <th className="py-3.5 px-4">Club</th>
                    <th className="py-3.5 px-4">Meals</th>
                    <th className="py-3.5 px-4">Tax Held</th>
                    <th className="py-3.5 px-4">Expenses</th>
                    <th className="py-3.5 px-4">Coach</th>
                    <th className="py-3.5 px-4">Dagmawi</th>
                    <th className="py-3.5 px-4 text-right">PDF</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.04] text-xs font-mono">
                  {filteredHistory.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="py-10 px-5 text-center text-slate-400 font-sans">
                        {loading ? 'Loading records...' : 'No matching records.'}
                      </td>
                    </tr>
                  ) : (
                    filteredHistory.map((log) => {
                      const isExpense = log.entry_type === 'expense_only';
                      const isTaxPay = log.entry_type === 'tax_payment';
                      const isLatestPayout = log.entry_type === 'payout' && log.id === latestPayoutId;
                      const prodVal = parseFloat(log.products_gross || (isExpense || isTaxPay ? 0 : log.gross_revenue || 0));
                      const clubVal = parseFloat(log.club_gross || 0);
                      const mealVal = parseFloat(log.meal_plan_gross || log.meal_gross || 0);
                      const taxVal = parseFloat(log.tax_withheld || 0);
                      const taxPaidVal = parseFloat(log.tax_paid || 0);
                      const burnVal = Math.abs(parseFloat(log.operational_deductions || 0));
                      const coach = parseFloat(log.coach_share || 0);
                      const dag = parseFloat(log.dagmawi_share || 0);

                      return (
                        <tr
                          key={log.id}
                          className={`hover:bg-white/[0.02] transition-colors ${isLatestPayout ? 'bg-cyan-500/[0.03]' : ''}`}
                        >
                          <td className="py-3.5 px-4 text-slate-300 whitespace-nowrap">
                            <div>{new Date(log.payout_date).toLocaleDateString()}</div>
                            {log.expense_note && (
                              <div className="text-[10px] text-slate-500 font-sans max-w-[200px] truncate mt-0.5" title={log.expense_note}>
                                {log.expense_note}
                              </div>
                            )}
                          </td>
                          <td className="py-3.5 px-4 text-cyan-400 font-bold whitespace-nowrap">#{log.id}</td>
                          <td className="py-3.5 px-4 font-sans whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border ${
                                  isTaxPay
                                    ? 'bg-amber-500/15 text-amber-300 border-amber-500/25'
                                    : isExpense
                                    ? 'bg-rose-500/15 text-rose-400 border-rose-500/20'
                                    : 'bg-emerald-500/15 text-emerald-400 border-emerald-500/20'
                                }`}
                              >
                                {isTaxPay ? 'Tax Paid' : isExpense ? 'Expense' : 'Payout'}
                              </span>
                              {isLatestPayout && (
                                <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                                  Latest
                                </span>
                              )}
                              {isExpense && (
                                <span
                                  className={`px-2 py-0.5 rounded-md text-[10px] font-medium ${
                                    log.settled_by_payout_id
                                      ? 'bg-white/[0.05] text-slate-300 border border-white/[0.08]'
                                      : 'bg-amber-500/15 text-amber-300 border border-amber-500/25'
                                  }`}
                                >
                                  {log.settled_by_payout_id ? `Settled #${log.settled_by_payout_id}` : 'Pending'}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 text-white font-bold whitespace-nowrap">
                            {isExpense || isTaxPay ? '—' : `${fmtShort(prodVal)} Br`}
                          </td>
                          <td className="py-3.5 px-4 text-purple-400 font-bold whitespace-nowrap">
                            {isExpense || isTaxPay ? '—' : clubVal > 0 ? `${fmtShort(clubVal)} Br` : '—'}
                          </td>
                          <td className="py-3.5 px-4 text-amber-400 font-bold whitespace-nowrap">
                            {isExpense || isTaxPay ? '—' : mealVal > 0 ? `${fmtShort(mealVal)} Br` : '—'}
                          </td>
                          <td className="py-3.5 px-4 text-amber-300 whitespace-nowrap">
                            {isTaxPay ? `Paid ${fmtShort(taxPaidVal)} Br` : taxVal > 0 ? `${fmtShort(taxVal)} Br` : '0 Br'}
                          </td>
                          <td className="py-3.5 px-4 text-rose-400 whitespace-nowrap">
                            {burnVal > 0 ? `-${fmtShort(burnVal)} Br` : '0 Br'}
                          </td>
                          <td className="py-3.5 px-4 text-amber-400 font-bold whitespace-nowrap">
                            {isExpense || isTaxPay ? '—' : `${fmtShort(coach)} Br`}
                          </td>
                          <td className="py-3.5 px-4 text-slate-300 font-bold whitespace-nowrap">
                            {isExpense || isTaxPay ? '—' : `${fmtShort(dag)} Br`}
                          </td>
                          <td className="py-3.5 px-4 text-right font-sans whitespace-nowrap">
                            <button
                              onClick={() => generatePayoutPDF(log)}
                              className="px-2.5 py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-slate-300 hover:text-white transition-all text-xs cursor-pointer inline-flex items-center gap-1.5"
                            >
                              <i className="fa-solid fa-file-pdf text-rose-400"></i>
                              <span>PDF</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* SUB-TAB 2: TAX RESERVE (AUTO-CALCULATOR & VAULT)                      */}
      {/* ===================================================================== */}
      {activeTab === 'tax' && (
        <div className="space-y-6">
          {/* Top 3 Vault KPI Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-5">
            <div className="premium-card p-6 border-amber-500/25 bg-gradient-to-br from-amber-500/[0.06] via-slate-900/50 to-transparent">
              <div className="flex items-center justify-between text-xs text-amber-300 font-semibold">
                <span>Cash Sitting in Account</span>
                <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-amber-500/15 text-amber-300 border border-amber-500/25">
                  Tax Vault
                </span>
              </div>
              <h3 className="text-3xl font-black text-white tracking-tight mt-2 font-mono tabular-nums">
                {fmt(sittingInAccount)} <span className="text-sm font-sans font-normal text-slate-400">ETB</span>
              </h3>
              <p className="text-[11px] text-slate-400 mt-2.5 font-mono tabular-nums">
                Held from past payouts: {fmt(recordedTaxHeld)} • Paid: {fmt(recordedTaxPaid)}
              </p>
            </div>

            <div className="premium-card p-6 border-cyan-500/25 bg-gradient-to-br from-cyan-500/[0.05] to-transparent">
              <div className="flex items-center justify-between text-xs text-cyan-300 font-semibold">
                <span>This Period Tax Hold ({applyTax ? `${parsedTaxPct}%` : '0%'})</span>
                <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-cyan-500/15 text-cyan-300 border border-cyan-500/25">
                  Auto-Calculated
                </span>
              </div>
              <h3 className="text-3xl font-black text-cyan-300 tracking-tight mt-2 font-mono tabular-nums">
                +{fmt(totalTaxHold)} <span className="text-sm font-sans font-normal text-slate-400">ETB</span>
              </h3>
              <p className="text-[11px] text-slate-400 mt-2.5 font-mono tabular-nums">
                Coach: {fmt(totalCoachTax)} • Dagmawi: {fmt(totalDagTax)}
              </p>
            </div>

            <div className="premium-card p-6 border-emerald-500/20 bg-gradient-to-br from-emerald-500/[0.04] to-transparent">
              <div className="flex items-center justify-between text-xs text-emerald-300 font-semibold">
                <span>Vault After This Payout</span>
                <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-emerald-500/15 text-emerald-300 border border-emerald-500/25">
                  Total Reserved
                </span>
              </div>
              <h3 className="text-3xl font-black text-white tracking-tight mt-2 font-mono tabular-nums">
                {fmt(projectedVaultBalance)} <span className="text-sm font-sans font-normal text-slate-400">ETB</span>
              </h3>
              <p className="text-[11px] text-slate-400 mt-2.5 font-mono tabular-nums">
                Coach Total: {fmt(recordedCoachTax + totalCoachTax)} • Dagmawi: {fmt(recordedDagTax + totalDagTax)}
              </p>
            </div>
          </div>

          {/* Live Stream-by-Stream Tax & Payout Auto-Calculator */}
          <div className="premium-card overflow-hidden">
            <div className="p-5 sm:p-6 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-white tracking-tight">
                  Live {parsedTaxPct}% Per-Stream Tax Calculator
                </h3>
                <p className="text-xs text-slate-400">
                  Tax comes off each stream before splitting • Matches your downloaded PDF to the cent
                </p>
              </div>
              <button
                onClick={handleDownloadPendingStatement}
                className="px-3.5 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs flex items-center gap-2 transition-all cursor-pointer active:scale-95"
              >
                <i className="fa-solid fa-file-pdf"></i>
                <span>Generate Latest PDF</span>
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <thead className="border-b border-white/[0.06] bg-white/[0.01] text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                  <tr>
                    <th className="py-3.5 px-5">Revenue Stream</th>
                    <th className="py-3.5 px-5 text-right">Orders</th>
                    <th className="py-3.5 px-5 text-right">Gross (ETB)</th>
                    <th className="py-3.5 px-5 text-right">{parsedTaxPct}% Tax Hold</th>
                    <th className="py-3.5 px-5 text-right">After Tax</th>
                    <th className="py-3.5 px-5 text-right">Expenses</th>
                    <th className="py-3.5 px-5 text-right">Net to Split</th>
                    <th className="py-3.5 px-5 text-right">Coach Take-Home</th>
                    <th className="py-3.5 px-5 text-right">Dagmawi Take-Home</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.04] text-xs font-mono tabular-nums">
                  <tr className="hover:bg-white/[0.02]">
                    <td className="py-4 px-5 font-sans font-semibold text-white">Digital Products (70/30)</td>
                    <td className="py-4 px-5 text-right text-slate-300">{prodCount}</td>
                    <td className="py-4 px-5 text-right text-white">{fmt(prodGross)}</td>
                    <td className="py-4 px-5 text-right text-amber-300 font-bold">-{fmt(prodTax)}</td>
                    <td className="py-4 px-5 text-right text-slate-200">{fmt(prodAfterTax)}</td>
                    <td className="py-4 px-5 text-right text-rose-400">-{fmt(enteredDeduction)}</td>
                    <td className="py-4 px-5 text-right text-emerald-400 font-bold">{fmt(liveProdNet)}</td>
                    <td className="py-4 px-5 text-right text-white">{fmt(liveProdCoach)}</td>
                    <td className="py-4 px-5 text-right text-cyan-400">{fmt(liveProdDag)}</td>
                  </tr>
                  <tr className="hover:bg-white/[0.02]">
                    <td className="py-4 px-5 font-sans font-semibold text-white">
                      Transformation Club ({isClubMature ? '65/35' : '60/40'})
                    </td>
                    <td className="py-4 px-5 text-right text-slate-300">{clubCount}</td>
                    <td className="py-4 px-5 text-right text-white">{fmt(clubGross)}</td>
                    <td className="py-4 px-5 text-right text-amber-300 font-bold">-{fmt(clubTax)}</td>
                    <td className="py-4 px-5 text-right text-slate-200">{fmt(clubAfterTax)}</td>
                    <td className="py-4 px-5 text-right text-slate-500">0.00</td>
                    <td className="py-4 px-5 text-right text-purple-400 font-bold">{fmt(liveClubNet)}</td>
                    <td className="py-4 px-5 text-right text-white">{fmt(liveClubCoach)}</td>
                    <td className="py-4 px-5 text-right text-cyan-400">{fmt(liveClubDag)}</td>
                  </tr>
                  <tr className="hover:bg-white/[0.02]">
                    <td className="py-4 px-5 font-sans font-semibold text-white">
                      Custom Meal Plans ({isMealMature ? '65/35' : '60/40'})
                    </td>
                    <td className="py-4 px-5 text-right text-slate-300">{mealCount}</td>
                    <td className="py-4 px-5 text-right text-white">{fmt(mealGross)}</td>
                    <td className="py-4 px-5 text-right text-amber-300 font-bold">-{fmt(mealTax)}</td>
                    <td className="py-4 px-5 text-right text-slate-200">{fmt(mealAfterTax)}</td>
                    <td className="py-4 px-5 text-right text-slate-500">0.00</td>
                    <td className="py-4 px-5 text-right text-amber-400 font-bold">{fmt(liveMealNet)}</td>
                    <td className="py-4 px-5 text-right text-white">{fmt(liveMealCoach)}</td>
                    <td className="py-4 px-5 text-right text-cyan-400">{fmt(liveMealDag)}</td>
                  </tr>
                  <tr className="bg-white/[0.04] font-bold border-t border-white/[0.12]">
                    <td className="py-4 px-5 font-sans text-white">Total</td>
                    <td className="py-4 px-5 text-right text-white">{prodCount + clubCount + mealCount}</td>
                    <td className="py-4 px-5 text-right text-white">{fmt(totalPendingGross)}</td>
                    <td className="py-4 px-5 text-right text-amber-300">-{fmt(totalTaxHold)}</td>
                    <td className="py-4 px-5 text-right text-white">{fmt(totalAfterTax)}</td>
                    <td className="py-4 px-5 text-right text-rose-400">-{fmt(enteredDeduction)}</td>
                    <td className="py-4 px-5 text-right text-emerald-400">{fmt(totalNetDistributable)}</td>
                    <td className="py-4 px-5 text-right text-white">{fmt(totalCoachShare)} ETB</td>
                    <td className="py-4 px-5 text-right text-cyan-300">{fmt(totalDagShare)} ETB</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* Record Actual Tax Payment + Tax Vault Timeline */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6">
            <div className="lg:col-span-5 premium-card p-6 sm:p-7 space-y-4">
              <div>
                <h3 className="text-base font-bold text-white tracking-tight">Mark Tax Paid to Tax Office</h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Log cash only when you actually pay the tax office. Holding tax happens automatically on payouts.
                </p>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-medium text-slate-400">Amount Paid (ETB)</label>
                  {sittingInAccount > 0 && (
                    <button
                      type="button"
                      onClick={() => setTaxPayAmount(String(sittingInAccount))}
                      className="text-[11px] text-amber-300 hover:underline cursor-pointer"
                    >
                      Use sitting balance ({fmtShort(sittingInAccount)} ETB)
                    </button>
                  )}
                </div>
                <input
                  type="number"
                  value={taxPayAmount}
                  onChange={(e) => setTaxPayAmount(e.target.value)}
                  placeholder="13657.80"
                  className="w-full bg-white/[0.03] border border-white/[0.08] rounded-xl px-4 py-2.5 text-xs text-amber-300 font-mono focus:border-amber-500/50 outline-none transition-all"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-400 mb-1.5">Receipt / Quarter Note</label>
                <textarea
                  value={taxPayNote}
                  onChange={(e) => setTaxPayNote(e.target.value)}
                  placeholder="e.g. Q4 Digital Income Tax paid (Receipt #...)"
                  className="w-full bg-white/[0.03] border border-white/[0.08] rounded-xl px-4 py-2.5 text-xs text-white focus:border-amber-500/50 outline-none h-20 resize-none transition-all"
                ></textarea>
              </div>

              <button
                onClick={handleRecordTaxPayment}
                disabled={submitting}
                className="w-full py-3 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs rounded-xl shadow-lg shadow-amber-500/15 transition-all cursor-pointer active:scale-95 disabled:opacity-50"
              >
                {submitting ? 'Saving...' : 'Save Tax Payment'}
              </button>
            </div>

            <div className="lg:col-span-7 premium-card overflow-hidden">
              <div className="p-5 sm:p-6 border-b border-white/[0.06] flex items-center justify-between">
                <div>
                  <h3 className="text-base font-bold text-white tracking-tight">Tax Reserve Activity</h3>
                  <p className="text-xs text-slate-400">Money held on payouts vs. money paid out</p>
                </div>
                <span className="text-xs font-mono text-slate-400 bg-white/[0.04] px-2.5 py-1 rounded-lg border border-white/[0.06]">
                  {taxActivityRows.length} Entries
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead className="border-b border-white/[0.06] bg-white/[0.01] text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                    <tr>
                      <th className="py-3.5 px-5">Date</th>
                      <th className="py-3.5 px-5">Type</th>
                      <th className="py-3.5 px-5">Details</th>
                      <th className="py-3.5 px-5 text-right">Amount</th>
                      <th className="py-3.5 px-5 text-right">PDF</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.04] text-xs font-mono">
                    {taxActivityRows.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-10 px-5 text-center text-slate-400 font-sans">
                          No tax holds saved yet — recording November’s payout will lock in +{fmt(totalTaxHold)} ETB here.
                        </td>
                      </tr>
                    ) : (
                      taxActivityRows.map((row) => {
                        const isPaidOut = row.entry_type === 'tax_payment';
                        const amt = isPaidOut ? Number(row.tax_paid || 0) : Number(row.tax_withheld || 0);
                        return (
                          <tr key={row.id} className="hover:bg-white/[0.02]">
                            <td className="py-3.5 px-5 text-slate-300 whitespace-nowrap">
                              {new Date(row.payout_date).toLocaleDateString()}
                            </td>
                            <td className="py-3.5 px-5 font-sans whitespace-nowrap">
                              <span
                                className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border ${
                                  isPaidOut
                                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/25'
                                    : 'bg-amber-500/15 text-amber-300 border-amber-500/25'
                                }`}
                              >
                                {isPaidOut ? 'Paid to Gov' : 'Held in Account'}
                              </span>
                            </td>
                            <td className="py-3.5 px-5 font-sans text-slate-400 max-w-[240px] truncate" title={row.expense_note || ''}>
                              {row.expense_note || (isPaidOut ? 'Tax office payment' : `Payout #${row.id}`)}
                            </td>
                            <td
                              className={`py-3.5 px-5 text-right font-bold whitespace-nowrap ${
                                isPaidOut ? 'text-emerald-400' : 'text-amber-300'
                              }`}
                            >
                              {isPaidOut ? `-${fmt(amt)} Br` : `+${fmt(amt)} Br`}
                            </td>
                            <td className="py-3.5 px-5 text-right font-sans">
                              <button
                                onClick={() => generatePayoutPDF(row)}
                                className="px-2.5 py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-slate-300 hover:text-white text-xs cursor-pointer"
                              >
                                PDF
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
