import { describe, expect, it } from 'vitest';
import {
  isQuoteExpired,
  isQuoteExpiringSoon,
  previewQuoteTotals,
  resolveConversionItems
} from '../quotation';
import type { MetalRate } from '../types';

const sampleRates: MetalRate[] = [
  {
    id: 1,
    metal_type: 'GOLD',
    purity: '22K',
    rate_per_gram_paise: 750_000, // ₹75,000 / 10g
    effective_date: '2026-11-25',
    created_at: '2026-11-25T10:00:00Z'
  }
];

describe('quotation expiry, rate-lock & conversion rules', () => {
  it('detects expired and expiring-soon quotes accurately', () => {
    expect(isQuoteExpired('2026-11-24', '2026-11-25')).toBe(true);
    expect(isQuoteExpired('2026-11-25', '2026-11-25')).toBe(false);

    expect(isQuoteExpiringSoon('2026-11-25', 'SENT', '2026-11-25')).toBe(true);
    expect(isQuoteExpiringSoon('2026-11-26', 'DRAFT', '2026-11-25')).toBe(true);
    expect(isQuoteExpiringSoon('2026-11-28', 'DRAFT', '2026-11-25')).toBe(false);
    expect(isQuoteExpiringSoon('2026-11-25', 'CONVERTED', '2026-11-25')).toBe(false);
  });

  it('blocks keeping quoted rate on expired quotes and applies today rate when re-validated', () => {
    const items = [
      {
        metal: 'GOLD',
        purity: '22K',
        description: '22K Necklace',
        est_weight_mg: 10_000,
        rate_per_10g_paise: 7_200_000, // old quoted ₹72,000/10g
        making_charge_type: 'PERCENT' as const,
        making_charge_value: 1200,
        stone_charge_paise: 0
      }
    ];

    expect(() =>
      resolveConversionItems({
        items,
        todayRates: sampleRates,
        choice: 'KEEP_QUOTED',
        validTill: '2026-11-20',
        todayIso: '2026-11-25'
      })
    ).toThrow();

    const revalidated = resolveConversionItems({
      items,
      todayRates: sampleRates,
      choice: 'USE_TODAY',
      validTill: '2026-11-20',
      todayIso: '2026-11-25'
    });
    expect(revalidated[0].rate_per_10g_paise).toBe(7_500_000);
  });

  it('keeps quoted rate when quote is still valid and user chooses KEEP_QUOTED', () => {
    const items = [
      {
        metal: 'GOLD',
        purity: '22K',
        description: '22K Ring',
        est_weight_mg: 5_000,
        rate_per_10g_paise: 7_200_000,
        making_charge_type: 'PERCENT' as const,
        making_charge_value: 1000,
        stone_charge_paise: 0
      }
    ];

    const kept = resolveConversionItems({
      items,
      todayRates: sampleRates,
      choice: 'KEEP_QUOTED',
      validTill: '2026-11-28',
      todayIso: '2026-11-25'
    });
    expect(kept[0].rate_per_10g_paise).toBe(7_200_000);

    const totals = previewQuoteTotals({
      items: kept,
      discountPaise: 0,
      gstBps: 300,
      gstMode: 'INTRA_STATE'
    });
    expect(totals.grandTotalPaise).toBe(4_078_800); // 36,000 + 3,600 = 39,600 * 1.03 = 40,788.00
  });
});
