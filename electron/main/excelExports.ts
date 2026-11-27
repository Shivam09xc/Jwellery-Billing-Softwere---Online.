import path from 'node:path';
import { app, dialog } from 'electron';
import * as XLSX from 'xlsx';
import { computeKhataStatement } from '@shared/khata';
import type {
  Bill,
  Customer,
  ExcelExportRequest,
  ExcelExportResult,
  LedgerEntry,
  PurchaseRecord
} from '@shared/types';
import { getDbInstance, getShop } from './db';
import { generateReport } from './reports';

const IST_DATE = (col: string) => `date(${col}, '+5 hours', '+30 minutes')`;
const IST_MONTH = (col: string) => `strftime('%Y-%m', ${col}, '+5 hours', '+30 minutes')`;

const inr = (paise: number): number => Number((paise / 100).toFixed(2));
const grams = (mg: number): number => Number((mg / 1000).toFixed(3));

function sanitizeSheetName(name: string, fallback = 'Sheet'): string {
  const cleaned = name.replace(/[\\/*?:[\]]/g, '_').trim();
  return (cleaned || fallback).slice(0, 31);
}

function addDateClause(
  clauses: string[],
  params: unknown[],
  expr: string,
  startDate?: string,
  endDate?: string
): void {
  const s = (startDate ?? '').trim();
  const e = (endDate ?? '').trim();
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

function appendFormattedSheet(
  wb: XLSX.WorkBook,
  rawName: string,
  aoa: Array<Array<string | number>>,
  currencyCols: number[] = [],
  weightCols: number[] = []
): void {
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const maxCols = aoa.reduce((m, r) => Math.max(m, r.length), 0);
  const widths: Array<{ wch: number }> = [];
  for (let c = 0; c < maxCols; c++) {
    let w = 12;
    for (const row of aoa) {
      const val = row[c];
      if (val !== undefined && val !== null) {
        w = Math.max(w, String(val).length + 3);
      }
    }
    widths.push({ wch: Math.min(w, 42) });
  }
  ws['!cols'] = widths;

  const range = XLSX.utils.decode_range(ws['!ref'] || 'A1');
  for (let r = range.s.r; r <= range.e.r; r++) {
    for (const c of currencyCols) {
      const cell = ws[XLSX.utils.encode_cell({ r, c })];
      if (cell && typeof cell.v === 'number') {
        cell.z = '#,##0.00';
      }
    }
    for (const c of weightCols) {
      const cell = ws[XLSX.utils.encode_cell({ r, c })];
      if (cell && typeof cell.v === 'number') {
        cell.z = '0.000';
      }
    }
  }

  let sheetName = sanitizeSheetName(rawName);
  let suffix = 2;
  while (wb.SheetNames.includes(sheetName)) {
    const base = sanitizeSheetName(rawName, 'Sheet').slice(0, 27);
    sheetName = `${base}_${suffix++}`;
  }
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
}

function periodLabel(start?: string, end?: string): string {
  const s = (start ?? '').trim();
  const e = (end ?? '').trim();
  if (!s && !e) return 'All Time';
  return `${s || 'Start'} to ${e || 'Present'}`;
}

export async function exportExcelWorkbook(req: ExcelExportRequest): Promise<ExcelExportResult> {
  try {
    const db = getDbInstance();
    const shop = getShop();
    const wb = XLSX.utils.book_new();
    const start = (req.startDate ?? '').trim();
    const end = (req.endDate ?? '').trim();
    const rangeText = periodLabel(start, end);

    let defaultFile = `${req.kind.toLowerCase().replaceAll('_', '-')}.xlsx`;

    switch (req.kind) {
      case 'SALES_REGISTER': {
        const clauses: string[] = [];
        const params: unknown[] = [];
        addDateClause(clauses, params, IST_DATE('created_at'), start, end);
        if (req.customerId) {
          clauses.push('customer_id = ?');
          params.push(req.customerId);
        }
        const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
        const bills = db
          .prepare(`SELECT * FROM bills ${whereSql} ORDER BY id DESC`)
          .all(...params) as Bill[];

        let netSales = 0;
        let netGst = 0;
        let netPaid = 0;
        let netBalance = 0;
        const rows: Array<Array<string | number>> = [
          [shop.name, 'Sales Register', `Period: ${rangeText}`],
          [],
          [
            'Bill No',
            'Date (UTC)',
            'Type',
            'Customer',
            'Mobile',
            'Subtotal (INR)',
            'Discount (INR)',
            'GST (INR)',
            'Total (INR)',
            'Paid (INR)',
            'Balance (INR)',
            'Mode'
          ]
        ];

        for (const b of bills) {
          const sign = b.bill_type === 'SALE' ? 1 : -1;
          const gst = b.cgst_paise + b.sgst_paise + b.igst_paise;
          netSales += sign * b.total_paise;
          netGst += sign * gst;
          netPaid += sign * b.paid_paise;
          netBalance += sign * b.balance_paise;
          rows.push([
            b.bill_number,
            b.created_at,
            b.bill_type,
            b.customer_name,
            b.customer_phone || '-',
            inr(sign * b.subtotal_paise),
            inr(sign * b.discount_paise),
            inr(sign * gst),
            inr(sign * b.total_paise),
            inr(sign * b.paid_paise),
            inr(sign * b.balance_paise),
            b.payment_mode
          ]);
        }

        rows.push([
          `Total (${bills.length} bills)`,
          '',
          '',
          '',
          '',
          '',
          '',
          inr(netGst),
          inr(netSales),
          inr(netPaid),
          inr(netBalance),
          ''
        ]);

        appendFormattedSheet(wb, 'Sales Register', rows, [5, 6, 7, 8, 9, 10]);
        break;
      }

      case 'PURCHASE_REGISTER': {
        const clauses: string[] = [`status = 'ACTIVE'`];
        const params: unknown[] = [];
        addDateClause(clauses, params, 'purchase_date', start, end);
        if (req.supplierName?.trim()) {
          clauses.push('supplier_name LIKE ?');
          params.push(`%${req.supplierName.trim()}%`);
        }
        const purchases = db
          .prepare(
            `SELECT * FROM purchases WHERE ${clauses.join(' AND ')} ORDER BY purchase_date DESC, id DESC`
          )
          .all(...params) as PurchaseRecord[];

        let totWt = 0;
        let totTaxable = 0;
        let totGst = 0;
        let totTotal = 0;
        let totPaid = 0;
        let totPending = 0;

        const rows: Array<Array<string | number>> = [
          [shop.name, 'Purchase Register', `Period: ${rangeText}`],
          [],
          [
            'Purchase No',
            'Date',
            'Supplier',
            'Mobile',
            'Invoice Ref',
            'Metal',
            'Purity',
            'Net Weight (g)',
            'Taxable (INR)',
            'GST (INR)',
            'Total (INR)',
            'Paid (INR)',
            'Pending (INR)',
            'Mode'
          ]
        ];

        for (const p of purchases) {
          totWt += p.weight_mg;
          totTaxable += p.taxable_paise;
          totGst += p.gst_paise;
          totTotal += p.total_paise;
          totPaid += p.paid_paise;
          totPending += p.pending_paise;
          rows.push([
            p.purchase_no,
            p.purchase_date,
            p.supplier_name,
            p.supplier_phone || '-',
            p.invoice_ref || '-',
            p.metal_type,
            p.purity,
            grams(p.weight_mg),
            inr(p.taxable_paise),
            inr(p.gst_paise),
            inr(p.total_paise),
            inr(p.paid_paise),
            inr(p.pending_paise),
            p.payment_mode
          ]);
        }

        rows.push([
          `Total (${purchases.length} bills)`,
          '',
          '',
          '',
          '',
          '',
          '',
          grams(totWt),
          inr(totTaxable),
          inr(totGst),
          inr(totTotal),
          inr(totPaid),
          inr(totPending),
          ''
        ]);
        appendFormattedSheet(wb, 'Purchase Register', rows, [8, 9, 10, 11, 12], [7]);
        break;
      }

      case 'QUOTATIONS': {
        const clauses: string[] = [];
        const params: unknown[] = [];
        addDateClause(clauses, params, 'date', start, end);
        if (req.customerId) {
          clauses.push('customer_id = ?');
          params.push(req.customerId);
        }
        const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
        const quotes = db
          .prepare(`SELECT * FROM quotations ${whereSql} ORDER BY id DESC`)
          .all(...params) as Array<{
          quote_no: string;
          date: string;
          valid_till: string;
          customer_name: string;
          customer_phone: string;
          status: string;
          subtotal_paise: number;
          cgst_paise: number;
          sgst_paise: number;
          igst_paise: number;
          total_paise: number;
          advance_paise: number;
          converted_bill_id: number | null;
        }>;

        let totQuoted = 0;
        let totAdv = 0;
        const rows: Array<Array<string | number>> = [
          [shop.name, 'Quotations (Non-Sale Record)', `Period: ${rangeText}`],
          [],
          [
            'Quote No',
            'Date',
            'Valid Till',
            'Customer',
            'Mobile',
            'Status',
            'Subtotal (INR)',
            'GST (INR)',
            'Total (INR)',
            'Advance (INR)',
            'Converted Bill ID'
          ]
        ];
        for (const q of quotes) {
          totQuoted += q.total_paise;
          totAdv += q.advance_paise;
          rows.push([
            q.quote_no,
            q.date,
            q.valid_till,
            q.customer_name,
            q.customer_phone || '-',
            q.status,
            inr(q.subtotal_paise),
            inr(q.cgst_paise + q.sgst_paise + q.igst_paise),
            inr(q.total_paise),
            inr(q.advance_paise),
            q.converted_bill_id ?? '-'
          ]);
        }
        rows.push([
          `Total (${quotes.length} quotes)`,
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          inr(totQuoted),
          inr(totAdv),
          ''
        ]);
        appendFormattedSheet(wb, 'Quotations', rows, [6, 7, 8, 9]);
        break;
      }

      case 'CUSTOMER_KHATA': {
        const customers = req.customerId
          ? (db
              .prepare('SELECT * FROM customers WHERE id = ?')
              .all(req.customerId) as Customer[])
          : (db.prepare('SELECT * FROM customers ORDER BY name ASC').all() as Customer[]);

        if (customers.length === 0) {
          return { ok: false, error: 'No matching customers found to export.' };
        }

        const summaryRows: Array<Array<string | number>> = [
          [shop.name, 'Customer Khata Summary', `Period: ${rangeText}`],
          [],
          [
            'Customer ID',
            'Customer Name',
            'Phone',
            'Opening Balance (INR)',
            'Total Debit (INR)',
            'Total Credit (INR)',
            'Closing Balance (INR)',
            'Entries'
          ]
        ];

        const txRows: Array<Array<string | number>> = [
          [shop.name, 'Customer Khata Transactions', `Period: ${rangeText}`],
          [],
          [
            'Customer',
            'Date (UTC)',
            'Entry Type',
            'Mode',
            'Description',
            'Debit (INR)',
            'Credit (INR)',
            'Running Balance (INR)'
          ]
        ];

        let sumOpening = 0;
        let sumDebit = 0;
        let sumCredit = 0;
        let sumClosing = 0;

        for (const c of customers) {
          const prior = start
            ? (db
                .prepare(
                  `SELECT * FROM ledger_entries
                   WHERE customer_id = ? AND ${IST_DATE('created_at')} < ?
                   ORDER BY id ASC`
                )
                .all(c.id, start) as LedgerEntry[])
            : [];

          const pClauses = ['customer_id = ?'];
          const pParams: unknown[] = [c.id];
          addDateClause(pClauses, pParams, IST_DATE('created_at'), start, end);
          const periodEntries = db
            .prepare(
              `SELECT * FROM ledger_entries
               WHERE ${pClauses.join(' AND ')}
               ORDER BY id ASC`
            )
            .all(...pParams) as LedgerEntry[];

          const stmt = computeKhataStatement({
            priorEntries: prior,
            periodEntriesAsc: periodEntries
          });

          sumOpening += stmt.openingBalancePaise;
          sumDebit += stmt.totalDebitPaise;
          sumCredit += stmt.totalCreditPaise;
          sumClosing += stmt.closingBalancePaise;

          summaryRows.push([
            c.id,
            c.name,
            c.phone || '-',
            inr(stmt.openingBalancePaise),
            inr(stmt.totalDebitPaise),
            inr(stmt.totalCreditPaise),
            inr(stmt.closingBalancePaise),
            stmt.rows.length
          ]);

          if (req.customerId) {
            txRows.push([
              c.name,
              start || '-',
              'OPENING',
              '-',
              'Opening Balance',
              0,
              0,
              inr(stmt.openingBalancePaise)
            ]);
          }

          for (const r of stmt.rows) {
            txRows.push([
              c.name,
              r.entry.created_at,
              r.entry.entry_type,
              r.entry.payment_mode,
              r.entry.description,
              inr(r.debitPaise),
              inr(r.creditPaise),
              inr(r.runningBalancePaise)
            ]);
          }
        }

        summaryRows.push([
          `Total (${customers.length})`,
          '',
          '',
          inr(sumOpening),
          inr(sumDebit),
          inr(sumCredit),
          inr(sumClosing),
          ''
        ]);
        txRows.push([
          'Total',
          '',
          '',
          '',
          '',
          inr(sumDebit),
          inr(sumCredit),
          inr(sumClosing)
        ]);

        if (req.customerId && customers.length === 1) {
          defaultFile = `khata-${customers[0].name.replace(/[^a-zA-Z0-9_-]/g, '_')}.xlsx`;
        } else {
          defaultFile = 'all-customers-khata.xlsx';
        }
        appendFormattedSheet(wb, 'Khata Summary', summaryRows, [3, 4, 5, 6]);
        appendFormattedSheet(wb, 'Khata Transactions', txRows, [5, 6, 7]);
        break;
      }

      case 'PAYMENTS': {
        const clauses = [`l.entry_type = 'CREDIT'`];
        const params: unknown[] = [];
        addDateClause(clauses, params, IST_DATE('l.created_at'), start, end);
        if (req.customerId) {
          clauses.push('l.customer_id = ?');
          params.push(req.customerId);
        }
        const rowsRaw = db
          .prepare(
            `SELECT l.*, COALESCE(c.name, b.customer_name, 'Walk-in') AS customer_name,
                    COALESCE(c.phone, b.customer_phone, '') AS customer_phone,
                    COALESCE(b.bill_number, '-') AS bill_number
             FROM ledger_entries l
             LEFT JOIN customers c ON c.id = l.customer_id
             LEFT JOIN bills b ON b.id = l.bill_id
             WHERE ${clauses.join(' AND ')}
             ORDER BY l.id DESC`
          )
          .all(...params) as Array<
          LedgerEntry & { customer_name: string; customer_phone: string; bill_number: string }
        >;

        let total = 0;
        const rows: Array<Array<string | number>> = [
          [shop.name, 'Payments Received', `Period: ${rangeText}`],
          [],
          ['Date (UTC)', 'Customer', 'Mobile', 'Bill No', 'Payment Mode', 'Description', 'Amount (INR)']
        ];
        for (const r of rowsRaw) {
          total += r.amount_paise;
          rows.push([
            r.created_at,
            r.customer_name,
            r.customer_phone || '-',
            r.bill_number,
            r.payment_mode,
            r.description,
            inr(r.amount_paise)
          ]);
        }
        rows.push([`Total (${rowsRaw.length})`, '', '', '', '', '', inr(total)]);
        appendFormattedSheet(wb, 'Payments', rows, [6]);
        break;
      }

      case 'OUTSTANDING_BALANCES': {
        const custRowsRaw = db
          .prepare(
            `SELECT c.id, c.name, c.phone,
                    COALESCE(SUM(CASE WHEN l.entry_type = 'DEBIT' THEN l.amount_paise ELSE -l.amount_paise END), 0) AS balance_paise
             FROM customers c
             LEFT JOIN ledger_entries l ON l.customer_id = c.id
             GROUP BY c.id
             HAVING balance_paise > 0
             ORDER BY balance_paise DESC`
          )
          .all() as Array<{ id: number; name: string; phone: string; balance_paise: number }>;

        let totDue = 0;
        const rows: Array<Array<string | number>> = [
          [shop.name, 'Outstanding Customer Balances', `As of ${rangeText}`],
          [],
          ['Customer ID', 'Customer Name', 'Mobile', 'Outstanding Due (INR)']
        ];
        for (const c of custRowsRaw) {
          totDue += c.balance_paise;
          rows.push([c.id, c.name, c.phone || '-', inr(c.balance_paise)]);
        }
        rows.push([`Total (${custRowsRaw.length})`, '', '', inr(totDue)]);
        appendFormattedSheet(wb, 'Outstanding Balances', rows, [3]);
        break;
      }

      case 'DAILY_SUMMARY':
      case 'MONTHLY_SUMMARY': {
        const isMonthly = req.kind === 'MONTHLY_SUMMARY';
        const periodExpr = isMonthly ? IST_MONTH('created_at') : IST_DATE('created_at');
        const pPeriodExpr = isMonthly ? `substr(purchase_date, 1, 7)` : 'purchase_date';

        const bClauses: string[] = [];
        const bParams: unknown[] = [];
        addDateClause(bClauses, bParams, IST_DATE('created_at'), start, end);
        const bWhere = bClauses.length ? `WHERE ${bClauses.join(' AND ')}` : '';

        const salesRows = db
          .prepare(
            `SELECT ${periodExpr} AS period,
                    COUNT(*) AS bill_count,
                    COALESCE(SUM(CASE WHEN bill_type = 'SALE' THEN total_paise ELSE -total_paise END), 0) AS sales_paise,
                    COALESCE(SUM(CASE WHEN bill_type = 'SALE' THEN (cgst_paise + sgst_paise + igst_paise) ELSE -(cgst_paise + sgst_paise + igst_paise) END), 0) AS gst_paise
             FROM bills ${bWhere}
             GROUP BY period`
          )
          .all(...bParams) as Array<{
          period: string;
          bill_count: number;
          sales_paise: number;
          gst_paise: number;
        }>;

        const pClauses = [`status = 'ACTIVE'`];
        const pParams: unknown[] = [];
        addDateClause(pClauses, pParams, 'purchase_date', start, end);
        const purchaseRows = db
          .prepare(
            `SELECT ${pPeriodExpr} AS period, COALESCE(SUM(total_paise), 0) AS purchase_paise
             FROM purchases WHERE ${pClauses.join(' AND ')}
             GROUP BY period`
          )
          .all(...pParams) as Array<{ period: string; purchase_paise: number }>;

        const payClauses = [`entry_type = 'CREDIT'`];
        const payParams: unknown[] = [];
        addDateClause(payClauses, payParams, IST_DATE('created_at'), start, end);
        const payRows = db
          .prepare(
            `SELECT ${periodExpr} AS period, COALESCE(SUM(amount_paise), 0) AS paid_paise
             FROM ledger_entries WHERE ${payClauses.join(' AND ')}
             GROUP BY period`
          )
          .all(...payParams) as Array<{ period: string; paid_paise: number }>;

        const map = new Map<
          string,
          { bills: number; sales: number; gst: number; purchases: number; payments: number }
        >();
        const ensure = (p: string) => {
          let v = map.get(p);
          if (!v) {
            v = { bills: 0, sales: 0, gst: 0, purchases: 0, payments: 0 };
            map.set(p, v);
          }
          return v;
        };
        for (const r of salesRows) {
          const v = ensure(r.period);
          v.bills = r.bill_count;
          v.sales = r.sales_paise;
          v.gst = r.gst_paise;
        }
        for (const r of purchaseRows) {
          ensure(r.period).purchases = r.purchase_paise;
        }
        for (const r of payRows) {
          ensure(r.period).payments = r.paid_paise;
        }

        const periods = Array.from(map.keys()).sort().reverse();
        const rows: Array<Array<string | number>> = [
          [shop.name, isMonthly ? 'Monthly Summary' : 'Daily Summary', `Period: ${rangeText}`],
          [],
          [
            isMonthly ? 'Month (IST)' : 'Date (IST)',
            'Bills',
            'Gross Sales (INR)',
            'GST (INR)',
            'Purchases (INR)',
            'Payments Received (INR)'
          ]
        ];
        let tBills = 0;
        let tSales = 0;
        let tGst = 0;
        let tPurch = 0;
        let tPay = 0;
        for (const p of periods) {
          const v = map.get(p)!;
          tBills += v.bills;
          tSales += v.sales;
          tGst += v.gst;
          tPurch += v.purchases;
          tPay += v.payments;
          rows.push([p, v.bills, inr(v.sales), inr(v.gst), inr(v.purchases), inr(v.payments)]);
        }
        rows.push(['Total', tBills, inr(tSales), inr(tGst), inr(tPurch), inr(tPay)]);
        appendFormattedSheet(
          wb,
          isMonthly ? 'Monthly Summary' : 'Daily Summary',
          rows,
          [2, 3, 4, 5]
        );
        break;
      }

      case 'SUPPLIER_LEDGER': {
        const clauses = [`status = 'ACTIVE'`];
        const params: unknown[] = [];
        addDateClause(clauses, params, 'purchase_date', start, end);
        if (req.supplierName?.trim()) {
          clauses.push('supplier_name LIKE ?');
          params.push(`%${req.supplierName.trim()}%`);
        }

        const summaryRaw = db
          .prepare(
            `SELECT supplier_name, MAX(supplier_phone) AS supplier_phone,
                    COUNT(*) AS bill_count,
                    COALESCE(SUM(total_paise), 0) AS total_paise,
                    COALESCE(SUM(paid_paise), 0) AS paid_paise,
                    COALESCE(SUM(pending_paise), 0) AS pending_paise
             FROM purchases
             WHERE ${clauses.join(' AND ')}
             GROUP BY LOWER(TRIM(supplier_name))
             ORDER BY total_paise DESC`
          )
          .all(...params) as Array<{
          supplier_name: string;
          supplier_phone: string;
          bill_count: number;
          total_paise: number;
          paid_paise: number;
          pending_paise: number;
        }>;

        const sumRows: Array<Array<string | number>> = [
          [shop.name, 'Supplier Ledger Summary', `Period: ${rangeText}`],
          [],
          [
            'Supplier Name',
            'Mobile',
            'Bills',
            'Total Purchased (INR)',
            'Paid (INR)',
            'Pending (INR)'
          ]
        ];
        let tTot = 0;
        let tPaid = 0;
        let tPend = 0;
        for (const s of summaryRaw) {
          tTot += s.total_paise;
          tPaid += s.paid_paise;
          tPend += s.pending_paise;
          sumRows.push([
            s.supplier_name,
            s.supplier_phone || '-',
            s.bill_count,
            inr(s.total_paise),
            inr(s.paid_paise),
            inr(s.pending_paise)
          ]);
        }
        sumRows.push([`Total (${summaryRaw.length})`, '', '', inr(tTot), inr(tPaid), inr(tPend)]);
        appendFormattedSheet(wb, 'Supplier Summary', sumRows, [3, 4, 5]);

        const txRaw = db
          .prepare(
            `SELECT * FROM purchases WHERE ${clauses.join(' AND ')} ORDER BY purchase_date DESC, id DESC`
          )
          .all(...params) as PurchaseRecord[];
        const txRows: Array<Array<string | number>> = [
          [shop.name, 'Supplier Purchase Transactions', `Period: ${rangeText}`],
          [],
          [
            'Purchase No',
            'Date',
            'Supplier',
            'Invoice Ref',
            'Mode',
            'Total (INR)',
            'Paid (INR)',
            'Pending (INR)'
          ]
        ];
        for (const p of txRaw) {
          txRows.push([
            p.purchase_no,
            p.purchase_date,
            p.supplier_name,
            p.invoice_ref || '-',
            p.payment_mode,
            inr(p.total_paise),
            inr(p.paid_paise),
            inr(p.pending_paise)
          ]);
        }
        appendFormattedSheet(wb, 'Supplier Transactions', txRows, [5, 6, 7]);
        break;
      }

      case 'OLD_GOLD_PURCHASE':
      case 'OLD_SILVER_PURCHASE':
      case 'EXCHANGE_REGISTER':
      case 'METAL_WISE_EXCHANGE':
      case 'PURITY_WISE_WEIGHT':
      case 'CUSTOMER_EXCHANGE_HISTORY':
      case 'DAILY_EXCHANGE_SUMMARY':
      case 'MONTHLY_EXCHANGE_SUMMARY': {
        const rep = generateReport(
          {
            reportType: req.kind,
            startDate: start,
            endDate: end
          },
          db
        );
        const rows: Array<Array<string | number>> = [
          [shop.name, rep.title, `Period: ${rangeText}`],
          [],
          rep.summaryMetrics.map((m) => m.label),
          rep.summaryMetrics.map((m) => m.value),
          [],
          rep.columns.map((c) => c.label)
        ];

        const parseCell = (key: string, val: string | number | null | undefined): string | number => {
          if (typeof val === 'number') return val;
          const s = String(val ?? '');
          if (key === 'gross_wt' || key === 'net_wt') {
            const num = Number(s.replace(/[^0-9.-]/g, ''));
            return Number.isFinite(num) && s !== '-' ? num : s;
          }
          if (key === 'gross_value' || key === 'deduction' || key === 'final_credit') {
            const num = Number(s.replace(/[^0-9.-]/g, ''));
            return Number.isFinite(num) && s !== '-' ? num : s;
          }
          return s;
        };

        for (const r of rep.rows) {
          rows.push(rep.columns.map((c) => parseCell(c.key, r[c.key])));
        }
        if (rep.totalsRow) {
          rows.push(rep.columns.map((c) => parseCell(c.key, rep.totalsRow?.[c.key] ?? '')));
        }

        const currencyCols: number[] = [];
        const weightCols: number[] = [];
        rep.columns.forEach((c, idx) => {
          if (c.key === 'gross_wt' || c.key === 'net_wt') weightCols.push(idx);
          if (c.key === 'gross_value' || c.key === 'deduction' || c.key === 'final_credit') {
            currencyCols.push(idx);
          }
        });
        appendFormattedSheet(wb, rep.title, rows, currencyCols, weightCols);
        break;
      }
    }

    const saveResult = await dialog.showSaveDialog({
      title: 'Save Excel Workbook',
      defaultPath: path.join(app.getPath('documents'), defaultFile),
      filters: [{ name: 'Excel Workbook', extensions: ['xlsx'] }]
    });

    if (saveResult.canceled || !saveResult.filePath) {
      return { ok: false, canceled: true };
    }

    XLSX.writeFile(wb, saveResult.filePath);
    return { ok: true, filePath: saveResult.filePath };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to export Excel workbook.'
    };
  }
}
