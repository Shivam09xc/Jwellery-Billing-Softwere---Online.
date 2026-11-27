import { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, Printer, Search } from 'lucide-react';
import { getKolkataDateString } from '@shared/businessDate';
import {
  computeOldJewelleryItem,
  type ExchangeDeductionType,
  type ExchangeRateMode
} from '@shared/exchange';
import type {
  Customer,
  MetalRate,
  OldJewelleryVoucher,
  OldJewelleryVoucherType
} from '@shared/types';
import {
  formatMgAsGrams,
  formatPaiseAsInr,
  parseGramsToMg,
  parseRupeesToPaise
} from '@shared/units';

interface OldJewelleryPageProps {
  rates: MetalRate[];
  customers: Customer[];
}

export function OldJewelleryPage({ rates, customers }: OldJewelleryPageProps) {
  const todayIst = getKolkataDateString();

  const [vouchers, setVouchers] = useState<OldJewelleryVoucher[]>([]);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<OldJewelleryVoucherType | 'ALL'>('ALL');
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState<{ text: string; isError?: boolean } | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [voucherDate, setVoucherDate] = useState(todayIst);
  const [customerId, setCustomerId] = useState<string>('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [metalType, setMetalType] = useState<'GOLD' | 'SILVER' | 'OTHER'>('GOLD');
  const [purity, setPurity] = useState('22K');
  const [description, setDescription] = useState('');
  const [grossG, setGrossG] = useState('');
  const [stoneG, setStoneG] = useState('0');
  const [otherDedG, setOtherDedG] = useState('0');
  const [rateMode, setRateMode] = useState<ExchangeRateMode>('PURITY_ADJUSTED');
  const [ratePerGramRs, setRatePerGramRs] = useState(() => {
    const r = rates.find((x) => x.metal_type === 'GOLD' && x.purity === '22K') ?? rates[0];
    return r ? String(Math.trunc(r.rate_per_gram_paise / 100)) : '';
  });
  const [deductionType, setDeductionType] = useState<ExchangeDeductionType>('PERCENT');
  const [deductionInput, setDeductionInput] = useState('0');
  const [paymentMode, setPaymentMode] = useState('CASH');
  const [paidRs, setPaidRs] = useState('0');
  const [notes, setNotes] = useState('');

  const loadVouchers = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await window.billingApi.listOldJewelleryVouchers({
        search,
        voucherType: typeFilter
      });
      setVouchers(rows);
    } finally {
      setLoading(false);
    }
  }, [search, typeFilter]);

  useEffect(() => {
    void loadVouchers();
  }, [loadVouchers]);

  const liveCalc = useMemo(() => {
    try {
      const dedVal =
        deductionType === 'PERCENT'
          ? (() => {
              const t = deductionInput.trim() || '0';
              if (!/^\d+(\.\d{1,2})?$/.test(t)) throw new Error('Invalid deduction %');
              const [w, f = ''] = t.split('.');
              return Number(w) * 100 + Number(f.padEnd(2, '0'));
            })()
          : parseRupeesToPaise(deductionInput.trim() || '0');

      const computed = computeOldJewelleryItem({
        metal_type: metalType,
        description: description.trim() || 'Old Jewellery',
        purity,
        gross_weight_mg: parseGramsToMg(grossG.trim() || '0'),
        stone_weight_mg: parseGramsToMg(stoneG.trim() || '0'),
        other_deduction_weight_mg: parseGramsToMg(otherDedG.trim() || '0'),
        rate_per_gram_paise: parseRupeesToPaise(ratePerGramRs.trim() || '0'),
        rate_mode: rateMode,
        deduction_type: deductionType,
        deduction_value: dedVal,
        notes
      });
      const paidPaise = parseRupeesToPaise(paidRs.trim() || '0');
      const pendingPaise = computed.credit_paise - paidPaise;
      return { ok: true as const, computed, paidPaise, pendingPaise };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : 'Invalid input'
      };
    }
  }, [
    metalType,
    description,
    purity,
    grossG,
    stoneG,
    otherDedG,
    ratePerGramRs,
    rateMode,
    deductionType,
    deductionInput,
    notes,
    paidRs
  ]);

  function handleSelectCustomer(idStr: string) {
    setCustomerId(idStr);
    const match = customers.find((c) => String(c.id) === idStr);
    if (match) {
      setCustomerName(match.name);
      setCustomerPhone(match.phone);
    }
  }

  async function handleSaveVoucher(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (!liveCalc.ok) return;
    try {
      const created = await window.billingApi.createOldJewelleryVoucher({
        customer_id: customerId ? Number(customerId) : null,
        customer_name: customerName,
        customer_phone: customerPhone,
        voucher_date: voucherDate,
        metal_type: metalType,
        description,
        purity,
        gross_weight_mg: liveCalc.computed.gross_weight_mg,
        stone_weight_mg: liveCalc.computed.stone_weight_mg,
        other_deduction_weight_mg: liveCalc.computed.other_deduction_weight_mg,
        rate_per_gram_paise: liveCalc.computed.rate_per_gram_paise,
        rate_mode: rateMode,
        deduction_type: deductionType,
        deduction_value: liveCalc.computed.deduction_value,
        payment_mode: paymentMode,
        paid_paise: liveCalc.paidPaise,
        notes
      });
      setMsg({ text: `Saved Old Jewellery Purchase Voucher ${created.voucher_no}` });
      setShowForm(false);
      setDescription('');
      setGrossG('');
      setPaidRs('0');
      setNotes('');
      await loadVouchers();
    } catch (err) {
      setMsg({
        text: err instanceof Error ? err.message : 'Failed to save voucher.',
        isError: true
      });
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-stone-900">
            Old Jewellery Purchase &amp; Exchange Vouchers (पुराना सोना खरीद)
          </h1>
          <p className="text-sm text-stone-500">
            Record direct old jewellery purchases without creating a sales bill, and view linked
            exchange vouchers.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowForm((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 hover:bg-amber-400"
        >
          <Plus className="h-4 w-4" />
          New Direct Purchase Voucher
        </button>
      </div>

      {msg && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs ${
            msg.isError
              ? 'border-rose-200 bg-rose-50 text-rose-900'
              : 'border-emerald-200 bg-emerald-50 text-emerald-900'
          }`}
        >
          {msg.text}
        </div>
      )}

      {showForm && (
        <form
          onSubmit={(e) => void handleSaveVoucher(e)}
          className="space-y-4 rounded-xl border border-amber-300 bg-white p-5 shadow-sm"
        >
          <h2 className="text-sm font-bold text-stone-900">
            Direct Old Jewellery Purchase Voucher (No Sales Bill Created)
          </h2>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="block text-xs font-medium text-stone-600">Date</label>
              <input
                type="date"
                value={voucherDate}
                onChange={(e) => setVoucherDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600">
                Link Existing Customer
              </label>
              <select
                value={customerId}
                onChange={(e) => handleSelectCustomer(e.target.value)}
                className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="">-- Walk-in / Manual --</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} {c.phone ? `(${c.phone})` : ''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600">Customer Name *</label>
              <input
                required
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="Customer name"
                className="mt-1 w-full rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600">Customer Mobile</label>
              <input
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                placeholder="10-digit mobile"
                className="mt-1 w-full rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <div>
              <label className="block text-xs font-medium text-stone-600">Metal Type</label>
              <select
                value={metalType}
                onChange={(e) => setMetalType(e.target.value as 'GOLD' | 'SILVER' | 'OTHER')}
                className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="GOLD">Gold</option>
                <option value="SILVER">Silver</option>
                <option value="OTHER">Other</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600">Purity</label>
              <select
                value={purity}
                onChange={(e) => setPurity(e.target.value)}
                className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="24K">24K</option>
                <option value="22K">22K</option>
                <option value="20K">20K</option>
                <option value="18K">18K</option>
                <option value="999">999</option>
                <option value="925">925</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-stone-600">Description *</label>
              <input
                required
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="e.g. Old 22K Gold Ring"
                className="mt-1 w-full rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600">Rate Mode</label>
              <select
                value={rateMode}
                onChange={(e) => setRateMode(e.target.value as ExchangeRateMode)}
                className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2 py-1.5 text-xs"
              >
                <option value="PURITY_ADJUSTED">Purity-Adjusted</option>
                <option value="REFERENCE_24K">24K/999 Ref</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600">Rate (₹/g) *</label>
              <input
                required
                value={ratePerGramRs}
                onChange={(e) => setRatePerGramRs(e.target.value)}
                className="mt-1 w-full rounded-lg border border-stone-300 px-2.5 py-1.5 font-mono text-xs"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <div>
              <label className="block text-xs font-medium text-stone-600">Gross Wt (g) *</label>
              <input
                required
                value={grossG}
                onChange={(e) => setGrossG(e.target.value)}
                placeholder="10.000"
                className="mt-1 w-full rounded-lg border border-stone-300 px-2.5 py-1.5 font-mono text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600">Stone Wt (g)</label>
              <input
                value={stoneG}
                onChange={(e) => setStoneG(e.target.value)}
                className="mt-1 w-full rounded-lg border border-stone-300 px-2.5 py-1.5 font-mono text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600">Other Ded Wt (g)</label>
              <input
                value={otherDedG}
                onChange={(e) => setOtherDedG(e.target.value)}
                className="mt-1 w-full rounded-lg border border-stone-300 px-2.5 py-1.5 font-mono text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600">Deduction Type</label>
              <select
                value={deductionType}
                onChange={(e) => setDeductionType(e.target.value as ExchangeDeductionType)}
                className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="PERCENT">Percentage (%)</option>
                <option value="FLAT">Fixed Amount (₹)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600">
                {deductionType === 'PERCENT' ? 'Deduction (%)' : 'Deduction (₹)'}
              </label>
              <input
                value={deductionInput}
                onChange={(e) => setDeductionInput(e.target.value)}
                className="mt-1 w-full rounded-lg border border-stone-300 px-2.5 py-1.5 font-mono text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600">Payment Mode</label>
              <select
                value={paymentMode}
                onChange={(e) => setPaymentMode(e.target.value)}
                className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="CASH">CASH</option>
                <option value="UPI">UPI</option>
                <option value="BANK_TRANSFER">BANK_TRANSFER</option>
              </select>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-stone-600">Paid Amount (₹)</label>
              <input
                value={paidRs}
                onChange={(e) => setPaidRs(e.target.value)}
                className="mt-1 w-full rounded-lg border border-stone-300 px-2.5 py-1.5 font-mono text-xs"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-stone-600">Notes</label>
              <input
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional remarks"
                className="mt-1 w-full rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-stone-200 pt-3">
            <div className="text-xs">
              {liveCalc.ok ? (
                <span className="font-mono text-stone-700">
                  {liveCalc.computed.breakdown_text} | Paid:{' '}
                  <strong>{formatPaiseAsInr(liveCalc.paidPaise)}</strong> | Pending:{' '}
                  <strong>{formatPaiseAsInr(liveCalc.pendingPaise)}</strong>
                </span>
              ) : (
                <span className="text-rose-600">{liveCalc.error}</span>
              )}
            </div>
            <button
              type="submit"
              disabled={!liveCalc.ok}
              className="rounded-lg bg-stone-900 px-4 py-2 text-xs font-semibold text-white hover:bg-stone-800 disabled:opacity-50"
            >
              Save Purchase Voucher
            </button>
          </div>
        </form>
      )}

      {/* Search & Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-stone-200 bg-white p-3 shadow-xs">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-stone-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search voucher no, customer, description..."
            className="w-full rounded-lg border border-stone-300 py-1.5 pl-8 pr-2.5 text-xs"
          />
        </div>
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value as OldJewelleryVoucherType | 'ALL')}
          className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs"
        >
          <option value="ALL">All Types (Direct + Exchange)</option>
          <option value="DIRECT_PURCHASE">Direct Purchase Only</option>
          <option value="EXCHANGE">Linked Bill Exchange Only</option>
        </select>
      </div>

      {/* Vouchers Table */}
      <div className="overflow-x-auto rounded-xl border border-stone-200 bg-white shadow-xs">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-stone-200 bg-stone-50 uppercase text-stone-500">
            <tr>
              <th className="px-3 py-2.5">Voucher No</th>
              <th className="px-3 py-2.5">Type</th>
              <th className="px-3 py-2.5">Date</th>
              <th className="px-3 py-2.5">Customer</th>
              <th className="px-3 py-2.5">Metal / Item</th>
              <th className="px-3 py-2.5 text-right">Net Wt</th>
              <th className="px-3 py-2.5 text-right">Final Value</th>
              <th className="px-3 py-2.5 text-right">Paid</th>
              <th className="px-3 py-2.5 text-right">Pending</th>
              <th className="px-3 py-2.5 text-right">Print</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {loading ? (
              <tr>
                <td colSpan={10} className="px-4 py-8 text-center text-stone-400">
                  Loading vouchers...
                </td>
              </tr>
            ) : vouchers.length === 0 ? (
              <tr>
                <td colSpan={10} className="px-4 py-8 text-center text-stone-400">
                  No old jewellery vouchers found.
                </td>
              </tr>
            ) : (
              vouchers.map((v) => (
                <tr key={v.id} className="hover:bg-stone-50">
                  <td className="px-3 py-2.5 font-mono font-semibold text-stone-900">
                    {v.voucher_no}
                  </td>
                  <td className="px-3 py-2.5">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        v.voucher_type === 'DIRECT_PURCHASE'
                          ? 'bg-amber-100 text-amber-900'
                          : 'bg-sky-100 text-sky-900'
                      }`}
                    >
                      {v.voucher_type === 'DIRECT_PURCHASE' ? 'DIRECT' : `EXCHANGE #${v.bill_id}`}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 font-mono text-stone-500">{v.voucher_date}</td>
                  <td className="px-3 py-2.5">
                    <div className="font-medium text-stone-900">{v.customer_name}</div>
                    {v.customer_phone && (
                      <div className="text-[11px] text-stone-400">{v.customer_phone}</div>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="font-medium text-stone-800">{v.description}</div>
                    <div className="text-[11px] text-stone-500">
                      {v.metal_type} {v.purity}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono">
                    {formatMgAsGrams(v.net_weight_mg)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono font-semibold">
                    {formatPaiseAsInr(v.final_value_paise)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono text-emerald-700">
                    {formatPaiseAsInr(v.paid_paise)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono text-rose-700">
                    {formatPaiseAsInr(v.pending_paise)}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => void window.billingApi.printOldJewelleryVoucher(v.id)}
                      className="inline-flex items-center gap-1 rounded border border-stone-300 px-2 py-1 text-[11px] font-medium text-stone-700 hover:bg-stone-100"
                    >
                      <Printer className="h-3 w-3" />
                      Print
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
