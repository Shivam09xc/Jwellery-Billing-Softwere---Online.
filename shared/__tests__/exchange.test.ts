import { describe, expect, it } from 'vitest';
import {
  computeOldJewelleryItem,
  computeTotalExchangeCreditPaise,
  summarizeExchangeByMetal
} from '../exchange';

describe('old jewellery exchange calculations', () => {
  it('computes net weight and percentage deduction accurately without double purity adjustment', () => {
    const item = computeOldJewelleryItem({
      metal_type: 'GOLD',
      description: 'Old 22K Bangles',
      purity: '22K',
      gross_weight_mg: 15_000, // 15.000 g
      stone_weight_mg: 1_200,  // 1.200 g
      other_deduction_weight_mg: 800, // 0.800 g (dirt/solder)
      rate_per_gram_paise: 650_000, // Rs 6,500/g (already purity-adjusted)
      rate_mode: 'PURITY_ADJUSTED',
      deduction_type: 'PERCENT',
      deduction_value: 200 // 2.00%
    });

    expect(item.net_weight_mg).toBe(13_000); // 13.000 g
    expect(item.purity_bps).toBe(10_000);
    expect(item.effective_rate_per_gram_paise).toBe(650_000);
    // 13g * 6500 = Rs 84,500 (8_450_000 paise)
    expect(item.gross_value_paise).toBe(8_450_000);
    // 2% of 8_450_000 = 169_000 (Rs 1,690)
    expect(item.deduction_paise).toBe(169_000);
    expect(item.credit_paise).toBe(8_281_000);
  });

  it('computes transparent purity-adjusted value when 24K reference rate is used', () => {
    const item = computeOldJewelleryItem({
      metal_type: 'GOLD',
      description: 'Old 18K Necklace',
      purity: '18K',
      gross_weight_mg: 10_000, // 10.000 g
      stone_weight_mg: 0,
      other_deduction_weight_mg: 0,
      rate_per_gram_paise: 800_000, // Rs 8,000/g (24K reference rate)
      rate_mode: 'REFERENCE_24K',
      deduction_type: 'PERCENT',
      deduction_value: 0
    });

    // 18K = 75.00% -> 8000 * 0.75 = Rs 6,000/g (600_000 paise)
    expect(item.purity_bps).toBe(7_500);
    expect(item.effective_rate_per_gram_paise).toBe(600_000);
    // 10g * 6000 = Rs 60,000 (6_000_000 paise)
    expect(item.gross_value_paise).toBe(6_000_000);
    expect(item.credit_paise).toBe(6_000_000);
  });

  it('supports fixed amount deduction and sums multiple exchange items', () => {
    const gold = computeOldJewelleryItem({
      metal_type: 'GOLD',
      description: 'Old Chain',
      purity: '20K',
      gross_weight_mg: 10_000,
      stone_weight_mg: 0,
      other_deduction_weight_mg: 500,
      rate_per_gram_paise: 600_000, // Rs 6,000/g -> 9.5g * 6000 = Rs 57,000 (5_700_000)
      deduction_type: 'FLAT',
      deduction_value: 100_000 // Rs 1,000
    });
    const silver = computeOldJewelleryItem({
      metal_type: 'SILVER',
      description: 'Old Payal',
      purity: '925',
      gross_weight_mg: 50_000,
      stone_weight_mg: 2_000,
      other_deduction_weight_mg: 0,
      rate_per_gram_paise: 8_000, // Rs 80/g -> 48g * 80 = Rs 3,840 (384_000)
      deduction_type: 'FLAT',
      deduction_value: 34_000 // Rs 340
    });

    expect(gold.credit_paise).toBe(5_600_000);
    expect(silver.credit_paise).toBe(350_000);
    expect(computeTotalExchangeCreditPaise([gold, silver])).toBe(5_950_000);

    const byMetal = summarizeExchangeByMetal([gold, silver]);
    expect(byMetal).toEqual([
      {
        metal_type: 'GOLD',
        count: 1,
        total_net_weight_mg: 9_500,
        total_credit_paise: 5_600_000
      },
      {
        metal_type: 'SILVER',
        count: 1,
        total_net_weight_mg: 48_000,
        total_credit_paise: 350_000
      }
    ]);
  });

  it('rejects weight deductions exceeding gross weight', () => {
    expect(() =>
      computeOldJewelleryItem({
        metal_type: 'GOLD',
        description: 'Broken Ring',
        purity: '18K',
        gross_weight_mg: 5_000,
        stone_weight_mg: 3_000,
        other_deduction_weight_mg: 2_500,
        rate_per_gram_paise: 500_000,
        deduction_type: 'PERCENT',
        deduction_value: 0
      })
    ).toThrow(/exceed gross weight/);
  });
});
