import type Database from 'better-sqlite3';
import { getKolkataDateString } from '@shared/businessDate';
import { computeOldJewelleryItem, type ComputedOldJewelleryItem } from '@shared/exchange';
import type {
  CreateOldJewelleryVoucherInput,
  OldJewelleryVoucher,
  OldJewelleryVoucherType
} from '@shared/types';
import { assertSafeInteger } from '@shared/units';
import { getDbInstance } from './db';

function nextVoucherNumber(db: Database.Database, prefix: string, dateStr: string): string {
  const countRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM old_jewellery_vouchers')
    .get() as { cnt: number };
  return `${prefix}-${dateStr.replaceAll('-', '')}-${String(countRow.cnt + 1).padStart(4, '0')}`;
}

export function createDirectOldJewelleryVoucher(
  input: CreateOldJewelleryVoucherInput,
  dbOverride?: Database.Database
): OldJewelleryVoucher {
  const db = dbOverride ?? getDbInstance();
  const customerName = input.customer_name.trim();
  if (!customerName) {
    throw new Error('Customer name is required.');
  }

  const voucherDate = (input.voucher_date ?? '').trim() || getKolkataDateString();
  const computed = computeOldJewelleryItem({
    metal_type: input.metal_type,
    description: input.description,
    purity: input.purity,
    gross_weight_mg: input.gross_weight_mg,
    stone_weight_mg: input.stone_weight_mg,
    other_deduction_weight_mg: input.other_deduction_weight_mg,
    rate_per_gram_paise: input.rate_per_gram_paise,
    rate_mode: input.rate_mode,
    deduction_type: input.deduction_type,
    deduction_value: input.deduction_value,
    notes: input.notes
  });

  const paidPaise = assertSafeInteger(input.paid_paise ?? 0, 'paid_paise');
  if (paidPaise < 0) {
    throw new Error('Paid amount cannot be negative.');
  }
  if (paidPaise > computed.credit_paise) {
    throw new Error('Paid amount cannot exceed final purchase value.');
  }
  const pendingPaise = computed.credit_paise - paidPaise;
  const paymentMode = (input.payment_mode ?? 'CASH').trim().toUpperCase() || 'CASH';

  const tx = db.transaction(() => {
    const voucherNo = nextVoucherNumber(db, 'OJP', voucherDate);
    const info = db
      .prepare(
        `INSERT INTO old_jewellery_vouchers (
          voucher_no, voucher_type, bill_id, customer_id, customer_name, customer_phone,
          voucher_date, metal_type, description, purity,
          gross_weight_mg, stone_weight_mg, other_deduction_weight_mg, net_weight_mg,
          rate_per_gram_paise, rate_mode, purity_bps, effective_rate_per_gram_paise, gross_value_paise,
          deduction_type, deduction_value, deduction_paise, final_value_paise,
          payment_mode, paid_paise, pending_paise, notes
        ) VALUES (?, 'DIRECT_PURCHASE', NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        voucherNo,
        input.customer_id ?? null,
        customerName,
        (input.customer_phone ?? '').trim(),
        voucherDate,
        computed.metal_type,
        computed.description,
        computed.purity,
        computed.gross_weight_mg,
        computed.stone_weight_mg,
        computed.other_deduction_weight_mg,
        computed.net_weight_mg,
        computed.rate_per_gram_paise,
        computed.rate_mode,
        computed.purity_bps,
        computed.effective_rate_per_gram_paise,
        computed.gross_value_paise,
        computed.deduction_type,
        computed.deduction_value,
        computed.deduction_paise,
        computed.credit_paise,
        paymentMode,
        paidPaise,
        pendingPaise,
        computed.notes
      );

    return db
      .prepare('SELECT * FROM old_jewellery_vouchers WHERE id = ?')
      .get(Number(info.lastInsertRowid)) as OldJewelleryVoucher;
  });

  return tx();
}

/**
 * Records linked EXCHANGE voucher entries when a sale bill includes old jewellery exchange,
 * without double-counting sales or ledger entries.
 */
export function recordLinkedExchangeVouchers(
  db: Database.Database,
  params: {
    billId: number;
    billNumber: string;
    customerId: number | null;
    customerName: string;
    customerPhone: string;
    items: ComputedOldJewelleryItem[];
  }
): void {
  if (params.items.length === 0) return;
  const voucherDate = getKolkataDateString();

  const insertStmt = db.prepare(
    `INSERT INTO old_jewellery_vouchers (
      voucher_no, voucher_type, bill_id, customer_id, customer_name, customer_phone,
      voucher_date, metal_type, description, purity,
      gross_weight_mg, stone_weight_mg, other_deduction_weight_mg, net_weight_mg,
      rate_per_gram_paise, rate_mode, purity_bps, effective_rate_per_gram_paise, gross_value_paise,
      deduction_type, deduction_value, deduction_paise, final_value_paise,
      payment_mode, paid_paise, pending_paise, notes
    ) VALUES (?, 'EXCHANGE', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'EXCHANGE_BILL', ?, 0, ?)`
  );

  for (const item of params.items) {
    const voucherNo = nextVoucherNumber(db, 'OJE', voucherDate);
    insertStmt.run(
      voucherNo,
      params.billId,
      params.customerId,
      params.customerName,
      params.customerPhone,
      voucherDate,
      item.metal_type,
      item.description,
      item.purity,
      item.gross_weight_mg,
      item.stone_weight_mg,
      item.other_deduction_weight_mg,
      item.net_weight_mg,
      item.rate_per_gram_paise,
      item.rate_mode,
      item.purity_bps,
      item.effective_rate_per_gram_paise,
      item.gross_value_paise,
      item.deduction_type,
      item.deduction_value,
      item.deduction_paise,
      item.credit_paise,
      item.credit_paise,
      item.notes || `Linked to ${params.billNumber}`
    );
  }
}

export function listOldJewelleryVouchers(
  filters?: {
    search?: string;
    voucherType?: OldJewelleryVoucherType | 'ALL';
    startDate?: string;
    endDate?: string;
  },
  dbOverride?: Database.Database
): OldJewelleryVoucher[] {
  const db = dbOverride ?? getDbInstance();
  const clauses: string[] = [];
  const params: unknown[] = [];

  if (filters?.voucherType && filters.voucherType !== 'ALL') {
    clauses.push('voucher_type = ?');
    params.push(filters.voucherType);
  }
  if (filters?.startDate?.trim() && filters?.endDate?.trim()) {
    clauses.push('voucher_date BETWEEN ? AND ?');
    params.push(filters.startDate.trim(), filters.endDate.trim());
  }
  if (filters?.search?.trim()) {
    const like = `%${filters.search.trim()}%`;
    clauses.push('(voucher_no LIKE ? OR customer_name LIKE ? OR customer_phone LIKE ? OR description LIKE ?)');
    params.push(like, like, like, like);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  return db
    .prepare(`SELECT * FROM old_jewellery_vouchers ${whereSql} ORDER BY id DESC LIMIT 300`)
    .all(...params) as OldJewelleryVoucher[];
}

export function getOldJewelleryVoucher(
  voucherId: number,
  dbOverride?: Database.Database
): OldJewelleryVoucher {
  const db = dbOverride ?? getDbInstance();
  const row = db
    .prepare('SELECT * FROM old_jewellery_vouchers WHERE id = ?')
    .get(assertSafeInteger(voucherId, 'voucherId')) as OldJewelleryVoucher | undefined;
  if (!row) {
    throw new Error(`Old jewellery voucher #${voucherId} not found.`);
  }
  return row;
}
