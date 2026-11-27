import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRightCircle,
  Copy,
  FileDown,
  Plus,
  Printer,
  Search,
  Trash2
} from 'lucide-react';
import {
  ratePerGramToPer10gPaise,
  type GstMode,
  type MakingChargeType
} from '@shared/calc';
import {
  isQuoteExpired,
  isQuoteExpiringSoon,
  previewQuoteTotals,
  resolveConversionItems,
  type ConvertRateChoice,
  type QuoteStatus
} from '@shared/quotation';
import type {
  BillPrefillFromQuote,
  Customer,
  MetalRate,
  Quotation,
  QuotationDetailsResult
} from '@shared/types';
import {
  formatMgAsGrams,
  formatPaiseAsInr,
  parseGramsToMg,
  parseRupeesToPaise
} from '@shared/units';

interface QuotationsPageProps {
  rates: MetalRate[];
  customers: Customer[];
  onPreviewQuotationPdf?: (quotationId: number) => Promise<void>;
  onPreviewBillPdf?: (billId: number) => Promise<void>;
  onConvertToBill: (prefill: BillPrefillFromQuote) => void;
}

type WeightUnit = 'g' | 'mg';

interface DraftQuoteRow {
  uid: string;
  description: string;
  metal: string;
  purity: string;
  weightUnit: WeightUnit;
  weightInput: string;
  rate10gInput: string;
  makingType: MakingChargeType;
  makingInput: string;
  stoneChargeInput: string;
}

function createEmptyQuoteRow(rates: MetalRate[]): DraftQuoteRow {
  const def = rates.find((r) => r.metal_type === 'GOLD' && r.purity === '22K') ?? rates[0];
  const per10g = def ? String(Math.trunc(ratePerGramToPer10gPaise(def.rate_per_gram_paise) / 100)) : '';
  return {
    uid: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    description: '',
    metal: def?.metal_type ?? 'GOLD',
    purity: def?.purity ?? '22K',
    weightUnit: 'g',
    weightInput: '',
    rate10gInput: per10g,
    makingType: 'PERCENT',
    makingInput: '12',
    stoneChargeInput: '0'
  };
}

function parseWeightMg(val: string, unit: WeightUnit): number {
  const t = val.trim();
  if (!t) return 0;
  if (unit === 'mg') {
    if (!/^\d+$/.test(t)) throw new Error(`Invalid mg "${val}"`);
    return Number(t);
  }
  return parseGramsToMg(t);
}

function parseMakingVal(type: MakingChargeType, val: string): number {
  const t = val.trim() || '0';
  if (type === 'PERCENT') {
    if (!/^\d+(\.\d{1,2})?$/.test(t)) throw new Error(`Invalid making % "${val}"`);
    const [w, f = ''] = t.split('.');
    return Number(w) * 100 + Number(f.padEnd(2, '0'));
  }
  return parseRupeesToPaise(t);
}

const STATUS_BADGE: Record<QuoteStatus, string> = {
  DRAFT: 'bg-stone-100 text-stone-700',
  SENT: 'bg-sky-100 text-sky-800',
  ACCEPTED: 'bg-emerald-100 text-emerald-800',
  REJECTED: 'bg-rose-100 text-rose-800',
  EXPIRED: 'bg-amber-100 text-amber-900',
  CONVERTED: 'bg-purple-100 text-purple-800'
};

export function QuotationsPage({
  rates,
  customers,
  onPreviewQuotationPdf,
  onPreviewBillPdf,
  onConvertToBill
}: QuotationsPageProps) {
  const today = new Date().toISOString().slice(0, 10);
  const defaultValidTill = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);

  const [mode, setMode] = useState<'LIST' | 'CREATE'>('LIST');
  const [quotations, setQuotations] = useState<Quotation[]>([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | QuoteStatus>('ALL');
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Convert-to-bill modal state
  const [convertingDetails, setConvertingDetails] = useState<QuotationDetailsResult | null>(null);
  const [rateChoice, setRateChoice] = useState<ConvertRateChoice>('USE_TODAY');

  // Create Quotation form state
  const [customerSearch, setCustomerSearch] = useState('');
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [walkInName, setWalkInName] = useState('');
  const [walkInPhone, setWalkInPhone] = useState('');
  const [validTill, setValidTill] = useState(defaultValidTill);
  const [rows, setRows] = useState<DraftQuoteRow[]>(() => [createEmptyQuoteRow(rates)]);
  const [discountInput, setDiscountInput] = useState('0');
  const [gstBps, setGstBps] = useState(300);
  const [gstMode, setGstMode] = useState<GstMode>('INTRA_STATE');
  const [advanceInput, setAdvanceInput] = useState('0');
  const [terms, setTerms] = useState(
    '1. Metal rates are subject to market change after validity date.\n2. Final weight and making charges will be calculated on actuals at billing.\n3. Advance booking amount is adjustable against the final bill.'
  );
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const loadQuotations = useCallback(async () => {
    const list = await window.billingApi.listQuotations({
      search,
      status: statusFilter
    });
    setQuotations(list);
  }, [search, statusFilter]);

  useEffect(() => {
    void loadQuotations();
  }, [loadQuotations]);

  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    if (!q) return [];
    return customers
      .filter((c) => c.name.toLowerCase().includes(q) || c.phone.toLowerCase().includes(q))
      .slice(0, 6);
  }, [customers, customerSearch]);

  const liveTotals = useMemo(() => {
    try {
      const items = rows.map((r) => ({
        metal: r.metal,
        purity: r.purity,
        description: r.description.trim() || 'Item',
        est_weight_mg: parseWeightMg(r.weightInput, r.weightUnit),
        rate_per_10g_paise: r.rate10gInput.trim() ? parseRupeesToPaise(r.rate10gInput) : 0,
        making_charge_type: r.makingType,
        making_charge_value: parseMakingVal(r.makingType, r.makingInput),
        stone_charge_paise: r.stoneChargeInput.trim()
          ? parseRupeesToPaise(r.stoneChargeInput)
          : 0
      }));
      return {
        result: previewQuoteTotals({
          items,
          discountPaise: discountInput.trim() ? parseRupeesToPaise(discountInput) : 0,
          gstBps,
          gstMode
        }),
        error: null as string | null
      };
    } catch (err) {
      return {
        result: null,
        error: err instanceof Error ? err.message : 'Invalid number'
      };
    }
  }, [rows, discountInput, gstBps, gstMode]);

  function updateRow(uid: string, patch: Partial<DraftQuoteRow>) {
    setRows((prev) => prev.map((r) => (r.uid === uid ? { ...r, ...patch } : r)));
  }

  function applyLatestRate(uid: string, metal: string, purity: string) {
    const match = rates.find((r) => r.metal_type === metal && r.purity === purity);
    updateRow(uid, {
      metal,
      purity,
      rate10gInput: match
        ? String(Math.trunc(ratePerGramToPer10gPaise(match.rate_per_gram_paise) / 100))
        : ''
    });
  }

  async function handleSaveQuotation() {
    setError(null);
    const customerName = selectedCustomer ? selectedCustomer.name : walkInName.trim();
    const customerPhone = selectedCustomer ? selectedCustomer.phone : walkInPhone.trim();
    if (!customerName) {
      setError('Select a customer or enter a name.');
      return;
    }

    setSaving(true);
    try {
      const res = await window.billingApi.createQuotation({
        customer_id: selectedCustomer?.id ?? null,
        customer_name: customerName,
        customer_phone: customerPhone,
        date: today,
        valid_till: validTill,
        items: rows.map((r) => ({
          metal: r.metal,
          purity: r.purity,
          description: r.description.trim(),
          est_weight_mg: parseWeightMg(r.weightInput, r.weightUnit),
          rate_per_10g_paise: parseRupeesToPaise(r.rate10gInput),
          making_charge_type: r.makingType,
          making_charge_value: parseMakingVal(r.makingType, r.makingInput),
          stone_charge_paise: r.stoneChargeInput.trim()
            ? parseRupeesToPaise(r.stoneChargeInput)
            : 0
        })),
        discount_paise: discountInput.trim() ? parseRupeesToPaise(discountInput) : 0,
        gst_bps: gstBps,
        gst_mode: gstMode,
        advance_paise: advanceInput.trim() ? parseRupeesToPaise(advanceInput) : 0,
        terms,
        notes
      });

      setActionMsg(`Created quotation ${res.quotation.quote_no}`);
      setRows([createEmptyQuoteRow(rates)]);
      setMode('LIST');
      await loadQuotations();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create quotation');
    } finally {
      setSaving(false);
    }
  }

  async function openConvertModal(quotationId: number) {
    setError(null);
    const details = await window.billingApi.getQuotationDetails(quotationId);
    setRateChoice('USE_TODAY');
    setConvertingDetails(details);
  }

  function confirmConvert() {
    if (!convertingDetails) return;
    const { quotation, items } = convertingDetails;
    try {
      const resolvedItems = resolveConversionItems({
        items: items.map((it) => ({
          metal: it.metal,
          purity: it.purity,
          description: it.description,
          est_weight_mg: it.est_weight_mg,
          rate_per_10g_paise: it.rate_per_10g_paise,
          making_charge_type: it.making_charge_type,
          making_charge_value: it.making_charge_value,
          stone_charge_paise: it.stone_charge_paise
        })),
        todayRates: rates,
        choice: rateChoice,
        validTill: quotation.valid_till,
        todayIso: today
      });

      onConvertToBill({
        source_quotation_id: quotation.id,
        quote_no: quotation.quote_no,
        customer_id: quotation.customer_id,
        customer_name: quotation.customer_name,
        customer_phone: quotation.customer_phone,
        advance_paise: quotation.advance_paise,
        discount_paise: quotation.discount_paise,
        gst_bps: quotation.gst_bps,
        gst_mode: quotation.gst_mode,
        notes: quotation.notes,
        items: resolvedItems.map((it) => ({
          item_name: it.description,
          metal_type: it.metal,
          purity: it.purity,
          gross_weight_mg: it.est_weight_mg,
          stone_weight_mg: 0,
          rate_per_10g_paise: it.rate_per_10g_paise,
          making_charge_type: it.making_charge_type,
          making_charge_value: it.making_charge_value,
          stone_charge_paise: it.stone_charge_paise
        }))
      });
      setConvertingDetails(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cannot convert quotation');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-stone-900">Quotations (कोटेशन)</h1>
          <p className="text-sm text-stone-500">
            Estimates are excluded from sales, GST, and khata until converted to a bill.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setError(null);
            setMode(mode === 'LIST' ? 'CREATE' : 'LIST');
          }}
          className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-stone-950 hover:bg-amber-400"
        >
          <Plus className="h-4 w-4" />
          {mode === 'LIST' ? 'New Quotation' : 'Back to List'}
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          {error}
        </div>
      )}
      {actionMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          {actionMsg}
        </div>
      )}

      {mode === 'LIST' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5">
              {(['ALL', 'DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'CONVERTED'] as const).map(
                (st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                      statusFilter === st
                        ? 'bg-stone-900 text-white'
                        : 'border border-stone-200 bg-white text-stone-700 hover:bg-stone-50'
                    }`}
                  >
                    {st}
                  </button>
                )
              )}
            </div>
            <div className="relative w-64">
              <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-stone-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search quote no / customer..."
                className="w-full rounded-lg border border-stone-300 bg-white py-1.5 pr-3 pl-9 text-sm"
              />
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-stone-200 bg-white shadow-xs">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-stone-200 bg-stone-50 text-xs uppercase text-stone-500">
                <tr>
                  <th className="px-4 py-3">Quote No</th>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">Valid Till</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Est. Total</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {quotations.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-stone-400">
                      No quotations found.
                    </td>
                  </tr>
                ) : (
                  quotations.map((q) => {
                    const expiringSoon = isQuoteExpiringSoon(q.valid_till, q.status, today);
                    return (
                      <tr
                        key={q.id}
                        onClick={() =>
                          onPreviewQuotationPdf && void onPreviewQuotationPdf(q.id)
                        }
                        className={
                          onPreviewQuotationPdf ? 'cursor-pointer hover:bg-amber-50/60' : undefined
                        }
                      >
                        <td className="px-4 py-3 font-mono text-xs font-semibold">{q.quote_no}</td>
                        <td className="px-4 py-3">
                          <span className="font-medium text-stone-900">{q.customer_name}</span>
                          {q.customer_phone && (
                            <span className="ml-2 text-xs text-stone-500">{q.customer_phone}</span>
                          )}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs">
                          {q.valid_till}
                          {expiringSoon && (
                            <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                              Expiring soon
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                              STATUS_BADGE[q.status]
                            }`}
                          >
                            {q.status}
                          </span>
                          {q.status === 'CONVERTED' && q.converted_bill_id && (
                            <div className="mt-1 flex items-center gap-1.5 text-[10px] text-purple-800">
                              <span>
                                Bill #{q.converted_bill_id}
                                {q.converted_at ? ` • ${q.converted_at.slice(0, 10)}` : ''}
                              </span>
                              {onPreviewBillPdf && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void onPreviewBillPdf(q.converted_bill_id!);
                                  }}
                                  className="underline hover:text-purple-950"
                                >
                                  Open Bill
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold">
                          {formatPaiseAsInr(q.total_paise)}
                        </td>
                        <td
                          className="px-4 py-3 text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex flex-wrap justify-end gap-1.5">
                            {q.status === 'DRAFT' && (
                              <button
                                type="button"
                                onClick={() =>
                                  void window.billingApi
                                    .updateQuotationStatus(q.id, 'SENT')
                                    .then(loadQuotations)
                                }
                                className="rounded border border-stone-300 px-2 py-1 text-xs hover:bg-stone-50"
                              >
                                Mark Sent
                              </button>
                            )}
                            {(q.status === 'DRAFT' || q.status === 'SENT') && (
                              <button
                                type="button"
                                onClick={() =>
                                  void window.billingApi
                                    .updateQuotationStatus(q.id, 'ACCEPTED')
                                    .then(loadQuotations)
                                }
                                className="rounded border border-emerald-300 px-2 py-1 text-xs text-emerald-800 hover:bg-emerald-50"
                              >
                                Accept
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void window.billingApi.printQuotation(q.id)}
                              className="inline-flex items-center gap-1 rounded border border-stone-300 px-2 py-1 text-xs hover:bg-stone-50"
                            >
                              <Printer className="h-3 w-3" />
                              Print
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void window.billingApi.saveQuotationPdf(q.id).then((r) => {
                                  if (r.ok && r.filePath) setActionMsg(`Saved PDF: ${r.filePath}`);
                                })
                              }
                              className="inline-flex items-center gap-1 rounded border border-stone-300 px-2 py-1 text-xs hover:bg-stone-50"
                            >
                              <FileDown className="h-3 w-3" />
                              PDF
                            </button>
                            {onPreviewQuotationPdf && (
                              <button
                                type="button"
                                onClick={() => void onPreviewQuotationPdf(q.id)}
                                className="inline-flex items-center gap-1 rounded border border-stone-800 bg-stone-900 px-2 py-1 text-xs font-medium text-amber-300 hover:bg-stone-800"
                              >
                                View
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                void window.billingApi.duplicateQuotation(q.id).then((d) => {
                                  setActionMsg(`Duplicated as ${d.quotation.quote_no}`);
                                  void loadQuotations();
                                })
                              }
                              className="inline-flex items-center gap-1 rounded border border-stone-300 px-2 py-1 text-xs hover:bg-stone-50"
                              title="Duplicate quote"
                            >
                              <Copy className="h-3 w-3" />
                            </button>
                            {q.status !== 'CONVERTED' && q.status !== 'REJECTED' && (
                              <button
                                type="button"
                                onClick={() => void openConvertModal(q.id)}
                                className="inline-flex items-center gap-1 rounded bg-amber-500 px-2.5 py-1 text-xs font-semibold text-stone-950 hover:bg-amber-400"
                              >
                                <ArrowRightCircle className="h-3.5 w-3.5" />
                                Convert to Bill
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* Create Quotation Form */
        <div className="space-y-5">
          <div className="grid gap-4 rounded-xl border border-stone-200 bg-white p-5 shadow-xs sm:grid-cols-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-stone-600">Search Customer</label>
              <input
                type="text"
                value={customerSearch}
                onChange={(e) => {
                  setCustomerSearch(e.target.value);
                  if (selectedCustomer) setSelectedCustomer(null);
                }}
                placeholder="Search saved customer..."
                className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
              />
              {!selectedCustomer && filteredCustomers.length > 0 && (
                <div className="mt-1 rounded-lg border border-stone-200 bg-white shadow-sm">
                  {filteredCustomers.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        setSelectedCustomer(c);
                        setCustomerSearch(`${c.name} (${c.phone})`);
                      }}
                      className="flex w-full justify-between px-3 py-1.5 text-xs hover:bg-amber-50"
                    >
                      <span>{c.name}</span>
                      <span className="text-stone-500">{c.phone}</span>
                    </button>
                  ))}
                </div>
              )}
              {!selectedCustomer && (
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={walkInName}
                    onChange={(e) => setWalkInName(e.target.value)}
                    placeholder="Or walk-in name *"
                    className="rounded-lg border border-stone-300 px-3 py-1.5 text-sm"
                  />
                  <input
                    type="text"
                    value={walkInPhone}
                    onChange={(e) => setWalkInPhone(e.target.value)}
                    placeholder="Phone"
                    className="rounded-lg border border-stone-300 px-3 py-1.5 text-sm"
                  />
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-stone-600">Valid Till</label>
              <input
                type="date"
                value={validTill}
                onChange={(e) => setValidTill(e.target.value)}
                className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-stone-600">
                Booking Advance (₹)
              </label>
              <input
                type="text"
                value={advanceInput}
                onChange={(e) => setAdvanceInput(e.target.value)}
                className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm font-mono"
              />
            </div>
          </div>

          <div className="space-y-3 rounded-xl border border-stone-200 bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-stone-800">Estimated Items</h2>
              <button
                type="button"
                onClick={() => setRows((prev) => [...prev, createEmptyQuoteRow(rates)])}
                className="inline-flex items-center gap-1 rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-semibold text-white"
              >
                <Plus className="h-3.5 w-3.5" /> Add Item
              </button>
            </div>

            {rows.map((row, idx) => {
              const comp = liveTotals.result?.items[idx];
              return (
                <div
                  key={row.uid}
                  className="grid gap-3 rounded-lg border border-stone-200 bg-stone-50 p-3 md:grid-cols-7"
                >
                  <div className="md:col-span-2">
                    <label className="block text-[11px] font-medium text-stone-600">
                      Description
                    </label>
                    <input
                      type="text"
                      value={row.description}
                      onChange={(e) => updateRow(row.uid, { description: e.target.value })}
                      placeholder="22K Gold Necklace"
                      className="mt-1 w-full rounded border border-stone-300 bg-white px-2.5 py-1.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-stone-600">
                      Metal / Purity
                    </label>
                    <div className="mt-1 flex gap-1">
                      <select
                        value={row.metal}
                        onChange={(e) => applyLatestRate(row.uid, e.target.value, row.purity)}
                        className="w-1/2 rounded border border-stone-300 bg-white px-1.5 py-1.5 text-xs"
                      >
                        <option value="GOLD">GOLD</option>
                        <option value="SILVER">SILVER</option>
                      </select>
                      <select
                        value={row.purity}
                        onChange={(e) => applyLatestRate(row.uid, row.metal, e.target.value)}
                        className="w-1/2 rounded border border-stone-300 bg-white px-1.5 py-1.5 text-xs"
                      >
                        <option value="24K">24K</option>
                        <option value="22K">22K</option>
                        <option value="20K">20K</option>
                        <option value="18K">18K</option>
                        <option value="999">999</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <div className="flex items-center justify-between">
                      <label className="text-[11px] font-medium text-stone-600">
                        Est. Wt ({row.weightUnit})
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          updateRow(row.uid, { weightUnit: row.weightUnit === 'g' ? 'mg' : 'g' })
                        }
                        className="rounded bg-amber-100 px-1 text-[10px] font-semibold text-amber-900"
                      >
                        {row.weightUnit === 'g' ? 'mg' : 'g'}
                      </button>
                    </div>
                    <input
                      type="text"
                      value={row.weightInput}
                      onChange={(e) => updateRow(row.uid, { weightInput: e.target.value })}
                      placeholder={row.weightUnit === 'g' ? '15.000' : '15000'}
                      className="mt-1 w-full rounded border border-stone-300 bg-white px-2.5 py-1.5 text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-stone-600">
                      Rate (₹/10g)
                    </label>
                    <input
                      type="text"
                      value={row.rate10gInput}
                      onChange={(e) => updateRow(row.uid, { rate10gInput: e.target.value })}
                      className="mt-1 w-full rounded border border-stone-300 bg-white px-2.5 py-1.5 text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-stone-600">Making</label>
                    <div className="mt-1 flex gap-1">
                      <select
                        value={row.makingType}
                        onChange={(e) =>
                          updateRow(row.uid, { makingType: e.target.value as MakingChargeType })
                        }
                        className="w-1/2 rounded border border-stone-300 bg-white px-1 py-1.5 text-xs"
                      >
                        <option value="PERCENT">%</option>
                        <option value="PER_GRAM">₹/g</option>
                        <option value="FLAT">Flat</option>
                      </select>
                      <input
                        type="text"
                        value={row.makingInput}
                        onChange={(e) => updateRow(row.uid, { makingInput: e.target.value })}
                        className="w-1/2 rounded border border-stone-300 bg-white px-1.5 py-1.5 text-xs font-mono"
                      />
                    </div>
                  </div>
                  <div className="flex items-end justify-between gap-2">
                    <div className="text-right">
                      <div className="text-[10px] text-stone-500">
                        {comp ? formatMgAsGrams(comp.netWeightMg) : '—'}
                      </div>
                      <div className="text-xs font-bold">
                        {comp ? formatPaiseAsInr(comp.lineSubtotalPaise) : '—'}
                      </div>
                    </div>
                    {rows.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setRows((p) => p.filter((r) => r.uid !== row.uid))}
                        className="rounded border border-rose-200 bg-white p-1.5 text-rose-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <div className="space-y-3 rounded-xl border border-stone-200 bg-white p-5 shadow-xs">
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-stone-600">Discount (₹)</label>
                  <input
                    type="text"
                    value={discountInput}
                    onChange={(e) => setDiscountInput(e.target.value)}
                    className="mt-1 w-full rounded border border-stone-300 px-2.5 py-1.5 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-600">GST %</label>
                  <select
                    value={gstBps}
                    onChange={(e) => setGstBps(Number(e.target.value))}
                    className="mt-1 w-full rounded border border-stone-300 px-2.5 py-1.5 text-sm"
                  >
                    <option value={300}>3%</option>
                    <option value={500}>5%</option>
                    <option value={0}>0%</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-600">GST Mode</label>
                  <select
                    value={gstMode}
                    onChange={(e) => setGstMode(e.target.value as GstMode)}
                    className="mt-1 w-full rounded border border-stone-300 px-2.5 py-1.5 text-sm"
                  >
                    <option value="INTRA_STATE">CGST+SGST</option>
                    <option value="INTER_STATE">IGST</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-600">Terms</label>
                <textarea
                  value={terms}
                  onChange={(e) => setTerms(e.target.value)}
                  rows={3}
                  className="mt-1 w-full rounded border border-stone-300 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-600">Notes</label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="mt-1 w-full rounded border border-stone-300 px-3 py-1.5 text-sm"
                />
              </div>
            </div>

            <div className="flex flex-col justify-between rounded-xl border border-stone-200 bg-white p-5 shadow-xs">
              <div className="space-y-2 text-sm">
                <h3 className="font-semibold text-stone-800">Estimated Quote Summary</h3>
                {liveTotals.result && (
                  <>
                    <div className="flex justify-between text-stone-600">
                      <span>Subtotal</span>
                      <span className="font-mono">
                        {formatPaiseAsInr(liveTotals.result.subtotalPaise)}
                      </span>
                    </div>
                    <div className="flex justify-between text-stone-600">
                      <span>GST</span>
                      <span className="font-mono">
                        {formatPaiseAsInr(liveTotals.result.totalGstPaise)}
                      </span>
                    </div>
                    <div className="flex justify-between border-t border-stone-200 pt-2 text-base font-bold">
                      <span>Estimated Total</span>
                      <span className="font-mono">
                        {formatPaiseAsInr(liveTotals.result.grandTotalPaise)}
                      </span>
                    </div>
                  </>
                )}
              </div>
              <button
                type="button"
                disabled={saving || Boolean(liveTotals.error)}
                onClick={() => void handleSaveQuotation()}
                className="mt-4 w-full rounded-lg bg-amber-500 py-2.5 text-sm font-semibold text-stone-950 hover:bg-amber-400 disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save Quotation'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Convert to Bill Modal */}
      {convertingDetails && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/60 p-4">
          <div className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-6 shadow-2xl">
            <h3 className="text-lg font-bold text-stone-900">
              Convert {convertingDetails.quotation.quote_no} to Bill
            </h3>
            <p className="mt-1 text-xs text-stone-500">
              Choose which metal rate to apply on the billing screen:
            </p>

            {isQuoteExpired(convertingDetails.quotation.valid_till, today) && (
              <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
                This quote expired on {convertingDetails.quotation.valid_till}. Keeping the old
                quoted rate is disabled; you must re-validate using today&apos;s rate.
              </div>
            )}

            <div className="mt-4 space-y-2 text-sm">
              <label className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-stone-200 p-3 hover:bg-stone-50">
                <input
                  type="radio"
                  name="rateChoice"
                  checked={rateChoice === 'USE_TODAY'}
                  onChange={() => setRateChoice('USE_TODAY')}
                />
                <div>
                  <p className="font-semibold text-stone-900">Use Today&apos;s Rate (Recommended)</p>
                  <p className="text-xs text-stone-500">
                    Applies current daily counter rates for each metal &amp; purity.
                  </p>
                </div>
              </label>

              <label
                className={`flex items-center gap-2.5 rounded-lg border border-stone-200 p-3 ${
                  isQuoteExpired(convertingDetails.quotation.valid_till, today)
                    ? 'cursor-not-allowed bg-stone-100 opacity-50'
                    : 'cursor-pointer hover:bg-stone-50'
                }`}
              >
                <input
                  type="radio"
                  name="rateChoice"
                  disabled={isQuoteExpired(convertingDetails.quotation.valid_till, today)}
                  checked={rateChoice === 'KEEP_QUOTED'}
                  onChange={() => setRateChoice('KEEP_QUOTED')}
                />
                <div>
                  <p className="font-semibold text-stone-900">Keep Quoted Rate</p>
                  <p className="text-xs text-stone-500">
                    Uses the rate snapshot saved in {convertingDetails.quotation.quote_no}.
                  </p>
                </div>
              </label>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConvertingDetails(null)}
                className="rounded-lg border border-stone-300 px-4 py-2 text-xs font-medium text-stone-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmConvert}
                className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 hover:bg-amber-400"
              >
                Open in Billing Screen
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
