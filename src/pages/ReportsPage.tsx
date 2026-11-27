import { useCallback, useEffect, useState } from 'react';
import {
  FileSpreadsheet,
  FileText,
  Plus,
  Printer,
  RotateCcw,
  Search
} from 'lucide-react';
import { getKolkataDateString } from '@shared/businessDate';
import type { ExcelExportKind, ReportFilter, ReportResult, ReportType } from '@shared/types';
import { parseGramsToMg, parseRupeesToPaise } from '@shared/units';

const EXCEL_EXPORTS: Array<{ kind: ExcelExportKind; label: string }> = [
  { kind: 'SALES_REGISTER', label: 'Sales Register' },
  { kind: 'PURCHASE_REGISTER', label: 'Purchase Register' },
  { kind: 'QUOTATIONS', label: 'Quotations' },
  { kind: 'CUSTOMER_KHATA', label: 'Customer Khata' },
  { kind: 'PAYMENTS', label: 'Payments' },
  { kind: 'OUTSTANDING_BALANCES', label: 'Outstanding Balances' },
  { kind: 'DAILY_SUMMARY', label: 'Daily Summary' },
  { kind: 'MONTHLY_SUMMARY', label: 'Monthly Summary' },
  { kind: 'SUPPLIER_LEDGER', label: 'Supplier Ledger' },
  { kind: 'OLD_GOLD_PURCHASE', label: 'Old Gold Purchase' },
  { kind: 'OLD_SILVER_PURCHASE', label: 'Old Silver Purchase' },
  { kind: 'EXCHANGE_REGISTER', label: 'Exchange Register' },
  { kind: 'METAL_WISE_EXCHANGE', label: 'Metal-wise Exchange' },
  { kind: 'PURITY_WISE_WEIGHT', label: 'Purity-wise Weight' },
  { kind: 'CUSTOMER_EXCHANGE_HISTORY', label: 'Customer Exchange' },
  { kind: 'DAILY_EXCHANGE_SUMMARY', label: 'Daily Exchange' },
  { kind: 'MONTHLY_EXCHANGE_SUMMARY', label: 'Monthly Exchange' }
];

interface ReportsPageProps {
  onPreviewBillPdf?: (billId: number) => Promise<void>;
  onPreviewQuotationPdf?: (quotationId: number) => Promise<void>;
}

const REPORT_TABS: Array<{ id: ReportType; label: string }> = [
  { id: 'DAILY_SALES', label: 'Daily Sales' },
  { id: 'MONTHLY_SALES', label: 'Monthly Sales' },
  { id: 'YEARLY_SALES', label: 'Yearly Sales' },
  { id: 'QUOTATION', label: 'Quotations' },
  { id: 'CONVERTED_QUOTATION', label: 'Converted Quotes' },
  { id: 'PURCHASE', label: 'Purchases' },
  { id: 'CUSTOMER_LEDGER', label: 'Customer Ledger' },
  { id: 'PAYMENT_COLLECTION', label: 'Payments' },
  { id: 'OUTSTANDING', label: 'Outstanding' },
  { id: 'ITEM_WISE_SALES', label: 'Item-wise Sales' },
  { id: 'OLD_GOLD_PURCHASE', label: 'Old Gold Purchase' },
  { id: 'OLD_SILVER_PURCHASE', label: 'Old Silver Purchase' },
  { id: 'EXCHANGE_REGISTER', label: 'Exchange Register' },
  { id: 'METAL_WISE_EXCHANGE', label: 'Metal Exchange' },
  { id: 'PURITY_WISE_WEIGHT', label: 'Purity Weight' },
  { id: 'CUSTOMER_EXCHANGE_HISTORY', label: 'Customer Exchange' },
  { id: 'DAILY_EXCHANGE_SUMMARY', label: 'Daily Exchange' },
  { id: 'MONTHLY_EXCHANGE_SUMMARY', label: 'Monthly Exchange' }
];

function getTransactionTypeOptions(reportType: ReportType): string[] {
  switch (reportType) {
    case 'DAILY_SALES':
    case 'MONTHLY_SALES':
    case 'YEARLY_SALES':
    case 'ITEM_WISE_SALES':
      return ['ALL', 'SALE', 'RETURN', 'CANCEL'];
    case 'QUOTATION':
      return ['ALL', 'DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'CONVERTED'];
    case 'CUSTOMER_LEDGER':
      return ['ALL', 'DEBIT', 'CREDIT', 'CANCEL', 'RETURN'];
    case 'PURCHASE':
    case 'PAYMENT_COLLECTION':
      return ['ALL', 'CASH', 'UPI', 'CARD', 'BANK_TRANSFER'];
    case 'OLD_GOLD_PURCHASE':
    case 'OLD_SILVER_PURCHASE':
    case 'METAL_WISE_EXCHANGE':
    case 'PURITY_WISE_WEIGHT':
    case 'CUSTOMER_EXCHANGE_HISTORY':
    case 'DAILY_EXCHANGE_SUMMARY':
    case 'MONTHLY_EXCHANGE_SUMMARY':
      return ['ALL', 'DIRECT_PURCHASE', 'EXCHANGE'];
    default:
      return ['ALL'];
  }
}

export function ReportsPage({
  onPreviewBillPdf,
  onPreviewQuotationPdf
}: ReportsPageProps) {
  const todayIst = getKolkataDateString();

  const [reportType, setReportType] = useState<ReportType>('DAILY_SALES');
  const [startDate, setStartDate] = useState<string>(todayIst);
  const [endDate, setEndDate] = useState<string>(todayIst);
  const [customerName, setCustomerName] = useState('');
  const [customerMobile, setCustomerMobile] = useState('');
  const [billNumber, setBillNumber] = useState('');
  const [quotationNumber, setQuotationNumber] = useState('');
  const [supplierName, setSupplierName] = useState('');
  const [transactionType, setTransactionType] = useState('ALL');

  const [report, setReport] = useState<ReportResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ text: string; isError?: boolean } | null>(null);

  // Quick purchase entry state (for Purchase Report)
  const [showPurchaseForm, setShowPurchaseForm] = useState(false);
  const [pSupplier, setPSupplier] = useState('');
  const [pPhone, setPPhone] = useState('');
  const [pInvoiceRef, setPInvoiceRef] = useState('');
  const [pDate, setPDate] = useState(todayIst);
  const [pMetal, setPMetal] = useState('GOLD');
  const [pPurity, setPPurity] = useState('24K');
  const [pWeightG, setPWeightG] = useState('');
  const [pTaxableRs, setPTaxableRs] = useState('');
  const [pGstRs, setPGstRs] = useState('');
  const [pPaidRs, setPPaidRs] = useState('');
  const [pMode, setPMode] = useState('CASH');

  const buildFilter = useCallback(
    (): ReportFilter => ({
      reportType,
      startDate,
      endDate,
      customerName,
      customerMobile,
      billNumber,
      quotationNumber,
      supplierName,
      transactionType
    }),
    [
      reportType,
      startDate,
      endDate,
      customerName,
      customerMobile,
      billNumber,
      quotationNumber,
      supplierName,
      transactionType
    ]
  );

  const loadReport = useCallback(async () => {
    setLoading(true);
    try {
      const res = await window.billingApi.generateReport(buildFilter());
      setReport(res);
    } catch (err) {
      setStatusMsg({
        text: err instanceof Error ? err.message : 'Failed to load report.',
        isError: true
      });
    } finally {
      setLoading(false);
    }
  }, [buildFilter]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  function handleSelectTab(nextType: ReportType) {
    setReportType(nextType);
    setTransactionType('ALL');
    setStatusMsg(null);
  }

  function handleResetFilters() {
    const t = getKolkataDateString();
    setStartDate(t);
    setEndDate(t);
    setCustomerName('');
    setCustomerMobile('');
    setBillNumber('');
    setQuotationNumber('');
    setSupplierName('');
    setTransactionType('ALL');
    setStatusMsg(null);
  }

  async function handleExportExcel() {
    setStatusMsg(null);
    const res = await window.billingApi.exportReportExcel(buildFilter());
    if (res.ok && res.filePath) {
      setStatusMsg({ text: `Exported Excel workbook to ${res.filePath}` });
    }
  }

  async function handleExportPdf() {
    setStatusMsg(null);
    const res = await window.billingApi.exportReportPdf(buildFilter());
    if (res.ok && res.filePath) {
      setStatusMsg({ text: `Exported PDF report to ${res.filePath}` });
    }
  }

  async function handlePrint() {
    setStatusMsg(null);
    const res = await window.billingApi.printReport(buildFilter());
    if (res.ok) {
      setStatusMsg({ text: 'Sent report to printer.' });
    }
  }

  async function handleExportWorkbook(kind: ExcelExportKind) {
    setStatusMsg(null);
    const res = await window.billingApi.exportExcelWorkbook({
      kind,
      startDate,
      endDate,
      supplierName
    });
    if (res.ok && res.filePath) {
      setStatusMsg({ text: `Exported ${kind.replaceAll('_', ' ')} to ${res.filePath}` });
    } else if (!res.canceled && res.error) {
      setStatusMsg({ text: res.error, isError: true });
    }
  }

  async function handleCreatePurchase(e: React.FormEvent) {
    e.preventDefault();
    setStatusMsg(null);
    try {
      const created = await window.billingApi.createPurchase({
        supplier_name: pSupplier,
        supplier_phone: pPhone,
        invoice_ref: pInvoiceRef,
        purchase_date: pDate,
        metal_type: pMetal,
        purity: pPurity,
        weight_mg: parseGramsToMg(pWeightG.trim() || '0'),
        taxable_paise: parseRupeesToPaise(pTaxableRs.trim() || '0'),
        gst_paise: parseRupeesToPaise(pGstRs.trim() || '0'),
        paid_paise: parseRupeesToPaise(pPaidRs.trim() || '0'),
        payment_mode: pMode
      });
      setStatusMsg({ text: `Recorded purchase ${created.purchase.purchase_no}` });
      setShowPurchaseForm(false);
      setPSupplier('');
      setPPhone('');
      setPInvoiceRef('');
      setPWeightG('');
      setPTaxableRs('');
      setPGstRs('');
      setPPaidRs('');
      await loadReport();
    } catch (err) {
      setStatusMsg({
        text: err instanceof Error ? err.message : 'Failed to save purchase.',
        isError: true
      });
    }
  }

  const txOptions = getTransactionTypeOptions(reportType);

  return (
    <div className="space-y-5">
      {/* Header & Export Actions */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-stone-900">
            Reports &amp; Historical Search (रिपोर्ट्स)
          </h1>
          <p className="text-sm text-stone-500">
            Today&apos;s IST report loads by default. Search any past date, quotation, bill, or
            customer ledger.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {reportType === 'PURCHASE' && (
            <button
              type="button"
              onClick={() => setShowPurchaseForm((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs font-semibold text-stone-800 hover:bg-stone-50"
            >
              <Plus className="h-4 w-4" />
              Record Purchase
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleExportExcel()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
          >
            <FileSpreadsheet className="h-4 w-4" />
            Export Excel
          </button>
          <button
            type="button"
            onClick={() => void handleExportPdf()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-semibold text-stone-950 hover:bg-amber-400"
          >
            <FileText className="h-4 w-4" />
            Export PDF
          </button>
          <button
            type="button"
            onClick={() => void handlePrint()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-stone-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-stone-800"
          >
            <Printer className="h-4 w-4" />
            Print
          </button>
        </div>
      </div>

      {/* Report Type Tabs */}
      <div className="flex flex-wrap gap-1.5 rounded-xl border border-stone-200 bg-white p-2 shadow-xs">
        {REPORT_TABS.map((tab) => {
          const active = reportType === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => handleSelectTab(tab.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                active
                  ? 'bg-amber-500 text-stone-950'
                  : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Filters Panel */}
      <div className="rounded-xl border border-stone-200 bg-white p-4 shadow-xs">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-stone-600">
            <Search className="h-3.5 w-3.5" />
            Search &amp; Filters
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                const t = getKolkataDateString();
                setStartDate(t);
                setEndDate(t);
              }}
              className="rounded border border-stone-300 px-2 py-1 text-[11px] font-medium text-stone-700 hover:bg-stone-100"
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => {
                const t = getKolkataDateString();
                setStartDate(`${t.slice(0, 7)}-01`);
                setEndDate(t);
              }}
              className="rounded border border-stone-300 px-2 py-1 text-[11px] font-medium text-stone-700 hover:bg-stone-100"
            >
              This Month
            </button>
            <button
              type="button"
              onClick={() => {
                const t = getKolkataDateString();
                setStartDate(`${t.slice(0, 4)}-01-01`);
                setEndDate(t);
              }}
              className="rounded border border-stone-300 px-2 py-1 text-[11px] font-medium text-stone-700 hover:bg-stone-100"
            >
              This Year
            </button>
            <button
              type="button"
              onClick={() => {
                setStartDate('');
                setEndDate('');
              }}
              className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-100"
            >
              All Dates
            </button>
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex items-center gap-1 rounded border border-stone-300 px-2 py-1 text-[11px] font-medium text-stone-600 hover:bg-stone-100"
            >
              <RotateCcw className="h-3 w-3" />
              Reset
            </button>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="block text-xs font-medium text-stone-600">Start Date</label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-stone-600">End Date</label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-stone-600">Customer Name</label>
            <input
              type="text"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="Search customer..."
              className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-stone-600">Customer Mobile</label>
            <input
              type="text"
              value={customerMobile}
              onChange={(e) => setCustomerMobile(e.target.value)}
              placeholder="e.g. 98765..."
              className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-stone-600">Bill Number</label>
            <input
              type="text"
              value={billNumber}
              onChange={(e) => setBillNumber(e.target.value)}
              placeholder="e.g. INV-0001"
              className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-stone-600">Quotation Number</label>
            <input
              type="text"
              value={quotationNumber}
              onChange={(e) => setQuotationNumber(e.target.value)}
              placeholder="e.g. QTN-0001"
              className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-stone-600">Supplier Name</label>
            <input
              type="text"
              value={supplierName}
              onChange={(e) => setSupplierName(e.target.value)}
              placeholder="For purchase report..."
              className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-stone-600">Transaction Type</label>
            <select
              value={transactionType}
              onChange={(e) => setTransactionType(e.target.value)}
              className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
            >
              {txOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Dedicated 9-Option Excel Export Center */}
      <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3.5 shadow-xs">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-emerald-900">
            Excel Export Center (.xlsx) — Uses Selected Date Range / All Dates
          </span>
          <span className="text-[11px] text-emerald-800">
            SQLite remains primary source of truth
          </span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {EXCEL_EXPORTS.map((item) => (
            <button
              key={item.kind}
              type="button"
              onClick={() => void handleExportWorkbook(item.kind)}
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2.5 py-1.5 text-xs font-medium text-emerald-900 hover:bg-emerald-100"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" />
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* Record Purchase Form */}
      {showPurchaseForm && reportType === 'PURCHASE' && (
        <form
          onSubmit={(e) => void handleCreatePurchase(e)}
          className="rounded-xl border border-amber-200 bg-amber-50/50 p-4 shadow-xs"
        >
          <h2 className="mb-3 text-sm font-bold text-stone-900">Record New Purchase</h2>
          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <input
              required
              placeholder="Supplier Name *"
              value={pSupplier}
              onChange={(e) => setPSupplier(e.target.value)}
              className="rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
            />
            <input
              placeholder="Supplier Phone"
              value={pPhone}
              onChange={(e) => setPPhone(e.target.value)}
              className="rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
            />
            <input
              placeholder="Supplier Invoice Ref"
              value={pInvoiceRef}
              onChange={(e) => setPInvoiceRef(e.target.value)}
              className="rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
            />
            <input
              type="date"
              value={pDate}
              onChange={(e) => setPDate(e.target.value)}
              className="rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
            />
            <input
              placeholder="Metal (GOLD/SILVER)"
              value={pMetal}
              onChange={(e) => setPMetal(e.target.value)}
              className="rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
            />
            <input
              placeholder="Purity (24K/22K)"
              value={pPurity}
              onChange={(e) => setPPurity(e.target.value)}
              className="rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
            />
            <input
              type="number"
              step="0.001"
              min="0"
              placeholder="Weight (g)"
              value={pWeightG}
              onChange={(e) => setPWeightG(e.target.value)}
              className="rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
            />
            <input
              required
              type="number"
              step="0.01"
              min="0"
              placeholder="Taxable (Rs) *"
              value={pTaxableRs}
              onChange={(e) => setPTaxableRs(e.target.value)}
              className="rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
            />
            <input
              type="number"
              step="0.01"
              min="0"
              placeholder="GST (Rs)"
              value={pGstRs}
              onChange={(e) => setPGstRs(e.target.value)}
              className="rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
            />
            <input
              type="number"
              step="0.01"
              min="0"
              placeholder="Paid (Rs)"
              value={pPaidRs}
              onChange={(e) => setPPaidRs(e.target.value)}
              className="rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
            />
            <select
              value={pMode}
              onChange={(e) => setPMode(e.target.value)}
              className="rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="CASH">CASH</option>
              <option value="UPI">UPI</option>
              <option value="CARD">CARD</option>
              <option value="BANK_TRANSFER">BANK_TRANSFER</option>
            </select>
            <button
              type="submit"
              className="rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-stone-800"
            >
              Save Purchase
            </button>
          </div>
        </form>
      )}

      {statusMsg && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs ${
            statusMsg.isError
              ? 'border-rose-200 bg-rose-50 text-rose-900'
              : 'border-emerald-200 bg-emerald-50 text-emerald-900'
          }`}
        >
          {statusMsg.text}
        </div>
      )}

      {/* Summary Cards */}
      {report && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {report.summaryMetrics.map((m) => (
            <div key={m.label} className="rounded-xl border border-stone-200 bg-white p-4 shadow-xs">
              <p className="text-[11px] font-medium uppercase text-stone-500">{m.label}</p>
              <p
                className={`mt-1 font-mono text-lg font-bold ${
                  m.tone === 'emerald'
                    ? 'text-emerald-700'
                    : m.tone === 'amber'
                      ? 'text-amber-700'
                      : m.tone === 'rose'
                        ? 'text-rose-700'
                        : 'text-stone-900'
                }`}
              >
                {m.value}
              </p>
            </div>
          ))}
        </div>
      )}

      {report?.profitNotice && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
          {report.profitNotice}
        </div>
      )}

      {/* Results Table */}
      <div className="overflow-x-auto rounded-xl border border-stone-200 bg-white shadow-xs">
        <div className="flex items-center justify-between border-b border-stone-200 px-4 py-2.5">
          <div>
            <h2 className="text-sm font-semibold text-stone-900">{report?.title ?? 'Report'}</h2>
            <p className="text-xs text-stone-500">{report?.subtitle}</p>
          </div>
          <span className="font-mono text-xs text-stone-500">
            {report ? `${report.transactionCount} record(s)` : ''}
          </span>
        </div>

        <table className="w-full text-left text-xs">
          <thead className="border-b border-stone-200 bg-stone-50 text-[11px] uppercase text-stone-500">
            <tr>
              {(report?.columns ?? []).map((col) => (
                <th
                  key={col.key}
                  className={`px-3 py-2.5 ${col.align === 'right' ? 'text-right' : 'text-left'}`}
                >
                  {col.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {loading ? (
              <tr>
                <td
                  colSpan={Math.max(report?.columns.length ?? 1, 1)}
                  className="px-4 py-8 text-center text-stone-400"
                >
                  Loading report...
                </td>
              </tr>
            ) : !report || report.rows.length === 0 ? (
              <tr>
                <td
                  colSpan={Math.max(report?.columns.length ?? 1, 1)}
                  className="px-4 py-8 text-center text-stone-400"
                >
                  No records match the selected filters.
                </td>
              </tr>
            ) : (
              report.rows.map((row, idx) => {
                const canPreviewBill = Boolean(row._billId && onPreviewBillPdf);
                const canPreviewQuote = Boolean(row._quotationId && onPreviewQuotationPdf);
                const clickable = canPreviewBill || canPreviewQuote;
                return (
                  <tr
                    key={idx}
                    onClick={() => {
                      if (row._billId && onPreviewBillPdf) {
                        void onPreviewBillPdf(row._billId);
                      } else if (row._quotationId && onPreviewQuotationPdf) {
                        void onPreviewQuotationPdf(row._quotationId);
                      }
                    }}
                    className={clickable ? 'cursor-pointer hover:bg-amber-50/60' : undefined}
                  >
                    {report.columns.map((col) => (
                      <td
                        key={col.key}
                        className={`px-3 py-2.5 ${
                          col.align === 'right' ? 'text-right font-mono' : 'text-left'
                        }`}
                      >
                        {row[col.key] ?? '-'}
                      </td>
                    ))}
                  </tr>
                );
              })
            )}
          </tbody>
          {report?.totalsRow && report.rows.length > 0 && (
            <tfoot className="border-t-2 border-stone-300 bg-stone-50 font-semibold text-stone-900">
              <tr>
                {report.columns.map((col) => (
                  <td
                    key={col.key}
                    className={`px-3 py-2.5 ${
                      col.align === 'right' ? 'text-right font-mono' : 'text-left'
                    }`}
                  >
                    {report.totalsRow?.[col.key] ?? ''}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}
