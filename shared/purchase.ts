import type { PurchaseItemInput } from './types';
import { assertSafeInteger } from './units';

export interface ComputedPurchaseItem {
  item_name: string;
  metal_type: string;
  purity: string;
  gross_weight_mg: number;
  stone_weight_mg: number;
  net_weight_mg: number;
  rate_per_10g_paise: number;
  making_charge_paise: number;
  line_total_paise: number;
}

/**
 * Computes integer milligram and paise totals for a purchase line item.
 * Metal value = round(net_weight_mg * rate_per_10g_paise / 10_000).
 */
export function computePurchaseItem(input: PurchaseItemInput): ComputedPurchaseItem {
  const itemName = input.item_name.trim();
  if (!itemName) {
    throw new Error('Purchase item name is required.');
  }
  const grossMg = assertSafeInteger(input.gross_weight_mg, 'gross_weight_mg');
  const stoneMg = assertSafeInteger(input.stone_weight_mg ?? 0, 'stone_weight_mg');
  if (grossMg < 0 || stoneMg < 0) {
    throw new Error('Weights cannot be negative.');
  }
  if (stoneMg > grossMg) {
    throw new Error(`Stone weight cannot exceed gross weight for "${itemName}".`);
  }
  const netMg = grossMg - stoneMg;
  const rate10g = assertSafeInteger(input.rate_per_10g_paise, 'rate_per_10g_paise');
  const makingPaise = assertSafeInteger(input.making_charge_paise ?? 0, 'making_charge_paise');
  if (rate10g < 0 || makingPaise < 0) {
    throw new Error('Rate and making charges cannot be negative.');
  }

  const metalValuePaise = Math.round((netMg * rate10g) / 10_000);
  const lineTotalPaise = assertSafeInteger(metalValuePaise + makingPaise, 'line_total_paise');

  return {
    item_name: itemName,
    metal_type: (input.metal_type || 'GOLD').trim().toUpperCase() || 'GOLD',
    purity: (input.purity || '24K').trim() || '24K',
    gross_weight_mg: grossMg,
    stone_weight_mg: stoneMg,
    net_weight_mg: netMg,
    rate_per_10g_paise: rate10g,
    making_charge_paise: makingPaise,
    line_total_paise: lineTotalPaise
  };
}

export function computePurchaseTotals(params: {
  items: ComputedPurchaseItem[];
  gstPaise: number;
  paidPaise: number;
}): {
  totalWeightMg: number;
  taxablePaise: number;
  gstPaise: number;
  totalPaise: number;
  paidPaise: number;
  pendingPaise: number;
} {
  const gstPaise = assertSafeInteger(params.gstPaise, 'gst_paise');
  const paidPaise = assertSafeInteger(params.paidPaise, 'paid_paise');
  if (gstPaise < 0 || paidPaise < 0) {
    throw new Error('GST and paid amount cannot be negative.');
  }

  let totalWeightMg = 0;
  let taxablePaise = 0;
  for (const item of params.items) {
    totalWeightMg += item.net_weight_mg;
    taxablePaise += item.line_total_paise;
  }

  const totalPaise = assertSafeInteger(taxablePaise + gstPaise, 'total_paise');
  if (paidPaise > totalPaise) {
    throw new Error('Paid amount cannot exceed total purchase amount.');
  }
  const pendingPaise = totalPaise - paidPaise;

  return {
    totalWeightMg,
    taxablePaise,
    gstPaise,
    totalPaise,
    paidPaise,
    pendingPaise
  };
}
