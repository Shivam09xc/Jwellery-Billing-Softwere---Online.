import { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts';
import {
  Calendar,
  FileDown,
  FileText,
  HardDrive,
  IndianRupee,
  Printer,
  Receipt,
  Search,
  ShoppingBag,
  TrendingUp,
  Users,
  Wallet
} from 'lucide-react';
import { getKolkataDateString, msUntilNextKolkataMidnight } from '@shared/businessDate';
import type {
  Bill,
  ChartGranularity,
  DashboardSummary,
  DbHealthStatus,
  SalesChartPoint
} from '@shared/types';
import { formatPaiseAsInr } from '@shared/units';

interface DashboardPageProps {
  health: DbHealthStatus | null;
  summary: DashboardSummary | null;
  recentBills: Bill[];
  onPreviewBillPdf?: (billId: number) => Promise<void>;
}

export function DashboardPage({
  health,
  summary: initialSummary,
  recentBills,
  onPreviewBillPdf
}: DashboardPageProps) {
  const [businessDate, setBusinessDate] = useState<string>(() => getKolkataDateString());
  const [summary, setSummary] = useState<DashboardSummary | null>(initialSummary);
  const [granularity, setGranularity] = useState<ChartGranularity>('DAY');
  const [chartData, setChartData] = useState<SalesChartPoint[]>([]);
  const [rateDays, setRateDays] = useState<7 | 30>(7);
  const [rateSeries, setRateSeries] = useState<Array<{ date: string; gold22k: number }>>([]);
  const [billSearch, setBillSearch] = useState('');
  const [searchResults, setSearchResults] = useState<Bill[] | null>(null);
  const [printStatus, setPrintStatus] = useState<string | null>(null);

  // Sync with parent summary when today's date is active
  useEffect(() => {
    if (businessDate === getKolkataDateString() && initialSummary) {
      setSummary(initialSummary);
    }
  }, [businessDate, initialSummary]);

  // Fetch date-specific dashboard summary whenever businessDate or bills change
  useEffect(() => {
    let active = true;
    void window.billingApi.getDashboardSummary(businessDate).then((res) => {
      if (active) setSummary(res);
    });
    return () => {
      active = false;
    };
  }, [businessDate, recentBills]);

  // Midnight rollover (Asia/Kolkata) + sleep/wake 60s guard
  useEffect(() => {
    let lastKnownToday = getKolkataDateString();

    const checkRollover = () => {
      const currentIstToday = getKolkataDateString();
      if (currentIstToday !== lastKnownToday) {
        const wasViewingPreviousToday = businessDate === lastKnownToday;
        lastKnownToday = currentIstToday;
        if (wasViewingPreviousToday) {
          setBusinessDate(currentIstToday);
        }
      }
    };

    const midnightTimer = setTimeout(checkRollover, msUntilNextKolkataMidnight());
    const interval = setInterval(checkRollover, 60_000);
    return () => {
      clearTimeout(midnightTimer);
      clearInterval(interval);
    };
  }, [businessDate]);

  useEffect(() => {
    let active = true;
    void window.billingApi.getSalesChartSeries(granularity).then((rows) => {
      if (active) setChartData(rows);
    });
    return () => {
      active = false;
    };
  }, [granularity, recentBills, summary]);

  useEffect(() => {
    let active = true;
    void window.billingApi.getRateHistory(rateDays).then((rows) => {
      if (!active) return;
      const gold22 = rows
        .filter((r) => r.metal_type === 'GOLD' && r.purity === '22K')
        .map((r) => ({ date: r.effective_date, gold22k: r.rate_per_gram_paise }));
      setRateSeries(gold22);
    });
    return () => {
      active = false;
    };
  }, [rateDays, summary]);

  const displayedBills = searchResults ?? recentBills;
  const isToday = businessDate === getKolkataDateString();

  async function handleSearch(query: string) {
    setBillSearch(query);
    if (!query.trim()) {
      setSearchResults(null);
      return;
    }
    const rows = await window.billingApi.searchBills(query, 50);
    setSearchResults(rows);
  }

  async function handleSavePdf(billId: number, template: 'A4' | 'THERMAL_80MM') {
    setPrintStatus(null);
    const res = await window.billingApi.saveBillPdf(billId, template);
    if (res.ok && res.filePath) {
      setPrintStatus(`Saved PDF to ${res.filePath}`);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-stone-900">Smart Daily Dashboard (डैशबोर्ड)</h1>
          <p className="text-sm text-stone-500">
            Asia/Kolkata (IST) business date tracking • Historical data preserved across midnight.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 rounded-lg border border-stone-200 bg-white px-3 py-1.5 text-xs">
            <Calendar className="h-3.5 w-3.5 text-amber-600" />
            <span className="text-stone-500">Business Date (IST):</span>
            <input
              type="date"
              value={businessDate}
              onChange={(e) => setBusinessDate(e.target.value || getKolkataDateString())}
              className="font-mono font-semibold text-stone-900 outline-none"
            />
            {!isToday && (
              <button
                type="button"
                onClick={() => setBusinessDate(getKolkataDateString())}
                className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900"
              >
                Today
              </button>
            )}
          </div>
          {health && (
            <div className="flex items-center gap-2 rounded-lg border border-stone-200 bg-white px-3 py-1.5 text-xs text-stone-600">
              <HardDrive className="h-3.5 w-3.5 text-amber-600" />
              <span className="font-mono">SQLite v{health.schemaVersion}</span>
            </div>
          )}
        </div>
      </div>

      {/* Daily Section (6 KPIs) */}
      <div>
        <h2 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-stone-500">
          {isToday ? "Today's Business (Asia/Kolkata)" : `Business Date: ${businessDate}`}
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div className="rounded-xl border border-stone-200 bg-white p-4 shadow-xs">
            <div className="flex items-center justify-between text-stone-500">
              <span className="text-xs font-medium uppercase">Today&apos;s Sales</span>
              <IndianRupee className="h-4 w-4 text-amber-600" />
            </div>
            <p className="mt-1.5 font-mono text-xl font-bold text-stone-900">
              {formatPaiseAsInr(summary?.today_sales_paise ?? 0)}
            </p>
          </div>

          <div className="rounded-xl border border-stone-200 bg-white p-4 shadow-xs">
            <div className="flex items-center justify-between text-stone-500">
              <span className="text-xs font-medium uppercase">Today&apos;s Purchase</span>
              <ShoppingBag className="h-4 w-4 text-sky-600" />
            </div>
            <p className="mt-1.5 font-mono text-xl font-bold text-stone-900">
              {formatPaiseAsInr(summary?.today_purchase_paise ?? 0)}
            </p>
          </div>

          <div className="rounded-xl border border-stone-200 bg-white p-4 shadow-xs">
            <div className="flex items-center justify-between text-stone-500">
              <span className="text-xs font-medium uppercase">Today&apos;s Bills</span>
              <Receipt className="h-4 w-4 text-emerald-600" />
            </div>
            <p className="mt-1.5 font-mono text-xl font-bold text-stone-900">
              {summary?.today_bills_count ?? 0}
            </p>
          </div>

          <div className="rounded-xl border border-stone-200 bg-white p-4 shadow-xs">
            <div className="flex items-center justify-between text-stone-500">
              <span className="text-xs font-medium uppercase">Today&apos;s Quotations</span>
              <FileText className="h-4 w-4 text-purple-600" />
            </div>
            <p className="mt-1.5 font-mono text-xl font-bold text-stone-900">
              {summary?.today_quotations_count ?? 0}
            </p>
          </div>

          <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 shadow-xs">
            <div className="flex items-center justify-between text-emerald-800">
              <span className="text-xs font-medium uppercase">Today&apos;s Payments Received</span>
              <Wallet className="h-4 w-4 text-emerald-600" />
            </div>
            <p className="mt-1.5 font-mono text-xl font-bold text-emerald-900">
              {formatPaiseAsInr(summary?.today_payments_received_paise ?? 0)}
            </p>
          </div>

          <div className="rounded-xl border border-rose-200 bg-rose-50/40 p-4 shadow-xs">
            <div className="flex items-center justify-between text-rose-700">
              <span className="text-xs font-medium uppercase">Today&apos;s Outstanding</span>
              <Wallet className="h-4 w-4 text-rose-600" />
            </div>
            <p className="mt-1.5 font-mono text-xl font-bold text-rose-800">
              {formatPaiseAsInr(summary?.today_outstanding_paise ?? 0)}
            </p>
          </div>
        </div>
      </div>

      {/* Overall Section (4 KPIs) */}
      <div>
        <h2 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-stone-500">
          Overall Business (All Historical Records)
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-stone-200 bg-stone-900 p-4 text-white shadow-xs">
            <div className="flex items-center justify-between text-stone-400">
              <span className="text-xs font-medium uppercase">Overall Sales</span>
              <TrendingUp className="h-4 w-4 text-amber-400" />
            </div>
            <p className="mt-1.5 font-mono text-xl font-bold text-amber-300">
              {formatPaiseAsInr(summary?.overall_sales_paise ?? 0)}
            </p>
          </div>

          <div className="rounded-xl border border-stone-200 bg-stone-900 p-4 text-white shadow-xs">
            <div className="flex items-center justify-between text-stone-400">
              <span className="text-xs font-medium uppercase">Overall Purchase</span>
              <ShoppingBag className="h-4 w-4 text-sky-400" />
            </div>
            <p className="mt-1.5 font-mono text-xl font-bold text-white">
              {formatPaiseAsInr(summary?.overall_purchase_paise ?? 0)}
            </p>
          </div>

          <div className="rounded-xl border border-stone-200 bg-stone-900 p-4 text-white shadow-xs">
            <div className="flex items-center justify-between text-stone-400">
              <span className="text-xs font-medium uppercase">Overall Bills</span>
              <Receipt className="h-4 w-4 text-emerald-400" />
            </div>
            <p className="mt-1.5 font-mono text-xl font-bold text-white">
              {summary?.overall_bills_count ?? 0}
            </p>
          </div>

          <div className="rounded-xl border border-stone-200 bg-stone-900 p-4 text-white shadow-xs">
            <div className="flex items-center justify-between text-stone-400">
              <span className="text-xs font-medium uppercase">Overall Customers</span>
              <Users className="h-4 w-4 text-amber-400" />
            </div>
            <p className="mt-1.5 font-mono text-xl font-bold text-white">
              {summary?.overall_customers_count ?? 0}
            </p>
          </div>
        </div>
      </div>

      {/* Day / Month / Year Recharts Chart */}
      <div className="rounded-xl border border-stone-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-stone-800">Sales Trend</h2>
            <p className="text-xs text-stone-500">Refreshes automatically after every saved bill.</p>
          </div>
          <div className="inline-flex rounded-lg border border-stone-200 bg-stone-50 p-0.5 text-xs">
            {(['DAY', 'MONTH', 'YEAR'] as const).map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => setGranularity(g)}
                className={`rounded-md px-3 py-1 font-medium transition-colors ${
                  granularity === g
                    ? 'bg-amber-500 text-stone-950 shadow-xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                {g === 'DAY' ? 'Day' : g === 'MONTH' ? 'Month' : 'Year'}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4 h-64 w-full">
          {chartData.length === 0 ? (
            <div className="flex h-full items-center justify-center text-sm text-stone-400">
              No sales data yet. Save a bill to see the chart.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#57534e' }} />
                <YAxis
                  tick={{ fontSize: 11, fill: '#57534e' }}
                  tickFormatter={(paise: number) => `₹${Math.trunc(paise / 100)}`}
                />
                <Tooltip
                  formatter={(value) => [formatPaiseAsInr(Number(value ?? 0)), 'Sales']}
                />
                <Bar dataKey="sales_paise" fill="#f59e0b" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      {/* Rate History Chart (7 / 30 days) */}
      <div className="rounded-xl border border-stone-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-stone-800">Gold 22K Rate History</h2>
            <p className="text-xs text-stone-500">Saved daily rates per gram over time.</p>
          </div>
          <div className="inline-flex rounded-lg border border-stone-200 bg-stone-50 p-0.5 text-xs">
            {([7, 30] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setRateDays(d)}
                className={`rounded-md px-3 py-1 font-medium transition-colors ${
                  rateDays === d
                    ? 'bg-amber-500 text-stone-950 shadow-xs'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                {d} Days
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4 h-48 w-full">
          {rateSeries.length === 0 ? (
            <div className="flex h-full items-center justify-center text-sm text-stone-400">
              No saved Gold 22K rate history yet.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={rateSeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#57534e' }} />
                <YAxis
                  tick={{ fontSize: 11, fill: '#57534e' }}
                  tickFormatter={(paise: number) => `₹${Math.trunc(paise / 100)}`}
                />
                <Tooltip
                  formatter={(value) => [formatPaiseAsInr(Number(value ?? 0)), 'Gold 22K / g']}
                />
                <Line type="monotone" dataKey="gold22k" stroke="#d97706" strokeWidth={2} dot />
              </LineChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      {/* Bill History & Reprint */}
      <div className="rounded-xl border border-stone-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-stone-800">Bill History &amp; Reprint</h2>
            <p className="text-xs text-stone-500">
              Tap any bill row to open inside the built-in PDF Viewer, or print/export.
            </p>
          </div>
          <div className="relative w-64">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-stone-400" />
            <input
              type="text"
              value={billSearch}
              onChange={(e) => void handleSearch(e.target.value)}
              placeholder="Search bill no / customer..."
              className="w-full rounded-lg border border-stone-300 py-1.5 pr-3 pl-9 text-sm"
            />
          </div>
        </div>

        {printStatus && (
          <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
            {printStatus}
          </div>
        )}

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-stone-200 bg-stone-50 text-xs uppercase text-stone-500">
              <tr>
                <th className="px-3 py-2.5">Bill No</th>
                <th className="px-3 py-2.5">Customer</th>
                <th className="px-3 py-2.5 text-right">Total</th>
                <th className="px-3 py-2.5 text-right">Exchange</th>
                <th className="px-3 py-2.5 text-right">Paid</th>
                <th className="px-3 py-2.5 text-right">Balance</th>
                <th className="px-3 py-2.5 text-right">Print / PDF</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {displayedBills.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-6 text-center text-stone-400">
                    No bills found.
                  </td>
                </tr>
              ) : (
                displayedBills.map((bill) => (
                  <tr
                    key={bill.id}
                    onClick={() => onPreviewBillPdf && void onPreviewBillPdf(bill.id)}
                    className={
                      onPreviewBillPdf ? 'cursor-pointer hover:bg-amber-50/60' : undefined
                    }
                  >
                    <td className="px-3 py-2.5 font-mono text-xs font-semibold">
                      {bill.bill_number}
                    </td>
                    <td className="px-3 py-2.5">
                      <span className="font-medium text-stone-900">{bill.customer_name}</span>
                      {bill.customer_phone && (
                        <span className="ml-2 text-xs text-stone-500">{bill.customer_phone}</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-semibold">
                      {formatPaiseAsInr(bill.total_paise)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-xs">
                      {(bill.exchange_credit_paise ?? 0) > 0 ? (
                        <span className="text-amber-700">
                          -{formatPaiseAsInr(bill.exchange_credit_paise ?? 0)}
                        </span>
                      ) : (
                        <span className="text-stone-400">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-stone-600">
                      {formatPaiseAsInr(bill.paid_paise)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-xs">
                      {bill.balance_paise > 0 ? (
                        <span className="text-rose-700">{formatPaiseAsInr(bill.balance_paise)}</span>
                      ) : (
                        <span className="text-emerald-700">Settled</span>
                      )}
                    </td>
                    <td
                      className="px-3 py-2.5 text-right"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => void window.billingApi.printBill(bill.id, 'A4')}
                          className="inline-flex items-center gap-1 rounded border border-stone-300 px-2 py-1 text-xs hover:bg-stone-100"
                          title="Print A4"
                        >
                          <Printer className="h-3 w-3" />
                          A4
                        </button>
                        <button
                          type="button"
                          onClick={() => void window.billingApi.printBill(bill.id, 'THERMAL_80MM')}
                          className="inline-flex items-center gap-1 rounded border border-stone-300 px-2 py-1 text-xs hover:bg-stone-100"
                          title="Print 80mm Thermal"
                        >
                          <Printer className="h-3 w-3" />
                          80mm
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSavePdf(bill.id, 'A4')}
                          className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100"
                          title="Save as PDF"
                        >
                          <FileDown className="h-3 w-3" />
                          PDF
                        </button>
                        {onPreviewBillPdf && (
                          <button
                            type="button"
                            onClick={() => void onPreviewBillPdf(bill.id)}
                            className="inline-flex items-center gap-1 rounded border border-stone-800 bg-stone-900 px-2 py-1 text-xs font-medium text-amber-300 hover:bg-stone-800"
                            title="Preview in Built-in PDF Viewer"
                          >
                            View
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
