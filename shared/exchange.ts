import { roundHalfUpDivBigInt } from './calc';
import { assertSafeInteger, formatMgAsGrams, formatPaiseAsInr } from './units';

export type ExchangeDeductionType = 'PERCENT' | 'FLAT';
export type ExchangeRateMode = 'PURITY_ADJUSTED' | 'REFERENCE_24K';

const PURITY_BPS_MAP: Record<string, number> = {
  '24K': 10_000,
  '22K': 9_167, // 22 / 24 ≈ 91.67%
  '20K': 8_333, // 20 / 24 ≈ 83.33%
  '18K': 7_500, // 18 / 24 = 75.00%
  '14K': 5_833, // 14 / 24 ≈ 58.33%
  '999': 9_990,
  '925': 9_250
};

export function getPurityBps(purity: string, overrideBps?: number): number {
  if (overrideBps !== undefined) {
    const safe = assertSafeInteger(overrideBps, 'purity_bps');
    if (safe <= 0 || safe > 10_000) {
      throw new Error('Purity basis points must be between 1 and 10000.');
    }
    return safe;
  }
  const key = purity.trim().toUpperCase();
  return PURITY_BPS_MAP[key] ?? 10_000;
}

export interface OldJewelleryInput {
  metal_type: string;
  description: string;
  purity: string;
  gross_weight_mg: number;
  stone_weight_mg?: number;
  other_deduction_weight_mg?: number;
  rate_per_gram_paise: number;
  rate_mode?: ExchangeRateMode;
  purity_bps?: number;
  deduction_type: ExchangeDeductionType;
  /**
   * - PERCENT: basis points (e.g. 3% = 300, 2.5% = 250)
   * - FLAT: integer paise (e.g. Rs 500 = 50_000)
   */
  deduction_value?: number;
  notes?: string;
}

export interface ComputedOldJewelleryItem {
  metal_type: string;
  description: string;
  purity: string;
  gross_weight_mg: number;
  stone_weight_mg: number;
  other_deduction_weight_mg: number;
  net_weight_mg: number;
  rate_per_gram_paise: number;
  rate_mode: ExchangeRateMode;
  purity_bps: number;
  effective_rate_per_gram_paise: number;
  gross_value_paise: number;
  deduction_type: ExchangeDeductionType;
  deduction_value: number;
  deduction_paise: number;
  credit_paise: number;
  notes: string;
  breakdown_text: string;
}

/**
 * Computes net weight, purity-adjusted rate (only when rate_mode is REFERENCE_24K),
 * gross exchange value, exchange deduction, and final credit in integer milligrams and paise.
 * Rounds only at clearly defined currency boundaries using BigInt half-up division.
 */
export function computeOldJewelleryItem(input: OldJewelleryInput): ComputedOldJewelleryItem {
  const description = input.description.trim();
  if (!description) {
    throw new Error('Old jewellery description is required.');
  }

  const grossMg = assertSafeInteger(input.gross_weight_mg, 'gross_weight_mg');
  const stoneMg = assertSafeInteger(input.stone_weight_mg ?? 0, 'stone_weight_mg');
  const otherMg = assertSafeInteger(
    input.other_deduction_weight_mg ?? 0,
    'other_deduction_weight_mg'
  );

  if (grossMg <= 0) {
    throw new Error(`Gross weight must be greater than zero for "${description}".`);
  }
  if (stoneMg < 0 || otherMg < 0) {
    throw new Error('Deduction weights cannot be negative.');
  }
  if (stoneMg + otherMg > grossMg) {
    throw new Error(
      `Stone + other deduction weight cannot exceed gross weight for "${description}".`
    );
  }

  const netMg = grossMg - stoneMg - otherMg;
  const enteredRatePaise = assertSafeInteger(
    input.rate_per_gram_paise,
    'rate_per_gram_paise'
  );
  if (enteredRatePaise < 0) {
    throw new Error('Exchange rate per gram cannot be negative.');
  }

  const purity = (input.purity || '22K').trim() || '22K';
  const rateMode: ExchangeRateMode = input.rate_mode ?? 'PURITY_ADJUSTED';
  const purityBps =
    rateMode === 'REFERENCE_24K' ? getPurityBps(purity, input.purity_bps) : 10_000;

  const effectiveRatePaise =
    rateMode === 'REFERENCE_24K'
      ? Number(
          roundHalfUpDivBigInt(
            BigInt(enteredRatePaise) * BigInt(purityBps),
            10_000n
          )
        )
      : enteredRatePaise;
  assertSafeInteger(effectiveRatePaise, 'effective_rate_per_gram_paise');

  // Single rounding boundary for Gross Exchange Value:
  // If REFERENCE_24K: roundHalfUp(netMg * enteredRatePaise * purityBps, 1000 * 10000)
  // If PURITY_ADJUSTED: roundHalfUp(netMg * enteredRatePaise, 1000) — never adjusts purity twice
  const grossValuePaise =
    rateMode === 'REFERENCE_24K'
      ? Number(
          roundHalfUpDivBigInt(
            BigInt(netMg) * BigInt(enteredRatePaise) * BigInt(purityBps),
            10_000_000n
          )
        )
      : Number(
          roundHalfUpDivBigInt(BigInt(netMg) * BigInt(enteredRatePaise), 1000n)
        );
  assertSafeInteger(grossValuePaise, 'gross_value_paise');

  const deductionValue = assertSafeInteger(input.deduction_value ?? 0, 'deduction_value');
  if (deductionValue < 0) {
    throw new Error('Exchange deduction cannot be negative.');
  }

  let deductionPaise = 0;
  if (input.deduction_type === 'PERCENT') {
    if (deductionValue > 10_000) {
      throw new Error('Exchange deduction percentage cannot exceed 100%.');
    }
    deductionPaise = Number(
      roundHalfUpDivBigInt(BigInt(grossValuePaise) * BigInt(deductionValue), 10_000n)
    );
  } else {
    deductionPaise = deductionValue;
  }

  if (deductionPaise > grossValuePaise) {
    throw new Error(
      `Exchange deduction cannot exceed gross exchange value for "${description}".`
    );
  }

  const creditPaise = grossValuePaise - deductionPaise;
  const rateDesc =
    rateMode === 'REFERENCE_24K'
      ? `${formatPaiseAsInr(enteredRatePaise)}/g × ${(purityBps / 100).toFixed(2)}% (${purity}) = ${formatPaiseAsInr(effectiveRatePaise)}/g`
      : `${formatPaiseAsInr(enteredRatePaise)}/g (purity-adjusted)`;
  const dedDesc =
    input.deduction_type === 'PERCENT'
      ? `${(deductionValue / 100).toFixed(2)}% (${formatPaiseAsInr(deductionPaise)})`
      : `Fixed ${formatPaiseAsInr(deductionPaise)}`;

  return {
    metal_type: (input.metal_type || 'GOLD').trim().toUpperCase() || 'GOLD',
    description,
    purity,
    gross_weight_mg: grossMg,
    stone_weight_mg: stoneMg,
    other_deduction_weight_mg: otherMg,
    net_weight_mg: netMg,
    rate_per_gram_paise: enteredRatePaise,
    rate_mode: rateMode,
    purity_bps: purityBps,
    effective_rate_per_gram_paise: effectiveRatePaise,
    gross_value_paise: grossValuePaise,
    deduction_type: input.deduction_type,
    deduction_value: deductionValue,
    deduction_paise: deductionPaise,
    credit_paise: creditPaise,
    notes: (input.notes ?? '').trim(),
    breakdown_text: `Net ${formatMgAsGrams(netMg)} @ ${rateDesc} = Gross ${formatPaiseAsInr(grossValuePaise)} − Ded ${dedDesc} = Credit ${formatPaiseAsInr(creditPaise)}`
  };
}

export function computeTotalExchangeCreditPaise(items: ComputedOldJewelleryItem[]): number {
  let total = 0;
  for (const item of items) {
    total += item.credit_paise;
  }
  return assertSafeInteger(total, 'exchange_credit_paise');
}

export interface MetalExchangeSummary {
  metal_type: string;
  count: number;
  total_net_weight_mg: number;
  total_credit_paise: number;
}

export function summarizeExchangeByMetal(
  items: Array<Pick<ComputedOldJewelleryItem, 'metal_type' | 'net_weight_mg' | 'credit_paise'>>
): MetalExchangeSummary[] {
  const map = new Map<string, MetalExchangeSummary>();
  for (const item of items) {
    const key = (item.metal_type || 'OTHER').trim().toUpperCase() || 'OTHER';
    const existing = map.get(key);
    if (existing) {
      existing.count += 1;
      existing.total_net_weight_mg += item.net_weight_mg;
      existing.total_credit_paise += item.credit_paise;
    } else {
      map.set(key, {
        metal_type: key,
        count: 1,
        total_net_weight_mg: item.net_weight_mg,
        total_credit_paise: item.credit_paise
      });
    }
  }
  return Array.from(map.values());
}
