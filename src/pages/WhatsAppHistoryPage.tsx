import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, RotateCw } from 'lucide-react';
import type { WhatsAppMessageRecord } from '@shared/types';
import type { WhatsAppMessageStatus } from '@shared/whatsapp';

const STATUS_STYLE: Record<WhatsAppMessageStatus, string> = {
  PENDING: 'bg-stone-100 text-stone-700',
  SENT: 'bg-sky-100 text-sky-800',
  DELIVERED: 'bg-emerald-100 text-emerald-800',
  READ: 'bg-emerald-600 text-white',
  FAILED: 'bg-rose-100 text-rose-800',
  MANUAL_HANDOFF: 'bg-amber-100 text-amber-900'
};

export function WhatsAppHistoryPage() {
  const [messages, setMessages] = useState<WhatsAppMessageRecord[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadMessages = useCallback(async (sync = false) => {
    setSyncing(true);
    try {
      const rows = sync
        ? await window.billingApi.syncWhatsAppStatuses()
        : await window.billingApi.listWhatsAppMessages(100);
      setMessages(rows);
    } finally {
      setSyncing(false);
    }
  }, []);

  useEffect(() => {
    void loadMessages(false);
  }, [loadMessages]);

  async function handleRetry(id: number) {
    setError(null);
    setActionMsg(null);
    try {
      const res = await window.billingApi.retryWhatsAppMessage(id);
      setActionMsg(res.message);
      await loadMessages(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Retry failed');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-stone-900">WhatsApp Message History</h1>
          <p className="text-sm text-stone-500">
            Track shared invoices, webhook delivery/read confirmations, and retry failed sends.
          </p>
        </div>
        <button
          type="button"
          disabled={syncing}
          onClick={() => void loadMessages(true)}
          className="inline-flex items-center gap-2 rounded-lg bg-stone-900 px-4 py-2 text-xs font-semibold text-white hover:bg-stone-800 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
          Sync Webhook Statuses
        </button>
      </div>

      {actionMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
          {actionMsg}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800">
          {error}
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-stone-200 bg-white shadow-xs">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-stone-200 bg-stone-50 text-xs uppercase text-stone-500">
            <tr>
              <th className="px-4 py-3">Date &amp; Time</th>
              <th className="px-4 py-3">Customer</th>
              <th className="px-4 py-3">WhatsApp</th>
              <th className="px-4 py-3">Bill No</th>
              <th className="px-4 py-3">Type</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Error Details</th>
              <th className="px-4 py-3 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {messages.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-stone-400">
                  No WhatsApp messages sent yet.
                </td>
              </tr>
            ) : (
              messages.map((m) => (
                <tr key={m.id}>
                  <td className="px-4 py-3 font-mono text-xs text-stone-500">{m.created_at}</td>
                  <td className="px-4 py-3 font-medium text-stone-900">{m.customer_name}</td>
                  <td className="px-4 py-3 font-mono text-xs">{m.whatsapp_number}</td>
                  <td className="px-4 py-3 font-mono text-xs font-semibold">{m.bill_number}</td>
                  <td className="px-4 py-3 text-xs">{m.message_type}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                        STATUS_STYLE[m.status]
                      }`}
                    >
                      {m.status === 'MANUAL_HANDOFF' ? 'Manual (Web)' : m.status}
                    </span>
                  </td>
                  <td className="max-w-xs truncate px-4 py-3 text-xs text-rose-700" title={m.error_details}>
                    {m.error_details || '—'}
                  </td>
                  <td className="px-4 py-3 text-right">
                    {m.status === 'FAILED' && (
                      <button
                        type="button"
                        onClick={() => void handleRetry(m.id)}
                        className="inline-flex items-center gap-1 rounded border border-rose-300 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-800 hover:bg-rose-100"
                      >
                        <RotateCw className="h-3 w-3" />
                        Retry
                      </button>
                    )}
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
