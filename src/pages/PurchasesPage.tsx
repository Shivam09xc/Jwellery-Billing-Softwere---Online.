import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Ban,
  Edit3,
  History,
  Paperclip,
  Plus,
  Search,
  Trash2
} from 'lucide-react';
import { getKolkataDateString } from '@shared/businessDate';
import { computePurchaseItem, computePurchaseTotals } from '@shared/purchase';
import type {
  PurchaseDetailsResult,
  PurchaseRecord,
  SupplierPurchaseSummary
} from '@shared/types';
import {
  formatMgAsGrams,
  formatPaiseAsInr,
  parseGramsToMg,
  parseRupeesToPaise
} from '@shared/units';

interface PurchasesPageProps {
  onPurchaseChanged?: () => Promise<void> | void;
}

interface ItemDraft {
  item_name: string;
  metal_type: 'GOLD' | 'SILVER' | 'OTHER';
  purity: string;
  gross_g: string;
  stone_g: string;
  rate_10g_rs: string;
  making_rs: string;
}

function emptyItem(): ItemDraft {
  return {
    item_name: '',
    metal_type: 'GOLD',
    purity: '24K',
    gross_g: '',
    stone_g: '0',
    rate_10g_rs: '',
    making_rs: '0'
  };
}

export function PurchasesPage({ onPurchaseChanged }: PurchasesPageProps) {
  const todayIst = getKolkataDateString();

  const [viewMode, setViewMode] = useState<'REGISTER' | 'SUPPLIERS'>('REGISTER');
  const [search, setSearch] = useState('');
  const [supplierFilter, setSupplierFilter] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [includeCancelled, setIncludeCancelled] = useState(false);

  const [purchases, setPurchases] = useState<PurchaseRecord[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierPurchaseSummary[]>([]);
  const [selected, setSelected] = useState<PurchaseDetailsResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState<{ text: string; isError?: boolean } | null>(null);

  // Create / Edit modal state
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editReason, setEditReason] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(todayIst);
  const [supplierName, setSupplierName] = useState('');
  const [supplierPhone, setSupplierPhone] = useState('');
  const [invoiceRef, setInvoiceRef] = useState('');
  const [paymentMode, setPaymentMode] = useState('CASH');
  const [gstRs, setGstRs] = useState('0');
  const [paidRs, setPaidRs] = useState('0');
  const [notes, setNotes] = useState('');
  const [attachmentSourcePath, setAttachmentSourcePath] = useState('');
  const [attachmentName, setAttachmentName] = useState('');
  const [items, setItems] = useState<ItemDraft[]>([emptyItem()]);

  const [cancelReason, setCancelReason] = useState('');
  const [showCancelPrompt, setShowCancelPrompt] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [rows, supplierRows] = await Promise.all([
        window.billingApi.listPurchases({
          search,
          supplier: supplierFilter,
          startDate,
          endDate,
          includeCancelled
        }),
        window.billingApi.listSupplierPurchaseSummaries()
      ]);
      setPurchases(rows);
      setSuppliers(supplierRows);
    } finally {
      setLoading(false);
    }
  }, [search, supplierFilter, startDate, endDate, includeCancelled]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const totalsSummary = useMemo(() => {
    let totalValue = 0;
    let totalPaid = 0;
    let totalPending = 0;
    let activeCount = 0;
    for (const p of purchases) {
      if (p.status === 'ACTIVE') {
        activeCount += 1;
        totalValue += p.total_paise;
        totalPaid += p.paid_paise;
        totalPending += p.pending_paise;
      }
    }
    return { totalValue, totalPaid, totalPending, activeCount };
  }, [purchases]);

  const draftPreview = useMemo(() => {
    try {
      const computed = items.map((it) =>
        computePurchaseItem({
          item_name: it.item_name.trim() || 'Item',
          metal_type: it.metal_type,
          purity: it.purity,
          gross_weight_mg: parseGramsToMg(it.gross_g.trim() || '0'),
          stone_weight_mg: parseGramsToMg(it.stone_g.trim() || '0'),
          rate_per_10g_paise: parseRupeesToPaise(it.rate_10g_rs.trim() || '0'),
          making_charge_paise: parseRupeesToPaise(it.making_rs.trim() || '0')
        })
      );
      const totals = computePurchaseTotals({
        items: computed,
        gstPaise: parseRupeesToPaise(gstRs.trim() || '0'),
        paidPaise: parseRupeesToPaise(paidRs.trim() || '0')
      });
      return { ok: true as const, computed, totals };
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : 'Invalid input'
      };
    }
  }, [items, gstRs, paidRs]);

  function openNewForm() {
    setEditingId(null);
    setEditReason('');
    setPurchaseDate(todayIst);
    setSupplierName('');
    setSupplierPhone('');
    setInvoiceRef('');
    setPaymentMode('CASH');
    setGstRs('0');
    setPaidRs('0');
    setNotes('');
    setAttachmentSourcePath('');
    setAttachmentName('');
    setItems([emptyItem()]);
    setMsg(null);
    setShowForm(true);
  }

  function openEditForm(details: PurchaseDetailsResult) {
    const p = details.purchase;
    setEditingId(p.id);
    setEditReason('');
    setPurchaseDate(p.purchase_date);
    setSupplierName(p.supplier_name);
    setSupplierPhone(p.supplier_phone);
    setInvoiceRef(p.invoice_ref);
    setPaymentMode(p.payment_mode);
    setGstRs((p.gst_paise / 100).toFixed(2));
    setPaidRs((p.paid_paise / 100).toFixed(2));
    setNotes(p.notes);
    setAttachmentSourcePath('');
    setAttachmentName(p.attachment_name);
    setItems(
      details.items.length > 0
        ? details.items.map((it) => ({
            item_name: it.item_name,
            metal_type:
              it.metal_type === 'SILVER' || it.metal_type === 'OTHER' ? it.metal_type : 'GOLD',
            purity: it.purity,
            gross_g: formatMgAsGrams(it.gross_weight_mg, false),
            stone_g: formatMgAsGrams(it.stone_weight_mg, false),
            rate_10g_rs: (it.rate_per_10g_paise / 100).toFixed(2),
            making_rs: (it.making_charge_paise / 100).toFixed(2)
          }))
        : [emptyItem()]
    );
    setMsg(null);
    setShowForm(true);
  }

  async function handleSelectPurchase(id: number) {
    const details = await window.billingApi.getPurchaseDetails(id);
    setSelected(details);
    setShowCancelPrompt(false);
    setCancelReason('');
  }

  async function handlePickAttachment() {
    const res = await window.billingApi.pickPurchaseAttachment();
    if (!res.canceled && res.filePath) {
      setAttachmentSourcePath(res.filePath);
      setAttachmentName(res.fileName ?? '');
    }
  }

  async function handleSavePurchase(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    try {
      const payloadItems = items.map((it) => ({
        item_name: it.item_name.trim(),
        metal_type: it.metal_type,
        purity: it.purity.trim() || '24K',
        gross_weight_mg: parseGramsToMg(it.gross_g.trim() || '0'),
        stone_weight_mg: parseGramsToMg(it.stone_g.trim() || '0'),
        rate_per_10g_paise: parseRupeesToPaise(it.rate_10g_rs.trim() || '0'),
        making_charge_paise: parseRupeesToPaise(it.making_rs.trim() || '0')
      }));

      const gstPaise = parseRupeesToPaise(gstRs.trim() || '0');
      const paidPaise = parseRupeesToPaise(paidRs.trim() || '0');

      let saved: PurchaseDetailsResult;
      if (editingId !== null) {
        saved = await window.billingApi.updatePurchase({
          id: editingId,
          reason: editReason,
          supplier_name: supplierName,
          supplier_phone: supplierPhone,
          invoice_ref: invoiceRef,
          purchase_date: purchaseDate,
          items: payloadItems,
          gst_paise: gstPaise,
          paid_paise: paidPaise,
          payment_mode: paymentMode,
          notes,
          attachment_source_path: attachmentSourcePath || undefined
        });
        setMsg({ text: `Updated purchase ${saved.purchase.purchase_no} (audit logged).` });
      } else {
        saved = await window.billingApi.createPurchase({
          supplier_name: supplierName,
          supplier_phone: supplierPhone,
          invoice_ref: invoiceRef,
          purchase_date: purchaseDate,
          items: payloadItems,
          gst_paise: gstPaise,
          paid_paise: paidPaise,
          payment_mode: paymentMode,
          notes,
          attachment_source_path: attachmentSourcePath || undefined
        });
        setMsg({ text: `Saved purchase ${saved.purchase.purchase_no}` });
      }

      setShowForm(false);
      setSelected(saved);
      await loadData();
      if (onPurchaseChanged) await onPurchaseChanged();
    } catch (err) {
      setMsg({
        text: err instanceof Error ? err.message : 'Failed to save purchase.',
        isError: true
      });
    }
  }

  async function handleCancelPurchase() {
    if (!selected) return;
    setMsg(null);
    try {
      const updated = await window.billingApi.cancelPurchase(selected.purchase.id, cancelReason);
      setSelected(updated);
      setShowCancelPrompt(false);
      setCancelReason('');
      setMsg({ text: `Cancelled purchase ${updated.purchase.purchase_no} (audit logged).` });
      await loadData();
      if (onPurchaseChanged) await onPurchaseChanged();
    } catch (err) {
      setMsg({
        text: err instanceof Error ? err.message : 'Failed to cancel purchase.',
        isError: true
      });
    }
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-stone-900">
            Purchase Register (खरीद रजिस्टर)
          </h1>
          <p className="text-sm text-stone-500">
            Record supplier purchases with multi-item weights, GST, attachments, and audit history.
            Purchases never alter sales figures.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border border-stone-200 bg-white p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setViewMode('REGISTER')}
              className={`rounded-md px-3 py-1.5 font-semibold ${
                viewMode === 'REGISTER' ? 'bg-stone-900 text-white' : 'text-stone-600'
              }`}
            >
              Purchase Bills
            </button>
            <button
              type="button"
              onClick={() => setViewMode('SUPPLIERS')}
              className={`rounded-md px-3 py-1.5 font-semibold ${
                viewMode === 'SUPPLIERS' ? 'bg-stone-900 text-white' : 'text-stone-600'
              }`}
            >
              Supplier History
            </button>
          </div>

          <button
            type="button"
            onClick={openNewForm}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 hover:bg-amber-400"
          >
            <Plus className="h-4 w-4" />
            New Purchase Bill
          </button>
        </div>
      </div>

      {/* KPI Summary */}
      <div className="grid gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-stone-200 bg-white p-4 shadow-xs">
          <p className="text-xs font-medium uppercase text-stone-500">Active Purchase Bills</p>
          <p className="mt-1 font-mono text-xl font-bold text-stone-900">
            {totalsSummary.activeCount}
          </p>
        </div>
        <div className="rounded-xl border border-stone-200 bg-white p-4 shadow-xs">
          <p className="text-xs font-medium uppercase text-stone-500">Total Purchase Value</p>
          <p className="mt-1 font-mono text-xl font-bold text-amber-700">
            {formatPaiseAsInr(totalsSummary.totalValue)}
          </p>
        </div>
        <div className="rounded-xl border border-stone-200 bg-white p-4 shadow-xs">
          <p className="text-xs font-medium uppercase text-stone-500">Paid Amount</p>
          <p className="mt-1 font-mono text-xl font-bold text-emerald-700">
            {formatPaiseAsInr(totalsSummary.totalPaid)}
          </p>
        </div>
        <div className="rounded-xl border border-stone-200 bg-white p-4 shadow-xs">
          <p className="text-xs font-medium uppercase text-stone-500">Pending Amount</p>
          <p className="mt-1 font-mono text-xl font-bold text-rose-700">
            {formatPaiseAsInr(totalsSummary.totalPending)}
          </p>
        </div>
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

      {/* Create / Edit Purchase Form */}
      {showForm && (
        <form
          onSubmit={(e) => void handleSavePurchase(e)}
          className="space-y-4 rounded-xl border border-amber-300 bg-white p-5 shadow-sm"
        >
          <div className="flex items-center justify-between border-b border-stone-200 pb-3">
            <h2 className="text-base font-bold text-stone-900">
              {editingId ? 'Edit / Correct Purchase Bill' : 'New Purchase Bill'}
            </h2>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="text-xs font-medium text-stone-500 hover:text-stone-900"
            >
              Close
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <div>
              <label className="block text-xs font-medium text-stone-600">Purchase Date *</label>
              <input
                type="date"
                required
                value={purchaseDate}
                onChange={(e) => setPurchaseDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600">Supplier Name *</label>
              <input
                required
                value={supplierName}
                onChange={(e) => setSupplierName(e.target.value)}
                placeholder="Supplier / Bullion Dealer"
                className="mt-1 w-full rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600">Supplier Mobile</label>
              <input
                value={supplierPhone}
                onChange={(e) => setSupplierPhone(e.target.value)}
                placeholder="10-digit mobile"
                className="mt-1 w-full rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600">
                Supplier Invoice Ref
              </label>
              <input
                value={invoiceRef}
                onChange={(e) => setInvoiceRef(e.target.value)}
                placeholder="Prevents duplicates"
                className="mt-1 w-full rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600">Payment Mode</label>
              <select
                value={paymentMode}
                onChange={(e) => setPaymentMode(e.target.value)}
                className="mt-1 w-full rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs"
              >
                <option value="CASH">CASH</option>
                <option value="UPI">UPI</option>
                <option value="CARD">CARD</option>
                <option value="BANK_TRANSFER">BANK_TRANSFER</option>
                <option value="CREDIT">CREDIT</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600">
                Supplier Invoice File
              </label>
              <button
                type="button"
                onClick={() => void handlePickAttachment()}
                className="mt-1 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-stone-300 bg-stone-50 px-2.5 py-1.5 text-xs text-stone-700 hover:bg-stone-100"
              >
                <Paperclip className="h-3.5 w-3.5" />
                <span className="truncate">{attachmentName || 'Attach PDF/Img'}</span>
              </button>
            </div>
          </div>

          {/* Line Items */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase text-stone-600">
                Purchase Items
              </span>
              <button
                type="button"
                onClick={() => setItems((prev) => [...prev, emptyItem()])}
                className="inline-flex items-center gap-1 rounded border border-stone-300 px-2 py-1 text-xs font-medium text-stone-700 hover:bg-stone-50"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Item
              </button>
            </div>

            <div className="overflow-x-auto rounded-lg border border-stone-200">
              <table className="w-full text-left text-xs">
                <thead className="bg-stone-50 text-[11px] uppercase text-stone-500">
                  <tr>
                    <th className="px-2 py-2">Item Name *</th>
                    <th className="px-2 py-2">Metal</th>
                    <th className="px-2 py-2">Purity</th>
                    <th className="px-2 py-2">Gross (g) *</th>
                    <th className="px-2 py-2">Stone (g)</th>
                    <th className="px-2 py-2">Rate/10g (Rs) *</th>
                    <th className="px-2 py-2">Making (Rs)</th>
                    <th className="px-2 py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {items.map((it, idx) => (
                    <tr key={idx}>
                      <td className="p-1.5">
                        <input
                          required
                          value={it.item_name}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, item_name: e.target.value } : row
                              )
                            )
                          }
                          placeholder="e.g. 24K Gold Bar"
                          className="w-full rounded border border-stone-300 px-2 py-1 text-xs"
                        />
                      </td>
                      <td className="p-1.5">
                        <select
                          value={it.metal_type}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((row, i) =>
                                i === idx
                                  ? {
                                      ...row,
                                      metal_type: e.target.value as 'GOLD' | 'SILVER' | 'OTHER'
                                    }
                                  : row
                              )
                            )
                          }
                          className="rounded border border-stone-300 px-2 py-1 text-xs"
                        >
                          <option value="GOLD">Gold</option>
                          <option value="SILVER">Silver</option>
                          <option value="OTHER">Other</option>
                        </select>
                      </td>
                      <td className="p-1.5">
                        <input
                          value={it.purity}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, purity: e.target.value } : row
                              )
                            )
                          }
                          className="w-16 rounded border border-stone-300 px-2 py-1 text-xs"
                        />
                      </td>
                      <td className="p-1.5">
                        <input
                          required
                          type="number"
                          step="0.001"
                          min="0"
                          value={it.gross_g}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, gross_g: e.target.value } : row
                              )
                            )
                          }
                          className="w-24 rounded border border-stone-300 px-2 py-1 text-xs"
                        />
                      </td>
                      <td className="p-1.5">
                        <input
                          type="number"
                          step="0.001"
                          min="0"
                          value={it.stone_g}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, stone_g: e.target.value } : row
                              )
                            )
                          }
                          className="w-20 rounded border border-stone-300 px-2 py-1 text-xs"
                        />
                      </td>
                      <td className="p-1.5">
                        <input
                          required
                          type="number"
                          step="0.01"
                          min="0"
                          value={it.rate_10g_rs}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, rate_10g_rs: e.target.value } : row
                              )
                            )
                          }
                          className="w-24 rounded border border-stone-300 px-2 py-1 text-xs"
                        />
                      </td>
                      <td className="p-1.5">
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={it.making_rs}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, making_rs: e.target.value } : row
                              )
                            )
                          }
                          className="w-20 rounded border border-stone-300 px-2 py-1 text-xs"
                        />
                      </td>
                      <td className="p-1.5 text-right">
                        {items.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setItems((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="text-rose-600 hover:text-rose-800"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-4">
            <div>
              <label className="block text-xs font-medium text-stone-600">GST / Tax (Rs)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={gstRs}
                onChange={(e) => setGstRs(e.target.value)}
                className="mt-1 w-full rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600">Paid Amount (Rs)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={paidRs}
                onChange={(e) => setPaidRs(e.target.value)}
                className="mt-1 w-full rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs"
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

          {editingId !== null && (
            <div>
              <label className="block text-xs font-medium text-rose-700">
                Correction Reason * (recorded in audit history)
              </label>
              <input
                required
                value={editReason}
                onChange={(e) => setEditReason(e.target.value)}
                placeholder="Explain why this purchase is being corrected..."
                className="mt-1 w-full rounded-lg border border-rose-300 px-2.5 py-1.5 text-xs"
              />
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-stone-200 pt-3">
            <div className="text-xs">
              {draftPreview.ok ? (
                <span className="font-mono text-stone-700">
                  Net Wt: {formatMgAsGrams(draftPreview.totals.totalWeightMg)} | Total:{' '}
                  <strong>{formatPaiseAsInr(draftPreview.totals.totalPaise)}</strong> | Pending:{' '}
                  <strong>{formatPaiseAsInr(draftPreview.totals.pendingPaise)}</strong>
                </span>
              ) : (
                <span className="text-rose-600">{draftPreview.error}</span>
              )}
            </div>
            <button
              type="submit"
              disabled={!draftPreview.ok}
              className="rounded-lg bg-stone-900 px-4 py-2 text-xs font-semibold text-white hover:bg-stone-800 disabled:opacity-50"
            >
              {editingId ? 'Save Correction' : 'Save Purchase Bill'}
            </button>
          </div>
        </form>
      )}

      {viewMode === 'SUPPLIERS' ? (
        <div className="overflow-x-auto rounded-xl border border-stone-200 bg-white shadow-xs">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-stone-200 bg-stone-50 uppercase text-stone-500">
              <tr>
                <th className="px-4 py-3">Supplier</th>
                <th className="px-4 py-3">Mobile</th>
                <th className="px-4 py-3 text-right">Bills</th>
                <th className="px-4 py-3 text-right">Total Purchased</th>
                <th className="px-4 py-3 text-right">Paid</th>
                <th className="px-4 py-3 text-right">Pending</th>
                <th className="px-4 py-3">Last Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {suppliers.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-stone-400">
                    No active supplier purchases recorded yet.
                  </td>
                </tr>
              ) : (
                suppliers.map((s) => (
                  <tr
                    key={s.supplier_name}
                    onClick={() => {
                      setSupplierFilter(s.supplier_name);
                      setViewMode('REGISTER');
                    }}
                    className="cursor-pointer hover:bg-amber-50/60"
                  >
                    <td className="px-4 py-3 font-semibold text-stone-900">{s.supplier_name}</td>
                    <td className="px-4 py-3 text-stone-600">{s.supplier_phone || '-'}</td>
                    <td className="px-4 py-3 text-right font-mono">{s.purchase_count}</td>
                    <td className="px-4 py-3 text-right font-mono font-semibold">
                      {formatPaiseAsInr(s.total_paise)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-emerald-700">
                      {formatPaiseAsInr(s.paid_paise)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-rose-700">
                      {formatPaiseAsInr(s.pending_paise)}
                    </td>
                    <td className="px-4 py-3 font-mono text-stone-500">{s.last_purchase_date}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-3">
          {/* Register List */}
          <div className="space-y-3 lg:col-span-2">
            <div className="flex flex-wrap items-end gap-2 rounded-xl border border-stone-200 bg-white p-3 shadow-xs">
              <div className="min-w-[160px] flex-1">
                <label className="block text-[11px] font-medium text-stone-600">Search</label>
                <div className="relative mt-1">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-stone-400" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Bill no, supplier, invoice..."
                    className="w-full rounded-lg border border-stone-300 py-1.5 pl-8 pr-2.5 text-xs"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-stone-600">Supplier</label>
                <input
                  value={supplierFilter}
                  onChange={(e) => setSupplierFilter(e.target.value)}
                  placeholder="Filter supplier"
                  className="mt-1 w-32 rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-stone-600">From</label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="mt-1 rounded-lg border border-stone-300 px-2 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-stone-600">To</label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="mt-1 rounded-lg border border-stone-300 px-2 py-1.5 text-xs"
                />
              </div>
              <label className="flex items-center gap-1.5 pb-1.5 text-xs text-stone-600">
                <input
                  type="checkbox"
                  checked={includeCancelled}
                  onChange={(e) => setIncludeCancelled(e.target.checked)}
                />
                Cancelled
              </label>
            </div>

            <div className="overflow-x-auto rounded-xl border border-stone-200 bg-white shadow-xs">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-stone-200 bg-stone-50 uppercase text-stone-500">
                  <tr>
                    <th className="px-3 py-2.5">Purchase No</th>
                    <th className="px-3 py-2.5">Date</th>
                    <th className="px-3 py-2.5">Supplier</th>
                    <th className="px-3 py-2.5 text-right">Total</th>
                    <th className="px-3 py-2.5 text-right">Pending</th>
                    <th className="px-3 py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-stone-400">
                        Loading purchases...
                      </td>
                    </tr>
                  ) : purchases.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-stone-400">
                        No purchase bills found.
                      </td>
                    </tr>
                  ) : (
                    purchases.map((p) => (
                      <tr
                        key={p.id}
                        onClick={() => void handleSelectPurchase(p.id)}
                        className={`cursor-pointer hover:bg-amber-50/60 ${
                          selected?.purchase.id === p.id ? 'bg-amber-50' : ''
                        }`}
                      >
                        <td className="px-3 py-2.5 font-mono font-semibold text-stone-900">
                          {p.purchase_no}
                        </td>
                        <td className="px-3 py-2.5 font-mono text-stone-500">{p.purchase_date}</td>
                        <td className="px-3 py-2.5">
                          <div className="font-medium text-stone-900">{p.supplier_name}</div>
                          {p.invoice_ref && (
                            <div className="text-[11px] text-stone-400">Ref: {p.invoice_ref}</div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold">
                          {formatPaiseAsInr(p.total_paise)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-rose-700">
                          {formatPaiseAsInr(p.pending_paise)}
                        </td>
                        <td className="px-3 py-2.5">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              p.status === 'CANCELLED'
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {p.status}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Details & Audit Panel */}
          <div className="rounded-xl border border-stone-200 bg-white p-4 shadow-xs">
            {!selected ? (
              <p className="py-12 text-center text-xs text-stone-400">
                Select a purchase bill to view line items, attachment, and audit history.
              </p>
            ) : (
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-2 border-b border-stone-200 pb-3">
                  <div>
                    <p className="font-mono text-xs font-bold text-stone-900">
                      #{selected.purchase.id} · {selected.purchase.purchase_no}
                    </p>
                    <p className="text-sm font-semibold text-stone-800">
                      {selected.purchase.supplier_name}
                    </p>
                    <p className="text-xs text-stone-500">
                      {selected.purchase.purchase_date} · {selected.purchase.payment_mode}
                    </p>
                  </div>
                  {selected.purchase.status === 'ACTIVE' && (
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEditForm(selected)}
                        className="inline-flex items-center gap-1 rounded border border-stone-300 px-2 py-1 text-xs font-medium text-stone-700 hover:bg-stone-50"
                      >
                        <Edit3 className="h-3 w-3" />
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowCancelPrompt((v) => !v)}
                        className="inline-flex items-center gap-1 rounded border border-rose-300 px-2 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50"
                      >
                        <Ban className="h-3 w-3" />
                        Cancel
                      </button>
                    </div>
                  )}
                </div>

                {showCancelPrompt && selected.purchase.status === 'ACTIVE' && (
                  <div className="space-y-2 rounded-lg border border-rose-200 bg-rose-50 p-3">
                    <label className="block text-xs font-semibold text-rose-900">
                      Cancellation Reason *
                    </label>
                    <input
                      value={cancelReason}
                      onChange={(e) => setCancelReason(e.target.value)}
                      placeholder="Reason for cancelling purchase..."
                      className="w-full rounded border border-rose-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => void handleCancelPurchase()}
                      className="rounded bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-600"
                    >
                      Confirm Cancellation
                    </button>
                  </div>
                )}

                <div className="space-y-1 text-xs">
                  <div className="flex justify-between">
                    <span className="text-stone-500">Taxable</span>
                    <span className="font-mono">
                      {formatPaiseAsInr(selected.purchase.taxable_paise)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-stone-500">GST</span>
                    <span className="font-mono">
                      {formatPaiseAsInr(selected.purchase.gst_paise)}
                    </span>
                  </div>
                  <div className="flex justify-between font-bold text-stone-900">
                    <span>Total</span>
                    <span className="font-mono">
                      {formatPaiseAsInr(selected.purchase.total_paise)}
                    </span>
                  </div>
                  <div className="flex justify-between text-emerald-700">
                    <span>Paid</span>
                    <span className="font-mono">
                      {formatPaiseAsInr(selected.purchase.paid_paise)}
                    </span>
                  </div>
                  <div className="flex justify-between text-rose-700">
                    <span>Pending</span>
                    <span className="font-mono">
                      {formatPaiseAsInr(selected.purchase.pending_paise)}
                    </span>
                  </div>
                  {selected.purchase.attachment_name && (
                    <div className="pt-1 text-[11px] text-stone-600">
                      Attachment: <span className="font-medium">{selected.purchase.attachment_name}</span>
                    </div>
                  )}
                </div>

                <div>
                  <p className="mb-1.5 text-xs font-semibold uppercase text-stone-500">
                    Items ({selected.items.length})
                  </p>
                  <div className="space-y-1.5">
                    {selected.items.map((it) => (
                      <div
                        key={it.id}
                        className="rounded-lg border border-stone-100 bg-stone-50 px-2.5 py-2 text-xs"
                      >
                        <div className="flex justify-between font-semibold text-stone-900">
                          <span>{it.item_name}</span>
                          <span className="font-mono">{formatPaiseAsInr(it.line_total_paise)}</span>
                        </div>
                        <div className="text-[11px] text-stone-500">
                          {it.metal_type} {it.purity} · Net {formatMgAsGrams(it.net_weight_mg)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  <p className="mb-1.5 flex items-center gap-1 text-xs font-semibold uppercase text-stone-500">
                    <History className="h-3.5 w-3.5" />
                    Audit History ({selected.auditLog.length})
                  </p>
                  <div className="space-y-1.5">
                    {selected.auditLog.map((log) => (
                      <div
                        key={log.id}
                        className="rounded border border-stone-200 px-2.5 py-1.5 text-[11px]"
                      >
                        <div className="flex justify-between font-semibold text-stone-800">
                          <span>{log.action}</span>
                          <span className="font-mono text-stone-400">{log.created_at}</span>
                        </div>
                        <p className="text-stone-600">{log.reason}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
