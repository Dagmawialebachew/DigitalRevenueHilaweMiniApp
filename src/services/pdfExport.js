import { jsPDF } from 'jspdf';
import 'jspdf-autotable';

/**
 * Generates clean, minimalist 1-page PDF statements matching the live payout breakdown.
 */
export async function generatePayoutPDF(log) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const entryType = log.entry_type || 'payout';
  const isExpense = entryType === 'expense_only';
  const isTaxPayment = entryType === 'tax_payment';

  const fmtMoney = (val) =>
    Number(val || 0).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });

  const payoutDate = log.payout_date
    ? new Date(log.payout_date).toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    : new Date().toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      });

  const periodLabel = log.period_label || payoutDate;

  // Minimalist crisp header (matches Chrome layout)
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  const titleText = isTaxPayment
    ? 'Income Tax Payment Receipt'
    : isExpense
    ? 'Expense Record'
    : 'Payout & Tax Calculation';
  doc.text(titleText, 15, 18);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  doc.text('Coach Hilawe Semma & Dagmawi Tewodros', 15, 24);

  doc.setFontSize(8.5);
  doc.text(`Date: ${periodLabel}`, 195, 18, { align: 'right' });
  doc.text('Currency: ETB', 195, 23, { align: 'right' });

  doc.setDrawColor(17, 24, 39);
  doc.setLineWidth(0.7);
  doc.line(15, 28, 195, 28);

  if (isTaxPayment) {
    const taxPaid = parseFloat(log.tax_paid || log.amount || 0);
    doc.autoTable({
      startY: 36,
      head: [['ITEM', 'DETAILS']],
      body: [
        ['Record Type', 'Tax Office Payment'],
        ['Date', payoutDate],
        ['Amount Paid', `${fmtMoney(taxPaid)} ETB`],
        ['Reference / Note', log.expense_note || 'Income tax payment'],
      ],
      theme: 'plain',
      headStyles: { fillColor: [248, 250, 252], textColor: [51, 65, 85], fontStyle: 'bold', fontSize: 8.5 },
      bodyStyles: { fontSize: 9.5, textColor: [17, 24, 39], lineColor: [226, 232, 240], lineWidth: 0.2 },
      columnStyles: { 0: { fontStyle: 'bold', cellWidth: 55 }, 1: { cellWidth: 125 } },
      margin: { left: 15, right: 15 },
    });
    const dateStr = log.payout_date ? log.payout_date.split('T')[0] : 'Latest';
    doc.save(`Tax_Payment_${dateStr}_${log.id || 'receipt'}.pdf`);
    return;
  }

  if (isExpense) {
    const deductions = Math.abs(parseFloat(log.operational_deductions || 0));
    const category = Number(log.production_deductions || 0) > 0 ? 'Video Production' : 'Server & Database Hosting';
    doc.autoTable({
      startY: 36,
      head: [['ITEM', 'DETAILS']],
      body: [
        ['Record Type', 'Operating Expense'],
        ['Date', payoutDate],
        ['Category', category],
        ['Amount', `-${fmtMoney(deductions)} ETB`],
        ['Note', log.expense_note || 'Operating expense'],
      ],
      theme: 'plain',
      headStyles: { fillColor: [248, 250, 252], textColor: [51, 65, 85], fontStyle: 'bold', fontSize: 8.5 },
      bodyStyles: { fontSize: 9.5, textColor: [17, 24, 39], lineColor: [226, 232, 240], lineWidth: 0.2 },
      columnStyles: { 0: { fontStyle: 'bold', cellWidth: 55 }, 1: { cellWidth: 125 } },
      margin: { left: 15, right: 15 },
    });
    const dateStr = log.payout_date ? log.payout_date.split('T')[0] : 'Latest';
    doc.save(`Expense_${dateStr}_${log.id || 'record'}.pdf`);
    return;
  }

  // Payout breakdown (supports both live 15% per-stream payouts and historical 0% rows)
  const prodGross = parseFloat(log.products_gross || 0);
  const clubGross = parseFloat(log.club_gross || 0);
  const mealGross = parseFloat(log.meal_plan_gross || log.meal_gross || 0);
  const grossTotal = parseFloat(log.gross_revenue || prodGross + clubGross + mealGross);
  const effectiveProdGross = prodGross || (grossTotal > 0 && !clubGross && !mealGross ? grossTotal : 0);

  const deductions = Math.abs(parseFloat(log.operational_deductions || 0));
  const taxRate = parseFloat(log.tax_rate || 0);
  const taxPctLabel = taxRate > 0 ? `${Math.round(taxRate * 100)}%` : '0%';

  const prodTax =
    log.products_tax_withheld !== undefined
      ? parseFloat(log.products_tax_withheld || 0)
      : Math.round(effectiveProdGross * taxRate * 100) / 100;
  const clubTax =
    log.club_tax_withheld !== undefined
      ? parseFloat(log.club_tax_withheld || 0)
      : Math.round(clubGross * taxRate * 100) / 100;
  const mealTax =
    log.meal_tax_withheld !== undefined
      ? parseFloat(log.meal_tax_withheld || 0)
      : Math.round(mealGross * taxRate * 100) / 100;
  const totalTax =
    log.tax_withheld !== undefined && parseFloat(log.tax_withheld || 0) > 0
      ? parseFloat(log.tax_withheld)
      : Math.round((prodTax + clubTax + mealTax) * 100) / 100;

  const prodAfterTax = Math.max(0, effectiveProdGross - prodTax);
  const clubAfterTax = Math.max(0, clubGross - clubTax);
  const mealAfterTax = Math.max(0, mealGross - mealTax);
  const totalAfterTax = prodAfterTax + clubAfterTax + mealAfterTax;

  const prodNet = Math.max(0, prodAfterTax - deductions);
  const clubNet = clubAfterTax;
  const mealNet = mealAfterTax;

  const isClubMature = log.club_stage === 'mature_65_35';
  const isMealMature = log.meal_plan_stage === 'mature_35_65' || log.meal_stage === 'mature_35_65';
  const clubCoachRate = isClubMature ? 0.65 : 0.60;
  const mealCoachRate = isMealMature ? 0.65 : 0.60;

  const prodCoach = Math.round(prodNet * 0.70 * 100) / 100;
  const prodDag = Math.round((prodNet - prodCoach) * 100) / 100;
  const clubCoach = Math.round(clubNet * clubCoachRate * 100) / 100;
  const clubDag = Math.round((clubNet - clubCoach) * 100) / 100;
  const mealCoach = Math.round(mealNet * mealCoachRate * 100) / 100;
  const mealDag = Math.round((mealNet - mealCoach) * 100) / 100;

  // Prefer stored partner shares when rendering archived DB rows so historical overrides stay exact
  const finalCoach = log.coach_share !== undefined ? parseFloat(log.coach_share) : Math.round((prodCoach + clubCoach + mealCoach) * 100) / 100;
  const finalDag = log.dagmawi_share !== undefined ? parseFloat(log.dagmawi_share) : Math.round((prodDag + clubDag + mealDag) * 100) / 100;
  const finalNetPool = Math.round((finalCoach + finalDag) * 100) / 100;

  // Section 1: Stream-by-Stream Revenue, Tax & Expenses
  let y = 36;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  doc.text(`1. STREAM-BY-STREAM REVENUE, ${taxPctLabel} TAX & EXPENSES`, 15, y);

  doc.autoTable({
    startY: y + 3,
    head: [['REVENUE STREAM', 'GROSS (ETB)', `${taxPctLabel} TAX HOLD`, 'AFTER TAX', 'EXPENSES', 'NET TO SPLIT']],
    body: [
      ['Digital Products (70/30)', fmtMoney(effectiveProdGross), prodTax > 0 ? `-${fmtMoney(prodTax)}` : '0.00', fmtMoney(prodAfterTax), deductions > 0 ? `-${fmtMoney(deductions)}` : '0.00', fmtMoney(prodNet)],
      [`Transformation Club (${isClubMature ? '65/35' : '60/40'})`, fmtMoney(clubGross), clubTax > 0 ? `-${fmtMoney(clubTax)}` : '0.00', fmtMoney(clubAfterTax), '0.00', fmtMoney(clubNet)],
      [`Custom Meal Plans (${isMealMature ? '65/35' : '60/40'})`, fmtMoney(mealGross), mealTax > 0 ? `-${fmtMoney(mealTax)}` : '0.00', fmtMoney(mealAfterTax), '0.00', fmtMoney(mealNet)],
      ['Total', fmtMoney(grossTotal), totalTax > 0 ? `-${fmtMoney(totalTax)}` : '0.00', fmtMoney(totalAfterTax), deductions > 0 ? `-${fmtMoney(deductions)}` : '0.00', fmtMoney(finalNetPool)],
    ],
    theme: 'plain',
    headStyles: { fillColor: [248, 250, 252], textColor: [51, 65, 85], fontStyle: 'bold', fontSize: 7.5 },
    bodyStyles: { fontSize: 8.5, textColor: [17, 24, 39], lineColor: [226, 232, 240], lineWidth: 0.2 },
    columnStyles: {
      0: { cellWidth: 48 },
      1: { halign: 'right', cellWidth: 26 },
      2: { halign: 'right', cellWidth: 26, textColor: [185, 28, 28] },
      3: { halign: 'right', cellWidth: 26 },
      4: { halign: 'right', cellWidth: 26, textColor: [185, 28, 28] },
      5: { halign: 'right', cellWidth: 28, fontStyle: 'bold' },
    },
    didParseCell(data) {
      if (data.section === 'body' && data.row.index === 3) {
        data.cell.styles.fillColor = [241, 245, 249];
        data.cell.styles.fontStyle = 'bold';
      }
    },
    margin: { left: 15, right: 15 },
  });

  y = doc.lastAutoTable.finalY + 4;
  if (log.carryover_excluded > 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(`* Excludes the unsettled ${fmtMoney(log.carryover_excluded)} ETB October bank-gap hold.`, 15, y);
    y += 6;
  } else {
    y += 4;
  }

  // Section 2: Deductible Expenses Breakdown
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  doc.text('2. DEDUCTIBLE EXPENSES BREAKDOWN', 15, y);

  const expenseRows =
    Array.isArray(log.expense_items) && log.expense_items.length > 0
      ? log.expense_items.map((item) => [
          item.id ? `#${item.id}` : '—',
          item.title || 'Operating Expense',
          item.detail || '',
          `-${fmtMoney(item.amount)}`,
        ])
      : [
          ['—', 'Operating Expenses (Servers, Database & Production)', log.expense_note || '', deductions > 0 ? `-${fmtMoney(deductions)}` : '0.00'],
        ];
  expenseRows.push(['', 'Total Expenses', '', deductions > 0 ? `-${fmtMoney(deductions)}` : '0.00']);

  doc.autoTable({
    startY: y + 3,
    head: [['REF', 'EXPENSE ITEM', 'DETAILS', 'AMOUNT (ETB)']],
    body: expenseRows,
    theme: 'plain',
    headStyles: { fillColor: [248, 250, 252], textColor: [51, 65, 85], fontStyle: 'bold', fontSize: 7.5 },
    bodyStyles: { fontSize: 8.5, textColor: [17, 24, 39], lineColor: [226, 232, 240], lineWidth: 0.2 },
    columnStyles: {
      0: { cellWidth: 16 },
      1: { cellWidth: 58 },
      2: { cellWidth: 74, textColor: [71, 85, 105] },
      3: { halign: 'right', cellWidth: 32, textColor: [185, 28, 28] },
    },
    didParseCell(data) {
      if (data.section === 'body' && data.row.index === expenseRows.length - 1) {
        data.cell.styles.fillColor = [248, 250, 252];
        data.cell.styles.fontStyle = 'bold';
      }
    },
    margin: { left: 15, right: 15 },
  });

  y = doc.lastAutoTable.finalY + 8;

  // Section 3: Exact Partner Split by Stream
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  doc.text(`3. EXACT PARTNER SPLIT BY STREAM (AFTER ${taxPctLabel} TAX & EXPENSES)`, 15, y);

  const coachPct = finalNetPool > 0 ? ((finalCoach / finalNetPool) * 100).toFixed(2) : '67.95';
  const dagPct = finalNetPool > 0 ? ((finalDag / finalNetPool) * 100).toFixed(2) : '32.05';

  doc.autoTable({
    startY: y + 3,
    head: [['STREAM', 'NET POOL', 'SPLIT', 'COACH HILAWE (ETB)', 'DAGMAWI (ETB)']],
    body: [
      ['Digital Products', fmtMoney(prodNet), '70% / 30%', fmtMoney(prodCoach), fmtMoney(prodDag)],
      ['Transformation Club', fmtMoney(clubNet), isClubMature ? '65% / 35%' : '60% / 40%', fmtMoney(clubCoach), fmtMoney(clubDag)],
      ['Custom Meal Plans', fmtMoney(mealNet), isMealMature ? '65% / 35%' : '60% / 40%', fmtMoney(mealCoach), fmtMoney(mealDag)],
      ['Final Take-Home Payout', fmtMoney(finalNetPool), `${coachPct}% / ${dagPct}%`, `${fmtMoney(finalCoach)} ETB`, `${fmtMoney(finalDag)} ETB`],
    ],
    theme: 'plain',
    headStyles: { fillColor: [248, 250, 252], textColor: [51, 65, 85], fontStyle: 'bold', fontSize: 7.5 },
    bodyStyles: { fontSize: 8.5, textColor: [17, 24, 39], lineColor: [226, 232, 240], lineWidth: 0.2 },
    columnStyles: {
      0: { cellWidth: 48 },
      1: { halign: 'right', cellWidth: 30 },
      2: { halign: 'right', cellWidth: 30 },
      3: { halign: 'right', cellWidth: 36 },
      4: { halign: 'right', cellWidth: 36 },
    },
    didParseCell(data) {
      if (data.section === 'body' && data.row.index === 3) {
        data.cell.styles.fillColor = [241, 245, 249];
        data.cell.styles.fontStyle = 'bold';
      }
    },
    margin: { left: 15, right: 15 },
  });

  y = doc.lastAutoTable.finalY + 8;

  // Section 4: Final Settlement Summary Boxes
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  doc.text('4. FINAL SETTLEMENT SUMMARY', 15, y);

  const boxY = y + 3;
  const boxW = 57;
  const boxH = 22;
  const boxes = [
    {
      label: 'COACH HILAWE TAKE-HOME',
      amount: `${fmtMoney(finalCoach)} ETB`,
      detail: `${fmtMoney(prodCoach)} + ${fmtMoney(clubCoach)} + ${fmtMoney(mealCoach)}`,
      highlight: true,
      red: false,
    },
    {
      label: 'DAGMAWI TAKE-HOME',
      amount: `${fmtMoney(finalDag)} ETB`,
      detail: `${fmtMoney(prodDag)} + ${fmtMoney(clubDag)} + ${fmtMoney(mealDag)}`,
      highlight: true,
      red: false,
    },
    {
      label: `${taxPctLabel} INCOME TAX RESERVE`,
      amount: `${fmtMoney(totalTax)} ETB`,
      detail: `${fmtMoney(prodTax)} + ${fmtMoney(clubTax)} + ${fmtMoney(mealTax)}`,
      highlight: false,
      red: true,
    },
  ];

  boxes.forEach((b, idx) => {
    const bx = 15 + idx * (boxW + 4.5);
    doc.setFillColor(b.highlight ? 241 : 248, 245, b.highlight ? 249 : 250);
    doc.setDrawColor(b.highlight ? 15 : 203, b.highlight ? 23 : 213, b.highlight ? 42 : 225);
    doc.setLineWidth(b.highlight ? 0.5 : 0.3);
    doc.roundedRect(bx, boxY, boxW, boxH, 1.5, 1.5, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(71, 85, 105);
    doc.text(b.label, bx + 3.5, boxY + 5.5);

    doc.setFontSize(11.5);
    if (b.red) doc.setTextColor(185, 28, 28);
    else doc.setTextColor(15, 23, 42);
    doc.text(b.amount, bx + 3.5, boxY + 13);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(b.detail, bx + 3.5, boxY + 18.5);
  });

  if (log.expense_note) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(`Note: ${log.expense_note}`, 15, boxY + boxH + 7, { maxWidth: 180 });
  }

  const dateStr = log.payout_date ? log.payout_date.split('T')[0] : 'Latest';
  doc.save(`Payout_Tax_Summary_${dateStr}_${log.id || 'draft'}.pdf`);
}

/**
 * High-Density Technical Executive Performance PDF Exporter
 */
export async function generatePremiumPDF({ data = null, chartCanvas = null, onProgress = () => {}, autoDownload = true } = {}) {
  const progress = (pct) => {
    try {
      onProgress(Math.max(0, Math.min(100, Math.round(pct))));
    } catch (_) {}
  };

  const labels = Array.isArray(data?.labels) ? data.labels.slice() : [];
  const revenue_products = (Array.isArray(data?.revenue_products) ? data.revenue_products : []).map(v => Number(v) || 0);
  const revenue_club = (Array.isArray(data?.revenue_club) ? data.revenue_club : []).map(v => Number(v) || 0);
  const revenue = revenue_products.map((v, i) => v + (revenue_club[i] || 0));
  const users = (Array.isArray(data?.users) ? data.users.slice() : new Array(labels.length).fill(0)).map(v => Number(v) || 0);

  if (labels.length === 0) {
    throw new Error('No dataset available for export.');
  }

  progress(10);

  const totalRevenue = revenue.reduce((a, b) => a + b, 0);
  const totalUsers = users.reduce((a, b) => a + b, 0);
  const arpu = totalUsers > 0 ? totalRevenue / totalUsers : 0;

  const mid = Math.floor(revenue.length / 2);
  const prevPeriodRev = revenue.slice(0, mid).reduce((a, b) => a + b, 0);
  const currentPeriodRev = revenue.slice(mid).reduce((a, b) => a + b, 0);
  const revenueGrowth = prevPeriodRev > 0 ? ((currentPeriodRev - prevPeriodRev) / prevPeriodRev) * 100 : 0;

  const prevUsers = users.slice(0, mid).reduce((a, b) => a + b, 0);
  const currentUsers = users.slice(mid).reduce((a, b) => a + b, 0);
  const userGrowth = prevUsers > 0 ? ((currentUsers - prevUsers) / prevUsers) * 100 : 0;

  progress(30);

  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });

  const TOKENS = {
    bg: [3, 7, 18],
    surface: [17, 24, 39],
    accent: [34, 211, 238],
    text: [248, 250, 252],
    muted: [100, 116, 139],
    pos: [16, 185, 129],
    neg: [244, 63, 94],
  };

  const setTextColorSafe = (c) => {
    if (Array.isArray(c)) doc.setTextColor(...c);
    else if (typeof c === 'string') doc.setTextColor(c);
    else doc.setTextColor(0, 0, 0);
  };

  const drawBackground = () => {
    doc.setFillColor(...TOKENS.bg);
    doc.rect(0, 0, 210, 297, 'F');
  };

  function addWatermark(pageNum) {
    try {
      doc.setPage(pageNum);
      doc.setFontSize(40);
      setTextColorSafe([40, 48, 65]);
      doc.text('REVENUE PERFORMANCE', 105, 150, { align: 'center', angle: 45 });
    } catch (_) {}
  }

  // Page 1: Header + KPI grid + chart snapshot
  drawBackground();

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  setTextColorSafe(TOKENS.text);
  doc.text('REVENUE PERFORMANCE REPORT', 15, 18);

  doc.setFontSize(8);
  doc.setFont('courier', 'normal');
  setTextColorSafe(TOKENS.accent);
  doc.text(`INTERVAL: ${labels.length} DAYS  |  GENERATED: ${new Date().toISOString().split('T')[0]}`, 15, 24);

  // 3 KPI cards
  const cardW = 58, cardH = 32, cardY = 32, gap = 6, startX = 15;
  const drawCard = (x, title, main, sub, trendPositive) => {
    doc.setFillColor(...TOKENS.surface);
    doc.roundedRect(x, cardY, cardW, cardH, 3, 3, 'F');

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    setTextColorSafe(TOKENS.muted);
    doc.text(title.toUpperCase(), x + 4, cardY + 7);

    doc.setFontSize(12);
    setTextColorSafe(TOKENS.text);
    doc.text(main, x + 4, cardY + 18);

    doc.setFontSize(8);
    setTextColorSafe(trendPositive ? TOKENS.pos : TOKENS.neg);
    doc.text(sub, x + 4, cardY + 26);
  };

  drawCard(startX, 'Total Revenue', `${totalRevenue.toLocaleString()} ETB`, `${revenueGrowth.toFixed(1)}% vs prev`, revenueGrowth >= 0);
  drawCard(startX + cardW + gap, 'User Acquisition', `${totalUsers.toLocaleString()} Nodes`, `${userGrowth.toFixed(1)}% vs prev`, userGrowth >= 0);
  drawCard(startX + (cardW + gap) * 2, 'ARPU', `${arpu.toFixed(2)} ETB`, 'Yield per node', true);

  // Chart snapshot from canvas if provided
  try {
    if (chartCanvas) {
      const dataUrl = chartCanvas.toDataURL('image/png', 0.95);
      doc.addImage(dataUrl, 'PNG', 15, 74, 180, 85);
    }
  } catch (e) {
    console.warn('Canvas capture skipped', e);
  }

  progress(70);

  // Page 2: Detailed monospace data ledger
  doc.addPage();
  drawBackground();

  const tableStartY = 30;
  doc.setFont('courier', 'bold');
  doc.setFontSize(9);
  setTextColorSafe(TOKENS.accent);
  doc.text('DATE'.padEnd(20) + 'PROD_REV'.padStart(12) + '  CLUB_REV'.padStart(12) + '  USERS'.padStart(8) + '  ARPU'.padStart(10), 15, tableStartY);

  doc.setFont('courier', 'normal');
  doc.setFontSize(8);
  setTextColorSafe([220, 220, 220]);

  let y = tableStartY + 8;
  const lineHeight = 6;
  const pageBottom = 280;

  for (let i = 0; i < labels.length; i++) {
    if (y > pageBottom) {
      doc.addPage();
      drawBackground();
      y = 20;
      doc.setFont('courier', 'bold');
      doc.setFontSize(9);
      setTextColorSafe(TOKENS.accent);
      doc.text('DATE'.padEnd(20) + 'PROD_REV'.padStart(12) + '  CLUB_REV'.padStart(12) + '  USERS'.padStart(8) + '  ARPU'.padStart(10), 15, y);
      y += 8;
      doc.setFont('courier', 'normal');
      doc.setFontSize(8);
      setTextColorSafe([220, 220, 220]);
    }

    const date = String(labels[i]).padEnd(20);
    const prodStr = revenue_products[i].toLocaleString().padStart(12);
    const clubStr = revenue_club[i].toLocaleString().padStart(12);
    const usersStr = users[i].toLocaleString().padStart(8);
    const arpuStr = (users[i] > 0 ? (revenue[i] / users[i]).toFixed(2) : '0.00').padStart(10);
    doc.text(`${date}${prodStr}  ${clubStr}  ${usersStr}  ${arpuStr}`, 15, y);
    y += lineHeight;
  }

  progress(90);

  const pageCount = doc.internal.getNumberOfPages();
  for (let p = 1; p <= pageCount; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    setTextColorSafe(TOKENS.muted);
    doc.text(`CONFIDENTIAL // HILAWE SOVEREIGN COMMAND // PAGE ${p} OF ${pageCount}`, 105, 292, { align: 'center' });
    addWatermark(p);
  }

  progress(100);

  const filename = `Hilawe_Revenue_Report_${labels.length}D_${Date.now()}.pdf`;
  if (autoDownload) {
    doc.save(filename);
  }

  return { doc, filename };
}
