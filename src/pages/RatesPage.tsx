import { useMemo, useState, type FormEvent } from 'react';
import {
  ratePer10gToPerGramPaise,
  ratePer10gToPerMg,
  ratePerGramToPer10gPaise
} from '@shared/calc';
import type { MetalRate } from '@shared/types';
import { formatPaiseAsInr, parseRupeesToPaise } from '@shared/units';

interface RatesPageProps {
  rates: MetalRate[];
  onRateSaved: () => Promise<void>;
}

const DAILY_PRESETS = [
  { key: 'GOLD-24K', metal_type: 'GOLD', purity: '24K', label: 'Gold 24K (999)' },
  { key: 'GOLD-22K', metal_type: 'GOLD', purity: '22K', label: 'Gold 22K (916)' },
  { key: 'GOLD-20K', metal_type: 'GOLD', purity: '20K', label: 'Gold 20K (833)' },
  { key: 'GOLD-18K', metal_type: 'GOLD', purity: '18K', label: 'Gold 18K (750)' },
  { key: 'SILVER-999', metal_type: 'SILVER', purity: '999', label: 'Silver (999)' }
] as const;

export function RatesPage({ rates, onRateSaved }: RatesPageProps) {
  const today = new Date().toISOString().slice(0, 10);
  const [effectiveDate, setEffectiveDate] = useState(today);
  const [presetInputs, setPresetInputs] = useState<Record<string, string>>({});
  const [metalType, setMetalType] = useState('GOLD');
  const [purity, setPurity] = useState('22K');
  const [rate10gInput, setRate10gInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [savingKey, setSavingKey] = useState<string | null>(null);

  const latestByPreset = useMemo(() => {
    const map = new Map<string, MetalRate>();
    for (const rate of rates) {
      const key = `${rate.metal_type}-${rate.purity}`;
      if (!map.has(key)) {
        map.set(key, rate);
      }
    }
    return map;
  }, [rates]);

  async function savePer10gRate(
    key: string,
    metal: string,
    metalPurity: string,
    per10gRupees: string
  ) {
    setError(null);
    setSavingKey(key);
    try {
      const per10gPaise = parseRupeesToPaise(per10gRupees);
      const perGramPaise = ratePer10gToPerGramPaise(per10gPaise);
      await window.billingApi.upsertRate({
        metal_type: metal,
        purity: metalPurity,
        rate_per_gram_paise: perGramPaise,
        effective_date: effectiveDate
      });
      await onRateSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save rate');
    } finally {
      setSavingKey(null);
    }
  }

  async function handleCustomSubmit(e: FormEvent) {
    e.preventDefault();
    await savePer10gRate('custom', metalType, purity, rate10gInput);
    setRate10gInput('');
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-stone-900">Daily Metal Rates (दैनिक भाव)</h1>
          <p className="text-sm text-stone-500">
            Enter your daily counter rates per 10 grams (₹/10g). Stored in SQLite as integer paise per gram.
          </p>
        </div>
        <div>
          <label className="block text-xs font-medium text-stone-600">Effective Date</label>
          <input
            type="date"
            value={effectiveDate}
            onChange={(e) => setEffectiveDate(e.target.value)}
            className="mt-1 rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm"
          />
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700">
          {error}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {DAILY_PRESETS.map((preset) => {
          const latest = latestByPreset.get(preset.key);
          const latest10gPaise = latest ? ratePerGramToPer10gPaise(latest.rate_per_gram_paise) : null;
          const inputVal = presetInputs[preset.key] ?? '';
          return (
            <div
              key={preset.key}
              className="rounded-xl border border-stone-200 bg-white p-4 shadow-xs"
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-stone-900">{preset.label}</span>
                <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-900">
                  {preset.purity}
                </span>
              </div>
              <p className="mt-1 text-xs text-stone-500">
                Current:{' '}
                {latest10gPaise !== null ? `${formatPaiseAsInr(latest10gPaise)} / 10g` : 'Not set'}
              </p>
              <div className="mt-3 flex gap-2">
                <input
                  type="text"
                  value={inputVal}
                  onChange={(e) =>
                    setPresetInputs((prev) => ({ ...prev, [preset.key]: e.target.value }))
                  }
                  placeholder="₹ / 10g"
                  className="min-w-0 flex-1 rounded-lg border border-stone-300 px-2.5 py-1.5 text-sm"
                />
                <button
                  type="button"
                  disabled={!inputVal.trim() || savingKey === preset.key}
                  onClick={() =>
                    void savePer10gRate(preset.key, preset.metal_type, preset.purity, inputVal)
                  }
                  className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-stone-950 hover:bg-amber-400 disabled:opacity-50"
                >
                  {savingKey === preset.key ? '...' : 'Set'}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <form
        onSubmit={handleCustomSubmit}
        className="grid gap-4 rounded-xl border border-stone-200 bg-white p-5 shadow-xs sm:grid-cols-4"
      >
        <div>
          <label className="block text-xs font-medium text-stone-600">Custom Metal</label>
          <select
            value={metalType}
            onChange={(e) => setMetalType(e.target.value)}
            className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
          >
            <option value="GOLD">GOLD</option>
            <option value="SILVER">SILVER</option>
            <option value="PLATINUM">PLATINUM</option>
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-stone-600">Purity</label>
          <input
            type="text"
            value={purity}
            onChange={(e) => setPurity(e.target.value)}
            placeholder="22K / 916"
            className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
            required
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-stone-600">Rate (₹ / 10 grams)</label>
          <input
            type="text"
            value={rate10gInput}
            onChange={(e) => setRate10gInput(e.target.value)}
            placeholder="74500.00"
            className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
            required
          />
        </div>

        <div className="flex items-end">
          <button
            type="submit"
            disabled={savingKey === 'custom'}
            className="w-full rounded-lg bg-stone-900 px-4 py-2 text-sm font-semibold text-white hover:bg-stone-800 disabled:opacity-50"
          >
            {savingKey === 'custom' ? 'Saving...' : 'Save Custom Rate'}
          </button>
        </div>
      </form>

      <div className="overflow-hidden rounded-xl border border-stone-200 bg-white shadow-xs">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-stone-200 bg-stone-50 text-xs uppercase text-stone-500">
            <tr>
              <th className="px-4 py-3">Date</th>
              <th className="px-4 py-3">Metal</th>
              <th className="px-4 py-3">Purity</th>
              <th className="px-4 py-3 text-right">Rate / 10g</th>
              <th className="px-4 py-3 text-right">Rate / 1g</th>
              <th className="px-4 py-3 text-right">~Rate / mg</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {rates.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-stone-400">
                  No rates configured yet. Set today&apos;s Gold/Silver rates above.
                </td>
              </tr>
            ) : (
              rates.map((rate) => {
                const per10g = ratePerGramToPer10gPaise(rate.rate_per_gram_paise);
                const perMg = ratePer10gToPerMg(per10g);
                return (
                  <tr key={rate.id}>
                    <td className="px-4 py-3 font-mono text-xs">{rate.effective_date}</td>
                    <td className="px-4 py-3 font-medium">{rate.metal_type}</td>
                    <td className="px-4 py-3">{rate.purity}</td>
                    <td className="px-4 py-3 text-right font-semibold">
                      {formatPaiseAsInr(per10g)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {formatPaiseAsInr(rate.rate_per_gram_paise)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs text-stone-500">
                      {formatPaiseAsInr(perMg.roundedPaisePerMg)}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
