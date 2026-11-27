import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Search, Trash2, UserPlus } from 'lucide-react';
import {
  calculateBill,
  ratePerGramToPer10gPaise,
  type GstMode,
  type MakingChargeType
} from '@shared/calc';
import {
  computeOldJewelleryItem,
  computeTotalExchangeCreditPaise,
  summarizeExchangeByMetal,
  type ExchangeDeductionType,
  type ExchangeRateMode
} from '@shared/exchange';
import type { Bill, BillPrefillFromQuote, Customer, MetalRate, ShopInfo } from '@shared/types';
import {
  formatMgAsGrams,
  formatPaiseAsInr,
  parseGramsToMg,
  parseRupeesToPaise
} from '@shared/units';

interface NewBillPageProps {
  shop: ShopInfo | null;
  rates: MetalRate[];
  customers: Customer[];
  prefill?: BillPrefillFromQuote | null;
  onClearPrefill?: () => void;
  onBillSaved: () => Promise<void>;
  onCustomerCreated: () => Promise<void>;
  onPreviewBillPdf?: (billId: number) => Promise<void>;
}

type WeightUnit = 'g' | 'mg';

interface DraftItemRow {
  uid: string;
  itemName: string;
  metalType: string;
  purity: string;
  hsnCode: string;
  huid: string;
  weightUnit: WeightUnit;
  grossInput: string;
  stoneInput: string;
  rate10gInput: string;
  makingType: MakingChargeType;
  makingInput: string;
  stoneChargeInput: string;
}

interface DraftOldItemRow {
  uid: string;
  metalType: 'GOLD' | 'SILVER' | 'OTHER';
  description: string;
  purity: string;
  grossInput: string;
  stoneInput: string;
  otherDedInput: string;
  ratePerGramInput: string;
  rateMode: ExchangeRateMode;
  deductionType: ExchangeDeductionType;
  deductionInput: string;
  notes: string;
}

function createEmptyOldRow(rates: MetalRate[]): DraftOldItemRow {
  const defaultRate = rates.find((r) => r.metal_type === 'GOLD' && r.purity === '22K') ?? rates[0];
  const perGramRupees = defaultRate ? String(Math.trunc(defaultRate.rate_per_gram_paise / 100)) : '';
  return {
    uid: `old-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    metalType: 'GOLD',
    description: '',
    purity: '22K',
    grossInput: '',
    stoneInput: '0',
    otherDedInput: '0',
    ratePerGramInput: perGramRupees,
    rateMode: 'PURITY_ADJUSTED',
    deductionType: 'PERCENT',
    deductionInput: '0',
    notes: ''
  };
}

function createEmptyRow(rates: MetalRate[]): DraftItemRow {
  const defaultRate = rates.find((r) => r.metal_type === 'GOLD' && r.purity === '22K') ?? rates[0];
  const default10gRupees = defaultRate
    ? String(Math.trunc(ratePerGramToPer10gPaise(defaultRate.rate_per_gram_paise) / 100))
    : '';
  return {
    uid: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    itemName: '',
    metalType: defaultRate?.metal_type ?? 'GOLD',
    purity: defaultRate?.purity ?? '22K',
    hsnCode: '7113',
    huid: '',
    weightUnit: 'g',
    grossInput: '',
    stoneInput: '0',
    rate10gInput: default10gRupees,
    makingType: 'PERCENT',
    makingInput: '12',
    stoneChargeInput: '0'
  };
}

function parseWeightInputToMg(value: string, unit: WeightUnit): number {
  const trimmed = value.trim();
  if (!trimmed) return 0;
  if (unit === 'mg') {
    if (!/^\d+$/.test(trimmed)) {
      throw new Error(`Invalid mg weight "${value}". Whole integer required.`);
    }
    return Number(trimmed);
  }
  return parseGramsToMg(trimmed);
}

function parseMakingValue(type: MakingChargeType, value: string): number {
  const trimmed = value.trim() || '0';
  if (type === 'PERCENT') {
    // Convert percentage string (up to 2 decimals, e.g. "12.5") into basis points (1250) without float math
    if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) {
      throw new Error(`Invalid making % "${value}".`);
    }
    const [whole, frac = ''] = trimmed.split('.');
    return Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  }
  return parseRupeesToPaise(trimmed);
}

export function NewBillPage({
  shop,
  rates,
  customers,
  prefill,
  onClearPrefill,
  onBillSaved,
  onCustomerCreated,
  onPreviewBillPdf
}: NewBillPageProps) {
  const [customerSearch, setCustomerSearch] = useState('');
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [walkInName, setWalkInName] = useState('');
  const [walkInPhone, setWalkInPhone] = useState('');
  const [showQuickAdd, setShowQuickAdd] = useState(false);
  const [quickName, setQuickName] = useState('');
  const [quickPhone, setQuickPhone] = useState('');
  const [quickAddress, setQuickAddress] = useState('');

  const [rows, setRows] = useState<DraftItemRow[]>(() => [createEmptyRow(rates)]);
  const [oldItems, setOldItems] = useState<DraftOldItemRow[]>([]);
  const [discountInput, setDiscountInput] = useState('0');
  const [gstBps, setGstBps] = useState(300);
  const [gstMode, setGstMode] = useState<GstMode>('INTRA_STATE');
  const [advanceCreditInput, setAdvanceCreditInput] = useState('0');
  const [paidInput, setPaidInput] = useState('');
  const [paymentMode, setPaymentMode] = useState('CASH');
  const [notes, setNotes] = useState('');
  const draftRequestIdRef = useRef(
    `bill-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedBill, setSavedBill] = useState<Bill | null>(null);
  const [waStatusMsg, setWaStatusMsg] = useState<string | null>(null);
  const [waSending, setWaSending] = useState(false);
  const [sourceQuotationId, setSourceQuotationId] = useState<number | null>(null);

  useEffect(() => {
    if (!prefill) return;
    setSourceQuotationId(prefill.source_quotation_id);
    const matched = prefill.customer_id
      ? customers.find((c) => c.id === prefill.customer_id) ?? null
      : null;
    if (matched) {
      setSelectedCustomer(matched);
      setCustomerSearch(`${matched.name}${matched.phone ? ` (${matched.phone})` : ''}`);
    } else {
      setSelectedCustomer(null);
      setWalkInName(prefill.customer_name);
      setWalkInPhone(prefill.customer_phone);
    }
    setRows(
      prefill.items.map((it) => ({
        uid: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        itemName: it.item_name,
        metalType: it.metal_type,
        purity: it.purity,
        hsnCode: it.hsn_code ?? '7113',
        huid: it.huid ?? '',
        weightUnit: 'g',
        grossInput: formatMgAsGrams(it.gross_weight_mg, false),
        stoneInput: formatMgAsGrams(it.stone_weight_mg, false),
        rate10gInput: String(Math.trunc(it.rate_per_10g_paise / 100)),
        makingType: it.making_charge_type,
        makingInput:
          it.making_charge_type === 'PERCENT'
            ? String(it.making_charge_value / 100)
            : String(it.making_charge_value / 100),
        stoneChargeInput: String((it.stone_charge_paise ?? 0) / 100)
      }))
    );
    setDiscountInput(String(prefill.discount_paise / 100));
    setGstBps(prefill.gst_bps);
    setGstMode(prefill.gst_mode);
    setAdvanceCreditInput(
      prefill.advance_paise > 0 ? String(prefill.advance_paise / 100) : '0'
    );
    setPaidInput('');
    setNotes(prefill.notes ? `${prefill.notes} (From ${prefill.quote_no})` : `From ${prefill.quote_no}`);
    onClearPrefill?.();
  }, [prefill, customers, onClearPrefill]);

  const nextBillPreview = useMemo(() => {
    const prefix = (shop?.invoice_prefix || 'INV').trim();
    const seq = shop?.next_bill_number ?? 1;
    return `${prefix}-${String(seq).padStart(4, '0')}`;
  }, [shop]);

  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    if (!q) return customers.slice(0, 6);
    return customers
      .filter(
        (c) => c.name.toLowerCase().includes(q) || c.phone.toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [customers, customerSearch]);

  const liveCalc = useMemo(() => {
    try {
      const items = rows.map((row) => ({
        itemName: row.itemName.trim() || 'Item',
        grossWeightMg: parseWeightInputToMg(row.grossInput, row.weightUnit),
        stoneWeightMg: parseWeightInputToMg(row.stoneInput, row.weightUnit),
        ratePer10gPaise: row.rate10gInput.trim() ? parseRupeesToPaise(row.rate10gInput) : 0,
        makingChargeType: row.makingType,
        makingChargeValue: parseMakingValue(row.makingType, row.makingInput),
        stoneChargePaise: row.stoneChargeInput.trim()
          ? parseRupeesToPaise(row.stoneChargeInput)
          : 0
      }));
      const discountPaise = discountInput.trim() ? parseRupeesToPaise(discountInput) : 0;
      return {
        result: calculateBill({ items, discountPaise, gstBps, gstMode }),
        parseError: null as string | null
      };
    } catch (err) {
      return {
        result: null,
        parseError: err instanceof Error ? err.message : 'Invalid number in bill'
      };
    }
  }, [rows, discountInput, gstBps, gstMode]);

  const liveExchange = useMemo(() => {
    if (oldItems.length === 0) {
      return {
        computed: [],
        byMetal: [] as ReturnType<typeof summarizeExchangeByMetal>,
        totalCreditPaise: 0,
        parseError: null as string | null
      };
    }
    try {
      const computed = oldItems.map((row) =>
        computeOldJewelleryItem({
          metal_type: row.metalType,
          description: row.description.trim() || 'Old Jewellery',
          purity: row.purity,
          gross_weight_mg: row.grossInput.trim() ? parseGramsToMg(row.grossInput) : 0,
          stone_weight_mg: row.stoneInput.trim() ? parseGramsToMg(row.stoneInput) : 0,
          other_deduction_weight_mg: row.otherDedInput.trim()
            ? parseGramsToMg(row.otherDedInput)
            : 0,
          rate_per_gram_paise: row.ratePerGramInput.trim()
            ? parseRupeesToPaise(row.ratePerGramInput)
            : 0,
          rate_mode: row.rateMode,
          deduction_type: row.deductionType,
          deduction_value:
            row.deductionType === 'PERCENT'
              ? parseMakingValue('PERCENT', row.deductionInput)
              : row.deductionInput.trim()
                ? parseRupeesToPaise(row.deductionInput)
                : 0,
          notes: row.notes
        })
      );
      return {
        computed,
        byMetal: summarizeExchangeByMetal(computed),
        totalCreditPaise: computeTotalExchangeCreditPaise(computed),
        parseError: null as string | null
      };
    } catch (err) {
      return {
        computed: [],
        byMetal: [],
        totalCreditPaise: 0,
        parseError: err instanceof Error ? err.message : 'Invalid old jewellery entry'
      };
    }
  }, [oldItems]);

  const advanceCreditPaise = useMemo(() => {
    try {
      return advanceCreditInput.trim() ? parseRupeesToPaise(advanceCreditInput) : 0;
    } catch {
      return 0;
    }
  }, [advanceCreditInput]);

  const paidPaise = useMemo(() => {
    try {
      return paidInput.trim() ? parseRupeesToPaise(paidInput) : 0;
    } catch {
      return 0;
    }
  }, [paidInput]);

  const netPayablePaise =
    (liveCalc.result?.grandTotalPaise ?? 0) - liveExchange.totalCreditPaise - advanceCreditPaise;
  const balancePaise = netPayablePaise - paidPaise;

  function updateRow(uid: string, patch: Partial<DraftItemRow>) {
    setRows((prev) => prev.map((r) => (r.uid === uid ? { ...r, ...patch } : r)));
  }

  function updateOldRow(uid: string, patch: Partial<DraftOldItemRow>) {
    setOldItems((prev) => prev.map((r) => (r.uid === uid ? { ...r, ...patch } : r)));
  }

  function applyExchangeRate(uid: string, metal: 'GOLD' | 'SILVER' | 'OTHER', purity: string) {
    const match = rates.find((r) => r.metal_type === metal && r.purity === purity);
    if (match) {
      updateOldRow(uid, {
        metalType: metal,
        purity,
        ratePerGramInput: String(Math.trunc(match.rate_per_gram_paise / 100))
      });
    } else {
      updateOldRow(uid, { metalType: metal, purity });
    }
  }

  function toggleRowUnit(row: DraftItemRow) {
    const nextUnit: WeightUnit = row.weightUnit === 'g' ? 'mg' : 'g';
    try {
      const grossMg = parseWeightInputToMg(row.grossInput, row.weightUnit);
      const stoneMg = parseWeightInputToMg(row.stoneInput, row.weightUnit);
      updateRow(row.uid, {
        weightUnit: nextUnit,
        grossInput: row.grossInput.trim()
          ? nextUnit === 'mg'
            ? String(grossMg)
            : formatMgAsGrams(grossMg, false)
          : '',
        stoneInput: row.stoneInput.trim()
          ? nextUnit === 'mg'
            ? String(stoneMg)
            : formatMgAsGrams(stoneMg, false)
          : '0'
      });
    } catch {
      updateRow(row.uid, { weightUnit: nextUnit });
    }
  }

  function applyLatestRate(uid: string, metal: string, purity: string) {
    const match = rates.find((r) => r.metal_type === metal && r.purity === purity);
    if (match) {
      const per10gPaise = ratePerGramToPer10gPaise(match.rate_per_gram_paise);
      updateRow(uid, {
        metalType: metal,
        purity,
        rate10gInput: String(Math.trunc(per10gPaise / 100))
      });
    } else {
      updateRow(uid, { metalType: metal, purity });
    }
  }

  async function handleQuickAddCustomer() {
    if (!quickName.trim()) return;
    setError(null);
    try {
      const created = await window.billingApi.createCustomer({
        name: quickName.trim(),
        phone: quickPhone.trim(),
        address: quickAddress.trim()
      });
      setSelectedCustomer(created);
      setCustomerSearch(created.name);
      setShowQuickAdd(false);
      setQuickName('');
      setQuickPhone('');
      setQuickAddress('');
      await onCustomerCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add customer');
    }
  }

  const handleSaveBill = useCallback(
    async (postAction?: 'PRINT' | 'WHATSAPP') => {
      if (saving) return;
      setError(null);
      setSavedBill(null);
      setWaStatusMsg(null);

      const customerName = selectedCustomer ? selectedCustomer.name : walkInName.trim();
      const customerPhone = selectedCustomer ? selectedCustomer.phone : walkInPhone.trim();
      if (!customerName) {
        setError('Select a customer or enter a walk-in customer name.');
        return;
      }

      setSaving(true);
      try {
        const items = rows.map((row) => ({
          item_name: row.itemName.trim(),
          metal_type: row.metalType,
          purity: row.purity,
          hsn_code: row.hsnCode.trim() || '7113',
          huid: row.huid.trim(),
          gross_weight_mg: parseWeightInputToMg(row.grossInput, row.weightUnit),
          stone_weight_mg: parseWeightInputToMg(row.stoneInput, row.weightUnit),
          rate_per_10g_paise: parseRupeesToPaise(row.rate10gInput),
          making_charge_type: row.makingType,
          making_charge_value: parseMakingValue(row.makingType, row.makingInput),
          stone_charge_paise: row.stoneChargeInput.trim()
            ? parseRupeesToPaise(row.stoneChargeInput)
            : 0
        }));

        const oldPayload = oldItems.map((row) => ({
          metal_type: row.metalType,
          description: row.description.trim(),
          purity: row.purity,
          gross_weight_mg: parseGramsToMg(row.grossInput),
          stone_weight_mg: row.stoneInput.trim() ? parseGramsToMg(row.stoneInput) : 0,
          other_deduction_weight_mg: row.otherDedInput.trim()
            ? parseGramsToMg(row.otherDedInput)
            : 0,
          rate_per_gram_paise: parseRupeesToPaise(row.ratePerGramInput),
          rate_mode: row.rateMode,
          deduction_type: row.deductionType,
          deduction_value:
            row.deductionType === 'PERCENT'
              ? parseMakingValue('PERCENT', row.deductionInput)
              : row.deductionInput.trim()
                ? parseRupeesToPaise(row.deductionInput)
                : 0,
          notes: row.notes
        }));

        const res = await window.billingApi.createSaleBill({
          customer_id: selectedCustomer?.id ?? null,
          customer_name: customerName,
          customer_phone: customerPhone,
          items,
          old_jewellery_items: oldPayload,
          advance_credit_paise: advanceCreditInput.trim()
            ? parseRupeesToPaise(advanceCreditInput)
            : 0,
          client_request_id: draftRequestIdRef.current,
          discount_paise: discountInput.trim() ? parseRupeesToPaise(discountInput) : 0,
          gst_bps: gstBps,
          gst_mode: gstMode,
          paid_paise: paidInput.trim() ? parseRupeesToPaise(paidInput) : 0,
          payment_mode: paymentMode,
          notes,
          source_quotation_id: sourceQuotationId
        });

        setSavedBill(res.bill);
        setSourceQuotationId(null);
        setRows([createEmptyRow(rates)]);
        setOldItems([]);
        setAdvanceCreditInput('0');
        setDiscountInput('0');
        setPaidInput('');
        setNotes('');
        draftRequestIdRef.current = `bill-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        await onBillSaved();

        if (postAction === 'PRINT') {
          await window.billingApi.printBill(res.bill.id, 'A4');
        } else if (postAction === 'WHATSAPP') {
          setWaSending(true);
          try {
            const waRes = await window.billingApi.sendBillOnWhatsApp(res.bill.id);
            setWaStatusMsg(waRes.message);
          } catch (waErr) {
            setError(waErr instanceof Error ? waErr.message : 'WhatsApp send failed');
          } finally {
            setWaSending(false);
          }
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to save bill');
      } finally {
        setSaving(false);
      }
    },
    [
      saving,
      selectedCustomer,
      walkInName,
      walkInPhone,
      rows,
      discountInput,
      gstBps,
      gstMode,
      paidInput,
      paymentMode,
      notes,
      sourceQuotationId,
      rates,
      onBillSaved
    ]
  );

  async function handleSendSavedOnWhatsApp(billId: number) {
    setError(null);
    setWaStatusMsg(null);
    setWaSending(true);
    try {
      const waRes = await window.billingApi.sendBillOnWhatsApp(billId);
      setWaStatusMsg(waRes.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'WhatsApp send failed');
    } finally {
      setWaSending(false);
    }
  }

  const saveRef = useRef(handleSaveBill);
  saveRef.current = handleSaveBill;

  useEffect(() => {
    const unsubscribe = window.billingApi.onSaveShortcut(() => {
      void saveRef.current();
    });
    return unsubscribe;
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-stone-900">New Bill (नया बिल)</h1>
          <p className="text-sm text-stone-500">
            Auto Bill No: <span className="font-mono font-semibold text-stone-800">{nextBillPreview}</span>{' '}
            • Shortcut: <kbd className="rounded border border-stone-300 bg-white px-1.5 py-0.5 font-mono text-xs">Ctrl/Cmd + S</kbd>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={saving || Boolean(liveCalc.parseError)}
            onClick={() => void handleSaveBill()}
            className="rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-stone-950 shadow-xs hover:bg-amber-400 disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Save Bill'}
          </button>
          <button
            type="button"
            disabled={saving || Boolean(liveCalc.parseError)}
            onClick={() => void handleSaveBill('PRINT')}
            className="rounded-lg bg-stone-900 px-4 py-2 text-sm font-semibold text-white shadow-xs hover:bg-stone-800 disabled:opacity-50"
          >
            Save &amp; Print
          </button>
          <button
            type="button"
            disabled={saving || waSending || Boolean(liveCalc.parseError)}
            onClick={() => void handleSaveBill('WHATSAPP')}
            className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-xs hover:bg-emerald-500 disabled:opacity-50"
          >
            Send on WhatsApp
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          {error}
        </div>
      )}

      {savedBill && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <div>
            Saved bill <span className="font-mono font-bold">{savedBill.bill_number}</span> for{' '}
            <span className="font-semibold">{savedBill.customer_name}</span> — Total{' '}
            <span className="font-semibold">{formatPaiseAsInr(savedBill.total_paise)}</span> (Paid{' '}
            {formatPaiseAsInr(savedBill.paid_paise)}, Balance{' '}
            {formatPaiseAsInr(savedBill.balance_paise)}).
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void window.billingApi.printBill(savedBill.id, 'A4')}
              className="rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-stone-800"
            >
              Print A4
            </button>
            <button
              type="button"
              onClick={() => void window.billingApi.printBill(savedBill.id, 'THERMAL_80MM')}
              className="rounded-lg bg-stone-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-stone-700"
            >
              Print 80mm
            </button>
            <button
              type="button"
              onClick={() => void window.billingApi.saveBillPdf(savedBill.id, 'A4')}
              className="rounded-lg border border-emerald-700 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-100"
            >
              Save as PDF
            </button>
            {onPreviewBillPdf && (
              <button
                type="button"
                onClick={() => void onPreviewBillPdf(savedBill.id)}
                className="rounded-lg border border-stone-800 bg-stone-900 px-3 py-1.5 text-xs font-semibold text-amber-300 hover:bg-stone-800"
              >
                View in PDF Viewer
              </button>
            )}
            <button
              type="button"
              disabled={waSending}
              onClick={() => void handleSendSavedOnWhatsApp(savedBill.id)}
              className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              {waSending ? 'Sending...' : 'Send on WhatsApp'}
            </button>
          </div>
        </div>
      )}
      {waStatusMsg && (
        <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-xs text-sky-900">
          {waStatusMsg}
        </div>
      )}

      {/* Customer Selection / Quick Add */}
      <section className="rounded-xl border border-stone-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-stone-800">Customer</h2>
          <button
            type="button"
            onClick={() => setShowQuickAdd((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
          >
            <UserPlus className="h-3.5 w-3.5" />
            {showQuickAdd ? 'Cancel Quick Add' : 'Quick Add Customer'}
          </button>
        </div>

        {showQuickAdd ? (
          <div className="mt-3 grid gap-3 rounded-lg bg-stone-50 p-3 sm:grid-cols-4">
            <input
              type="text"
              value={quickName}
              onChange={(e) => setQuickName(e.target.value)}
              placeholder="Customer Name *"
              className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm"
            />
            <input
              type="text"
              value={quickPhone}
              onChange={(e) => setQuickPhone(e.target.value)}
              placeholder="Phone"
              className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm"
            />
            <input
              type="text"
              value={quickAddress}
              onChange={(e) => setQuickAddress(e.target.value)}
              placeholder="Address"
              className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm"
            />
            <button
              type="button"
              onClick={() => void handleQuickAddCustomer()}
              className="rounded-lg bg-stone-900 px-4 py-2 text-sm font-semibold text-white hover:bg-stone-800"
            >
              Save &amp; Select
            </button>
          </div>
        ) : (
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-stone-600">
                Search Saved Customer
              </label>
              <div className="relative mt-1">
                <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-stone-400" />
                <input
                  type="text"
                  value={customerSearch}
                  onChange={(e) => {
                    setCustomerSearch(e.target.value);
                    if (selectedCustomer) setSelectedCustomer(null);
                  }}
                  placeholder="Search by name or phone..."
                  className="w-full rounded-lg border border-stone-300 py-2 pr-3 pl-9 text-sm"
                />
              </div>
              {!selectedCustomer && filteredCustomers.length > 0 && customerSearch.trim() !== '' && (
                <div className="mt-1 max-h-40 overflow-y-auto rounded-lg border border-stone-200 bg-white shadow-sm">
                  {filteredCustomers.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        setSelectedCustomer(c);
                        setCustomerSearch(`${c.name}${c.phone ? ` (${c.phone})` : ''}`);
                      }}
                      className="flex w-full items-center justify-between px-3 py-2 text-left text-xs hover:bg-amber-50"
                    >
                      <span className="font-medium text-stone-900">{c.name}</span>
                      <span className="text-stone-500">{c.phone || '—'}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {!selectedCustomer ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-stone-600">
                    Walk-in Name
                  </label>
                  <input
                    type="text"
                    value={walkInName}
                    onChange={(e) => setWalkInName(e.target.value)}
                    placeholder="e.g. सुमित वर्मा"
                    className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-600">Walk-in Phone</label>
                  <input
                    type="text"
                    value={walkInPhone}
                    onChange={(e) => setWalkInPhone(e.target.value)}
                    placeholder="9876543210"
                    className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm">
                <div>
                  <p className="font-semibold text-stone-900">{selectedCustomer.name}</p>
                  <p className="text-xs text-stone-600">
                    {selectedCustomer.phone || 'No phone'} • {selectedCustomer.address || 'No address'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCustomer(null);
                    setCustomerSearch('');
                  }}
                  className="text-xs font-medium text-amber-900 underline"
                >
                  Change
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Item Rows */}
      <section className="space-y-3 rounded-xl border border-stone-200 bg-white p-5 shadow-xs">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-stone-800">Ornaments / Items</h2>
          <button
            type="button"
            onClick={() => setRows((prev) => [...prev, createEmptyRow(rates)])}
            className="inline-flex items-center gap-1.5 rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-stone-800"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Item
          </button>
        </div>

        <div className="space-y-3">
          {rows.map((row, idx) => {
            const computed = liveCalc.result?.items[idx];
            return (
              <div
                key={row.uid}
                className="rounded-lg border border-stone-200 bg-stone-50/70 p-3"
              >
                <div className="grid gap-3 md:grid-cols-6">
                  <div className="md:col-span-2">
                    <label className="block text-[11px] font-medium text-stone-600">
                      Item Name
                    </label>
                    <input
                      type="text"
                      value={row.itemName}
                      onChange={(e) => updateRow(row.uid, { itemName: e.target.value })}
                      placeholder="22K Gold Ring / सोने की अंगूठी"
                      className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-stone-600">Metal</label>
                    <select
                      value={row.metalType}
                      onChange={(e) => applyLatestRate(row.uid, e.target.value, row.purity)}
                      className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-sm"
                    >
                      <option value="GOLD">GOLD</option>
                      <option value="SILVER">SILVER</option>
                      <option value="PLATINUM">PLATINUM</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-stone-600">Purity</label>
                    <select
                      value={row.purity}
                      onChange={(e) => applyLatestRate(row.uid, row.metalType, e.target.value)}
                      className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-sm"
                    >
                      <option value="24K">24K</option>
                      <option value="22K">22K</option>
                      <option value="20K">20K</option>
                      <option value="18K">18K</option>
                      <option value="999">999</option>
                      <option value="925">925</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-stone-600">
                      Rate (₹ / 10g)
                    </label>
                    <input
                      type="text"
                      value={row.rate10gInput}
                      onChange={(e) => updateRow(row.uid, { rate10gInput: e.target.value })}
                      placeholder="72000"
                      className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-sm"
                    />
                  </div>

                  <div className="flex items-end justify-between gap-2">
                    <div className="flex-1">
                      <label className="block text-[11px] font-medium text-stone-600">HUID</label>
                      <input
                        type="text"
                        value={row.huid}
                        onChange={(e) => updateRow(row.uid, { huid: e.target.value })}
                        placeholder="Optional"
                        className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-sm font-mono uppercase"
                      />
                    </div>
                    {rows.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setRows((prev) => prev.filter((r) => r.uid !== row.uid))}
                        className="rounded-lg border border-rose-200 bg-white p-2 text-rose-600 hover:bg-rose-50"
                        title="Remove item"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="mt-3 grid gap-3 md:grid-cols-6">
                  <div>
                    <div className="flex items-center justify-between">
                      <label className="text-[11px] font-medium text-stone-600">
                        Gross ({row.weightUnit})
                      </label>
                      <button
                        type="button"
                        onClick={() => toggleRowUnit(row)}
                        className="rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-900 hover:bg-amber-200"
                      >
                        Switch to {row.weightUnit === 'g' ? 'mg' : 'g'}
                      </button>
                    </div>
                    <input
                      type="text"
                      value={row.grossInput}
                      onChange={(e) => updateRow(row.uid, { grossInput: e.target.value })}
                      placeholder={row.weightUnit === 'g' ? '12.500' : '12500'}
                      className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-sm font-mono"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-stone-600">
                      Stone ({row.weightUnit})
                    </label>
                    <input
                      type="text"
                      value={row.stoneInput}
                      onChange={(e) => updateRow(row.uid, { stoneInput: e.target.value })}
                      placeholder="0"
                      className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-sm font-mono"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-stone-600">
                      Making Type
                    </label>
                    <select
                      value={row.makingType}
                      onChange={(e) =>
                        updateRow(row.uid, { makingType: e.target.value as MakingChargeType })
                      }
                      className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-sm"
                    >
                      <option value="PERCENT">% of Metal</option>
                      <option value="PER_GRAM">₹ / gram</option>
                      <option value="FLAT">Flat ₹</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-stone-600">
                      Making Value
                    </label>
                    <input
                      type="text"
                      value={row.makingInput}
                      onChange={(e) => updateRow(row.uid, { makingInput: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-sm font-mono"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-stone-600">
                      Stone Charge (₹)
                    </label>
                    <input
                      type="text"
                      value={row.stoneChargeInput}
                      onChange={(e) => updateRow(row.uid, { stoneChargeInput: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-sm font-mono"
                    />
                  </div>

                  <div className="flex flex-col justify-end text-right">
                    <span className="text-[11px] text-stone-500">
                      Net: {computed ? `${formatMgAsGrams(computed.netWeightMg)} (${computed.netWeightMg} mg)` : '—'}
                    </span>
                    <span className="text-sm font-bold text-stone-900">
                      {computed ? formatPaiseAsInr(computed.lineSubtotalPaise) : '—'}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Live Totals & Payment */}
      {/* Old Jewellery / Exchange Section */}
      <section className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/40 p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-stone-900">
              Old Jewellery Purchase / Exchange (पुराना सोना / चांदी)
            </h2>
            <p className="text-xs text-stone-500">
              Optional: Add old gold, silver, or other jewellery to deduct exchange credit from
              this bill.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setOldItems((prev) => [...prev, createEmptyOldRow(rates)])}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-stone-950 hover:bg-amber-400"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Old Jewellery / Exchange
          </button>
        </div>

        {oldItems.length > 0 && (
          <div className="space-y-3">
            {oldItems.map((row, idx) => {
              const comp = liveExchange.computed[idx];
              return (
                <div
                  key={row.uid}
                  className="space-y-3 rounded-lg border border-amber-200 bg-white p-3"
                >
                  <div className="grid gap-3 md:grid-cols-6">
                    <div>
                      <label className="block text-[11px] font-medium text-stone-600">
                        Metal Type
                      </label>
                      <select
                        value={row.metalType}
                        onChange={(e) =>
                          applyExchangeRate(
                            row.uid,
                            e.target.value as 'GOLD' | 'SILVER' | 'OTHER',
                            row.purity
                          )
                        }
                        className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                      >
                        <option value="GOLD">Gold</option>
                        <option value="SILVER">Silver</option>
                        <option value="OTHER">Other</option>
                      </select>
                    </div>
                    <div className="md:col-span-2">
                      <label className="block text-[11px] font-medium text-stone-600">
                        Jewellery Description *
                      </label>
                      <input
                        type="text"
                        value={row.description}
                        onChange={(e) =>
                          updateOldRow(row.uid, { description: e.target.value })
                        }
                        placeholder="e.g. Old 22K Bangles"
                        className="mt-1 w-full rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-stone-600">Purity</label>
                      <select
                        value={row.purity}
                        onChange={(e) =>
                          applyExchangeRate(row.uid, row.metalType, e.target.value)
                        }
                        className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                      >
                        <option value="24K">24K</option>
                        <option value="22K">22K</option>
                        <option value="20K">20K</option>
                        <option value="18K">18K</option>
                        <option value="999">999</option>
                        <option value="925">925</option>
                        <option value="OTHER">Other</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-stone-600">
                        Rate Mode
                      </label>
                      <select
                        value={row.rateMode}
                        onChange={(e) =>
                          updateOldRow(row.uid, {
                            rateMode: e.target.value as ExchangeRateMode
                          })
                        }
                        className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2 py-1.5 text-xs"
                      >
                        <option value="PURITY_ADJUSTED">Purity-Adjusted Rate</option>
                        <option value="REFERENCE_24K">24K/999 Reference Rate</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-stone-600">
                        Exchange Rate (₹/g)
                      </label>
                      <input
                        type="text"
                        value={row.ratePerGramInput}
                        onChange={(e) =>
                          updateOldRow(row.uid, { ratePerGramInput: e.target.value })
                        }
                        placeholder="6500"
                        className="mt-1 w-full rounded-lg border border-stone-300 px-2.5 py-1.5 font-mono text-xs"
                      />
                    </div>
                    <div className="flex items-end justify-end">
                      <button
                        type="button"
                        onClick={() =>
                          setOldItems((prev) => prev.filter((r) => r.uid !== row.uid))
                        }
                        className="rounded-lg border border-rose-200 bg-white p-2 text-rose-600 hover:bg-rose-50"
                        title="Remove exchange entry"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  <div className="grid gap-3 md:grid-cols-6">
                    <div>
                      <label className="block text-[11px] font-medium text-stone-600">
                        Gross Wt (g) *
                      </label>
                      <input
                        type="text"
                        value={row.grossInput}
                        onChange={(e) =>
                          updateOldRow(row.uid, { grossInput: e.target.value })
                        }
                        placeholder="15.000"
                        className="mt-1 w-full rounded-lg border border-stone-300 px-2.5 py-1.5 font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-stone-600">
                        Stone Wt (g)
                      </label>
                      <input
                        type="text"
                        value={row.stoneInput}
                        onChange={(e) =>
                          updateOldRow(row.uid, { stoneInput: e.target.value })
                        }
                        className="mt-1 w-full rounded-lg border border-stone-300 px-2.5 py-1.5 font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-stone-600">
                        Other Ded Wt (g)
                      </label>
                      <input
                        type="text"
                        value={row.otherDedInput}
                        onChange={(e) =>
                          updateOldRow(row.uid, { otherDedInput: e.target.value })
                        }
                        className="mt-1 w-full rounded-lg border border-stone-300 px-2.5 py-1.5 font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-stone-600">
                        Deduction Type
                      </label>
                      <select
                        value={row.deductionType}
                        onChange={(e) =>
                          updateOldRow(row.uid, {
                            deductionType: e.target.value as ExchangeDeductionType
                          })
                        }
                        className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs"
                      >
                        <option value="PERCENT">Percentage (%)</option>
                        <option value="FLAT">Fixed Amount (₹)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-stone-600">
                        {row.deductionType === 'PERCENT' ? 'Deduction (%)' : 'Deduction (₹)'}
                      </label>
                      <input
                        type="text"
                        value={row.deductionInput}
                        onChange={(e) =>
                          updateOldRow(row.uid, { deductionInput: e.target.value })
                        }
                        className="mt-1 w-full rounded-lg border border-stone-300 px-2.5 py-1.5 font-mono text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-stone-600">Notes</label>
                      <input
                        type="text"
                        value={row.notes}
                        onChange={(e) => updateOldRow(row.uid, { notes: e.target.value })}
                        placeholder="Optional"
                        className="mt-1 w-full rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs"
                      />
                    </div>
                  </div>

                  {comp && (
                    <div className="space-y-1 rounded bg-stone-50 px-3 py-2 text-xs text-stone-700">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span>
                          Net Weight:{' '}
                          <strong className="font-mono">
                            {formatMgAsGrams(comp.net_weight_mg)}
                          </strong>
                        </span>
                        <span>
                          Effective Rate:{' '}
                          <strong className="font-mono">
                            {formatPaiseAsInr(comp.effective_rate_per_gram_paise)}/g
                          </strong>
                        </span>
                        <span>
                          Gross Value:{' '}
                          <span className="font-mono">
                            {formatPaiseAsInr(comp.gross_value_paise)}
                          </span>
                        </span>
                        <span>
                          Deduction:{' '}
                          <span className="font-mono text-rose-700">
                            -{formatPaiseAsInr(comp.deduction_paise)}
                          </span>
                        </span>
                        <span>
                          Final Exchange Credit:{' '}
                          <strong className="font-mono text-emerald-700">
                            {formatPaiseAsInr(comp.credit_paise)}
                          </strong>
                        </span>
                      </div>
                      <p className="font-mono text-[11px] text-stone-500">{comp.breakdown_text}</p>
                    </div>
                  )}
                </div>
              );
            })}

            {liveExchange.parseError && (
              <p className="text-xs font-medium text-rose-700">{liveExchange.parseError}</p>
            )}
          </div>
        )}
      </section>

      <section className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-4 rounded-xl border border-stone-200 bg-white p-5 shadow-xs">
          <h2 className="text-sm font-semibold text-stone-800">Tax &amp; Payment</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-stone-600">Discount (₹)</label>
              <input
                type="text"
                value={discountInput}
                onChange={(e) => setDiscountInput(e.target.value)}
                className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600">GST Mode</label>
              <select
                value={gstMode}
                onChange={(e) => setGstMode(e.target.value as GstMode)}
                className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
              >
                <option value="INTRA_STATE">Intra-State (CGST + SGST)</option>
                <option value="INTER_STATE">Inter-State (IGST)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600">GST %</label>
              <select
                value={gstBps}
                onChange={(e) => setGstBps(Number(e.target.value))}
                className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
              >
                <option value={300}>3% (Standard Jewellery)</option>
                <option value={500}>5%</option>
                <option value={0}>0% (Exempt)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600">Payment Mode</label>
              <select
                value={paymentMode}
                onChange={(e) => setPaymentMode(e.target.value)}
                className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
              >
                <option value="CASH">CASH</option>
                <option value="UPI">UPI</option>
                <option value="CARD">CARD</option>
                <option value="BANK_TRANSFER">BANK TRANSFER</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600">
                Advance / Other Credit (₹)
              </label>
              <input
                type="text"
                value={advanceCreditInput}
                onChange={(e) => setAdvanceCreditInput(e.target.value)}
                placeholder="0.00"
                className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600">Paid Amount (₹)</label>
              <input
                type="text"
                value={paidInput}
                onChange={(e) => setPaidInput(e.target.value)}
                placeholder="0.00"
                className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600">Notes</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional remarks"
                className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
              />
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-stone-200 bg-white p-5 shadow-xs">
          <h2 className="text-sm font-semibold text-stone-800">Live Bill Summary</h2>
          {liveCalc.parseError ? (
            <p className="mt-3 text-xs text-rose-600">{liveCalc.parseError}</p>
          ) : liveCalc.result ? (
            <dl className="mt-3 space-y-2 text-sm">
              <div className="flex justify-between text-stone-600">
                <dt>Subtotal</dt>
                <dd className="font-mono">{formatPaiseAsInr(liveCalc.result.subtotalPaise)}</dd>
              </div>
              <div className="flex justify-between text-stone-600">
                <dt>Discount</dt>
                <dd className="font-mono">-{formatPaiseAsInr(liveCalc.result.discountPaise)}</dd>
              </div>
              <div className="flex justify-between text-stone-600">
                <dt>Taxable Amount</dt>
                <dd className="font-mono">{formatPaiseAsInr(liveCalc.result.taxableAmountPaise)}</dd>
              </div>
              {gstMode === 'INTRA_STATE' ? (
                <>
                  <div className="flex justify-between text-stone-600">
                    <dt>CGST</dt>
                    <dd className="font-mono">{formatPaiseAsInr(liveCalc.result.cgstPaise)}</dd>
                  </div>
                  <div className="flex justify-between text-stone-600">
                    <dt>SGST</dt>
                    <dd className="font-mono">{formatPaiseAsInr(liveCalc.result.sgstPaise)}</dd>
                  </div>
                </>
              ) : (
                <div className="flex justify-between text-stone-600">
                  <dt>IGST</dt>
                  <dd className="font-mono">{formatPaiseAsInr(liveCalc.result.igstPaise)}</dd>
                </div>
              )}
              <div className="flex justify-between border-t border-stone-200 pt-2 text-base font-bold text-stone-900">
                <dt>Grand Total</dt>
                <dd className="font-mono">{formatPaiseAsInr(liveCalc.result.grandTotalPaise)}</dd>
              </div>
              {(liveExchange.totalCreditPaise > 0 || advanceCreditPaise > 0) && (
                <>
                  {liveExchange.byMetal.map((m) => (
                    <div key={m.metal_type} className="flex justify-between text-xs text-amber-800">
                      <dt>
                        {m.metal_type} Exchange ({m.count}, {formatMgAsGrams(m.total_net_weight_mg)})
                      </dt>
                      <dd className="font-mono">-{formatPaiseAsInr(m.total_credit_paise)}</dd>
                    </div>
                  ))}
                  {liveExchange.totalCreditPaise > 0 && (
                    <div className="flex justify-between text-emerald-700">
                      <dt>Total Old Jewellery Credit ({oldItems.length})</dt>
                      <dd className="font-mono">
                        -{formatPaiseAsInr(liveExchange.totalCreditPaise)}
                      </dd>
                    </div>
                  )}
                  {advanceCreditPaise > 0 && (
                    <div className="flex justify-between text-emerald-700">
                      <dt>Advance / Other Credit</dt>
                      <dd className="font-mono">-{formatPaiseAsInr(advanceCreditPaise)}</dd>
                    </div>
                  )}
                  <div className="flex justify-between border-t border-stone-200 pt-2 text-base font-bold text-stone-900">
                    <dt>Final Payable</dt>
                    <dd className="font-mono">{formatPaiseAsInr(netPayablePaise)}</dd>
                  </div>
                </>
              )}
              <div className="flex justify-between text-stone-700">
                <dt>Paid ({paymentMode})</dt>
                <dd className="font-mono">{formatPaiseAsInr(paidPaise)}</dd>
              </div>
              <div className="flex justify-between border-t border-stone-100 pt-2 font-semibold">
                <dt>{balancePaise > 0 ? 'Balance Due' : balancePaise < 0 ? 'Change / Excess' : 'Settled'}</dt>
                <dd
                  className={`font-mono ${
                    balancePaise > 0 ? 'text-rose-700' : 'text-emerald-700'
                  }`}
                >
                  {formatPaiseAsInr(Math.abs(balancePaise))}
                </dd>
              </div>
            </dl>
          ) : null}
        </div>
      </section>
    </div>
  );
}
