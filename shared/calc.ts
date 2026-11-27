import { assertSafeInteger } from './units';

export type MakingChargeType = 'PERCENT' | 'PER_GRAM' | 'FLAT';
export type GstMode = 'INTRA_STATE' | 'INTER_STATE';

export interface BillItemInput {
  itemName: string;
  grossWeightMg: number;
  stoneWeightMg: number;
  /** Rate quoted per 10 grams in integer paise (e.g. ₹75,000.00/10g = 7_500_000). */
  ratePer10gPaise: number;
  makingChargeType: MakingChargeType;
  /**
   * - PERCENT: basis points (12% = 1200, 12.5% = 1250)
   * - PER_GRAM: integer paise per gram (₹650/g = 65_000)
   * - FLAT: integer paise flat amount (₹1500 = 150_000)
   */
  makingChargeValue: number;
  stoneChargePaise?: number;
}

export interface BillCalculationInput {
  items: BillItemInput[];
  /** Flat discount in integer paise (applied before GST). */
  discountPaise?: number;
  /** GST rate in basis points (default 300 = 3.00% for jewellery). */
  gstBps?: number;
  /** INTRA_STATE splits GST equally into CGST + SGST; INTER_STATE puts all into IGST. */
  gstMode?: GstMode;
}

export interface BillItemBreakdown {
  itemName: string;
  grossWeightMg: number;
  stoneWeightMg: number;
  netWeightMg: number;
  ratePer10gPaise: number;
  metalValuePaise: number;
  makingChargePaise: number;
  stoneChargePaise: number;
  lineSubtotalPaise: number;
}

export interface BillCalculationResult {
  items: BillItemBreakdown[];
  subtotalPaise: number;
  discountPaise: number;
  taxableAmountPaise: number;
  gstBps: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalGstPaise: number;
  /** Exact grand total rounded once (half-up) to integer paise. */
  grandTotalPaise: number;
}

/**
 * Half-up integer division for BigInt: rounds x / y to nearest integer,
 * with .5 rounding away from zero.
 */
export function roundHalfUpDivBigInt(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) {
    throw new Error('Denominator must be positive.');
  }
  if (numerator >= 0n) {
    return (numerator + denominator / 2n) / denominator;
  }
  return -((-numerator + denominator / 2n) / denominator);
}

function toSafeNumber(value: bigint, label: string): number {
  const num = Number(value);
  return assertSafeInteger(num, label);
}

/**
 * Converts a per-10g rate (in paise) to per-gram rate (in paise), half-up rounded.
 */
export function ratePer10gToPerGramPaise(ratePer10gPaise: number): number {
  assertSafeInteger(ratePer10gPaise, 'ratePer10gPaise');
  if (ratePer10gPaise < 0) throw new Error('ratePer10gPaise cannot be negative.');
  return toSafeNumber(roundHalfUpDivBigInt(BigInt(ratePer10gPaise), 10n), 'ratePerGramPaise');
}

/**
 * Converts a per-gram rate (in paise) to per-10g rate (in paise).
 */
export function ratePerGramToPer10gPaise(ratePerGramPaise: number): number {
  assertSafeInteger(ratePerGramPaise, 'ratePerGramPaise');
  if (ratePerGramPaise < 0) throw new Error('ratePerGramPaise cannot be negative.');
  return assertSafeInteger(ratePerGramPaise * 10, 'ratePer10gPaise');
}

/**
 * Converts a per-10g rate (in paise) to per-mg rate in micro-paise (1 paise = 10,000 micro-paise)
 * so there is zero precision loss when inspecting or computing per-mg rates.
 * Also returns the rounded whole-paise-per-mg value.
 */
export function ratePer10gToPerMg(ratePer10gPaise: number): {
  exactPaisePerMgNumerator: number;
  exactPaisePerMgDenominator: 10000;
  roundedPaisePerMg: number;
} {
  assertSafeInteger(ratePer10gPaise, 'ratePer10gPaise');
  if (ratePer10gPaise < 0) throw new Error('ratePer10gPaise cannot be negative.');
  return {
    exactPaisePerMgNumerator: ratePer10gPaise,
    exactPaisePerMgDenominator: 10000,
    roundedPaisePerMg: toSafeNumber(
      roundHalfUpDivBigInt(BigInt(ratePer10gPaise), 10_000n),
      'roundedPaisePerMg'
    )
  };
}

/**
 * Computes net weight in integer milligrams: grossWeightMg - stoneWeightMg.
 */
export function calculateNetWeightMg(grossWeightMg: number, stoneWeightMg: number): number {
  assertSafeInteger(grossWeightMg, 'grossWeightMg');
  assertSafeInteger(stoneWeightMg, 'stoneWeightMg');
  if (grossWeightMg < 0 || stoneWeightMg < 0) {
    throw new Error('Weights cannot be negative.');
  }
  if (stoneWeightMg > grossWeightMg) {
    throw new Error('Stone weight cannot exceed gross weight.');
  }
  return grossWeightMg - stoneWeightMg;
}

/**
 * Computes metal value in integer paise (half-up rounded) from netWeightMg and ratePer10gPaise.
 */
export function calculateMetalValuePaise(netWeightMg: number, ratePer10gPaise: number): number {
  assertSafeInteger(netWeightMg, 'netWeightMg');
  assertSafeInteger(ratePer10gPaise, 'ratePer10gPaise');
  if (netWeightMg < 0 || ratePer10gPaise < 0) {
    throw new Error('Weight and rate cannot be negative.');
  }
  const num = BigInt(netWeightMg) * BigInt(ratePer10gPaise);
  return toSafeNumber(roundHalfUpDivBigInt(num, 10_000n), 'metalValuePaise');
}

/**
 * Computes making charge in integer paise (half-up rounded).
 */
export function calculateMakingChargePaise(
  netWeightMg: number,
  metalValueNumeratorOver10k: bigint,
  type: MakingChargeType,
  value: number
): number {
  assertSafeInteger(value, 'makingChargeValue');
  if (value < 0) throw new Error('Making charge cannot be negative.');

  if (type === 'FLAT') {
    return value;
  }
  if (type === 'PER_GRAM') {
    const num = BigInt(netWeightMg) * BigInt(value);
    return toSafeNumber(roundHalfUpDivBigInt(num, 1_000n), 'makingChargePaise');
  }
  // PERCENT: value is basis points (100% = 10_000 bps), metalValue is numerator / 10_000
  const num = metalValueNumeratorOver10k * BigInt(value);
  return toSafeNumber(roundHalfUpDivBigInt(num, 100_000_000n), 'makingChargePaise');
}

/**
 * Full bill calculation using exact BigInt rational arithmetic internally
 * with a SINGLE final rounding at the grand total, avoiding cumulative float/rounding drift.
 *
 * Common denominator for exact item/subtotal math = 100_000_000n (10^8, covers 10_000 mg/10g * 10_000 bps).
 */
export function calculateBill(input: BillCalculationInput): BillCalculationResult {
  const DENOM = 100_000_000n; // 10^8
  const gstBps = input.gstBps ?? 300; // Default 3.00% GST
  const gstMode = input.gstMode ?? 'INTRA_STATE';
  const discountPaise = input.discountPaise ?? 0;

  assertSafeInteger(gstBps, 'gstBps');
  assertSafeInteger(discountPaise, 'discountPaise');
  if (gstBps < 0) throw new Error('gstBps cannot be negative.');
  if (discountPaise < 0) throw new Error('discountPaise cannot be negative.');

  let exactSubtotalNum = 0n;
  const itemBreakdowns: BillItemBreakdown[] = [];

  for (const item of input.items) {
    const netWeightMg = calculateNetWeightMg(item.grossWeightMg, item.stoneWeightMg);
    assertSafeInteger(item.ratePer10gPaise, 'ratePer10gPaise');
    if (item.ratePer10gPaise < 0) throw new Error('ratePer10gPaise cannot be negative.');

    const stoneChargePaise = item.stoneChargePaise ?? 0;
    assertSafeInteger(stoneChargePaise, 'stoneChargePaise');
    if (stoneChargePaise < 0) throw new Error('stoneChargePaise cannot be negative.');

    // Exact metal value = (netWeightMg * ratePer10gPaise) / 10_000
    // Over DENOM (10^8): multiply by 10_000n
    const metalNumOver10k = BigInt(netWeightMg) * BigInt(item.ratePer10gPaise);
    const exactMetalNum = metalNumOver10k * 10_000n;

    // Exact making charge over DENOM (10^8)
    assertSafeInteger(item.makingChargeValue, 'makingChargeValue');
    if (item.makingChargeValue < 0) throw new Error('makingChargeValue cannot be negative.');

    let exactMakingNum: bigint;
    if (item.makingChargeType === 'FLAT') {
      exactMakingNum = BigInt(item.makingChargeValue) * DENOM;
    } else if (item.makingChargeType === 'PER_GRAM') {
      // (netWeightMg * makingPerGramPaise) / 1_000 => over 10^8, multiply by 100_000n
      exactMakingNum = BigInt(netWeightMg) * BigInt(item.makingChargeValue) * 100_000n;
    } else {
      // PERCENT: (metalNumOver10k / 10_000) * (makingBps / 10_000) = (metalNumOver10k * makingBps) / 10^8
      exactMakingNum = metalNumOver10k * BigInt(item.makingChargeValue);
    }

    const exactStoneNum = BigInt(stoneChargePaise) * DENOM;
    const exactLineNum = exactMetalNum + exactMakingNum + exactStoneNum;
    exactSubtotalNum += exactLineNum;

    itemBreakdowns.push({
      itemName: item.itemName,
      grossWeightMg: item.grossWeightMg,
      stoneWeightMg: item.stoneWeightMg,
      netWeightMg,
      ratePer10gPaise: item.ratePer10gPaise,
      metalValuePaise: toSafeNumber(roundHalfUpDivBigInt(exactMetalNum, DENOM), 'metalValuePaise'),
      makingChargePaise: toSafeNumber(
        roundHalfUpDivBigInt(exactMakingNum, DENOM),
        'makingChargePaise'
      ),
      stoneChargePaise,
      lineSubtotalPaise: toSafeNumber(
        roundHalfUpDivBigInt(exactLineNum, DENOM),
        'lineSubtotalPaise'
      )
    });
  }

  const exactDiscountNum = BigInt(discountPaise) * DENOM;
  const exactTaxableNum =
    exactSubtotalNum > exactDiscountNum ? exactSubtotalNum - exactDiscountNum : 0n;

  // GST = exactTaxable * (gstBps / 10_000)
  // Exact total = exactTaxable * (10_000 + gstBps) / 10_000
  const GST_DENOM = DENOM * 10_000n; // 10^12
  const exactTotalGstNum = exactTaxableNum * BigInt(gstBps);
  const exactGrandTotalNum = exactTaxableNum * BigInt(10_000 + gstBps);

  // Single final rounding for grandTotalPaise
  const grandTotalPaise = toSafeNumber(
    roundHalfUpDivBigInt(exactGrandTotalNum, GST_DENOM),
    'grandTotalPaise'
  );
  const subtotalPaise = toSafeNumber(
    roundHalfUpDivBigInt(exactSubtotalNum, DENOM),
    'subtotalPaise'
  );
  const taxableAmountPaise = toSafeNumber(
    roundHalfUpDivBigInt(exactTaxableNum, DENOM),
    'taxableAmountPaise'
  );
  const totalGstPaise = toSafeNumber(
    roundHalfUpDivBigInt(exactTotalGstNum, GST_DENOM),
    'totalGstPaise'
  );

  let cgstPaise = 0;
  let sgstPaise = 0;
  let igstPaise = 0;
  if (gstMode === 'INTRA_STATE') {
    cgstPaise = Math.trunc(totalGstPaise / 2);
    sgstPaise = totalGstPaise - cgstPaise;
  } else {
    igstPaise = totalGstPaise;
  }

  return {
    items: itemBreakdowns,
    subtotalPaise,
    discountPaise,
    taxableAmountPaise,
    gstBps,
    cgstPaise,
    sgstPaise,
    igstPaise,
    totalGstPaise,
    grandTotalPaise
  };
}
