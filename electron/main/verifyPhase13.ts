import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { computeOldJewelleryItem, summarizeExchangeByMetal } from '@shared/exchange';
import { computeKhataStatement } from '@shared/khata';
import type { Bill, BillItem, LedgerEntry, OldJewelleryItem, ShopInfo } from '@shared/types';
import { formatPaiseAsInr } from '@shared/units';
import { renderInvoiceHtml } from './invoiceTemplate';
import { runMigrations } from './migrations';
import { createDirectOldJewelleryVoucher } from './oldJewellery';
import { generateReport } from './reports';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) {
    throw new Error(`Phase 13 verification failed: ${msg}`);
  }
}

export async function runPhase13Verification(): Promise<{
  ok: true;
  scenariosPassed: number;
  details: string[];
}> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bsj-phase13-verify-'));
  const dbPath = path.join(tmpDir, 'phase13.db');
  const details: string[] = [];

  let db: Database.Database | null = null;
  try {
    db = new Database(dbPath);
    db.pragma('foreign_keys = ON');
    const schemaVersion = runMigrations(db);
    assert(schemaVersion === 12, `Expected schemaVersion 12, got ${schemaVersion}`);

    const custInfo = db
      .prepare(`INSERT INTO customers (name, phone) VALUES ('Sita Devi', '9876501234')`)
      .run();
    const customerId = Number(custInfo.lastInsertRowid);

    // 1. Gold & Silver exchange calculations (percentage + fixed + manual rate + 24K ref)
    const goldEx = computeOldJewelleryItem({
      metal_type: 'GOLD',
      description: 'Old 22K Bangle',
      purity: '22K',
      gross_weight_mg: 15_000,
      stone_weight_mg: 1_000,
      other_deduction_weight_mg: 500,
      rate_per_gram_paise: 650_000,
      rate_mode: 'PURITY_ADJUSTED',
      deduction_type: 'PERCENT',
      deduction_value: 200 // 2%
    });
    const silverEx = computeOldJewelleryItem({
      metal_type: 'SILVER',
      description: 'Old Payal',
      purity: '925',
      gross_weight_mg: 50_000,
      stone_weight_mg: 2_000,
      other_deduction_weight_mg: 0,
      rate_per_gram_paise: 8_000,
      rate_mode: 'PURITY_ADJUSTED',
      deduction_type: 'FLAT',
      deduction_value: 34_000
    });
    assert(goldEx.net_weight_mg === 13_500, 'Gold net weight mismatch');
    assert(silverEx.net_weight_mg === 48_000, 'Silver net weight mismatch');
    assert(silverEx.credit_paise === 350_000, 'Silver fixed deduction mismatch');
    const byMetal = summarizeExchangeByMetal([goldEx, silverEx]);
    assert(byMetal.length === 2, 'Expected separate GOLD and SILVER summaries');
    details.push('1. Gold + Silver exchange math, weights, and metal summaries verified.');

    // 2. Direct old jewellery purchase without a sales bill
    const directVoucher = createDirectOldJewelleryVoucher(
      {
        customer_id: customerId,
        customer_name: 'Sita Devi',
        customer_phone: '9876501234',
        voucher_date: '2026-11-26',
        metal_type: 'GOLD',
        description: 'Direct Sold Chain',
        purity: '22K',
        gross_weight_mg: 10_000,
        stone_weight_mg: 0,
        other_deduction_weight_mg: 0,
        rate_per_gram_paise: 650_000,
        deduction_type: 'PERCENT',
        deduction_value: 0,
        payment_mode: 'CASH',
        paid_paise: 6_000_000
      },
      db
    );
    const billsAfterDirect = (db.prepare('SELECT COUNT(*) AS c FROM bills').get() as { c: number }).c;
    assert(billsAfterDirect === 0, 'Direct old jewellery purchase must not create a sales bill');
    assert(directVoucher.pending_paise === 500_000, 'Direct voucher pending amount mismatch');
    details.push('2. Direct old jewellery purchase voucher saved without creating a sales bill.');

    // 3. Linked exchange with a new sales bill + invoice HTML + Khata + duplicate guard
    const shop = db.prepare('SELECT * FROM shop WHERE id = 1').get() as ShopInfo;
    const totalExchange = goldEx.credit_paise + silverEx.credit_paise;
    const newBillTotal = 10_300_000; // Rs 1,03,000
    const advanceCredit = 100_000;   // Rs 1,000
    const finalPayable = newBillTotal - totalExchange - advanceCredit;
    const paidCash = 500_000;
    const balanceDue = finalPayable - paidCash;

    const billInfo = db
      .prepare(
        `INSERT INTO bills (
          bill_number, bill_type, customer_id, customer_name, customer_phone,
          subtotal_paise, cgst_paise, sgst_paise, total_paise,
          exchange_credit_paise, advance_credit_paise, net_payable_paise,
          paid_paise, balance_paise, payment_mode, client_request_id
        ) VALUES ('INV-EX-001', 'SALE', ?, 'Sita Devi', '9876501234', 10000000, 150000, 150000, ?, ?, ?, ?, ?, ?, 'CASH', 'req-ex-1')`
      )
      .run(customerId, newBillTotal, totalExchange, advanceCredit, finalPayable, paidCash, balanceDue);
    const billId = Number(billInfo.lastInsertRowid);

    for (const ex of [goldEx, silverEx]) {
      db.prepare(
        `INSERT INTO old_jewellery_items (
          bill_id, metal_type, description, purity,
          gross_weight_mg, stone_weight_mg, other_deduction_weight_mg, net_weight_mg,
          rate_per_gram_paise, rate_mode, purity_bps, effective_rate_per_gram_paise, gross_value_paise,
          deduction_type, deduction_value, deduction_paise, credit_paise, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '')`
      ).run(
        billId,
        ex.metal_type,
        ex.description,
        ex.purity,
        ex.gross_weight_mg,
        ex.stone_weight_mg,
        ex.other_deduction_weight_mg,
        ex.net_weight_mg,
        ex.rate_per_gram_paise,
        ex.rate_mode,
        ex.purity_bps,
        ex.effective_rate_per_gram_paise,
        ex.gross_value_paise,
        ex.deduction_type,
        ex.deduction_value,
        ex.deduction_paise,
        ex.credit_paise
      );
      db.prepare(
        `INSERT INTO old_jewellery_vouchers (
          voucher_no, voucher_type, bill_id, customer_id, customer_name, customer_phone,
          voucher_date, metal_type, description, purity,
          gross_weight_mg, stone_weight_mg, other_deduction_weight_mg, net_weight_mg,
          rate_per_gram_paise, rate_mode, purity_bps, effective_rate_per_gram_paise, gross_value_paise,
          deduction_type, deduction_value, deduction_paise, final_value_paise,
          payment_mode, paid_paise, pending_paise
        ) VALUES (?, 'EXCHANGE', ?, ?, 'Sita Devi', '9876501234', '2026-11-26', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'EXCHANGE_BILL', ?, 0)`
      ).run(
        `OJE-TEST-${ex.metal_type}`,
        billId,
        customerId,
        ex.metal_type,
        ex.description,
        ex.purity,
        ex.gross_weight_mg,
        ex.stone_weight_mg,
        ex.other_deduction_weight_mg,
        ex.net_weight_mg,
        ex.rate_per_gram_paise,
        ex.rate_mode,
        ex.purity_bps,
        ex.effective_rate_per_gram_paise,
        ex.gross_value_paise,
        ex.deduction_type,
        ex.deduction_value,
        ex.deduction_paise,
        ex.credit_paise,
        ex.credit_paise
      );
    }

    // Duplicate client_request_id check
    let dupBlocked = false;
    try {
      db.prepare(
        `INSERT INTO bills (bill_number, bill_type, customer_name, subtotal_paise, total_paise, client_request_id)
         VALUES ('INV-EX-DUP', 'SALE', 'Sita Devi', 100, 100, 'req-ex-1')`
      ).run();
    } catch {
      dupBlocked = true;
    }
    assert(dupBlocked, 'Duplicate client_request_id must be rejected');

    // Ledger entries
    db.prepare(`INSERT INTO ledger_entries (bill_id, customer_id, entry_type, amount_paise, payment_mode, description) VALUES (?, ?, 'DEBIT', ?, 'CASH', 'Sale')`).run(billId, customerId, newBillTotal);
    db.prepare(`INSERT INTO ledger_entries (bill_id, customer_id, entry_type, amount_paise, payment_mode, description) VALUES (?, ?, 'CREDIT', ?, 'EXCHANGE', 'Exchange')`).run(billId, customerId, totalExchange);
    db.prepare(`INSERT INTO ledger_entries (bill_id, customer_id, entry_type, amount_paise, payment_mode, description) VALUES (?, ?, 'CREDIT', ?, 'ADVANCE', 'Advance')`).run(billId, customerId, advanceCredit);
    db.prepare(`INSERT INTO ledger_entries (bill_id, customer_id, entry_type, amount_paise, payment_mode, description) VALUES (?, ?, 'CREDIT', ?, 'CASH', 'Paid')`).run(billId, customerId, paidCash);

    const ledgerEntries = db
      .prepare('SELECT * FROM ledger_entries WHERE customer_id = ? ORDER BY id ASC')
      .all(customerId) as LedgerEntry[];
    const khata = computeKhataStatement({ priorEntries: [], periodEntriesAsc: ledgerEntries });
    assert(khata.closingBalancePaise === balanceDue, 'Khata closing balance must equal bill balance due');

    // Invoice HTML check
    const savedBill = db.prepare('SELECT * FROM bills WHERE id = ?').get(billId) as Bill;
    const savedEx = db.prepare('SELECT * FROM old_jewellery_items WHERE bill_id = ?').all(billId) as OldJewelleryItem[];
    const html = renderInvoiceHtml(savedBill, [] as BillItem[], shop, 'A4', savedEx);
    assert(html.includes('Old Jewellery Exchange'), 'Invoice HTML missing Old Jewellery Exchange section');
    assert(html.includes('Final Amount Payable'), 'Invoice HTML missing Final Amount Payable');
    details.push('3. Linked exchange bill, Khata balance, duplicate guard, and invoice HTML verified.');

    // 4. Phase 13.6 Reports verification
    const oldGoldRep = generateReport(
      { reportType: 'OLD_GOLD_PURCHASE', startDate: '2026-11-26', endDate: '2026-11-26' },
      db
    );
    assert(oldGoldRep.transactionCount === 2, `Expected 2 gold vouchers, got ${oldGoldRep.transactionCount}`);

    const oldSilverRep = generateReport(
      { reportType: 'OLD_SILVER_PURCHASE', startDate: '2026-11-26', endDate: '2026-11-26' },
      db
    );
    assert(oldSilverRep.transactionCount === 1, 'Expected 1 silver voucher');

    const exRegRep = generateReport(
      { reportType: 'EXCHANGE_REGISTER', startDate: '2026-11-26', endDate: '2026-11-26' },
      db
    );
    assert(
      exRegRep.transactionCount === 2 &&
        exRegRep.totalsRow?.final_credit === formatPaiseAsInr(totalExchange),
      'Exchange Register totals mismatch'
    );

    const metalRep = generateReport(
      { reportType: 'METAL_WISE_EXCHANGE', startDate: '2026-11-26', endDate: '2026-11-26' },
      db
    );
    assert(metalRep.rows.length === 2, 'Metal-wise Exchange Report should have GOLD & SILVER rows');
    details.push('4. Phase 13.6 Old Gold, Old Silver, Exchange Register, and Metal-wise reports verified.');

    return { ok: true, scenariosPassed: details.length, details };
  } finally {
    if (db) {
      db.close();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
