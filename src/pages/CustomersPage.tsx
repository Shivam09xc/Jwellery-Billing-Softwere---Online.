import { useState, type FormEvent } from 'react';
import { BookOpen, FileSpreadsheet, MessageCircle, Search } from 'lucide-react';
import type { CustomerLedgerResult, CustomerWithBalance } from '@shared/types';
import { formatPaiseAsInr, parseRupeesToPaise } from '@shared/units';

interface CustomersPageProps {
  customers: CustomerWithBalance[];
  onCustomerUpdated: () => Promise<void>;
}

export function CustomersPage({ customers, onCustomerUpdated }: CustomersPageProps) {
  const [search, setSearch] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [whatsappNumber, setWhatsappNumber] = useState('');
  const [whatsappOptIn, setWhatsappOptIn] = useState(true);
  const [address, setAddress] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [ledger, setLedger] = useState<CustomerLedgerResult | null>(null);
  const [editWaNumber, setEditWaNumber] = useState('');
  const [editWaOptIn, setEditWaOptIn] = useState(false);
  const [editMsg, setEditMsg] = useState<string | null>(null);

  const [entryType, setEntryType] = useState<'CREDIT' | 'DEBIT'>('CREDIT');
  const [amountInput, setAmountInput] = useState('');
  const [paymentMode, setPaymentMode] = useState('CASH');
  const [description, setDescription] = useState('');
  const [khataError, setKhataError] = useState<string | null>(null);
  const [khataStartDate, setKhataStartDate] = useState('');
  const [khataEndDate, setKhataEndDate] = useState('');
  const [exportMsg, setExportMsg] = useState<{ text: string; isError?: boolean } | null>(null);

  const filtered = customers.filter((c) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      c.name.toLowerCase().includes(q) ||
      c.phone.toLowerCase().includes(q) ||
      c.whatsapp_number.toLowerCase().includes(q)
    );
  });

  async function handleCreateCustomer(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      await window.billingApi.createCustomer({
        name,
        phone,
        whatsapp_number: whatsappNumber,
        whatsapp_opt_in: whatsappOptIn,
        address
      });
      setName('');
      setPhone('');
      setWhatsappNumber('');
      setWhatsappOptIn(true);
      setAddress('');
      await onCustomerUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create customer');
    } finally {
      setSaving(false);
    }
  }

  async function openLedger(customerId: number) {
    setKhataError(null);
    setEditMsg(null);
    const res = await window.billingApi.getCustomerLedger(customerId);
    setLedger(res);
    setEditWaNumber(res.customer.whatsapp_number || res.customer.phone || '');
    setEditWaOptIn(res.customer.whatsapp_opt_in === 1);
  }

  async function handleUpdateWhatsApp(e: FormEvent) {
    e.preventDefault();
    if (!ledger) return;
    setKhataError(null);
    setEditMsg(null);
    try {
      const updatedCustomer = await window.billingApi.updateCustomer({
        id: ledger.customer.id,
        whatsapp_number: editWaNumber,
        whatsapp_opt_in: editWaOptIn
      });
      setLedger({ ...ledger, customer: updatedCustomer });
      setEditMsg('WhatsApp settings updated.');
      await onCustomerUpdated();
    } catch (err) {
      setKhataError(err instanceof Error ? err.message : 'Invalid WhatsApp number');
    }
  }

  async function handleRecordKhata(e: FormEvent) {
    e.preventDefault();
    if (!ledger) return;
    setKhataError(null);
    try {
      const amountPaise = parseRupeesToPaise(amountInput);
      const updated = await window.billingApi.recordKhataEntry({
        customer_id: ledger.customer.id,
        entry_type: entryType,
        amount_paise: amountPaise,
        payment_mode: paymentMode,
        description
      });
      setLedger(updated);
      setAmountInput('');
      setDescription('');
      await onCustomerUpdated();
    } catch (err) {
      setKhataError(err instanceof Error ? err.message : 'Failed to record entry');
    }
  }

  async function handleExportKhata(customerId?: number) {
    setExportMsg(null);
    const res = await window.billingApi.exportExcelWorkbook({
      kind: 'CUSTOMER_KHATA',
      customerId: customerId ?? null,
      startDate: khataStartDate,
      endDate: khataEndDate
    });
    if (res.ok && res.filePath) {
      setExportMsg({ text: `Exported Khata Excel to ${res.filePath}` });
    } else if (!res.canceled && res.error) {
      setExportMsg({ text: res.error, isError: true });
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-stone-900">Customers &amp; Khata (ग्राहक खाता)</h1>
          <p className="text-sm text-stone-500">
            Manage WhatsApp (+91) numbers, opt-in consent, and customer khata balances.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleExportKhata()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
          >
            <FileSpreadsheet className="h-4 w-4" />
            Export All Khata (Excel)
          </button>
          <div className="relative w-64">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-stone-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search customer..."
              className="w-full rounded-lg border border-stone-300 bg-white py-2 pr-3 pl-9 text-sm"
            />
          </div>
        </div>
      </div>

      {exportMsg && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs ${
            exportMsg.isError
              ? 'border-rose-200 bg-rose-50 text-rose-900'
              : 'border-emerald-200 bg-emerald-50 text-emerald-900'
          }`}
        >
          {exportMsg.text}
        </div>
      )}

      <form
        onSubmit={handleCreateCustomer}
        className="grid gap-4 rounded-xl border border-stone-200 bg-white p-5 shadow-xs sm:grid-cols-5"
      >
        <div>
          <label className="block text-xs font-medium text-stone-600">Customer Name *</label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. राजेश शर्मा"
            className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
            required
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-stone-600">Phone</label>
          <input
            type="text"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="9876543210"
            className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-stone-600">WhatsApp (+91)</label>
          <input
            type="text"
            value={whatsappNumber}
            onChange={(e) => setWhatsappNumber(e.target.value)}
            placeholder="+91 9876543210"
            className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm font-mono"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-stone-600">Address</label>
          <input
            type="text"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="City / Market"
            className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
          />
        </div>
        <div className="flex flex-col justify-between gap-2">
          <label className="flex items-center gap-2 text-xs text-stone-700">
            <input
              type="checkbox"
              checked={whatsappOptIn}
              onChange={(e) => setWhatsappOptIn(e.target.checked)}
            />
            WhatsApp Opt-in
          </label>
          <button
            type="submit"
            disabled={saving}
            className="w-full rounded-lg bg-amber-500 px-4 py-2 text-sm font-semibold text-stone-950 hover:bg-amber-400 disabled:opacity-50"
          >
            {saving ? 'Adding...' : 'Add Customer'}
          </button>
        </div>
        {error && <p className="text-xs text-rose-600 sm:col-span-5">{error}</p>}
      </form>

      <div className="grid gap-6 lg:grid-cols-5">
        <div className="overflow-hidden rounded-xl border border-stone-200 bg-white shadow-xs lg:col-span-3">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-stone-200 bg-stone-50 text-xs uppercase text-stone-500">
              <tr>
                <th className="px-4 py-3">Name</th>
                <th className="px-4 py-3">WhatsApp</th>
                <th className="px-4 py-3 text-right">Khata Balance</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-stone-400">
                    No customers found.
                  </td>
                </tr>
              ) : (
                filtered.map((customer) => (
                  <tr
                    key={customer.id}
                    className={
                      ledger?.customer.id === customer.id ? 'bg-amber-50/70' : 'hover:bg-stone-50'
                    }
                  >
                    <td className="px-4 py-3">
                      <p className="font-medium text-stone-900">{customer.name}</p>
                      <p className="text-xs text-stone-500">{customer.phone || '—'}</p>
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {customer.whatsapp_number ? (
                        <div>
                          <span className="font-mono text-stone-800">{customer.whatsapp_number}</span>
                          <span
                            className={`ml-1.5 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                              customer.whatsapp_opt_in
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-stone-100 text-stone-500'
                            }`}
                          >
                            {customer.whatsapp_opt_in ? 'Opted-in' : 'No consent'}
                          </span>
                        </div>
                      ) : (
                        <span className="text-stone-400">Not set</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs font-semibold">
                      {customer.balance_paise > 0 ? (
                        <span className="text-rose-700">
                          Due {formatPaiseAsInr(customer.balance_paise)}
                        </span>
                      ) : customer.balance_paise < 0 ? (
                        <span className="text-emerald-700">
                          Adv {formatPaiseAsInr(Math.abs(customer.balance_paise))}
                        </span>
                      ) : (
                        <span className="text-stone-400">Settled</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => void openLedger(customer.id)}
                        className="inline-flex items-center gap-1 rounded-md border border-stone-300 px-2.5 py-1 text-xs font-medium text-stone-700 hover:bg-stone-100"
                      >
                        <BookOpen className="h-3.5 w-3.5" />
                        Khata
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="rounded-xl border border-stone-200 bg-white p-5 shadow-xs lg:col-span-2">
          {!ledger ? (
            <div className="py-12 text-center text-sm text-stone-400">
              Select a customer&apos;s <strong>Khata</strong> button to edit WhatsApp settings &amp;
              record payments.
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-start justify-between border-b border-stone-200 pb-3">
                <div>
                  <h2 className="text-base font-bold text-stone-900">{ledger.customer.name}</h2>
                  <p className="text-xs text-stone-500">{ledger.customer.phone || 'No phone'}</p>
                </div>
                <div className="text-right">
                  <span className="text-[11px] uppercase text-stone-500">Balance</span>
                  <p
                    className={`font-mono text-sm font-bold ${
                      ledger.balance_paise > 0
                        ? 'text-rose-700'
                        : ledger.balance_paise < 0
                          ? 'text-emerald-700'
                          : 'text-stone-700'
                    }`}
                  >
                    {ledger.balance_paise > 0
                      ? `Due ${formatPaiseAsInr(ledger.balance_paise)}`
                      : ledger.balance_paise < 0
                        ? `Adv ${formatPaiseAsInr(Math.abs(ledger.balance_paise))}`
                        : '₹0.00'}
                  </p>
                </div>
              </div>

              {/* Date-wise Individual Khata Excel Export */}
              <div className="flex flex-wrap items-end gap-2 rounded-lg border border-stone-200 bg-stone-50 p-2.5 text-xs">
                <div>
                  <label className="block text-[10px] font-medium text-stone-500">From</label>
                  <input
                    type="date"
                    value={khataStartDate}
                    onChange={(e) => setKhataStartDate(e.target.value)}
                    className="rounded border border-stone-300 bg-white px-2 py-1 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-medium text-stone-500">To</label>
                  <input
                    type="date"
                    value={khataEndDate}
                    onChange={(e) => setKhataEndDate(e.target.value)}
                    className="rounded border border-stone-300 bg-white px-2 py-1 text-xs"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void handleExportKhata(ledger.customer.id)}
                  className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  Export Khata Excel
                </button>
              </div>

              {/* Edit WhatsApp Number & Consent */}
              <form
                onSubmit={handleUpdateWhatsApp}
                className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50/50 p-3 text-xs"
              >
                <div className="flex items-center gap-1.5 font-semibold text-emerald-900">
                  <MessageCircle className="h-3.5 w-3.5" />
                  WhatsApp Settings
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={editWaNumber}
                    onChange={(e) => setEditWaNumber(e.target.value)}
                    placeholder="+91 9876543210"
                    className="min-w-0 flex-1 rounded border border-stone-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                  />
                  <button
                    type="submit"
                    className="rounded bg-emerald-700 px-3 py-1.5 font-semibold text-white hover:bg-emerald-600"
                  >
                    Update
                  </button>
                </div>
                <label className="flex items-center gap-2 text-stone-700">
                  <input
                    type="checkbox"
                    checked={editWaOptIn}
                    onChange={(e) => setEditWaOptIn(e.target.checked)}
                  />
                  Customer opted in for WhatsApp bills &amp; thank-you messages
                </label>
                {editMsg && <p className="text-emerald-800">{editMsg}</p>}
              </form>

              <form onSubmit={handleRecordKhata} className="space-y-3 rounded-lg bg-stone-50 p-3">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setEntryType('CREDIT')}
                    className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
                      entryType === 'CREDIT'
                        ? 'bg-emerald-600 text-white'
                        : 'border border-stone-300 bg-white text-stone-700'
                    }`}
                  >
                    Payment Received
                  </button>
                  <button
                    type="button"
                    onClick={() => setEntryType('DEBIT')}
                    className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
                      entryType === 'DEBIT'
                        ? 'bg-rose-600 text-white'
                        : 'border border-stone-300 bg-white text-stone-700'
                    }`}
                  >
                    Credit Given
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={amountInput}
                    onChange={(e) => setAmountInput(e.target.value)}
                    placeholder="Amount ₹"
                    className="rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-sm font-mono"
                    required
                  />
                  <select
                    value={paymentMode}
                    onChange={(e) => setPaymentMode(e.target.value)}
                    className="rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-sm"
                  >
                    <option value="CASH">CASH</option>
                    <option value="UPI">UPI</option>
                    <option value="CARD">CARD</option>
                    <option value="BANK_TRANSFER">BANK</option>
                  </select>
                </div>

                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Description / Note"
                  className="w-full rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-sm"
                />

                {khataError && <p className="text-xs text-rose-600">{khataError}</p>}

                <button
                  type="submit"
                  className="w-full rounded-lg bg-stone-900 py-2 text-xs font-semibold text-white hover:bg-stone-800"
                >
                  Save Ledger Entry
                </button>
              </form>

              <div className="max-h-60 space-y-2 overflow-y-auto">
                {ledger.entries.length === 0 ? (
                  <p className="text-xs text-stone-400">No ledger entries yet.</p>
                ) : (
                  ledger.entries.map((entry) => (
                    <div
                      key={entry.id}
                      className="flex items-center justify-between rounded-lg border border-stone-100 px-3 py-2 text-xs"
                    >
                      <div>
                        <p className="font-medium text-stone-800">{entry.description}</p>
                        <p className="text-[11px] text-stone-500">
                          {entry.created_at} • {entry.payment_mode}
                        </p>
                      </div>
                      <span
                        className={`font-mono font-semibold ${
                          entry.entry_type === 'DEBIT' ? 'text-rose-700' : 'text-emerald-700'
                        }`}
                      >
                        {entry.entry_type === 'DEBIT' ? '+' : '-'}
                        {formatPaiseAsInr(entry.amount_paise)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
