import type Database from 'better-sqlite3';
import { getKolkataDateString } from '@shared/businessDate';
import type {
  Bill,
  CreatePurchaseInput,
  PurchaseRecord,
  ReportColumn,
  ReportFilter,
  ReportResult,
  ReportRow,
  ReportSummaryMetric
} from '@shared/types';
import { assertSafeInteger, formatMgAsGrams, formatPaiseAsInr } from '@shared/units';
import { getDbInstance } from './db';

const IST_DATE = (col: string) => `date(${col}, '+5 hours', '+30 minutes')`;
const IST_MONTH = (col: string) => `strftime('%Y-%m', ${col}, '+5 hours', '+30 minutes')`;
const IST_YEAR = (col: string) => `strftime('%Y', ${col}, '+5 hours', '+30 minutes')`;

function normalizeRange(filter: ReportFilter): { start: string; end: string } {
  const today = getKolkataDateString();
  const start = (filter.startDate ?? '').trim() || today;
  const end = (filter.endDate ?? '').trim() || today;
  return start <= end ? { start, end } : { start: end, end: start };
}

function addDateFilter(
  clauses: string[],
  params: unknown[],
  expr: string,
  startDate: string,
  endDate: string
): void {
  const s = startDate.trim();
  const e = endDate.trim();
  if (s && e) {
    clauses.push(`${expr} BETWEEN ? AND ?`);
    params.push(s, e);
  } else if (s) {
    clauses.push(`${expr} >= ?`);
    params.push(s);
  } else if (e) {
    clauses.push(`${expr} <= ?`);
    params.push(e);
  }
}

function addLikeFilter(
  clauses: string[],
  params: unknown[],
  expr: string,
  value?: string
): void {
  const v = (value ?? '').trim();
  if (v) {
    clauses.push(`${expr} LIKE ?`);
    params.push(`%${v}%`);
  }
}

function getPeriodPurchaseAndPayments(
  db: Database.Database,
  start: string,
  end: string
): { purchasePaise: number; paymentsPaise: number } {
  const pClauses: string[] = [`status = 'ACTIVE'`];
  const pParams: unknown[] = [];
  addDateFilter(pClauses, pParams, 'purchase_date', start, end);
  const pWhere = `WHERE ${pClauses.join(' AND ')}`;
  const pRow = db
    .prepare(`SELECT COALESCE(SUM(total_paise), 0) AS total FROM purchases ${pWhere}`)
    .get(...pParams) as { total: number };

  const payClauses: string[] = [`entry_type = 'CREDIT'`];
  const payParams: unknown[] = [];
  addDateFilter(payClauses, payParams, IST_DATE('created_at'), start, end);
  const payRow = db
    .prepare(
      `SELECT COALESCE(SUM(amount_paise), 0) AS total
       FROM ledger_entries
       WHERE ${payClauses.join(' AND ')}`
    )
    .get(...payParams) as { total: number };

  return {
    purchasePaise: pRow.total,
    paymentsPaise: payRow.total
  };
}

export function createPurchase(
  input: CreatePurchaseInput,
  dbOverride?: Database.Database
): PurchaseRecord {
  const db = dbOverride ?? getDbInstance();
  const supplierName = input.supplier_name.trim();
  if (!supplierName) {
    throw new Error('Supplier name is required.');
  }
  const purchaseDate = (input.purchase_date ?? '').trim() || getKolkataDateString();
  const weightMg = assertSafeInteger(input.weight_mg ?? 0, 'weight_mg');
  const taxablePaise = assertSafeInteger(input.taxable_paise ?? 0, 'taxable_paise');
  const gstPaise = assertSafeInteger(input.gst_paise ?? 0, 'gst_paise');
  const totalPaise = taxablePaise + gstPaise;
  const paidPaise = assertSafeInteger(input.paid_paise ?? 0, 'paid_paise');

  const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM purchases').get() as { cnt: number };
  const purchaseNo = `PUR-${purchaseDate.replaceAll('-', '')}-${String(countRow.cnt + 1).padStart(4, '0')}`;

  const info = db
    .prepare(
      `INSERT INTO purchases (
        purchase_no, supplier_name, supplier_phone, invoice_ref, purchase_date,
        metal_type, purity, weight_mg, taxable_paise, gst_paise, total_paise,
        paid_paise, payment_mode, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      purchaseNo,
      supplierName,
      (input.supplier_phone ?? '').trim(),
      (input.invoice_ref ?? '').trim(),
      purchaseDate,
      (input.metal_type ?? 'GOLD').trim() || 'GOLD',
      (input.purity ?? '24K').trim() || '24K',
      weightMg,
      taxablePaise,
      gstPaise,
      totalPaise,
      paidPaise,
      (input.payment_mode ?? 'CASH').trim() || 'CASH',
      (input.notes ?? '').trim()
    );

  return db
    .prepare('SELECT * FROM purchases WHERE id = ?')
    .get(Number(info.lastInsertRowid)) as PurchaseRecord;
}

export function generateReport(
  filter: ReportFilter,
  dbOverride?: Database.Database
): ReportResult {
  const db = dbOverride ?? getDbInstance();
  const hasExplicitEmptyDates = filter.startDate === '' && filter.endDate === '';
  const { start, end } = hasExplicitEmptyDates
    ? { start: '', end: '' }
    : normalizeRange(filter);

  switch (filter.reportType) {
    case 'DAILY_SALES':
      return buildDailySalesReport(db, filter, start, end);
    case 'MONTHLY_SALES':
      return buildGroupedSalesReport(db, filter, start, end, 'MONTH');
    case 'YEARLY_SALES':
      return buildGroupedSalesReport(db, filter, start, end, 'YEAR');
    case 'QUOTATION':
      return buildQuotationReport(db, filter, start, end);
    case 'CONVERTED_QUOTATION':
      return buildConvertedQuotationReport(db, filter, start, end);
    case 'PURCHASE':
      return buildPurchaseReport(db, filter, start, end);
    case 'CUSTOMER_LEDGER':
      return buildCustomerLedgerReport(db, filter, start, end);
    case 'PAYMENT_COLLECTION':
      return buildPaymentCollectionReport(db, filter, start, end);
    case 'OUTSTANDING':
      return buildOutstandingReport(db, filter, start, end);
    case 'ITEM_WISE_SALES':
      return buildItemWiseSalesReport(db, filter, start, end);
    case 'OLD_GOLD_PURCHASE':
      return buildOldJewelleryVoucherReport(db, filter, start, end, {
        reportType: 'OLD_GOLD_PURCHASE',
        title: 'Old Gold Purchase Register',
        metalFilter: 'GOLD'
      });
    case 'OLD_SILVER_PURCHASE':
      return buildOldJewelleryVoucherReport(db, filter, start, end, {
        reportType: 'OLD_SILVER_PURCHASE',
        title: 'Old Silver Purchase Register',
        metalFilter: 'SILVER'
      });
    case 'EXCHANGE_REGISTER':
      return buildOldJewelleryVoucherReport(db, filter, start, end, {
        reportType: 'EXCHANGE_REGISTER',
        title: 'Exchange Register',
        voucherTypeFilter: 'EXCHANGE'
      });
    case 'METAL_WISE_EXCHANGE':
      return buildGroupedExchangeReport(db, filter, start, end, 'METAL');
    case 'PURITY_WISE_WEIGHT':
      return buildGroupedExchangeReport(db, filter, start, end, 'PURITY');
    case 'CUSTOMER_EXCHANGE_HISTORY':
      return buildGroupedExchangeReport(db, filter, start, end, 'CUSTOMER');
    case 'DAILY_EXCHANGE_SUMMARY':
      return buildGroupedExchangeReport(db, filter, start, end, 'DAILY');
    case 'MONTHLY_EXCHANGE_SUMMARY':
      return buildGroupedExchangeReport(db, filter, start, end, 'MONTHLY');
  }
}

function buildDailySalesReport(
  db: Database.Database,
  filter: ReportFilter,
  start: string,
  end: string
): ReportResult {
  const clauses: string[] = [];
  const params: unknown[] = [];
  addDateFilter(clauses, params, IST_DATE('created_at'), start, end);
  addLikeFilter(clauses, params, 'customer_name', filter.customerName);
  addLikeFilter(clauses, params, 'customer_phone', filter.customerMobile);
  addLikeFilter(clauses, params, 'bill_number', filter.billNumber);
  if (filter.transactionType && filter.transactionType !== 'ALL') {
    clauses.push('bill_type = ?');
    params.push(filter.transactionType);
  }

  const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const bills = db
    .prepare(`SELECT * FROM bills ${whereSql} ORDER BY id DESC`)
    .all(...params) as Bill[];

  let grossSales = 0;
  let totalGst = 0;
  let totalPaid = 0;
  let totalBalance = 0;

  const rows: ReportRow[] = bills.map((b) => {
    const sign = b.bill_type === 'SALE' ? 1 : -1;
    const gst = b.cgst_paise + b.sgst_paise + b.igst_paise;
    grossSales += sign * b.total_paise;
    totalGst += sign * gst;
    totalPaid += sign * b.paid_paise;
    totalBalance += sign * b.balance_paise;

    return {
      _billId: b.id,
      bill_number: b.bill_number,
      date: b.created_at,
      bill_type: b.bill_type,
      customer_name: b.customer_name,
      customer_phone: b.customer_phone || '-',
      gst: formatPaiseAsInr(sign * gst),
      total: formatPaiseAsInr(sign * b.total_paise),
      paid: formatPaiseAsInr(sign * b.paid_paise),
      balance: formatPaiseAsInr(sign * b.balance_paise),
      payment_mode: b.payment_mode
    };
  });

  const { purchasePaise, paymentsPaise } = getPeriodPurchaseAndPayments(db, start, end);
  const netFlowPaise = grossSales - purchasePaise;

  const summaryMetrics: ReportSummaryMetric[] = [
    { label: 'Bills', value: String(bills.length) },
    { label: 'Gross Sales', value: formatPaiseAsInr(grossSales), tone: 'emerald' },
    { label: 'Purchase Value', value: formatPaiseAsInr(purchasePaise), tone: 'amber' },
    { label: 'Payments Received', value: formatPaiseAsInr(paymentsPaise) },
    { label: 'Total GST', value: formatPaiseAsInr(totalGst) }
  ];

  const columns: ReportColumn[] = [
    { key: 'bill_number', label: 'Bill No' },
    { key: 'date', label: 'Date (UTC)' },
    { key: 'bill_type', label: 'Type' },
    { key: 'customer_name', label: 'Customer' },
    { key: 'customer_phone', label: 'Mobile' },
    { key: 'gst', label: 'GST', align: 'right' },
    { key: 'total', label: 'Total', align: 'right' },
    { key: 'paid', label: 'Paid', align: 'right' },
    { key: 'balance', label: 'Balance', align: 'right' },
    { key: 'payment_mode', label: 'Mode' }
  ];

  return {
    reportType: 'DAILY_SALES',
    title: 'Daily Sales Report',
    subtitle: 'Actual saved sales bills only (quotations excluded). Click any row to preview PDF.',
    startDate: start,
    endDate: end,
    transactionCount: bills.length,
    summaryMetrics,
    profitNotice: `Cost-Basis Notice: Gross Sales (${formatPaiseAsInr(grossSales)}) vs Recorded Purchases (${formatPaiseAsInr(purchasePaise)}) = Net Period Cash/Stock Difference (${formatPaiseAsInr(netFlowPaise)}). Item-level cost basis is not stored on bill items, so per-item gross profit is not estimated.`,
    columns,
    rows,
    totalsRow: {
      bill_number: `Total (${bills.length})`,
      gst: formatPaiseAsInr(totalGst),
      total: formatPaiseAsInr(grossSales),
      paid: formatPaiseAsInr(totalPaid),
      balance: formatPaiseAsInr(totalBalance)
    }
  };
}

function buildGroupedSalesReport(
  db: Database.Database,
  filter: ReportFilter,
  start: string,
  end: string,
  mode: 'MONTH' | 'YEAR'
): ReportResult {
  const periodExpr = mode === 'MONTH' ? IST_MONTH('created_at') : IST_YEAR('created_at');
  const clauses: string[] = [];
  const params: unknown[] = [];
  addDateFilter(clauses, params, IST_DATE('created_at'), start, end);
  addLikeFilter(clauses, params, 'customer_name', filter.customerName);
  addLikeFilter(clauses, params, 'customer_phone', filter.customerMobile);
  addLikeFilter(clauses, params, 'bill_number', filter.billNumber);
  if (filter.transactionType && filter.transactionType !== 'ALL') {
    clauses.push('bill_type = ?');
    params.push(filter.transactionType);
  }
  const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const grouped = db
    .prepare(
      `SELECT
         ${periodExpr} AS period,
         COUNT(*) AS bill_count,
         SUM(CASE WHEN bill_type = 'SALE' THEN 1 ELSE 0 END) AS sale_count,
         SUM(CASE WHEN bill_type IN ('RETURN', 'CANCEL') THEN 1 ELSE 0 END) AS return_count,
         COALESCE(SUM(CASE WHEN bill_type = 'SALE' THEN total_paise ELSE -total_paise END), 0) AS net_sales_paise,
         COALESCE(SUM(CASE WHEN bill_type = 'SALE' THEN (cgst_paise + sgst_paise + igst_paise) ELSE -(cgst_paise + sgst_paise + igst_paise) END), 0) AS net_gst_paise,
         COALESCE(SUM(CASE WHEN bill_type = 'SALE' THEN paid_paise ELSE -paid_paise END), 0) AS net_paid_paise,
         COALESCE(SUM(CASE WHEN bill_type = 'SALE' THEN balance_paise ELSE -balance_paise END), 0) AS net_balance_paise
       FROM bills
       ${whereSql}
       GROUP BY period
       ORDER BY period DESC`
    )
    .all(...params) as Array<{
    period: string;
    bill_count: number;
    sale_count: number;
    return_count: number;
    net_sales_paise: number;
    net_gst_paise: number;
    net_paid_paise: number;
    net_balance_paise: number;
  }>;

  let totalBills = 0;
  let totalSales = 0;
  let totalGst = 0;
  let totalPaid = 0;
  let totalBalance = 0;

  const rows: ReportRow[] = grouped.map((g) => {
    totalBills += g.bill_count;
    totalSales += g.net_sales_paise;
    totalGst += g.net_gst_paise;
    totalPaid += g.net_paid_paise;
    totalBalance += g.net_balance_paise;
    return {
      period: g.period,
      bill_count: g.bill_count,
      sale_count: g.sale_count,
      return_count: g.return_count,
      net_gst: formatPaiseAsInr(g.net_gst_paise),
      net_sales: formatPaiseAsInr(g.net_sales_paise),
      net_paid: formatPaiseAsInr(g.net_paid_paise),
      net_balance: formatPaiseAsInr(g.net_balance_paise)
    };
  });

  const { purchasePaise, paymentsPaise } = getPeriodPurchaseAndPayments(db, start, end);

  return {
    reportType: mode === 'MONTH' ? 'MONTHLY_SALES' : 'YEARLY_SALES',
    title: mode === 'MONTH' ? 'Monthly Sales Report' : 'Yearly Sales Report',
    subtitle: 'Aggregated actual sales bills by IST period (quotations excluded).',
    startDate: start,
    endDate: end,
    transactionCount: totalBills,
    summaryMetrics: [
      { label: mode === 'MONTH' ? 'Months' : 'Years', value: String(grouped.length) },
      { label: 'Bills', value: String(totalBills) },
      { label: 'Gross Sales', value: formatPaiseAsInr(totalSales), tone: 'emerald' },
      { label: 'Purchase Value', value: formatPaiseAsInr(purchasePaise), tone: 'amber' },
      { label: 'Payments Received', value: formatPaiseAsInr(paymentsPaise) }
    ],
    profitNotice: `Cost-Basis Notice: Gross Sales (${formatPaiseAsInr(totalSales)}) vs Recorded Purchases (${formatPaiseAsInr(purchasePaise)}). Item-level cost basis is not stored on bill items.`,
    columns: [
      { key: 'period', label: mode === 'MONTH' ? 'Month (IST)' : 'Year (IST)' },
      { key: 'bill_count', label: 'Total Bills', align: 'right' },
      { key: 'sale_count', label: 'Sales', align: 'right' },
      { key: 'return_count', label: 'Return/Cancel', align: 'right' },
      { key: 'net_gst', label: 'GST', align: 'right' },
      { key: 'net_sales', label: 'Gross Sales', align: 'right' },
      { key: 'net_paid', label: 'Paid', align: 'right' },
      { key: 'net_balance', label: 'Balance', align: 'right' }
    ],
    rows,
    totalsRow: {
      period: 'Total',
      bill_count: String(totalBills),
      net_gst: formatPaiseAsInr(totalGst),
      net_sales: formatPaiseAsInr(totalSales),
      net_paid: formatPaiseAsInr(totalPaid),
      net_balance: formatPaiseAsInr(totalBalance)
    }
  };
}

function buildQuotationReport(
  db: Database.Database,
  filter: ReportFilter,
  start: string,
  end: string
): ReportResult {
  const clauses: string[] = [];
  const params: unknown[] = [];
  addDateFilter(clauses, params, 'date', start, end);
  addLikeFilter(clauses, params, 'customer_name', filter.customerName);
  addLikeFilter(clauses, params, 'customer_phone', filter.customerMobile);
  addLikeFilter(clauses, params, 'quote_no', filter.quotationNumber);
  if (filter.transactionType && filter.transactionType !== 'ALL') {
    clauses.push('status = ?');
    params.push(filter.transactionType);
  }

  const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const quotes = db
    .prepare(`SELECT * FROM quotations ${whereSql} ORDER BY id DESC`)
    .all(...params) as Array<{
    id: number;
    quote_no: string;
    date: string;
    valid_till: string;
    customer_name: string;
    customer_phone: string;
    status: string;
    total_paise: number;
    advance_paise: number;
    converted_bill_id: number | null;
  }>;

  let totalQuoted = 0;
  let totalAdvance = 0;
  const rows: ReportRow[] = quotes.map((q) => {
    totalQuoted += q.total_paise;
    totalAdvance += q.advance_paise;
    return {
      _quotationId: q.id,
      quote_no: q.quote_no,
      date: q.date,
      valid_till: q.valid_till,
      customer_name: q.customer_name,
      customer_phone: q.customer_phone || '-',
      status: q.status,
      total: formatPaiseAsInr(q.total_paise),
      advance: formatPaiseAsInr(q.advance_paise),
      converted_bill_id: q.converted_bill_id ? `#${q.converted_bill_id}` : '-'
    };
  });

  return {
    reportType: 'QUOTATION',
    title: 'Quotation Report',
    subtitle: 'All quotations (kept strictly separate from actual sales). Click a row to preview PDF.',
    startDate: start,
    endDate: end,
    transactionCount: quotes.length,
    summaryMetrics: [
      { label: 'Quotations', value: String(quotes.length) },
      { label: 'Quoted Value (Non-Sale)', value: formatPaiseAsInr(totalQuoted), tone: 'amber' },
      { label: 'Advance Recorded', value: formatPaiseAsInr(totalAdvance) }
    ],
    columns: [
      { key: 'quote_no', label: 'Quote No' },
      { key: 'date', label: 'Quote Date' },
      { key: 'valid_till', label: 'Valid Till' },
      { key: 'customer_name', label: 'Customer' },
      { key: 'customer_phone', label: 'Mobile' },
      { key: 'status', label: 'Status' },
      { key: 'total', label: 'Quoted Total', align: 'right' },
      { key: 'advance', label: 'Advance', align: 'right' },
      { key: 'converted_bill_id', label: 'Bill Ref' }
    ],
    rows,
    totalsRow: {
      quote_no: `Total (${quotes.length})`,
      total: formatPaiseAsInr(totalQuoted),
      advance: formatPaiseAsInr(totalAdvance)
    }
  };
}

function buildConvertedQuotationReport(
  db: Database.Database,
  filter: ReportFilter,
  start: string,
  end: string
): ReportResult {
  const clauses: string[] = [`q.status = 'CONVERTED'`];
  const params: unknown[] = [];
  addDateFilter(
    clauses,
    params,
    IST_DATE('COALESCE(q.converted_at, q.created_at)'),
    start,
    end
  );
  addLikeFilter(clauses, params, 'q.customer_name', filter.customerName);
  addLikeFilter(clauses, params, 'q.customer_phone', filter.customerMobile);
  addLikeFilter(clauses, params, 'q.quote_no', filter.quotationNumber);
  addLikeFilter(clauses, params, 'b.bill_number', filter.billNumber);

  const rowsRaw = db
    .prepare(
      `SELECT
         q.id AS quotation_id,
         q.quote_no,
         q.date AS quote_date,
         q.converted_at,
         q.customer_name,
         q.customer_phone,
         q.total_paise AS quote_total_paise,
         b.id AS bill_id,
         b.bill_number,
         b.total_paise AS bill_total_paise
       FROM quotations q
       LEFT JOIN bills b ON b.id = q.converted_bill_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY q.id DESC`
    )
    .all(...params) as Array<{
    quotation_id: number;
    quote_no: string;
    quote_date: string;
    converted_at: string | null;
    customer_name: string;
    customer_phone: string;
    quote_total_paise: number;
    bill_id: number | null;
    bill_number: string | null;
    bill_total_paise: number | null;
  }>;

  let totalQuoted = 0;
  let totalBilled = 0;

  const rows: ReportRow[] = rowsRaw.map((r) => {
    totalQuoted += r.quote_total_paise;
    totalBilled += r.bill_total_paise ?? 0;
    return {
      _quotationId: r.quotation_id,
      _billId: r.bill_id,
      quote_no: r.quote_no,
      quote_date: r.quote_date,
      converted_at: r.converted_at ?? '-',
      bill_number: r.bill_number ?? '-',
      customer_name: r.customer_name,
      customer_phone: r.customer_phone || '-',
      quote_total: formatPaiseAsInr(r.quote_total_paise),
      bill_total: formatPaiseAsInr(r.bill_total_paise ?? 0)
    };
  });

  return {
    reportType: 'CONVERTED_QUOTATION',
    title: 'Converted Quotation Report',
    subtitle: 'Quotations successfully converted into actual sales bills.',
    startDate: start,
    endDate: end,
    transactionCount: rowsRaw.length,
    summaryMetrics: [
      { label: 'Converted Quotes', value: String(rowsRaw.length) },
      { label: 'Original Quoted Value', value: formatPaiseAsInr(totalQuoted) },
      { label: 'Converted Bill Sales', value: formatPaiseAsInr(totalBilled), tone: 'emerald' }
    ],
    columns: [
      { key: 'quote_no', label: 'Quote No' },
      { key: 'quote_date', label: 'Quote Date' },
      { key: 'converted_at', label: 'Converted At' },
      { key: 'bill_number', label: 'Sales Bill No' },
      { key: 'customer_name', label: 'Customer' },
      { key: 'customer_phone', label: 'Mobile' },
      { key: 'quote_total', label: 'Quote Total', align: 'right' },
      { key: 'bill_total', label: 'Bill Total', align: 'right' }
    ],
    rows,
    totalsRow: {
      quote_no: `Total (${rowsRaw.length})`,
      quote_total: formatPaiseAsInr(totalQuoted),
      bill_total: formatPaiseAsInr(totalBilled)
    }
  };
}

function buildPurchaseReport(
  db: Database.Database,
  filter: ReportFilter,
  start: string,
  end: string
): ReportResult {
  const clauses: string[] = [`status = 'ACTIVE'`];
  const params: unknown[] = [];
  addDateFilter(clauses, params, 'purchase_date', start, end);
  addLikeFilter(clauses, params, 'supplier_name', filter.supplierName || filter.customerName);
  addLikeFilter(clauses, params, 'supplier_phone', filter.customerMobile);
  addLikeFilter(clauses, params, 'purchase_no || " " || invoice_ref', filter.billNumber);
  if (filter.transactionType && filter.transactionType !== 'ALL') {
    clauses.push('payment_mode = ?');
    params.push(filter.transactionType);
  }

  const whereSql = `WHERE ${clauses.join(' AND ')}`;
  const purchases = db
    .prepare(`SELECT * FROM purchases ${whereSql} ORDER BY purchase_date DESC, id DESC`)
    .all(...params) as PurchaseRecord[];

  let totalWeightMg = 0;
  let totalTaxable = 0;
  let totalGst = 0;
  let totalPurchase = 0;
  let totalPaid = 0;

  const rows: ReportRow[] = purchases.map((p) => {
    totalWeightMg += p.weight_mg;
    totalTaxable += p.taxable_paise;
    totalGst += p.gst_paise;
    totalPurchase += p.total_paise;
    totalPaid += p.paid_paise;
    return {
      purchase_no: p.purchase_no,
      purchase_date: p.purchase_date,
      supplier_name: p.supplier_name,
      supplier_phone: p.supplier_phone || '-',
      invoice_ref: p.invoice_ref || '-',
      metal_purity: `${p.metal_type} ${p.purity}`,
      weight_g: formatMgAsGrams(p.weight_mg),
      taxable: formatPaiseAsInr(p.taxable_paise),
      gst: formatPaiseAsInr(p.gst_paise),
      total: formatPaiseAsInr(p.total_paise),
      paid: formatPaiseAsInr(p.paid_paise),
      payment_mode: p.payment_mode
    };
  });

  return {
    reportType: 'PURCHASE',
    title: 'Purchase Report',
    subtitle: 'Stock and supplier purchases recorded in the purchase register.',
    startDate: start,
    endDate: end,
    transactionCount: purchases.length,
    summaryMetrics: [
      { label: 'Purchases', value: String(purchases.length) },
      { label: 'Total Weight', value: `${formatMgAsGrams(totalWeightMg)} g` },
      { label: 'Purchase Value', value: formatPaiseAsInr(totalPurchase), tone: 'amber' },
      { label: 'Total Paid', value: formatPaiseAsInr(totalPaid), tone: 'emerald' }
    ],
    columns: [
      { key: 'purchase_no', label: 'Purchase No' },
      { key: 'purchase_date', label: 'Date' },
      { key: 'supplier_name', label: 'Supplier' },
      { key: 'supplier_phone', label: 'Mobile' },
      { key: 'invoice_ref', label: 'Invoice Ref' },
      { key: 'metal_purity', label: 'Metal' },
      { key: 'weight_g', label: 'Weight (g)', align: 'right' },
      { key: 'taxable', label: 'Taxable', align: 'right' },
      { key: 'gst', label: 'GST', align: 'right' },
      { key: 'total', label: 'Total', align: 'right' },
      { key: 'paid', label: 'Paid', align: 'right' },
      { key: 'payment_mode', label: 'Mode' }
    ],
    rows,
    totalsRow: {
      purchase_no: `Total (${purchases.length})`,
      weight_g: formatMgAsGrams(totalWeightMg),
      taxable: formatPaiseAsInr(totalTaxable),
      gst: formatPaiseAsInr(totalGst),
      total: formatPaiseAsInr(totalPurchase),
      paid: formatPaiseAsInr(totalPaid)
    }
  };
}

function buildCustomerLedgerReport(
  db: Database.Database,
  filter: ReportFilter,
  start: string,
  end: string
): ReportResult {
  const clauses: string[] = [];
  const params: unknown[] = [];
  addDateFilter(clauses, params, IST_DATE('l.created_at'), start, end);
  addLikeFilter(clauses, params, "COALESCE(c.name, b.customer_name, '')", filter.customerName);
  addLikeFilter(clauses, params, "COALESCE(c.phone, b.customer_phone, '')", filter.customerMobile);
  addLikeFilter(clauses, params, "COALESCE(b.bill_number, '')", filter.billNumber);
  if (filter.transactionType && filter.transactionType !== 'ALL') {
    clauses.push('l.entry_type = ?');
    params.push(filter.transactionType);
  }

  const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const entries = db
    .prepare(
      `SELECT
         l.id,
         l.bill_id,
         l.entry_type,
         l.amount_paise,
         l.payment_mode,
         l.description,
         l.created_at,
         COALESCE(c.name, b.customer_name, 'Walk-in') AS customer_name,
         COALESCE(c.phone, b.customer_phone, '') AS customer_phone,
         COALESCE(b.bill_number, '-') AS bill_number
       FROM ledger_entries l
       LEFT JOIN customers c ON c.id = l.customer_id
       LEFT JOIN bills b ON b.id = l.bill_id
       ${whereSql}
       ORDER BY l.id DESC`
    )
    .all(...params) as Array<{
    id: number;
    bill_id: number | null;
    entry_type: string;
    amount_paise: number;
    payment_mode: string;
    description: string;
    created_at: string;
    customer_name: string;
    customer_phone: string;
    bill_number: string;
  }>;

  let totalDebit = 0;
  let totalCredit = 0;
  const rows: ReportRow[] = entries.map((e) => {
    if (e.entry_type === 'DEBIT') totalDebit += e.amount_paise;
    else totalCredit += e.amount_paise;
    return {
      _billId: e.bill_id,
      date: e.created_at,
      customer_name: e.customer_name,
      customer_phone: e.customer_phone || '-',
      bill_number: e.bill_number,
      entry_type: e.entry_type,
      payment_mode: e.payment_mode,
      description: e.description,
      amount: formatPaiseAsInr(e.amount_paise)
    };
  });

  return {
    reportType: 'CUSTOMER_LEDGER',
    title: 'Customer Ledger Report',
    subtitle: 'Immutable customer Khata debit and credit entries.',
    startDate: start,
    endDate: end,
    transactionCount: entries.length,
    summaryMetrics: [
      { label: 'Entries', value: String(entries.length) },
      { label: 'Total Debit (Billed)', value: formatPaiseAsInr(totalDebit), tone: 'amber' },
      { label: 'Total Credit / Adj', value: formatPaiseAsInr(totalCredit), tone: 'emerald' },
      { label: 'Net Difference', value: formatPaiseAsInr(totalDebit - totalCredit) }
    ],
    columns: [
      { key: 'date', label: 'Date (UTC)' },
      { key: 'customer_name', label: 'Customer' },
      { key: 'customer_phone', label: 'Mobile' },
      { key: 'bill_number', label: 'Bill No' },
      { key: 'entry_type', label: 'Entry Type' },
      { key: 'payment_mode', label: 'Mode' },
      { key: 'description', label: 'Description' },
      { key: 'amount', label: 'Amount', align: 'right' }
    ],
    rows
  };
}

function buildPaymentCollectionReport(
  db: Database.Database,
  filter: ReportFilter,
  start: string,
  end: string
): ReportResult {
  const clauses: string[] = [`l.entry_type = 'CREDIT'`];
  const params: unknown[] = [];
  addDateFilter(clauses, params, IST_DATE('l.created_at'), start, end);
  addLikeFilter(clauses, params, "COALESCE(c.name, b.customer_name, '')", filter.customerName);
  addLikeFilter(clauses, params, "COALESCE(c.phone, b.customer_phone, '')", filter.customerMobile);
  addLikeFilter(clauses, params, "COALESCE(b.bill_number, '')", filter.billNumber);
  if (filter.transactionType && filter.transactionType !== 'ALL') {
    clauses.push('l.payment_mode = ?');
    params.push(filter.transactionType);
  }

  const entries = db
    .prepare(
      `SELECT
         l.id,
         l.bill_id,
         l.amount_paise,
         l.payment_mode,
         l.description,
         l.created_at,
         COALESCE(c.name, b.customer_name, 'Walk-in') AS customer_name,
         COALESCE(c.phone, b.customer_phone, '') AS customer_phone,
         COALESCE(b.bill_number, '-') AS bill_number
       FROM ledger_entries l
       LEFT JOIN customers c ON c.id = l.customer_id
       LEFT JOIN bills b ON b.id = l.bill_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY l.id DESC`
    )
    .all(...params) as Array<{
    id: number;
    bill_id: number | null;
    amount_paise: number;
    payment_mode: string;
    description: string;
    created_at: string;
    customer_name: string;
    customer_phone: string;
    bill_number: string;
  }>;

  let totalCollected = 0;
  const rows: ReportRow[] = entries.map((e) => {
    totalCollected += e.amount_paise;
    return {
      _billId: e.bill_id,
      date: e.created_at,
      customer_name: e.customer_name,
      customer_phone: e.customer_phone || '-',
      bill_number: e.bill_number,
      payment_mode: e.payment_mode,
      description: e.description,
      amount: formatPaiseAsInr(e.amount_paise)
    };
  });

  return {
    reportType: 'PAYMENT_COLLECTION',
    title: 'Payment Collection Report',
    subtitle: 'Actual customer payments received (bill payments and Khata receipts).',
    startDate: start,
    endDate: end,
    transactionCount: entries.length,
    summaryMetrics: [
      { label: 'Receipts', value: String(entries.length) },
      { label: 'Total Payments Received', value: formatPaiseAsInr(totalCollected), tone: 'emerald' }
    ],
    columns: [
      { key: 'date', label: 'Date (UTC)' },
      { key: 'customer_name', label: 'Customer' },
      { key: 'customer_phone', label: 'Mobile' },
      { key: 'bill_number', label: 'Bill No' },
      { key: 'payment_mode', label: 'Mode' },
      { key: 'description', label: 'Description' },
      { key: 'amount', label: 'Collected', align: 'right' }
    ],
    rows,
    totalsRow: {
      date: `Total (${entries.length})`,
      amount: formatPaiseAsInr(totalCollected)
    }
  };
}

function buildOutstandingReport(
  db: Database.Database,
  filter: ReportFilter,
  start: string,
  end: string
): ReportResult {
  const clauses: string[] = [`b.bill_type = 'SALE'`, `b.balance_paise > 0`];
  const params: unknown[] = [];
  addDateFilter(clauses, params, IST_DATE('b.created_at'), start, end);
  addLikeFilter(clauses, params, 'b.customer_name', filter.customerName);
  addLikeFilter(clauses, params, 'b.customer_phone', filter.customerMobile);
  addLikeFilter(clauses, params, 'b.bill_number', filter.billNumber);

  const bills = db
    .prepare(
      `SELECT b.*
       FROM bills b
       WHERE ${clauses.join(' AND ')}
       ORDER BY b.balance_paise DESC, b.id DESC`
    )
    .all(...params) as Bill[];

  let totalBilled = 0;
  let totalPaid = 0;
  let totalOutstanding = 0;

  const rows: ReportRow[] = bills.map((b) => {
    totalBilled += b.total_paise;
    totalPaid += b.paid_paise;
    totalOutstanding += b.balance_paise;
    return {
      _billId: b.id,
      bill_number: b.bill_number,
      date: b.created_at,
      customer_name: b.customer_name,
      customer_phone: b.customer_phone || '-',
      total: formatPaiseAsInr(b.total_paise),
      paid: formatPaiseAsInr(b.paid_paise),
      balance: formatPaiseAsInr(b.balance_paise),
      payment_mode: b.payment_mode
    };
  });

  return {
    reportType: 'OUTSTANDING',
    title: 'Outstanding Report',
    subtitle: 'Sales bills with pending customer balance in the selected date range.',
    startDate: start,
    endDate: end,
    transactionCount: bills.length,
    summaryMetrics: [
      { label: 'Pending Bills', value: String(bills.length) },
      { label: 'Total Billed', value: formatPaiseAsInr(totalBilled) },
      { label: 'Total Paid', value: formatPaiseAsInr(totalPaid), tone: 'emerald' },
      { label: 'Total Outstanding', value: formatPaiseAsInr(totalOutstanding), tone: 'rose' }
    ],
    columns: [
      { key: 'bill_number', label: 'Bill No' },
      { key: 'date', label: 'Date (UTC)' },
      { key: 'customer_name', label: 'Customer' },
      { key: 'customer_phone', label: 'Mobile' },
      { key: 'total', label: 'Bill Total', align: 'right' },
      { key: 'paid', label: 'Paid', align: 'right' },
      { key: 'balance', label: 'Outstanding', align: 'right' },
      { key: 'payment_mode', label: 'Mode' }
    ],
    rows,
    totalsRow: {
      bill_number: `Total (${bills.length})`,
      total: formatPaiseAsInr(totalBilled),
      paid: formatPaiseAsInr(totalPaid),
      balance: formatPaiseAsInr(totalOutstanding)
    }
  };
}

function buildItemWiseSalesReport(
  db: Database.Database,
  filter: ReportFilter,
  start: string,
  end: string
): ReportResult {
  const clauses: string[] = [];
  const params: unknown[] = [];
  addDateFilter(clauses, params, IST_DATE('b.created_at'), start, end);
  addLikeFilter(clauses, params, 'b.customer_name', filter.customerName);
  addLikeFilter(clauses, params, 'b.customer_phone', filter.customerMobile);
  addLikeFilter(clauses, params, 'b.bill_number', filter.billNumber);
  if (filter.transactionType && filter.transactionType !== 'ALL') {
    clauses.push('b.bill_type = ?');
    params.push(filter.transactionType);
  }

  const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const items = db
    .prepare(
      `SELECT
         bi.*,
         b.bill_number,
         b.bill_type,
         b.customer_name,
         b.created_at AS bill_created_at
       FROM bill_items bi
       INNER JOIN bills b ON b.id = bi.bill_id
       ${whereSql}
       ORDER BY bi.id DESC`
    )
    .all(...params) as Array<{
    id: number;
    bill_id: number;
    bill_number: string;
    bill_type: string;
    customer_name: string;
    bill_created_at: string;
    item_name: string;
    metal_type: string;
    purity: string;
    net_weight_mg: number;
    rate_per_gram_paise: number;
    making_charge_paise: number;
    stone_charge_paise: number;
    line_total_paise: number;
  }>;

  let totalWeightMg = 0;
  let totalMaking = 0;
  let totalStone = 0;
  let totalLine = 0;

  const rows: ReportRow[] = items.map((it) => {
    const sign = it.bill_type === 'SALE' ? 1 : -1;
    totalWeightMg += sign * it.net_weight_mg;
    totalMaking += sign * it.making_charge_paise;
    totalStone += sign * it.stone_charge_paise;
    totalLine += sign * it.line_total_paise;

    return {
      _billId: it.bill_id,
      bill_number: it.bill_number,
      date: it.bill_created_at,
      bill_type: it.bill_type,
      customer_name: it.customer_name,
      item_name: it.item_name,
      metal_purity: `${it.metal_type} ${it.purity}`,
      net_weight_g: formatMgAsGrams(sign * it.net_weight_mg),
      rate_per_10g: formatPaiseAsInr(it.rate_per_gram_paise * 10),
      making: formatPaiseAsInr(sign * it.making_charge_paise),
      stone: formatPaiseAsInr(sign * it.stone_charge_paise),
      line_total: formatPaiseAsInr(sign * it.line_total_paise)
    };
  });

  return {
    reportType: 'ITEM_WISE_SALES',
    title: 'Item-wise Sales Report',
    subtitle: 'Line-item breakdown from saved sales bills (quotations excluded).',
    startDate: start,
    endDate: end,
    transactionCount: items.length,
    summaryMetrics: [
      { label: 'Line Items', value: String(items.length) },
      { label: 'Net Weight', value: `${formatMgAsGrams(totalWeightMg)} g` },
      { label: 'Making Charges', value: formatPaiseAsInr(totalMaking) },
      { label: 'Item Subtotal', value: formatPaiseAsInr(totalLine), tone: 'emerald' }
    ],
    columns: [
      { key: 'bill_number', label: 'Bill No' },
      { key: 'date', label: 'Date (UTC)' },
      { key: 'bill_type', label: 'Type' },
      { key: 'customer_name', label: 'Customer' },
      { key: 'item_name', label: 'Item' },
      { key: 'metal_purity', label: 'Metal' },
      { key: 'net_weight_g', label: 'Net Wt (g)', align: 'right' },
      { key: 'rate_per_10g', label: 'Rate/10g', align: 'right' },
      { key: 'making', label: 'Making', align: 'right' },
      { key: 'stone', label: 'Stone', align: 'right' },
      { key: 'line_total', label: 'Line Total', align: 'right' }
    ],
    rows,
    totalsRow: {
      bill_number: `Total (${items.length})`,
      net_weight_g: formatMgAsGrams(totalWeightMg),
      making: formatPaiseAsInr(totalMaking),
      stone: formatPaiseAsInr(totalStone),
      line_total: formatPaiseAsInr(totalLine)
    }
  };
}

function buildVoucherWhere(
  filter: ReportFilter,
  start: string,
  end: string,
  extra?: { metalFilter?: string; voucherTypeFilter?: string }
): { whereSql: string; params: unknown[] } {
  const clauses: string[] = [];
  const params: unknown[] = [];
  addDateFilter(clauses, params, 'v.voucher_date', start, end);
  addLikeFilter(clauses, params, 'v.customer_name', filter.customerName);
  addLikeFilter(clauses, params, 'v.customer_phone', filter.customerMobile);
  addLikeFilter(clauses, params, "COALESCE(b.bill_number, v.voucher_no)", filter.billNumber);
  if (extra?.metalFilter) {
    clauses.push('v.metal_type = ?');
    params.push(extra.metalFilter);
  }
  if (extra?.voucherTypeFilter) {
    clauses.push('v.voucher_type = ?');
    params.push(extra.voucherTypeFilter);
  } else if (filter.transactionType && filter.transactionType !== 'ALL') {
    clauses.push('v.voucher_type = ?');
    params.push(filter.transactionType);
  }
  return {
    whereSql: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '',
    params
  };
}

function buildOldJewelleryVoucherReport(
  db: Database.Database,
  filter: ReportFilter,
  start: string,
  end: string,
  opts: {
    reportType: 'OLD_GOLD_PURCHASE' | 'OLD_SILVER_PURCHASE' | 'EXCHANGE_REGISTER';
    title: string;
    metalFilter?: string;
    voucherTypeFilter?: string;
  }
): ReportResult {
  const { whereSql, params } = buildVoucherWhere(filter, start, end, opts);
  const rowsRaw = db
    .prepare(
      `SELECT v.*, b.bill_number
       FROM old_jewellery_vouchers v
       LEFT JOIN bills b ON b.id = v.bill_id
       ${whereSql}
       ORDER BY v.id DESC`
    )
    .all(...params) as Array<{
    id: number;
    voucher_no: string;
    voucher_type: string;
    bill_id: number | null;
    bill_number: string | null;
    voucher_date: string;
    customer_name: string;
    customer_phone: string;
    metal_type: string;
    purity: string;
    description: string;
    gross_weight_mg: number;
    net_weight_mg: number;
    gross_value_paise: number;
    deduction_paise: number;
    final_value_paise: number;
  }>;

  let totGrossMg = 0;
  let totNetMg = 0;
  let totGrossVal = 0;
  let totDed = 0;
  let totFinal = 0;

  const rows: ReportRow[] = rowsRaw.map((v) => {
    const grossVal = v.gross_value_paise || v.final_value_paise + v.deduction_paise;
    totGrossMg += v.gross_weight_mg;
    totNetMg += v.net_weight_mg;
    totGrossVal += grossVal;
    totDed += v.deduction_paise;
    totFinal += v.final_value_paise;
    return {
      _billId: v.bill_id,
      voucher_no: v.voucher_no,
      voucher_type: v.voucher_type,
      bill_number: v.bill_number ?? '-',
      voucher_date: v.voucher_date,
      customer_name: v.customer_name,
      metal_purity: `${v.metal_type} ${v.purity}`,
      description: v.description,
      gross_wt: formatMgAsGrams(v.gross_weight_mg, false),
      net_wt: formatMgAsGrams(v.net_weight_mg, false),
      gross_value: formatPaiseAsInr(grossVal),
      deduction: formatPaiseAsInr(v.deduction_paise),
      final_credit: formatPaiseAsInr(v.final_value_paise)
    };
  });

  return {
    reportType: opts.reportType,
    title: opts.title,
    subtitle:
      'Old jewellery purchases and bill-linked exchanges (separate from supplier bullion purchases and sales).',
    startDate: start,
    endDate: end,
    transactionCount: rowsRaw.length,
    summaryMetrics: [
      { label: 'Entries', value: String(rowsRaw.length) },
      { label: 'Total Gross Wt', value: formatMgAsGrams(totGrossMg) },
      { label: 'Total Net Wt', value: formatMgAsGrams(totNetMg) },
      { label: 'Gross Exch. Value', value: formatPaiseAsInr(totGrossVal) },
      { label: 'Total Deduction', value: formatPaiseAsInr(totDed), tone: 'amber' },
      { label: 'Final Exchange Credit', value: formatPaiseAsInr(totFinal), tone: 'emerald' }
    ],
    columns: [
      { key: 'voucher_no', label: 'Voucher No' },
      { key: 'voucher_type', label: 'Type' },
      { key: 'bill_number', label: 'Linked Bill' },
      { key: 'voucher_date', label: 'Date' },
      { key: 'customer_name', label: 'Customer' },
      { key: 'metal_purity', label: 'Metal/Purity' },
      { key: 'description', label: 'Item' },
      { key: 'gross_wt', label: 'Gross (g)', align: 'right' },
      { key: 'net_wt', label: 'Net (g)', align: 'right' },
      { key: 'gross_value', label: 'Gross Value', align: 'right' },
      { key: 'deduction', label: 'Deduction', align: 'right' },
      { key: 'final_credit', label: 'Final Credit', align: 'right' }
    ],
    rows,
    totalsRow: {
      voucher_no: `Total (${rowsRaw.length})`,
      gross_wt: formatMgAsGrams(totGrossMg, false),
      net_wt: formatMgAsGrams(totNetMg, false),
      gross_value: formatPaiseAsInr(totGrossVal),
      deduction: formatPaiseAsInr(totDed),
      final_credit: formatPaiseAsInr(totFinal)
    }
  };
}

function buildGroupedExchangeReport(
  db: Database.Database,
  filter: ReportFilter,
  start: string,
  end: string,
  groupMode: 'METAL' | 'PURITY' | 'CUSTOMER' | 'DAILY' | 'MONTHLY'
): ReportResult {
  const { whereSql, params } = buildVoucherWhere(filter, start, end);
  const groupExpr =
    groupMode === 'METAL'
      ? 'v.metal_type'
      : groupMode === 'PURITY'
        ? "v.metal_type || ' ' || v.purity"
        : groupMode === 'CUSTOMER'
          ? 'v.customer_name'
          : groupMode === 'DAILY'
            ? 'v.voucher_date'
            : 'substr(v.voucher_date, 1, 7)';

  const grouped = db
    .prepare(
      `SELECT
         ${groupExpr} AS group_key,
         COUNT(*) AS entry_count,
         COALESCE(SUM(v.gross_weight_mg), 0) AS gross_wt_mg,
         COALESCE(SUM(v.net_weight_mg), 0) AS net_wt_mg,
         COALESCE(SUM(CASE WHEN v.gross_value_paise > 0 THEN v.gross_value_paise ELSE v.final_value_paise + v.deduction_paise END), 0) AS gross_val_paise,
         COALESCE(SUM(v.deduction_paise), 0) AS ded_paise,
         COALESCE(SUM(v.final_value_paise), 0) AS final_paise
       FROM old_jewellery_vouchers v
       LEFT JOIN bills b ON b.id = v.bill_id
       ${whereSql}
       GROUP BY group_key
       ORDER BY final_paise DESC, group_key DESC`
    )
    .all(...params) as Array<{
    group_key: string;
    entry_count: number;
    gross_wt_mg: number;
    net_wt_mg: number;
    gross_val_paise: number;
    ded_paise: number;
    final_paise: number;
  }>;

  let totCount = 0;
  let totGrossMg = 0;
  let totNetMg = 0;
  let totGrossVal = 0;
  let totDed = 0;
  let totFinal = 0;

  const rows: ReportRow[] = grouped.map((g) => {
    totCount += g.entry_count;
    totGrossMg += g.gross_wt_mg;
    totNetMg += g.net_wt_mg;
    totGrossVal += g.gross_val_paise;
    totDed += g.ded_paise;
    totFinal += g.final_paise;
    return {
      group_key: g.group_key,
      entry_count: g.entry_count,
      gross_wt: formatMgAsGrams(g.gross_wt_mg, false),
      net_wt: formatMgAsGrams(g.net_wt_mg, false),
      gross_value: formatPaiseAsInr(g.gross_val_paise),
      deduction: formatPaiseAsInr(g.ded_paise),
      final_credit: formatPaiseAsInr(g.final_paise)
    };
  });

  const metaMap: Record<
    typeof groupMode,
    { reportType: ReportResult['reportType']; title: string; colLabel: string }
  > = {
    METAL: { reportType: 'METAL_WISE_EXCHANGE', title: 'Metal-wise Exchange Report', colLabel: 'Metal' },
    PURITY: { reportType: 'PURITY_WISE_WEIGHT', title: 'Purity-wise Weight Report', colLabel: 'Metal & Purity' },
    CUSTOMER: { reportType: 'CUSTOMER_EXCHANGE_HISTORY', title: 'Customer-wise Exchange History', colLabel: 'Customer' },
    DAILY: { reportType: 'DAILY_EXCHANGE_SUMMARY', title: 'Daily Exchange Summary', colLabel: 'Date' },
    MONTHLY: { reportType: 'MONTHLY_EXCHANGE_SUMMARY', title: 'Monthly Exchange Summary', colLabel: 'Month' }
  };
  const meta = metaMap[groupMode];

  return {
    reportType: meta.reportType,
    title: meta.title,
    subtitle: 'Aggregated old jewellery purchase & exchange summary from SQLite vouchers.',
    startDate: start,
    endDate: end,
    transactionCount: totCount,
    summaryMetrics: [
      { label: 'Entries', value: String(totCount) },
      { label: 'Total Gross Wt', value: formatMgAsGrams(totGrossMg) },
      { label: 'Total Net Wt', value: formatMgAsGrams(totNetMg) },
      { label: 'Gross Exch. Value', value: formatPaiseAsInr(totGrossVal) },
      { label: 'Total Deduction', value: formatPaiseAsInr(totDed), tone: 'amber' },
      { label: 'Final Exchange Credit', value: formatPaiseAsInr(totFinal), tone: 'emerald' }
    ],
    columns: [
      { key: 'group_key', label: meta.colLabel },
      { key: 'entry_count', label: 'Entries', align: 'right' },
      { key: 'gross_wt', label: 'Gross Wt (g)', align: 'right' },
      { key: 'net_wt', label: 'Net Wt (g)', align: 'right' },
      { key: 'gross_value', label: 'Gross Value', align: 'right' },
      { key: 'deduction', label: 'Deduction', align: 'right' },
      { key: 'final_credit', label: 'Final Credit', align: 'right' }
    ],
    rows,
    totalsRow: {
      group_key: 'Total',
      entry_count: String(totCount),
      gross_wt: formatMgAsGrams(totGrossMg, false),
      net_wt: formatMgAsGrams(totNetMg, false),
      gross_value: formatPaiseAsInr(totGrossVal),
      deduction: formatPaiseAsInr(totDed),
      final_credit: formatPaiseAsInr(totFinal)
    }
  };
}
