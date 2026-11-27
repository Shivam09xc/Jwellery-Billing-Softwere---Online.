import { describe, expect, it } from 'vitest';
import { computePurchaseItem, computePurchaseTotals } from '../purchase';

describe('purchase calculations', () => {
  it('computes net weight and line total in integer mg and paise', () => {
    const item = computePurchaseItem({
      item_name: '24K Gold Biscuit',
      metal_type: 'GOLD',
      purity: '24K',
      gross_weight_mg: 12_500, // 12.5 g
      stone_weight_mg: 500,  // 0.5 g
      rate_per_10g_paise: 7_500_000, // Rs 75,000 per 10g
      making_charge_paise: 100_000   // Rs 1,000
    });

    expect(item.net_weight_mg).toBe(12_000);
    // 12g * 7500/g = Rs 90,000 (9_000_000 paise) + Rs 1,000 (100_000) = 9_100_000
    expect(item.line_total_paise).toBe(9_100_000);
  });

  it('rejects stone weight greater than gross weight', () => {
    expect(() =>
      computePurchaseItem({
        item_name: 'Ring',
        metal_type: 'GOLD',
        purity: '22K',
        gross_weight_mg: 5_000,
        stone_weight_mg: 6_000,
        rate_per_10g_paise: 7_000_000
      })
    ).toThrow(/exceed gross weight/);
  });

  it('computes multi-item totals and pending balance accurately', () => {
    const item1 = computePurchaseItem({
      item_name: 'Gold Bar',
      metal_type: 'GOLD',
      purity: '24K',
      gross_weight_mg: 10_000,
      stone_weight_mg: 0,
      rate_per_10g_paise: 7_000_000,
      making_charge_paise: 0
    });
    const item2 = computePurchaseItem({
      item_name: 'Silver Anklet',
      metal_type: 'SILVER',
      purity: '925',
      gross_weight_mg: 50_000,
      stone_weight_mg: 0,
      rate_per_10g_paise: 90_000,
      making_charge_paise: 50_000
    });

    const totals = computePurchaseTotals({
      items: [item1, item2],
      gstPaise: 225_000,
      paidPaise: 5_000_000
    });

    expect(totals.totalWeightMg).toBe(60_000);
    expect(totals.taxablePaise).toBe(7_000_000 + 500_000);
    expect(totals.totalPaise).toBe(7_725_000);
    expect(totals.pendingPaise).toBe(2_725_000);
  });
});
