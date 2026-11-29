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
  const [expenseCategory, setExpenseCategory] = useState('infra');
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
  const taxChartCanvasRef = useRef(null);
  const taxChartInstanceRef = useRef(null);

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
      } else if (pendingRes.status === 'rejected') {
        toast(`Could not load live balances: ${pendingRes.reason?.message || 'server unreachable'}`, 'error');
      }

      if (historyRes.status === 'fulfilled' && Array.isArray(historyRes.value)) {
        setHistory(historyRes.value);
        setHistoryError(null);
      } else {
        const histErrMsg =
          historyRes.status === 'rejected' ? historyRes.reason?.message : 'Unable to load history';
        setHistoryError(histErrMsg || 'Unable to load history');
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

  // Per-stream calculations (15% tax deducted per stream before splitting)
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

  // Partner splits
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

  // Partner shares of the tax hold
  const prodCoachTax = Math.round(prodTax * 0.7 * 100) / 100;
  const prodDagTax = Math.round((prodTax - prodCoachTax) * 100) / 100;
  const clubCoachTax = Math.round(clubTax * clubCoachRate * 100) / 100;
  const clubDagTax = Math.round((clubTax - clubCoachTax) * 100) / 100;
  const mealCoachTax = Math.round(mealTax * mealCoachRate * 100) / 100;
  const mealDagTax = Math.round((mealTax - mealCoachTax) * 100) / 100;
  const totalCoachTax = Math.round((prodCoachTax + clubCoachTax + mealCoachTax) * 100) / 100;
  const totalDagTax = Math.round((totalTaxHold - totalCoachTax) * 100) / 100;

  // Vault totals
  const vault = pendingData.tax_reserve?.vault || {};
  const recordedTaxHeld = Number(vault.total_tax_held || 0);
  const recordedTaxPaid = Number(vault.total_tax_paid || 0);
  const sittingInAccount = Number(vault.sitting_in_account || 0);
  const projectedVaultBalance = Math.round((sittingInAccount + totalTaxHold) * 100) / 100;
  const recordedCoachTax = Number(vault.coach_tax_held || 0);
  const recordedDagTax = Number(vault.dagmawi_tax_held || 0);

  const openExpenses = history.filter((item) => item.entry_type === 'expense_only' && !item.settled_by_payout_id);

  // Payout trend line chart (Settlements tab)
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
            callbacks: { label: (c) => ` ${Number(c.raw).toLocaleString()} ETB` },
          },
        },
        scales: {
          x: { grid: { display: false }, ticks: { color: '#64748b', font: { size: 10 } } },
          y: {
            grid: { color: 'rgba(255,255,255,0.04)' },
            ticks: { color: '#64748b', font: { size: 10 }, callback: (v) => `${(v / 1000).toFixed(0)}k` },
          },
        },
      },
    });

    return () => {
      if (chartInstanceRef.current) chartInstanceRef.current.destroy();
    };
  }, [pendingData, activeTab, totalNetDistributable]);

  // Tax breakdown doughnut chart (Tax tab visual illustration)
  useEffect(() => {
    if (activeTab !== 'tax' || !taxChartCanvasRef.current) return;
    if (taxChartInstanceRef.current) taxChartInstanceRef.current.destroy();

    const ctx = taxChartCanvasRef.current.getContext('2d');
    taxChartInstanceRef.current = new Chart(ctx, {
      type: 'doughnut',
      data: {
        labels: ['Coach Take-Home', 'Dagmawi Take-Home', 'Expenses', `${parsedTaxPct}% Tax Reserve`],
        datasets: [
          {
            data: [totalCoachShare, totalDagShare, enteredDeduction, totalTaxHold],
            backgroundColor: ['#34d399', '#22d3ee', '#fb7185', '#fbbf24'],
            borderWidth: 0,
            hoverOffset: 6,
            borderRadius: 6,
            spacing: 3,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '72%',
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: 'rgba(9, 10, 15, 0.95)',
            borderColor: 'rgba(255, 255, 255, 0.1)',
            borderWidth: 1,
            callbacks: { label: (c) => ` ${fmt(c.raw)} ETB` },
          },
        },
      },
    });

    return () => {
      if (taxChartInstanceRef.current) taxChartInstanceRef.current.destroy();
    };
  }, [activeTab, totalCoachShare, totalDagShare, enteredDeduction, totalTaxHold, parsedTaxPct]);

  const handleExecuteSettlement = async () => {
    setSubmitting(true);
    try {
      if (mode === 'payout') {
        await api.confirmPayout({
          entry_type: 'payout',
          products_amount: prodGross,
          club_amount: clubGross,
          meal_amount: mealGross,
          deductions: enteredDeduction,
          tax_rate: taxRate,
          note:
            memoNote ||
            `Partner Payout (${applyTax ? `${parsedTaxPct}% tax held` : '0% tax'}${
              carryoverSkipped > 0 ? ', excl. 4k hold' : ''
            })`,
        });
        toast('Payout saved!', 'success');
        setMemoNote('');
        setDeductionsInput('0');
        fetchLedger();
      } else {
        const amount = parseFloat(expenseAmount) || 0;
        if (amount <= 0) {
          toast('Enter an amount above 0', 'error');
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

  const handleRecordTaxPayment = async () => {
    const amount = parseFloat(taxPayAmount) || 0;
    if (amount <= 0) {
      toast('Enter the tax amount paid', 'error');
      return;
    }
    setSubmitting(true);
    try {
      await api.confirmPayout({
        entry_type: 'tax_payment',
        amount,
        note: taxPayNote || 'Income tax payment to tax office',
      });
      toast(`Saved ${fmt(amount)} ETB tax payment!`, 'success');
      setTaxPayAmount('');
      setTaxPayNote('');
      fetchLedger();
    } catch (err) {
      toast(err.message || 'Error saving tax payment', 'error');
    } finally {
      setSubmitting(false);
    }
  };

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
      })}`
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

  // Percentage shares for the Tax tab visual bar
  const pctCoach = totalPendingGross > 0 ? (totalCoachShare / totalPendingGross) * 100 : 0;
  const pctDag = totalPendingGross > 0 ? (totalDagShare / totalPendingGross) * 100 : 0;
  const pctBurn = totalPendingGross > 0 ? (enteredDeduction / totalPendingGross) * 100 : 0;
  const pctTax = totalPendingGross > 0 ? (totalTaxHold / totalPendingGross) * 100 : 0;

  return (
    <div className="space-y-6 animate-fade-in pb-12">
      {/* Clean Top Bar with Sub-Tabs */}
      <div className="premium-card p-5 sm:p-6 border-white/[0.08] flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-400 font-mono">
            <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
            <span>{sinceLabel}</span>
            {carryoverSkipped > 0 && (
              <span className="px-2 py-0.5 rounded-md bg-white/[0.05] text-slate-300 text-[10px]">
                Excl. 4k Oct hold
              </span>
            )}
          </div>
          <h2 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight mt-1.5">
            {activeTab === 'settlements' ? 'Payout Summary' : 'Income Tax & Reserve'}
          </h2>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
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
                  ? 'bg-white/[0.12] text-white shadow-sm'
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
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <i className="fa-solid fa-landmark text-amber-400 text-[11px]"></i>
              <span>Tax</span>
              <span className="px-1.5 py-0.5 rounded-md text-[10px] font-mono bg-amber-500/15 text-amber-300 tabular-nums">
                {fmtShort(projectedVaultBalance)} Br
              </span>
            </button>
          </div>

          <button
            onClick={handleDownloadPendingStatement}
            className="px-4 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.1] text-xs font-semibold text-white flex items-center gap-2 transition-all cursor-pointer active:scale-95"
          >
            <i className="fa-solid fa-file-pdf text-rose-400"></i>
            <span>PDF</span>
          </button>

          <button
            onClick={fetchLedger}
            disabled={loading}
            aria-label="Refresh financials"
            className="p-2.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.1] text-xs text-slate-300 hover:text-white transition-all cursor-pointer"
          >
            <i className={`fa-solid fa-rotate-right ${loading ? 'animate-spin text-cyan-400' : ''}`}></i>
          </button>
        </div>
      </div>

      {/* ===================================================================== */}
      {/* SUB-TAB 1: SETTLEMENTS (CLEAN & CLUTTER-FREE)                         */}
      {/* ===================================================================== */}
      {activeTab === 'settlements' && (
        <div className="space-y-6">
          {/* 4 Simple Top Numbers */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="premium-card p-5 border-white/[0.08]">
              <p className="text-xs text-slate-400 font-medium">Total Sales</p>
              <h3 className="text-2xl font-black text-white mt-1.5 font-mono tabular-nums">
                {fmt(totalPendingGross)} <span className="text-xs font-sans font-normal text-slate-400">ETB</span>
              </h3>
              <p className="text-[11px] text-slate-500 mt-2">{prodCount + clubCount + mealCount} orders</p>
            </div>

            <div className="premium-card p-5 border-rose-500/20">
              <p className="text-xs text-rose-400 font-medium">Expenses</p>
              <h3 className="text-2xl font-black text-rose-400 mt-1.5 font-mono tabular-nums">
                -{fmt(enteredDeduction)} <span className="text-xs font-sans font-normal text-slate-400">ETB</span>
              </h3>
              <p className="text-[11px] text-slate-500 mt-2">{openExpenses.length} open items</p>
            </div>

            <button
              type="button"
              onClick={() => setActiveTab('tax')}
              className="premium-card p-5 border-amber-500/20 text-left hover:border-amber-500/40 transition-all cursor-pointer group"
            >
              <div className="flex items-center justify-between">
                <p className="text-xs text-amber-300 font-medium">
                  {applyTax ? `${parsedTaxPct}% Tax Hold` : 'Tax Hold Off'}
                </p>
                <span className="text-[10px] text-slate-400 group-hover:text-amber-300">Open Tax →</span>
              </div>
              <h3 className="text-2xl font-black text-amber-300 mt-1.5 font-mono tabular-nums">
                -{fmt(totalTaxHold)} <span className="text-xs font-sans font-normal text-slate-400">ETB</span>
              </h3>
              <p className="text-[11px] text-slate-500 mt-2">Sits in bank account</p>
            </button>

            <div className="premium-card p-5 border-emerald-500/25 bg-gradient-to-br from-emerald-500/[0.04] to-transparent">
              <p className="text-xs text-emerald-300 font-medium">Final Take-Home</p>
              <h3 className="text-2xl font-black text-white mt-1.5 font-mono tabular-nums">
                {fmt(totalNetDistributable)} <span className="text-xs font-sans font-normal text-slate-400">ETB</span>
              </h3>
              <p className="text-[11px] text-slate-400 mt-2 font-mono tabular-nums">
                Coach {fmtShort(totalCoachShare)} • Dag {fmtShort(totalDagShare)}
              </p>
            </div>
          </div>

          {/* 3 Clean Stream Cards */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* Digital Products */}
            <div className="premium-card p-6 border-emerald-500/20 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-400 flex items-center justify-center">
                      <i className="fa-solid fa-dumbbell text-sm"></i>
                    </div>
                    <div>
                      <h4 className="text-sm font-bold text-white">Digital Products</h4>
                      <p className="text-[11px] text-slate-400">{prodCount} orders • 70/30</p>
                    </div>
                  </div>
                  <span className="text-sm font-bold text-white font-mono tabular-nums">{fmtShort(prodGross)} Br</span>
                </div>

                <div className="space-y-2 text-xs font-mono tabular-nums bg-black/25 rounded-2xl p-3.5 border border-white/[0.05]">
                  <div className="flex justify-between">
                    <span className="text-slate-400 font-sans">After {applyTax ? `${parsedTaxPct}%` : '0%'} tax &amp; burn</span>
                    <span className="text-emerald-400 font-bold">{fmt(liveProdNet)} Br</span>
                  </div>
                  <div className="flex justify-between pt-2 border-t border-white/[0.05]">
                    <span className="text-slate-300 font-sans">Coach (70%)</span>
                    <span className="text-white font-bold">{fmt(liveProdCoach)} Br</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-300 font-sans">Dagmawi (30%)</span>
                    <span className="text-cyan-400 font-bold">{fmt(liveProdDag)} Br</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Transformation Club */}
            <div className="premium-card p-6 border-purple-500/20 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-purple-500/15 text-purple-400 flex items-center justify-center">
                      <i className="fa-solid fa-users text-sm"></i>
                    </div>
                    <div>
                      <h4 className="text-sm font-bold text-white">Transformation Club</h4>
                      <p className="text-[11px] text-slate-400">{clubCount} orders • {isClubMature ? '65/35' : '60/40'}</p>
                    </div>
                  </div>
                  <span className="text-sm font-bold text-white font-mono tabular-nums">{fmtShort(clubGross)} Br</span>
                </div>

                <div className="space-y-2 text-xs font-mono tabular-nums bg-black/25 rounded-2xl p-3.5 border border-white/[0.05]">
                  <div className="flex justify-between">
                    <span className="text-slate-400 font-sans">After {applyTax ? `${parsedTaxPct}%` : '0%'} tax</span>
                    <span className="text-purple-400 font-bold">{fmt(liveClubNet)} Br</span>
                  </div>
                  <div className="flex justify-between pt-2 border-t border-white/[0.05]">
                    <span className="text-slate-300 font-sans">Coach ({Math.round(clubCoachRate * 100)}%)</span>
                    <span className="text-white font-bold">{fmt(liveClubCoach)} Br</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-300 font-sans">Dagmawi ({Math.round((1 - clubCoachRate) * 100)}%)</span>
                    <span className="text-cyan-400 font-bold">{fmt(liveClubDag)} Br</span>
                  </div>
                </div>
              </div>

              <div>
                <div className="flex justify-between text-[10px] text-slate-400 mb-1 font-mono">
                  <span>{fmtShort(clubCumul)} / 50k milestone</span>
                  <span>{clubProgress}%</span>
                </div>
                <div className="w-full bg-white/[0.06] h-1.5 rounded-full overflow-hidden">
                  <div className="h-full bg-purple-400 rounded-full" style={{ width: `${Math.min(100, Math.max(3, clubProgress))}%` }}></div>
                </div>
              </div>
            </div>

            {/* Custom Meal Plans */}
            <div className="premium-card p-6 border-amber-500/20 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-400 flex items-center justify-center">
                      <i className="fa-solid fa-bowl-food text-sm"></i>
                    </div>
                    <div>
                      <h4 className="text-sm font-bold text-white">Custom Meal Plans</h4>
                      <p className="text-[11px] text-slate-400">{mealCount} orders • {isMealMature ? '65/35' : '60/40'}</p>
                    </div>
                  </div>
                  <span className="text-sm font-bold text-white font-mono tabular-nums">{fmtShort(mealGross)} Br</span>
                </div>

                <div className="space-y-2 text-xs font-mono tabular-nums bg-black/25 rounded-2xl p-3.5 border border-white/[0.05]">
                  <div className="flex justify-between">
                    <span className="text-slate-400 font-sans">After {applyTax ? `${parsedTaxPct}%` : '0%'} tax</span>
                    <span className="text-amber-400 font-bold">{fmt(liveMealNet)} Br</span>
                  </div>
                  <div className="flex justify-between pt-2 border-t border-white/[0.05]">
                    <span className="text-slate-300 font-sans">Coach ({Math.round(mealCoachRate * 100)}%)</span>
                    <span className="text-white font-bold">{fmt(liveMealCoach)} Br</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-300 font-sans">Dagmawi ({Math.round((1 - mealCoachRate) * 100)}%)</span>
                    <span className="text-cyan-400 font-bold">{fmt(liveMealDag)} Br</span>
                  </div>
                </div>
              </div>

              <div>
                <div className="flex justify-between text-[10px] text-slate-400 mb-1 font-mono">
                  <span>{fmtShort(mealCumul)} / 100k milestone</span>
                  <span>{mealProgress}%</span>
                </div>
                <div className="w-full bg-white/[0.06] h-1.5 rounded-full overflow-hidden">
                  <div className="h-full bg-amber-400 rounded-full" style={{ width: `${Math.min(100, Math.max(3, mealProgress))}%` }}></div>
                </div>
              </div>
            </div>
          </div>

          {/* Save Entry + Payout Trend */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-5 premium-card p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-white">Save Entry</h3>
                <div className="flex bg-white/[0.04] p-1 rounded-xl border border-white/[0.06]">
                  <button
                    onClick={() => setMode('payout')}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                      mode === 'payout' ? 'bg-cyan-500/20 text-cyan-400 border border-cyan-500/30' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Payout
                  </button>
                  <button
                    onClick={() => setMode('expense')}
                    className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                      mode === 'expense' ? 'bg-rose-500/20 text-rose-400 border border-rose-500/30' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Expense
                  </button>
                </div>
              </div>

              {mode === 'payout' ? (
                <div className="space-y-3.5">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Expenses (ETB)</label>
                    <input
                      type="number"
                      value={deductionsInput}
                      onChange={(e) => setDeductionsInput(e.target.value)}
                      className="w-full bg-white/[0.03] border border-white/[0.08] rounded-xl px-3.5 py-2 text-xs text-rose-400 font-mono outline-none focus:border-rose-500/50"
                    />
                  </div>

                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Note</label>
                    <input
                      type="text"
                      value={memoNote}
                      onChange={(e) => setMemoNote(e.target.value)}
                      placeholder="e.g. November 2026 Payout"
                      className="w-full bg-white/[0.03] border border-white/[0.08] rounded-xl px-3.5 py-2 text-xs text-white outline-none focus:border-cyan-500/50"
                    />
                  </div>

                  <div className="p-3.5 rounded-xl bg-black/30 border border-white/[0.06] space-y-1.5 text-xs font-mono tabular-nums">
                    <div className="flex justify-between">
                      <span className="text-slate-400 font-sans">Coach Take-Home</span>
                      <span className="text-white font-bold">{fmt(totalCoachShare)} ETB</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400 font-sans">Dagmawi Take-Home</span>
                      <span className="text-cyan-400 font-bold">{fmt(totalDagShare)} ETB</span>
                    </div>
                  </div>

                  <button
                    onClick={handleExecuteSettlement}
                    disabled={submitting || totalPendingGross <= 0}
                    className="w-full py-3 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs rounded-xl transition-all cursor-pointer active:scale-95 disabled:opacity-50"
                  >
                    {submitting ? 'Saving...' : 'Record Payout'}
                  </button>
                </div>
              ) : (
                <div className="space-y-3.5">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={() => setExpenseCategory('infra')}
                      className={`p-2.5 rounded-xl text-xs font-semibold border cursor-pointer ${
                        expenseCategory === 'infra'
                          ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300'
                          : 'bg-white/[0.02] border-white/[0.06] text-slate-400'
                      }`}
                    >
                      Servers &amp; DB
                    </button>
                    <button
                      onClick={() => setExpenseCategory('video_production')}
                      className={`p-2.5 rounded-xl text-xs font-semibold border cursor-pointer ${
                        expenseCategory === 'video_production'
                          ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                          : 'bg-white/[0.02] border-white/[0.06] text-slate-400'
                      }`}
                    >
                      Videos (50/50)
                    </button>
                  </div>

                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Amount (ETB)</label>
                    <input
                      type="number"
                      value={expenseAmount}
                      onChange={(e) => setExpenseAmount(e.target.value)}
                      placeholder="5561.31"
                      className="w-full bg-white/[0.03] border border-white/[0.08] rounded-xl px-3.5 py-2 text-xs text-rose-400 font-mono outline-none focus:border-rose-500/50"
                    />
                  </div>

                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Details</label>
                    <input
                      type="text"
                      value={memoNote}
                      onChange={(e) => setMemoNote(e.target.value)}
                      placeholder="e.g. Server & DB, $28.23 at 197 Br"
                      className="w-full bg-white/[0.03] border border-white/[0.08] rounded-xl px-3.5 py-2 text-xs text-white outline-none focus:border-rose-500/50"
                    />
                  </div>

                  <button
                    onClick={handleExecuteSettlement}
                    disabled={submitting}
                    className="w-full py-3 bg-rose-500 hover:bg-rose-400 text-slate-950 font-bold text-xs rounded-xl transition-all cursor-pointer active:scale-95 disabled:opacity-50"
                  >
                    {submitting ? 'Saving...' : 'Add Expense'}
                  </button>
                </div>
              )}
            </div>

            <div className="lg:col-span-7 premium-card p-6 flex flex-col justify-between">
              <div>
                <h4 className="text-base font-bold text-white mb-4">Payout Trend</h4>
                <div className="h-48 w-full relative">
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
                  <p className="text-[10px] text-slate-400 font-sans">Tax in Account</p>
                  <p className="text-sm font-bold text-amber-400 mt-0.5">{fmtShort(sittingInAccount)} Br</p>
                </div>
              </div>
            </div>
          </div>

          {/* Payout & Expense History Table */}
          <div className="premium-card overflow-hidden">
            <div className="p-5 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-base font-bold text-white">History</h3>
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
                        historyFilter === tab.id ? 'bg-cyan-500/20 text-cyan-400' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
                <span className="text-xs font-mono text-slate-400 px-2">{filteredHistory.length}</span>
              </div>
            </div>

            {historyError && (
              <div className="px-5 py-3 bg-rose-500/10 border-b border-rose-500/20 flex items-center justify-between text-xs">
                <span className="text-rose-300">Could not refresh history ({historyError}).</span>
                <button onClick={fetchLedger} className="px-3 py-1 rounded-lg bg-rose-500/20 text-rose-200 font-semibold cursor-pointer">
                  Retry
                </button>
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <thead className="border-b border-white/[0.06] bg-white/[0.01] text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                  <tr>
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4">ID</th>
                    <th className="py-3 px-4">Type</th>
                    <th className="py-3 px-4">Products</th>
                    <th className="py-3 px-4">Club</th>
                    <th className="py-3 px-4">Meals</th>
                    <th className="py-3 px-4">Tax</th>
                    <th className="py-3 px-4">Expenses</th>
                    <th className="py-3 px-4">Coach</th>
                    <th className="py-3 px-4">Dagmawi</th>
                    <th className="py-3 px-4 text-right">PDF</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.04] text-xs font-mono">
                  {filteredHistory.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="py-10 text-center text-slate-400 font-sans">
                        {loading ? 'Loading...' : 'No records found.'}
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
                        <tr key={log.id} className={`hover:bg-white/[0.02] ${isLatestPayout ? 'bg-cyan-500/[0.03]' : ''}`}>
                          <td className="py-3.5 px-4 text-slate-300 whitespace-nowrap">
                            <div>{new Date(log.payout_date).toLocaleDateString()}</div>
                            {log.expense_note && (
                              <div className="text-[10px] text-slate-500 font-sans max-w-[180px] truncate" title={log.expense_note}>
                                {log.expense_note}
                              </div>
                            )}
                          </td>
                          <td className="py-3.5 px-4 text-cyan-400 font-bold">#{log.id}</td>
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
                                <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-cyan-500/15 text-cyan-300">
                                  Latest
                                </span>
                              )}
                              {isExpense && (
                                <span className="text-[10px] text-slate-500">
                                  {log.settled_by_payout_id ? `#${log.settled_by_payout_id}` : 'Open'}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 text-white font-bold whitespace-nowrap">
                            {isExpense || isTaxPay ? '—' : `${fmtShort(prodVal)} Br`}
                          </td>
                          <td className="py-3.5 px-4 text-purple-400 whitespace-nowrap">
                            {isExpense || isTaxPay ? '—' : clubVal > 0 ? `${fmtShort(clubVal)} Br` : '—'}
                          </td>
                          <td className="py-3.5 px-4 text-amber-400 whitespace-nowrap">
                            {isExpense || isTaxPay ? '—' : mealVal > 0 ? `${fmtShort(mealVal)} Br` : '—'}
                          </td>
                          <td className="py-3.5 px-4 text-amber-300 whitespace-nowrap">
                            {isTaxPay ? `-${fmtShort(taxPaidVal)} Br` : taxVal > 0 ? `${fmtShort(taxVal)} Br` : '0 Br'}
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
                          <td className="py-3.5 px-4 text-right font-sans">
                            <button
                              onClick={() => generatePayoutPDF(log)}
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
      )}

      {/* ===================================================================== */}
      {/* SUB-TAB 2: TAX (VISUAL BREAKDOWN, CALCULATOR, EXPLAINER & VAULT)       */}
      {/* ===================================================================== */}
      {activeTab === 'tax' && (
        <div className="space-y-6">
          {/* 1. Visual Money Flow Illustration + Doughnut Breakdown */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-7 premium-card p-6 flex flex-col justify-between gap-5">
              <div>
                <h3 className="text-base font-bold text-white">How Your Money Splits This Month</h3>
                <p className="text-xs text-slate-400 mt-1">
                  15% is held from each stream before splitting — it stays in your account until you pay the tax office.
                </p>
              </div>

              {/* Step-by-Step Visual Flow */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3.5 rounded-2xl bg-white/[0.03] border border-white/[0.07]">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">1. Sales In</p>
                  <p className="text-lg font-black text-white font-mono mt-1 tabular-nums">{fmt(totalPendingGross)} Br</p>
                  <p className="text-[11px] text-slate-500 mt-0.5">All 3 streams combined</p>
                </div>

                <div className="p-3.5 rounded-2xl bg-amber-500/[0.08] border border-amber-500/25">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-amber-300">2. Hold {parsedTaxPct}% Tax</p>
                  <p className="text-lg font-black text-amber-300 font-mono mt-1 tabular-nums">-{fmt(totalTaxHold)} Br</p>
                  <p className="text-[11px] text-amber-200/70 mt-0.5">Sits in bank (not VAT)</p>
                </div>

                <div className="p-3.5 rounded-2xl bg-emerald-500/[0.08] border border-emerald-500/25">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-300">3. Minus Burn &amp; Split</p>
                  <p className="text-lg font-black text-emerald-400 font-mono mt-1 tabular-nums">{fmt(totalNetDistributable)} Br</p>
                  <p className="text-[11px] text-emerald-200/70 mt-0.5">Paid to Coach &amp; Dagmawi</p>
                </div>
              </div>

              {/* Stacked Proportional Bar */}
              <div>
                <div className="h-4 w-full rounded-full overflow-hidden flex bg-white/[0.05]">
                  <div style={{ width: `${pctCoach}%` }} className="bg-emerald-400 transition-all duration-500" title="Coach Take-Home"></div>
                  <div style={{ width: `${pctDag}%` }} className="bg-cyan-400 transition-all duration-500" title="Dagmawi Take-Home"></div>
                  <div style={{ width: `${pctBurn}%` }} className="bg-rose-400 transition-all duration-500" title="Expenses"></div>
                  <div style={{ width: `${pctTax}%` }} className="bg-amber-400 transition-all duration-500" title="Tax Held"></div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-3 text-[11px]">
                  <div className="flex items-center gap-1.5 text-slate-300">
                    <span className="w-2.5 h-2.5 rounded-sm bg-emerald-400"></span>
                    <span>Coach {pctCoach.toFixed(0)}%</span>
                  </div>
                  <div className="flex items-center gap-1.5 text-slate-300">
                    <span className="w-2.5 h-2.5 rounded-sm bg-cyan-400"></span>
                    <span>Dagmawi {pctDag.toFixed(0)}%</span>
                  </div>
                  <div className="flex items-center gap-1.5 text-slate-300">
                    <span className="w-2.5 h-2.5 rounded-sm bg-rose-400"></span>
                    <span>Burn {pctBurn.toFixed(0)}%</span>
                  </div>
                  <div className="flex items-center gap-1.5 text-amber-300 font-semibold">
                    <span className="w-2.5 h-2.5 rounded-sm bg-amber-400"></span>
                    <span>Tax {pctTax.toFixed(0)}%</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Doughnut Visual + Plain-English Rules */}
            <div className="lg:col-span-5 premium-card p-6 flex flex-col justify-between gap-4">
              <div className="flex items-center justify-between gap-4">
                <div className="w-32 h-32 relative shrink-0">
                  <canvas ref={taxChartCanvasRef} id="taxDoughnutChart"></canvas>
                  <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                    <span className="text-[10px] text-slate-400">Tax Hold</span>
                    <span className="text-sm font-black text-amber-300 font-mono">{parsedTaxPct}%</span>
                  </div>
                </div>

                <div className="space-y-2 text-xs text-slate-300">
                  <p className="font-bold text-white">Why 15% (Not VAT)?</p>
                  <p className="text-[11px] text-slate-400">
                    <strong className="text-emerald-400">0% VAT:</strong> VAT only starts past 2,000,000 ETB/year.
                  </p>
                  <p className="text-[11px] text-slate-400">
                    <strong className="text-amber-300">15% Creator Tax:</strong> Regulation 597/2026 applies 15% on online sales above 50,000 ETB/year.
                  </p>
                  <p className="text-[11px] text-slate-400">
                    <strong className="text-cyan-300">Safe Cushion:</strong> Cash sits in our bank until filing.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 pt-3 border-t border-white/[0.06] text-center font-mono">
                <div>
                  <p className="text-[10px] text-slate-400 font-sans">In Bank Now</p>
                  <p className="text-sm font-bold text-white">{fmtShort(sittingInAccount)} Br</p>
                </div>
                <div>
                  <p className="text-[10px] text-slate-400 font-sans">This Month</p>
                  <p className="text-sm font-bold text-amber-300">+{fmtShort(totalTaxHold)} Br</p>
                </div>
                <div>
                  <p className="text-[10px] text-slate-400 font-sans">Paid Out</p>
                  <p className="text-sm font-bold text-emerald-400">{fmtShort(recordedTaxPaid)} Br</p>
                </div>
              </div>
            </div>
          </div>

          {/* 2. Interactive Tax Calculator Table (All Controls Live Here) */}
          <div className="premium-card overflow-hidden">
            <div className="p-5 sm:p-6 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-white">Tax Calculator (Per Stream)</h3>
                <p className="text-xs text-slate-400">
                  Coach holds {fmt(totalCoachTax)} Br • Dagmawi holds {fmt(totalDagTax)} Br
                </p>
              </div>

              <div className="flex items-center gap-2.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => setApplyTax((v) => !v)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer ${
                    applyTax
                      ? 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                      : 'bg-white/[0.03] border-white/[0.08] text-slate-400'
                  }`}
                >
                  {applyTax ? 'Tax On' : 'Tax Off'}
                </button>

                <div className="flex items-center gap-1.5 bg-black/40 border border-white/[0.1] rounded-xl px-2.5 py-1 text-xs">
                  <input
                    type="number"
                    min="0"
                    max="50"
                    step="0.5"
                    value={taxRatePct}
                    disabled={!applyTax}
                    onChange={(e) => setTaxRatePct(e.target.value)}
                    className="w-12 bg-transparent font-mono text-amber-300 text-center outline-none disabled:opacity-40"
                  />
                  <span className="text-slate-400">%</span>
                </div>

                {carryoverAmt > 0 && (
                  <button
                    type="button"
                    onClick={() => setExcludeCarryover((v) => !v)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer ${
                      excludeCarryover
                        ? 'bg-cyan-500/15 border-cyan-500/35 text-cyan-300'
                        : 'bg-white/[0.03] border-white/[0.08] text-slate-400'
                    }`}
                  >
                    {excludeCarryover ? '4k Hold: Excluded' : '4k Hold: Included'}
                  </button>
                )}

                <button
                  onClick={handleDownloadPendingStatement}
                  className="px-3.5 py-1.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs cursor-pointer"
                >
                  Download PDF
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <thead className="border-b border-white/[0.06] bg-white/[0.01] text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                  <tr>
                    <th className="py-3.5 px-5">Stream</th>
                    <th className="py-3.5 px-5 text-right">Gross (ETB)</th>
                    <th className="py-3.5 px-5 text-right">{parsedTaxPct}% Tax Held</th>
                    <th className="py-3.5 px-5 text-right">After Tax</th>
                    <th className="py-3.5 px-5 text-right">Coach Tax Share</th>
                    <th className="py-3.5 px-5 text-right">Dagmawi Tax Share</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.04] text-xs font-mono tabular-nums">
                  <tr className="hover:bg-white/[0.02]">
                    <td className="py-3.5 px-5 font-sans font-semibold text-white">Digital Products (70/30)</td>
                    <td className="py-3.5 px-5 text-right text-white">{fmt(prodGross)}</td>
                    <td className="py-3.5 px-5 text-right text-amber-300 font-bold">-{fmt(prodTax)}</td>
                    <td className="py-3.5 px-5 text-right text-slate-200">{fmt(prodAfterTax)}</td>
                    <td className="py-3.5 px-5 text-right text-slate-300">{fmt(prodCoachTax)}</td>
                    <td className="py-3.5 px-5 text-right text-cyan-400">{fmt(prodDagTax)}</td>
                  </tr>
                  <tr className="hover:bg-white/[0.02]">
                    <td className="py-3.5 px-5 font-sans font-semibold text-white">Transformation Club ({isClubMature ? '65/35' : '60/40'})</td>
                    <td className="py-3.5 px-5 text-right text-white">{fmt(clubGross)}</td>
                    <td className="py-3.5 px-5 text-right text-amber-300 font-bold">-{fmt(clubTax)}</td>
                    <td className="py-3.5 px-5 text-right text-slate-200">{fmt(clubAfterTax)}</td>
                    <td className="py-3.5 px-5 text-right text-slate-300">{fmt(clubCoachTax)}</td>
                    <td className="py-3.5 px-5 text-right text-cyan-400">{fmt(clubDagTax)}</td>
                  </tr>
                  <tr className="hover:bg-white/[0.02]">
                    <td className="py-3.5 px-5 font-sans font-semibold text-white">Custom Meal Plans ({isMealMature ? '65/35' : '60/40'})</td>
                    <td className="py-3.5 px-5 text-right text-white">{fmt(mealGross)}</td>
                    <td className="py-3.5 px-5 text-right text-amber-300 font-bold">-{fmt(mealTax)}</td>
                    <td className="py-3.5 px-5 text-right text-slate-200">{fmt(mealAfterTax)}</td>
                    <td className="py-3.5 px-5 text-right text-slate-300">{fmt(mealCoachTax)}</td>
                    <td className="py-3.5 px-5 text-right text-cyan-400">{fmt(mealDagTax)}</td>
                  </tr>
                  <tr className="bg-white/[0.04] font-bold border-t border-white/[0.12]">
                    <td className="py-3.5 px-5 font-sans text-white">Total</td>
                    <td className="py-3.5 px-5 text-right text-white">{fmt(totalPendingGross)}</td>
                    <td className="py-3.5 px-5 text-right text-amber-300">-{fmt(totalTaxHold)}</td>
                    <td className="py-3.5 px-5 text-right text-white">{fmt(totalAfterTax)}</td>
                    <td className="py-3.5 px-5 text-right text-white">{fmt(totalCoachTax)} Br</td>
                    <td className="py-3.5 px-5 text-right text-cyan-300">{fmt(totalDagTax)} Br</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* 3. Mark Tax Paid + Tax Vault Log */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-5 premium-card p-6 space-y-4">
              <div>
                <h3 className="text-base font-bold text-white">Mark Tax Paid</h3>
                <p className="text-xs text-slate-400 mt-0.5">Only log here when you actually pay the tax office.</p>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs text-slate-400">Amount Paid (ETB)</label>
                  {sittingInAccount > 0 && (
                    <button
                      type="button"
                      onClick={() => setTaxPayAmount(String(sittingInAccount))}
                      className="text-[11px] text-amber-300 hover:underline cursor-pointer"
                    >
                      Fill ({fmtShort(sittingInAccount)} Br)
                    </button>
                  )}
                </div>
                <input
                  type="number"
                  value={taxPayAmount}
                  onChange={(e) => setTaxPayAmount(e.target.value)}
                  placeholder="13657.80"
                  className="w-full bg-white/[0.03] border border-white/[0.08] rounded-xl px-3.5 py-2 text-xs text-amber-300 font-mono outline-none focus:border-amber-500/50"
                />
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">Receipt Note</label>
                <input
                  type="text"
                  value={taxPayNote}
                  onChange={(e) => setTaxPayNote(e.target.value)}
                  placeholder="e.g. Q4 Income Tax paid (Receipt #...)"
                  className="w-full bg-white/[0.03] border border-white/[0.08] rounded-xl px-3.5 py-2 text-xs text-white outline-none focus:border-amber-500/50"
                />
              </div>

              <button
                onClick={handleRecordTaxPayment}
                disabled={submitting}
                className="w-full py-3 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs rounded-xl transition-all cursor-pointer active:scale-95 disabled:opacity-50"
              >
                {submitting ? 'Saving...' : 'Save Tax Payment'}
              </button>
            </div>

            <div className="lg:col-span-7 premium-card overflow-hidden">
              <div className="p-5 border-b border-white/[0.06] flex items-center justify-between">
                <h3 className="text-base font-bold text-white">Tax Vault Log</h3>
                <span className="text-xs font-mono text-slate-400">{taxActivityRows.length} entries</span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead className="border-b border-white/[0.06] bg-white/[0.01] text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                    <tr>
                      <th className="py-3 px-5">Date</th>
                      <th className="py-3 px-5">Type</th>
                      <th className="py-3 px-5">Details</th>
                      <th className="py-3 px-5 text-right">Amount</th>
                      <th className="py-3 px-5 text-right">PDF</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.04] text-xs font-mono">
                    {taxActivityRows.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-10 px-5 text-center text-slate-400 font-sans">
                          No tax holds saved yet — recording November’s payout adds +{fmt(totalTaxHold)} ETB here.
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
                            <td className="py-3.5 px-5 font-sans">
                              <span
                                className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border ${
                                  isPaidOut
                                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/25'
                                    : 'bg-amber-500/15 text-amber-300 border-amber-500/25'
                                }`}
                              >
                                {isPaidOut ? 'Paid' : 'Held'}
                              </span>
                            </td>
                            <td className="py-3.5 px-5 font-sans text-slate-400 max-w-[220px] truncate" title={row.expense_note || ''}>
                              {row.expense_note || (isPaidOut ? 'Tax payment' : `Payout #${row.id}`)}
                            </td>
                            <td className={`py-3.5 px-5 text-right font-bold whitespace-nowrap ${isPaidOut ? 'text-emerald-400' : 'text-amber-300'}`}>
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
