import { calculateBill, ratePerGramToPer10gPaise, type GstMode, type MakingChargeType } from './calc';
import type { MetalRate } from './types';

export type QuoteStatus = 'DRAFT' | 'SENT' | 'ACCEPTED' | 'REJECTED' | 'EXPIRED' | 'CONVERTED';
export type ConvertRateChoice = 'USE_TODAY' | 'KEEP_QUOTED';

export interface QuotationItemForConversion {
  metal: string;
  purity: string;
  description: string;
  est_weight_mg: number;
  rate_per_10g_paise: number;
  making_charge_type: MakingChargeType;
  making_charge_value: number;
  stone_charge_paise: number;
}

export function isQuoteExpired(validTill: string, todayIso: string): boolean {
  return validTill.trim() < todayIso.trim();
}

export function isQuoteExpiringSoon(
  validTill: string,
  status: QuoteStatus,
  todayIso: string
): boolean {
  if (status === 'EXPIRED' || status === 'CONVERTED' || status === 'REJECTED') {
    return false;
  }
  const todayMs = Date.parse(`${todayIso}T00:00:00Z`);
  const validMs = Date.parse(`${validTill}T00:00:00Z`);
  if (Number.isNaN(todayMs) || Number.isNaN(validMs)) return false;
  const diffDays = Math.round((validMs - todayMs) / (24 * 60 * 60 * 1000));
  return diffDays >= 0 && diffDays <= 1;
}

export function resolveConversionItems(params: {
  items: QuotationItemForConversion[];
  todayRates: MetalRate[];
  choice: ConvertRateChoice;
  validTill: string;
  todayIso: string;
}): QuotationItemForConversion[] {
  const expired = isQuoteExpired(params.validTill, params.todayIso);
  if (expired && params.choice === 'KEEP_QUOTED') {
    throw new Error(
      'Expired quotes cannot keep the old quoted rate. Choose "Use Today\'s Rate" to re-validate.'
    );
  }

  if (params.choice === 'KEEP_QUOTED') {
    return params.items;
  }

  return params.items.map((item) => {
    const match = params.todayRates.find(
      (r) => r.metal_type === item.metal && r.purity === item.purity
    );
    const ratePer10g = match
      ? ratePerGramToPer10gPaise(match.rate_per_gram_paise)
      : item.rate_per_10g_paise;
    return {
      ...item,
      rate_per_10g_paise: ratePer10g
    };
  });
}

export function previewQuoteTotals(params: {
  items: QuotationItemForConversion[];
  discountPaise: number;
  gstBps: number;
  gstMode: GstMode;
}) {
  return calculateBill({
    items: params.items.map((it) => ({
      itemName: it.description,
      grossWeightMg: it.est_weight_mg,
      stoneWeightMg: 0,
      ratePer10gPaise: it.rate_per_10g_paise,
      makingChargeType: it.making_charge_type,
      makingChargeValue: it.making_charge_value,
      stoneChargePaise: it.stone_charge_paise
    })),
    discountPaise: params.discountPaise,
    gstBps: params.gstBps,
    gstMode: params.gstMode
  });
}
