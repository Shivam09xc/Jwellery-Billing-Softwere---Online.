import { describe, expect, it } from 'vitest';
import {
  calculateBill,
  calculateMakingChargePaise,
  calculateMetalValuePaise,
  calculateNetWeightMg,
  ratePer10gToPerGramPaise,
  ratePer10gToPerMg,
  ratePerGramToPer10gPaise
} from '../calc';
import {
  formatMgAsGrams,
  formatPaiseAsInr,
  parseGramsToMg,
  parseRupeesToPaise
} from '../units';

describe('units (mg <-> g and paise <-> INR)', () => {
  it('converts grams strings to exact integer milligrams and back', () => {
    expect(parseGramsToMg('0')).toBe(0);
    expect(parseGramsToMg('12.345')).toBe(12345);
    expect(parseGramsToMg('10.5')).toBe(10500);
    expect(parseGramsToMg('0.001')).toBe(1);
    expect(formatMgAsGrams(12345)).toBe('12.345 g');
    expect(formatMgAsGrams(10500, false)).toBe('10.500');
  });

  it('rejects >3 decimal places for grams', () => {
    expect(() => parseGramsToMg('1.2345')).toThrow();
  });

  it('converts rupee strings to exact integer paise and formats INR', () => {
    expect(parseRupeesToPaise('75000')).toBe(7_500_000);
    expect(parseRupeesToPaise('1,23,456.78')).toBe(12_345_678);
    expect(parseRupeesToPaise('0.05')).toBe(5);
    expect(formatPaiseAsInr(12_345_678)).toBe('₹1,23,456.78');
    expect(formatPaiseAsInr(5)).toBe('₹0.05');
  });
});

describe('rate conversions (per-10g <-> per-g <-> per-mg)', () => {
  it('converts per-10g rate to per-gram and per-mg accurately', () => {
    const rate10g = parseRupeesToPaise('75000'); // ₹75,000 / 10g = 7,500,000 paise
    expect(ratePer10gToPerGramPaise(rate10g)).toBe(750_000); // ₹7,500.00 / g
    expect(ratePerGramToPer10gPaise(750_000)).toBe(7_500_000);

    const perMg = ratePer10gToPerMg(rate10g);
    expect(perMg.roundedPaisePerMg).toBe(750); // ₹7.50 / mg
    expect(perMg.exactPaisePerMgNumerator).toBe(7_500_000);
    expect(perMg.exactPaisePerMgDenominator).toBe(10000);
  });

  it('computes net weight and metal value in integer paise', () => {
    const netMg = calculateNetWeightMg(12500, 500);
    expect(netMg).toBe(12000);
    expect(calculateMetalValuePaise(netMg, 7_200_000)).toBe(8_640_000); // ₹86,400.00
  });

  it('computes making charges for PERCENT, PER_GRAM, and FLAT', () => {
    const netMg = 10_000; // 10g
    const metalNumOver10k = BigInt(netMg) * 7_000_000n; // ₹70,000
    expect(calculateMakingChargePaise(netMg, metalNumOver10k, 'PERCENT', 1200)).toBe(840_000); // 12% = ₹8,400
    expect(calculateMakingChargePaise(netMg, metalNumOver10k, 'PER_GRAM', 65_000)).toBe(650_000); // ₹650/g = ₹6,500
    expect(calculateMakingChargePaise(netMg, metalNumOver10k, 'FLAT', 150_000)).toBe(150_000); // ₹1,500
  });
});

describe('calculateBill — calculator-verified bills with single final rounding', () => {
  it('Bill 1: 22K Gold Ring (12% making, stone charge, intra-state 3% GST)', () => {
    const result = calculateBill({
      items: [
        {
          itemName: '22K Gold Ring',
          grossWeightMg: parseGramsToMg('12.500'),
          stoneWeightMg: parseGramsToMg('0.500'),
          ratePer10gPaise: parseRupeesToPaise('72000'),
          makingChargeType: 'PERCENT',
          makingChargeValue: 1200, // 12.00%
          stoneChargePaise: parseRupeesToPaise('500')
        }
      ],
      discountPaise: 0,
      gstBps: 300,
      gstMode: 'INTRA_STATE'
    });

    expect(result.items[0].netWeightMg).toBe(12000);
    expect(result.items[0].metalValuePaise).toBe(8_640_000); // ₹86,400.00
    expect(result.items[0].makingChargePaise).toBe(1_036_800); // ₹10,368.00
    expect(result.subtotalPaise).toBe(9_726_800); // ₹97,268.00
    expect(result.cgstPaise).toBe(145_902); // ₹1,459.02
    expect(result.sgstPaise).toBe(145_902); // ₹1,459.02
    expect(result.igstPaise).toBe(0);
    expect(result.grandTotalPaise).toBe(10_018_604); // ₹1,00,186.04
  });

  it('Bill 2: 24K Gold Coin (per-gram making, discount, inter-state 3% IGST)', () => {
    const result = calculateBill({
      items: [
        {
          itemName: '24K Gold Coin',
          grossWeightMg: parseGramsToMg('10.000'),
          stoneWeightMg: 0,
          ratePer10gPaise: parseRupeesToPaise('78500'),
          makingChargeType: 'PER_GRAM',
          makingChargeValue: parseRupeesToPaise('350')
        }
      ],
      discountPaise: parseRupeesToPaise('500'),
      gstBps: 300,
      gstMode: 'INTER_STATE'
    });

    expect(result.subtotalPaise).toBe(8_200_000); // ₹82,000.00
    expect(result.taxableAmountPaise).toBe(8_150_000); // ₹81,500.00
    expect(result.igstPaise).toBe(244_500); // ₹2,445.00
    expect(result.cgstPaise).toBe(0);
    expect(result.sgstPaise).toBe(0);
    expect(result.grandTotalPaise).toBe(8_394_500); // ₹83,945.00
  });

  it('Bill 3: Multi-item 18K Gold Necklace + Silver Anklet with discount', () => {
    const result = calculateBill({
      items: [
        {
          itemName: '18K Gold Necklace',
          grossWeightMg: parseGramsToMg('25.430'),
          stoneWeightMg: parseGramsToMg('2.180'),
          ratePer10gPaise: parseRupeesToPaise('58800'),
          makingChargeType: 'PERCENT',
          makingChargeValue: 1450, // 14.50%
          stoneChargePaise: parseRupeesToPaise('1200')
        },
        {
          itemName: 'Silver Anklet',
          grossWeightMg: parseGramsToMg('45.000'),
          stoneWeightMg: 0,
          ratePer10gPaise: parseRupeesToPaise('960'),
          makingChargeType: 'FLAT',
          makingChargeValue: parseRupeesToPaise('400')
        }
      ],
      discountPaise: parseRupeesToPaise('1452.95'),
      gstBps: 300,
      gstMode: 'INTRA_STATE'
    });

    expect(result.items[0].netWeightMg).toBe(23250);
    expect(result.items[0].metalValuePaise).toBe(13_671_000); // ₹1,36,710.00
    expect(result.items[0].makingChargePaise).toBe(1_982_295); // ₹19,822.95
    expect(result.items[0].lineSubtotalPaise).toBe(15_773_295); // ₹1,57,732.95
    expect(result.items[1].lineSubtotalPaise).toBe(472_000); // ₹4,720.00
    expect(result.subtotalPaise).toBe(16_245_295); // ₹1,62,452.95
    expect(result.taxableAmountPaise).toBe(16_100_000); // ₹1,61,000.00
    expect(result.totalGstPaise).toBe(483_000); // ₹4,830.00
    expect(result.grandTotalPaise).toBe(16_583_000); // ₹1,65,830.00
  });

  it('Bill 4: Single final rounding avoids cumulative per-item rounding drift', () => {
    const item = {
      itemName: '22K Bangle',
      grossWeightMg: parseGramsToMg('3.333'),
      stoneWeightMg: 0,
      ratePer10gPaise: parseRupeesToPaise('75001'),
      makingChargeType: 'PERCENT' as const,
      makingChargeValue: 1100 // 11%
    };

    const result = calculateBill({
      items: [item, item],
      discountPaise: 0,
      gstBps: 300,
      gstMode: 'INTRA_STATE'
    });

    // Exact: 2 * 3333 * 7500100 / 10000 * 1.11 * 1.03 = 5,716,004.562378 paise -> 5,716,005
    expect(result.grandTotalPaise).toBe(5_716_005);
  });
});
