import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { getKolkataDateString } from '@shared/businessDate';
import { computeKhataStatement } from '@shared/khata';
import type { LedgerEntry } from '@shared/types';
import { formatPaiseAsInr } from '@shared/units';
import { verifySqliteBackupFile } from './backup';
import { runMigrations } from './migrations';
import { createPurchase } from './purchases';
import { generateReport } from './reports';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) {
    throw new Error(`Verification assertion failed: ${msg}`);
  }
}

export async function runPhase12Verification(): Promise<{
  ok: true;
  scenariosPassed: number;
  details: string[];
}> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bsj-phase12-verify-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const backupPath = path.join(tmpDir, 'backup.db');
  const details: string[] = [];

  let db: Database.Database | null = null;
  try {
    db = new Database(dbPath);
    db.pragma('foreign_keys = ON');
    const schemaVersion = runMigrations(db);
    assert(schemaVersion >= 8, `Expected schemaVersion >= 8, got ${schemaVersion}`);

    // Seed customer
    const custInfo = db
      .prepare(`INSERT INTO customers (name, phone) VALUES ('Ramesh Verma', '9876543210')`)
      .run();
    const customerId = Number(custInfo.lastInsertRowid);

    // 1. Create 5 quotations -> sales must remain 0
    const quoteIds: number[] = [];
    for (let i = 1; i <= 5; i++) {
      const qInfo = db
        .prepare(
          `INSERT INTO quotations (
            quote_no, customer_id, customer_name, customer_phone, date, valid_till,
            status, subtotal_paise, cgst_paise, sgst_paise, total_paise
          ) VALUES (?, ?, 'Ramesh Verma', '9876543210', '2026-11-25', '2026-12-05', 'SENT', 100000, 1500, 1500, 103000)`
        )
        .run(`QT-TEST-${i}`, customerId);
      quoteIds.push(Number(qInfo.lastInsertRowid));
    }

    const salesBefore = db.prepare(`SELECT COUNT(*) AS c, COALESCE(SUM(total_paise), 0) AS t FROM bills`).get() as {
      c: number;
      t: number;
    };
    assert(salesBefore.c === 0 && salesBefore.t === 0, '5 quotations must not create any sales');
    details.push('1. 5 quotations created; sales remained 0.');

    // 2. Convert 1 quotation into a sale bill -> only 1 sale recorded
    const targetQuoteId = quoteIds[0];
    const convertTx = (qId: number, billNo: string) =>
      db!.transaction(() => {
        const q = db!.prepare('SELECT status, converted_bill_id FROM quotations WHERE id = ?').get(qId) as {
          status: string;
          converted_bill_id: number | null;
        };
        if (q.status === 'CONVERTED' || q.converted_bill_id !== null) {
          throw new Error('Duplicate conversion prevented');
        }
        const bInfo = db!
          .prepare(
            `INSERT INTO bills (
              bill_number, bill_type, customer_id, customer_name, customer_phone,
              subtotal_paise, cgst_paise, sgst_paise, total_paise, paid_paise, balance_paise,
              payment_mode, source_quotation_id, created_at
            ) VALUES (?, 'SALE', ?, 'Ramesh Verma', '9876543210', 100000, 1500, 1500, 103000, 50000, 53000, 'CASH', ?, '2026-11-25 10:00:00')`
          )
          .run(billNo, customerId, qId);
        const billId = Number(bInfo.lastInsertRowid);
        db!.prepare(
          `INSERT INTO ledger_entries (bill_id, customer_id, entry_type, amount_paise, payment_mode, description, created_at)
           VALUES (?, ?, 'DEBIT', 103000, 'CASH', 'Sale Bill', '2026-11-25 10:00:00')`
        ).run(billId, customerId);
        db!.prepare(
          `INSERT INTO ledger_entries (bill_id, customer_id, entry_type, amount_paise, payment_mode, description, created_at)
           VALUES (?, ?, 'CREDIT', 50000, 'CASH', 'Payment', '2026-11-25 10:00:00')`
        ).run(billId, customerId);
        db!.prepare(
          `UPDATE quotations SET status = 'CONVERTED', converted_bill_id = ?, converted_at = datetime('now') WHERE id = ?`
        ).run(billId, qId);
        return billId;
      })();

    convertTx(targetQuoteId, 'INV-TEST-0001');
    const salesAfterConvert = db
      .prepare(`SELECT COUNT(*) AS c, COALESCE(SUM(total_paise), 0) AS t FROM bills`)
      .get() as { c: number; t: number };
    assert(
      salesAfterConvert.c === 1 && salesAfterConvert.t === 103000,
      'Converting 1 quotation must record exactly 1 sale of 103000 paise'
    );
    details.push('2. Converted 1 quotation into 1 sale bill (Rs 1,030.00).');

    // 3. Try converting same quotation again -> duplicate prevented
    let duplicateBlocked = false;
    try {
      convertTx(targetQuoteId, 'INV-TEST-0002');
    } catch {
      duplicateBlocked = true;
    }
    assert(duplicateBlocked, 'Duplicate quotation conversion must be blocked');
    const salesAfterDup = db.prepare(`SELECT COUNT(*) AS c FROM bills`).get() as { c: number };
    assert(salesAfterDup.c === 1, 'Bill count must remain 1 after blocked duplicate conversion');
    details.push('3. Duplicate quotation conversion blocked.');

    // 4. Create purchase bill -> purchase increases, sales unchanged
    const purchaseCreated = createPurchase(
      {
        supplier_name: 'Bullion House',
        invoice_ref: 'SUP-991',
        purchase_date: '2026-11-25',
        items: [
          {
            item_name: '24K Gold Bar',
            metal_type: 'GOLD',
            purity: '24K',
            gross_weight_mg: 10_000,
            stone_weight_mg: 0,
            rate_per_10g_paise: 7_000_000,
            making_charge_paise: 0
          }
        ],
        gst_paise: 210_000,
        paid_paise: 5_000_000,
        payment_mode: 'BANK_TRANSFER'
      },
      db
    );
    assert(purchaseCreated.purchase.total_paise === 7_210_000, 'Purchase total mismatch');
    const salesAfterPurchase = db
      .prepare(`SELECT COALESCE(SUM(total_paise), 0) AS t FROM bills`)
      .get() as { t: number };
    assert(salesAfterPurchase.t === 103000, 'Purchase must not alter sales total');
    details.push('4. Purchase bill recorded (Rs 72,100.00); sales unchanged.');

    // 5. Historical old-date report
    db.prepare(
      `INSERT INTO bills (
        bill_number, bill_type, customer_id, customer_name, subtotal_paise, total_paise, paid_paise, balance_paise, created_at
      ) VALUES ('INV-OLD-001', 'SALE', ?, 'Ramesh Verma', 50000, 50000, 50000, 0, '2025-05-10 08:00:00')`
    ).run(customerId);
    const oldReport = generateReport(
      { reportType: 'DAILY_SALES', startDate: '2025-05-10', endDate: '2025-05-10' },
      db
    );
    assert(
      oldReport.transactionCount === 1 && oldReport.totalsRow?.total === formatPaiseAsInr(50000),
      'Old date report must return exact historical bill'
    );
    details.push('5. Historical date report (2025-05-10) verified.');

    // 6. Midnight rollover IST check
    const beforeMidnight = getKolkataDateString(Date.UTC(2026, 10, 25, 18, 29, 59));
    const afterMidnight = getKolkataDateString(Date.UTC(2026, 10, 25, 18, 30, 0));
    assert(beforeMidnight === '2026-11-25' && afterMidnight === '2026-11-26', 'IST midnight failed');
    const nextDayReport = generateReport(
      { reportType: 'DAILY_SALES', startDate: afterMidnight, endDate: afterMidnight },
      db
    );
    assert(nextDayReport.transactionCount === 0, 'New day after midnight must start at 0');
    details.push('6. Asia/Kolkata midnight rollover (2026-11-25 -> 2026-11-26) verified.');

    // 7. Report & Khata totals match DB
    const entries = db
      .prepare('SELECT * FROM ledger_entries WHERE customer_id = ? ORDER BY id ASC')
      .all(customerId) as LedgerEntry[];
    const khata = computeKhataStatement({ priorEntries: [], periodEntriesAsc: entries });
    assert(khata.closingBalancePaise === 53000, `Expected Khata closing 53000, got ${khata.closingBalancePaise}`);
    const purchaseRep = generateReport(
      { reportType: 'PURCHASE', startDate: '2026-11-25', endDate: '2026-11-25' },
      db
    );
    assert(
      purchaseRep.totalsRow?.total === formatPaiseAsInr(7_210_000),
      'Purchase report total mismatch'
    );
    details.push('7. Report & Khata totals match DB paise sums.');

    // 8. Backup & Restore integrity check
    await db.backup(backupPath);
    const verified = verifySqliteBackupFile(backupPath);
    assert(verified.schemaVersion >= 8, 'Backup schema version mismatch');

    // Mutate live DB after backup, then restore from backup
    db.prepare(`INSERT INTO customers (name, phone) VALUES ('Temp Customer', '1111111111')`).run();
    const countMutated = (db.prepare('SELECT COUNT(*) AS c FROM customers').get() as { c: number }).c;
    assert(countMutated === 2, 'Expected 2 customers after mutation');
    db.close();
    db = null;

    fs.copyFileSync(backupPath, dbPath);
    db = new Database(dbPath, { readonly: true });
    const countRestored = (db.prepare('SELECT COUNT(*) AS c FROM customers').get() as { c: number }).c;
    assert(countRestored === 1, 'Expected 1 customer after restoring backup');
    details.push('8. Backup integrity check & restore verified.');

    return { ok: true, scenariosPassed: details.length, details };
  } finally {
    if (db) {
      db.close();
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
