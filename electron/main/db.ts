import Database from 'better-sqlite3';
import { getKolkataDateString } from '@shared/businessDate';
import { calculateBill, ratePer10gToPerGramPaise } from '@shared/calc';
import {
  computeOldJewelleryItem,
  computeTotalExchangeCreditPaise,
  summarizeExchangeByMetal
} from '@shared/exchange';
import type { QuoteStatus } from '@shared/quotation';
import {
  normalizeIndianWhatsApp,
  type WhatsAppMessageStatus,
  type WhatsAppMessageType,
  type WhatsAppMode
} from '@shared/whatsapp';
import type {
  AppPathsInfo,
  Bill,
  BillDetailsResult,
  BillItem,
  ChartGranularity,
  CreateQuotationInput,
  CreateSaleBillInput,
  CreateSaleBillResult,
  Customer,
  CustomerLedgerResult,
  CustomerWithBalance,
  DashboardSummary,
  DbHealthStatus,
  LedgerEntry,
  LicenseInfo,
  MetalRate,
  OldJewelleryItem,
  Quotation,
  QuotationDetailsResult,
  QuotationItem,
  RecordKhataInput,
  SalesChartPoint,
  SalesReportResult,
  ShopInfo,
  WhatsAppMessageRecord
} from '@shared/types';
import { assertSafeInteger } from '@shared/units';
import { runMigrations } from './migrations';
import { recordLinkedExchangeVouchers } from './oldJewellery';
import { getAppPaths } from './paths';

let dbInstance: Database.Database | null = null;
let cachedPaths: AppPathsInfo | null = null;
let currentSchemaVersion = 0;

export function initDatabase(): Database.Database {
  if (dbInstance) {
    return dbInstance;
  }

  cachedPaths = getAppPaths();
  const db = new Database(cachedPaths.dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  currentSchemaVersion = runMigrations(db);
  dbInstance = db;
  return db;
}

export function closeDatabase(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}

export function getDbInstance(): Database.Database {
  return getDb();
}

function getDb(): Database.Database {
  if (!dbInstance) {
    return initDatabase();
  }
  return dbInstance;
}

export function getDbHealth(): DbHealthStatus {
  const db = getDb();
  const paths = cachedPaths ?? getAppPaths();
  const tables = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC"
    )
    .all() as Array<{ name: string }>;

  return {
    ok: true,
    schemaVersion: currentSchemaVersion,
    tables: tables.map((t) => t.name),
    paths
  };
}

export function getShop(): ShopInfo {
  const db = getDb();
  return db.prepare('SELECT * FROM shop WHERE id = 1').get() as ShopInfo;
}

export function updateShop(input: Partial<Omit<ShopInfo, 'id' | 'updated_at'>>): ShopInfo {
  const db = getDb();
  const current = getShop();
  const nextBillNumber =
    input.next_bill_number !== undefined
      ? assertSafeInteger(input.next_bill_number, 'next_bill_number')
      : current.next_bill_number;

  db.prepare(
    `UPDATE shop
     SET name = ?,
         address = ?,
         phone = ?,
         gstin = ?,
         state_code = ?,
         invoice_prefix = ?,
         next_bill_number = ?,
         city = ?,
         license_server_url = ?,
         whatsapp_mode = ?,
         whatsapp_server_url = ?,
         whatsapp_template_en = ?,
         whatsapp_template_hi = ?,
         updated_at = datetime('now')
     WHERE id = 1`
  ).run(
    input.name ?? current.name,
    input.address ?? current.address,
    input.phone ?? current.phone,
    input.gstin ?? current.gstin,
    input.state_code ?? current.state_code,
    input.invoice_prefix ?? current.invoice_prefix,
    nextBillNumber,
    input.city ?? current.city,
    input.license_server_url ?? current.license_server_url,
    input.whatsapp_mode ?? current.whatsapp_mode,
    input.whatsapp_server_url ?? current.whatsapp_server_url,
    input.whatsapp_template_en ?? current.whatsapp_template_en,
    input.whatsapp_template_hi ?? current.whatsapp_template_hi
  );

  return getShop();
}

export function listRates(): MetalRate[] {
  const db = getDb();
  return db
    .prepare('SELECT * FROM rates ORDER BY effective_date DESC, metal_type ASC, purity ASC')
    .all() as MetalRate[];
}

export function getRateHistory(days = 30): MetalRate[] {
  const db = getDb();
  const safeDays = Math.min(Math.max(assertSafeInteger(days, 'days'), 1), 365);
  return db
    .prepare(
      `SELECT * FROM rates
       WHERE effective_date >= date('now', 'localtime', ?)
       ORDER BY effective_date ASC, metal_type ASC, purity ASC`
    )
    .all(`-${safeDays} days`) as MetalRate[];
}

export function upsertRate(input: {
  metal_type: string;
  purity: string;
  rate_per_gram_paise: number;
  effective_date: string;
}): MetalRate {
  const db = getDb();
  const ratePaise = assertSafeInteger(input.rate_per_gram_paise, 'rate_per_gram_paise');
  if (ratePaise < 0) {
    throw new Error('rate_per_gram_paise cannot be negative.');
  }

  db.prepare(
    `INSERT INTO rates (metal_type, purity, rate_per_gram_paise, effective_date)
     VALUES (?, ?, ?, ?)
     ON CONFLICT (metal_type, purity, effective_date)
     DO UPDATE SET rate_per_gram_paise = excluded.rate_per_gram_paise`
  ).run(input.metal_type.trim(), input.purity.trim(), ratePaise, input.effective_date.trim());

  return db
    .prepare(
      'SELECT * FROM rates WHERE metal_type = ? AND purity = ? AND effective_date = ?'
    )
    .get(input.metal_type.trim(), input.purity.trim(), input.effective_date.trim()) as MetalRate;
}

export function listCustomers(search?: string): Customer[] {
  const db = getDb();
  const term = search?.trim();
  if (!term) {
    return db.prepare('SELECT * FROM customers ORDER BY id DESC LIMIT 200').all() as Customer[];
  }
  const like = `%${term}%`;
  return db
    .prepare(
      'SELECT * FROM customers WHERE name LIKE ? OR phone LIKE ? ORDER BY name ASC LIMIT 200'
    )
    .all(like, like) as Customer[];
}

export function createCustomer(input: {
  name: string;
  phone: string;
  whatsapp_number?: string;
  whatsapp_opt_in?: boolean;
  address?: string;
  gstin?: string;
  notes?: string;
}): Customer {
  const db = getDb();
  const name = input.name.trim();
  if (!name) {
    throw new Error('Customer name is required.');
  }
  const waRaw = (input.whatsapp_number ?? '').trim();
  const waNormalized = waRaw ? normalizeIndianWhatsApp(waRaw) : '';
  const info = db
    .prepare(
      `INSERT INTO customers (name, phone, whatsapp_number, whatsapp_opt_in, address, gstin, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      name,
      (input.phone ?? '').trim(),
      waNormalized,
      input.whatsapp_opt_in ? 1 : 0,
      (input.address ?? '').trim(),
      (input.gstin ?? '').trim(),
      (input.notes ?? '').trim()
    );

  return db.prepare('SELECT * FROM customers WHERE id = ?').get(info.lastInsertRowid) as Customer;
}

export function updateCustomer(input: {
  id: number;
  name?: string;
  phone?: string;
  whatsapp_number?: string;
  whatsapp_opt_in?: boolean;
  address?: string;
  gstin?: string;
  notes?: string;
}): Customer {
  const db = getDb();
  const id = assertSafeInteger(input.id, 'customer.id');
  const current = db.prepare('SELECT * FROM customers WHERE id = ?').get(id) as Customer | undefined;
  if (!current) {
    throw new Error(`Customer #${id} not found.`);
  }
  const waRaw = input.whatsapp_number !== undefined ? input.whatsapp_number.trim() : current.whatsapp_number;
  const waNormalized = waRaw ? normalizeIndianWhatsApp(waRaw) : '';

  db.prepare(
    `UPDATE customers
     SET name = ?,
         phone = ?,
         whatsapp_number = ?,
         whatsapp_opt_in = ?,
         address = ?,
         gstin = ?,
         notes = ?,
         updated_at = datetime('now')
     WHERE id = ?`
  ).run(
    input.name !== undefined ? input.name.trim() : current.name,
    input.phone !== undefined ? input.phone.trim() : current.phone,
    waNormalized,
    input.whatsapp_opt_in !== undefined ? (input.whatsapp_opt_in ? 1 : 0) : current.whatsapp_opt_in,
    input.address !== undefined ? input.address.trim() : current.address,
    input.gstin !== undefined ? input.gstin.trim() : current.gstin,
    input.notes !== undefined ? input.notes.trim() : current.notes,
    id
  );

  return db.prepare('SELECT * FROM customers WHERE id = ?').get(id) as Customer;
}

export function listRecentBills(limit = 50): Bill[] {
  const db = getDb();
  const safeLimit = Math.min(Math.max(assertSafeInteger(limit, 'limit'), 1), 200);
  return db
    .prepare('SELECT * FROM bills ORDER BY id DESC LIMIT ?')
    .all(safeLimit) as Bill[];
}

export function getLicense(): LicenseInfo {
  const db = getDb();
  return db.prepare('SELECT * FROM license WHERE id = 1').get() as LicenseInfo;
}

export function createSaleBill(input: CreateSaleBillInput): CreateSaleBillResult {
  const db = getDb();
  const customerName = input.customer_name.trim();
  if (!customerName) {
    throw new Error('Customer name is required.');
  }
  if (!input.items || input.items.length === 0) {
    throw new Error('At least one item is required to save a bill.');
  }

  const paidPaise = assertSafeInteger(input.paid_paise, 'paid_paise');
  if (paidPaise < 0) {
    throw new Error('Paid amount cannot be negative.');
  }

  const calcResult = calculateBill({
    items: input.items.map((item) => {
      const name = item.item_name.trim();
      if (!name) {
        throw new Error('Every item row must have an item name.');
      }
      return {
        itemName: name,
        grossWeightMg: item.gross_weight_mg,
        stoneWeightMg: item.stone_weight_mg,
        ratePer10gPaise: item.rate_per_10g_paise,
        makingChargeType: item.making_charge_type,
        makingChargeValue: item.making_charge_value,
        stoneChargePaise: item.stone_charge_paise ?? 0
      };
    }),
    discountPaise: input.discount_paise ?? 0,
    gstBps: input.gst_bps ?? 300,
    gstMode: input.gst_mode ?? 'INTRA_STATE'
  });

  const computedExchangeItems = (input.old_jewellery_items ?? []).map(computeOldJewelleryItem);
  const exchangeCreditPaise = computeTotalExchangeCreditPaise(computedExchangeItems);
  const advanceCreditPaise = assertSafeInteger(
    input.advance_credit_paise ?? 0,
    'advance_credit_paise'
  );
  if (advanceCreditPaise < 0) {
    throw new Error('Advance / other credit cannot be negative.');
  }
  const netPayablePaise = calcResult.grandTotalPaise - exchangeCreditPaise - advanceCreditPaise;
  const balancePaise = netPayablePaise - paidPaise;
  const paymentMode = (input.payment_mode || 'CASH').trim().toUpperCase();
  const clientRequestId = input.client_request_id?.trim() || null;

  const exchangeSnapshotJson =
    computedExchangeItems.length > 0 || advanceCreditPaise > 0
      ? JSON.stringify({
          items: computedExchangeItems,
          byMetal: summarizeExchangeByMetal(computedExchangeItems),
          totalExchangeCreditPaise: exchangeCreditPaise,
          advanceCreditPaise,
          netPayablePaise
        })
      : '';

  const runTx = db.transaction((): CreateSaleBillResult => {
    if (clientRequestId) {
      const dup = db
        .prepare('SELECT id, bill_number FROM bills WHERE client_request_id = ? LIMIT 1')
        .get(clientRequestId) as { id: number; bill_number: string } | undefined;
      if (dup) {
        throw new Error(
          `Duplicate bill submission blocked (already saved as ${dup.bill_number}).`
        );
      }
    }
    const sourceQuoteId =
      input.source_quotation_id !== undefined && input.source_quotation_id !== null
        ? assertSafeInteger(input.source_quotation_id, 'source_quotation_id')
        : null;

    if (sourceQuoteId !== null) {
      const quoteRow = db
        .prepare('SELECT id, status, converted_bill_id FROM quotations WHERE id = ?')
        .get(sourceQuoteId) as
        | { id: number; status: string; converted_bill_id: number | null }
        | undefined;
      if (!quoteRow) {
        throw new Error(`Source quotation #${sourceQuoteId} not found.`);
      }
      if (quoteRow.status === 'CONVERTED' || quoteRow.converted_bill_id !== null) {
        throw new Error(
          `Quotation #${sourceQuoteId} has already been converted to bill #${quoteRow.converted_bill_id}. Duplicate conversion is not allowed.`
        );
      }
      if (quoteRow.status === 'REJECTED') {
        throw new Error('Rejected quotations cannot be converted into a sales bill.');
      }
    }

    const shop = db.prepare('SELECT * FROM shop WHERE id = 1').get() as ShopInfo;
    const seq = shop.next_bill_number;
    const prefix = (shop.invoice_prefix || 'INV').trim();
    const billNumber = `${prefix}-${String(seq).padStart(4, '0')}`;

    const billInfo = db
      .prepare(
        `INSERT INTO bills (
          bill_number, bill_type, reference_bill_id, customer_id,
          customer_name, customer_phone, subtotal_paise, discount_paise,
          cgst_paise, sgst_paise, igst_paise, total_paise,
          exchange_credit_paise, advance_credit_paise, net_payable_paise, exchange_snapshot_json,
          paid_paise, balance_paise, payment_mode, notes, source_quotation_id, client_request_id
        ) VALUES (?, 'SALE', NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        billNumber,
        input.customer_id ?? null,
        customerName,
        (input.customer_phone ?? '').trim(),
        calcResult.subtotalPaise,
        calcResult.discountPaise,
        calcResult.cgstPaise,
        calcResult.sgstPaise,
        calcResult.igstPaise,
        calcResult.grandTotalPaise,
        exchangeCreditPaise,
        advanceCreditPaise,
        netPayablePaise,
        exchangeSnapshotJson,
        paidPaise,
        balancePaise,
        paymentMode,
        (input.notes ?? '').trim(),
        sourceQuoteId,
        clientRequestId
      );

    const billId = Number(billInfo.lastInsertRowid);
    const insertItem = db.prepare(
      `INSERT INTO bill_items (
        bill_id, item_name, metal_type, purity, hsn_code, huid,
        gross_weight_mg, stone_weight_mg, net_weight_mg,
        rate_per_gram_paise, making_charge_paise, stone_charge_paise, line_total_paise
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (let i = 0; i < input.items.length; i++) {
      const raw = input.items[i];
      const computed = calcResult.items[i];
      insertItem.run(
        billId,
        computed.itemName,
        raw.metal_type.trim(),
        raw.purity.trim(),
        (raw.hsn_code ?? '7113').trim() || '7113',
        (raw.huid ?? '').trim(),
        computed.grossWeightMg,
        computed.stoneWeightMg,
        computed.netWeightMg,
        ratePer10gToPerGramPaise(raw.rate_per_10g_paise),
        computed.makingChargePaise,
        computed.stoneChargePaise,
        computed.lineSubtotalPaise
      );
    }

    if (computedExchangeItems.length > 0) {
      const insertExchange = db.prepare(
        `INSERT INTO old_jewellery_items (
          bill_id, metal_type, description, purity,
          gross_weight_mg, stone_weight_mg, other_deduction_weight_mg, net_weight_mg,
          rate_per_gram_paise, rate_mode, purity_bps, effective_rate_per_gram_paise, gross_value_paise,
          deduction_type, deduction_value, deduction_paise,
          credit_paise, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const ex of computedExchangeItems) {
        insertExchange.run(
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
          ex.credit_paise,
          ex.notes
        );
      }

      recordLinkedExchangeVouchers(db, {
        billId,
        billNumber,
        customerId: input.customer_id ?? null,
        customerName,
        customerPhone: (input.customer_phone ?? '').trim(),
        items: computedExchangeItems
      });
    }

    db.prepare(
      `INSERT INTO ledger_entries (bill_id, customer_id, entry_type, amount_paise, payment_mode, description)
       VALUES (?, ?, 'DEBIT', ?, ?, ?)`
    ).run(
      billId,
      input.customer_id ?? null,
      calcResult.grandTotalPaise,
      paymentMode,
      `Sale Bill ${billNumber}`
    );

    if (exchangeCreditPaise > 0) {
      db.prepare(
        `INSERT INTO ledger_entries (bill_id, customer_id, entry_type, amount_paise, payment_mode, description)
         VALUES (?, ?, 'CREDIT', ?, 'EXCHANGE', ?)`
      ).run(
        billId,
        input.customer_id ?? null,
        exchangeCreditPaise,
        `Old Jewellery Exchange Credit (${billNumber})`
      );
    }

    if (advanceCreditPaise > 0) {
      db.prepare(
        `INSERT INTO ledger_entries (bill_id, customer_id, entry_type, amount_paise, payment_mode, description)
         VALUES (?, ?, 'CREDIT', ?, 'ADVANCE', ?)`
      ).run(
        billId,
        input.customer_id ?? null,
        advanceCreditPaise,
        `Advance / Credit Adjusted (${billNumber})`
      );
    }

    if (paidPaise > 0) {
      db.prepare(
        `INSERT INTO ledger_entries (bill_id, customer_id, entry_type, amount_paise, payment_mode, description)
         VALUES (?, ?, 'CREDIT', ?, ?, ?)`
      ).run(
        billId,
        input.customer_id ?? null,
        paidPaise,
        paymentMode,
        `Payment for ${billNumber}`
      );
    }

    db.prepare(
      `UPDATE shop SET next_bill_number = next_bill_number + 1, updated_at = datetime('now') WHERE id = 1`
    ).run();

    if (sourceQuoteId !== null) {
      db.prepare(
        `UPDATE quotations
         SET status = 'CONVERTED',
             converted_bill_id = ?,
             converted_at = datetime('now')
         WHERE id = ? AND status != 'CONVERTED'`
      ).run(billId, sourceQuoteId);
    }

    const savedBill = db.prepare('SELECT * FROM bills WHERE id = ?').get(billId) as Bill;
    const savedItems = db
      .prepare('SELECT * FROM bill_items WHERE bill_id = ? ORDER BY id ASC')
      .all(billId) as BillItem[];
    const savedOldItems = db
      .prepare('SELECT * FROM old_jewellery_items WHERE bill_id = ? ORDER BY id ASC')
      .all(billId) as OldJewelleryItem[];
    const updatedShop = db.prepare('SELECT * FROM shop WHERE id = 1').get() as ShopInfo;

    return { bill: savedBill, items: savedItems, oldJewelleryItems: savedOldItems, shop: updatedShop };
  });

  return runTx();
}

export function getBillDetails(billId: number): BillDetailsResult {
  const db = getDb();
  const id = assertSafeInteger(billId, 'billId');
  const bill = db.prepare('SELECT * FROM bills WHERE id = ?').get(id) as Bill | undefined;
  if (!bill) {
    throw new Error(`Bill #${id} not found.`);
  }
  const items = db
    .prepare('SELECT * FROM bill_items WHERE bill_id = ? ORDER BY id ASC')
    .all(id) as BillItem[];
  const oldJewelleryItems = db
    .prepare('SELECT * FROM old_jewellery_items WHERE bill_id = ? ORDER BY id ASC')
    .all(id) as OldJewelleryItem[];
  return { bill, items, oldJewelleryItems };
}

export function searchBills(query?: string, limit = 50): Bill[] {
  const db = getDb();
  const safeLimit = Math.min(Math.max(assertSafeInteger(limit, 'limit'), 1), 200);
  const term = query?.trim();
  if (!term) {
    return db.prepare('SELECT * FROM bills ORDER BY id DESC LIMIT ?').all(safeLimit) as Bill[];
  }
  const like = `%${term}%`;
  return db
    .prepare(
      `SELECT * FROM bills
       WHERE bill_number LIKE ? OR customer_name LIKE ? OR customer_phone LIKE ?
       ORDER BY id DESC LIMIT ?`
    )
    .all(like, like, like, safeLimit) as Bill[];
}

export function listCustomersWithBalance(search?: string): CustomerWithBalance[] {
  const db = getDb();
  const term = search?.trim();
  const baseSql = `
    SELECT c.*,
      COALESCE((
        SELECT SUM(
          CASE
            WHEN l.entry_type = 'DEBIT' THEN l.amount_paise
            WHEN l.entry_type IN ('CREDIT', 'CANCEL', 'RETURN') THEN -l.amount_paise
            ELSE 0
          END
        )
        FROM ledger_entries l
        WHERE l.customer_id = c.id
      ), 0) AS balance_paise
    FROM customers c
  `;
  if (!term) {
    return db
      .prepare(`${baseSql} ORDER BY c.id DESC LIMIT 200`)
      .all() as CustomerWithBalance[];
  }
  const like = `%${term}%`;
  return db
    .prepare(`${baseSql} WHERE c.name LIKE ? OR c.phone LIKE ? ORDER BY c.name ASC LIMIT 200`)
    .all(like, like) as CustomerWithBalance[];
}

export function getCustomerLedger(customerId: number): CustomerLedgerResult {
  const db = getDb();
  const id = assertSafeInteger(customerId, 'customerId');
  const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(id) as
    | Customer
    | undefined;
  if (!customer) {
    throw new Error(`Customer #${id} not found.`);
  }

  const entries = db
    .prepare('SELECT * FROM ledger_entries WHERE customer_id = ? ORDER BY id DESC')
    .all(id) as LedgerEntry[];

  const row = db
    .prepare(
      `SELECT COALESCE(SUM(
        CASE
          WHEN entry_type = 'DEBIT' THEN amount_paise
          WHEN entry_type IN ('CREDIT', 'CANCEL', 'RETURN') THEN -amount_paise
          ELSE 0
        END
      ), 0) AS balance_paise
      FROM ledger_entries WHERE customer_id = ?`
    )
    .get(id) as { balance_paise: number };

  return {
    customer,
    balance_paise: row.balance_paise,
    entries
  };
}

export function recordKhataEntry(input: RecordKhataInput): CustomerLedgerResult {
  const db = getDb();
  const customerId = assertSafeInteger(input.customer_id, 'customer_id');
  const amountPaise = assertSafeInteger(input.amount_paise, 'amount_paise');
  if (amountPaise <= 0) {
    throw new Error('Amount must be greater than zero.');
  }
  if (input.entry_type !== 'DEBIT' && input.entry_type !== 'CREDIT') {
    throw new Error('Khata entry_type must be DEBIT or CREDIT.');
  }

  const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(customerId) as
    | Customer
    | undefined;
  if (!customer) {
    throw new Error(`Customer #${customerId} not found.`);
  }

  db.prepare(
    `INSERT INTO ledger_entries (bill_id, customer_id, entry_type, amount_paise, payment_mode, description)
     VALUES (NULL, ?, ?, ?, ?, ?)`
  ).run(
    customerId,
    input.entry_type,
    amountPaise,
    (input.payment_mode || 'CASH').trim().toUpperCase(),
    (input.description || '').trim() ||
      (input.entry_type === 'CREDIT' ? 'Payment Received' : 'Credit Given')
  );

  return getCustomerLedger(customerId);
}

export function getDashboardSummary(businessDate?: string): DashboardSummary {
  const db = getDb();
  const targetDate = businessDate?.trim() || getKolkataDateString();
  const istMonth = targetDate.slice(0, 7);
  const istYear = targetDate.slice(0, 4);

  const netExpr = `
    CASE
      WHEN bill_type = 'SALE' THEN total_paise
      WHEN bill_type IN ('CANCEL', 'RETURN') THEN -total_paise
      ELSE 0
    END
  `;

  const todaySalesRow = db
    .prepare(
      `SELECT COALESCE(SUM(${netExpr}), 0) AS total,
              COUNT(CASE WHEN bill_type = 'SALE' THEN 1 END) AS bill_count,
              COALESCE(SUM(CASE WHEN bill_type = 'SALE' AND balance_paise > 0 THEN balance_paise ELSE 0 END), 0) AS outstanding
       FROM bills
       WHERE date(created_at, '+5 hours', '+30 minutes') = ?`
    )
    .get(targetDate) as { total: number; bill_count: number; outstanding: number };

  const todayPurchaseRow = db
    .prepare(
      `SELECT COALESCE(SUM(total_paise), 0) AS total
       FROM purchases
       WHERE status = 'ACTIVE'
         AND purchase_date = ?`
    )
    .get(targetDate) as { total: number };

  const todayQuotesRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM quotations
       WHERE date = ?`
    )
    .get(targetDate) as { cnt: number };

  const todayPaymentsRow = db
    .prepare(
      `SELECT COALESCE(SUM(amount_paise), 0) AS total
       FROM ledger_entries
       WHERE entry_type = 'CREDIT'
         AND date(created_at, '+5 hours', '+30 minutes') = ?`
    )
    .get(targetDate) as { total: number };

  const overallSalesRow = db
    .prepare(
      `SELECT COALESCE(SUM(${netExpr}), 0) AS total,
              COUNT(CASE WHEN bill_type = 'SALE' THEN 1 END) AS bill_count
       FROM bills`
    )
    .get() as { total: number; bill_count: number };

  const overallPurchaseRow = db
    .prepare(`SELECT COALESCE(SUM(total_paise), 0) AS total FROM purchases WHERE status = 'ACTIVE'`)
    .get() as { total: number };

  const overallCustomersRow = db
    .prepare(`SELECT COUNT(*) AS cnt FROM customers`)
    .get() as { cnt: number };

  const monthRow = db
    .prepare(
      `SELECT COALESCE(SUM(${netExpr}), 0) AS total
       FROM bills
       WHERE strftime('%Y-%m', created_at, '+5 hours', '+30 minutes') = ?`
    )
    .get(istMonth) as { total: number };

  const yearRow = db
    .prepare(
      `SELECT COALESCE(SUM(${netExpr}), 0) AS total
       FROM bills
       WHERE strftime('%Y', created_at, '+5 hours', '+30 minutes') = ?`
    )
    .get(istYear) as { total: number };

  const udhaarRow = db
    .prepare(
      `SELECT COALESCE(SUM(bal), 0) AS total
       FROM (
         SELECT SUM(
           CASE
             WHEN entry_type = 'DEBIT' THEN amount_paise
             WHEN entry_type IN ('CREDIT', 'CANCEL', 'RETURN') THEN -amount_paise
             ELSE 0
           END
         ) AS bal
         FROM ledger_entries
         WHERE customer_id IS NOT NULL
         GROUP BY customer_id
         HAVING bal > 0
       )`
    )
    .get() as { total: number };

  return {
    business_date: targetDate,
    today_sales_paise: todaySalesRow.total,
    today_purchase_paise: todayPurchaseRow.total,
    today_bills_count: todaySalesRow.bill_count,
    today_quotations_count: todayQuotesRow.cnt,
    today_payments_received_paise: todayPaymentsRow.total,
    today_outstanding_paise: todaySalesRow.outstanding,
    overall_sales_paise: overallSalesRow.total,
    overall_purchase_paise: overallPurchaseRow.total,
    overall_bills_count: overallSalesRow.bill_count,
    overall_customers_count: overallCustomersRow.cnt,
    month_sales_paise: monthRow.total,
    year_sales_paise: yearRow.total,
    pending_udhaar_paise: udhaarRow.total
  };
}

export function getSalesChartSeries(granularity: ChartGranularity): SalesChartPoint[] {
  const db = getDb();
  const netExpr = `
    CASE
      WHEN bill_type = 'SALE' THEN total_paise
      WHEN bill_type IN ('CANCEL', 'RETURN') THEN -total_paise
      ELSE 0
    END
  `;

  let groupExpr = "date(created_at, '+5 hours', '+30 minutes')";
  let limit = 14;
  if (granularity === 'MONTH') {
    groupExpr = "strftime('%Y-%m', created_at, '+5 hours', '+30 minutes')";
    limit = 12;
  } else if (granularity === 'YEAR') {
    groupExpr = "strftime('%Y', created_at, '+5 hours', '+30 minutes')";
    limit = 5;
  }

  const rows = db
    .prepare(
      `SELECT ${groupExpr} AS label,
              COALESCE(SUM(${netExpr}), 0) AS sales_paise,
              COUNT(*) AS bill_count
       FROM bills
       GROUP BY label
       ORDER BY label DESC
       LIMIT ?`
    )
    .all(limit) as SalesChartPoint[];

  return rows.reverse();
}

export function getSalesReport(startDate: string, endDate: string): SalesReportResult {
  const db = getDb();
  const start = startDate.trim();
  const end = endDate.trim();
  const bills = db
    .prepare(
      `SELECT * FROM bills
       WHERE date(created_at, '+5 hours', '+30 minutes') BETWEEN ? AND ?
       ORDER BY id DESC`
    )
    .all(start, end) as Bill[];

  let totalSales = 0;
  let totalGst = 0;
  let totalDiscount = 0;
  let totalPaid = 0;

  for (const b of bills) {
    const sign = b.bill_type === 'SALE' ? 1 : -1;
    totalSales += sign * b.total_paise;
    totalGst += sign * (b.cgst_paise + b.sgst_paise + b.igst_paise);
    totalDiscount += sign * b.discount_paise;
    totalPaid += sign * b.paid_paise;
  }

  return {
    start_date: start,
    end_date: end,
    bill_count: bills.length,
    total_sales_paise: totalSales,
    total_gst_paise: totalGst,
    total_discount_paise: totalDiscount,
    total_paid_paise: totalPaid,
    bills
  };
}

export function autoExpireQuotations(db: Database.Database): void {
  const today = new Date().toISOString().slice(0, 10);
  db.prepare(
    `UPDATE quotations
     SET status = 'EXPIRED'
     WHERE status IN ('DRAFT', 'SENT', 'ACCEPTED')
       AND valid_till < ?`
  ).run(today);
}

export function listQuotations(filters?: { search?: string; status?: string }): Quotation[] {
  const db = getDb();
  autoExpireQuotations(db);

  const clauses: string[] = [];
  const params: unknown[] = [];

  if (filters?.status && filters.status !== 'ALL') {
    clauses.push('status = ?');
    params.push(filters.status);
  }
  if (filters?.search?.trim()) {
    const like = `%${filters.search.trim()}%`;
    clauses.push('(quote_no LIKE ? OR customer_name LIKE ? OR customer_phone LIKE ?)');
    params.push(like, like, like);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  return db
    .prepare(`SELECT * FROM quotations ${whereSql} ORDER BY id DESC LIMIT 200`)
    .all(...params) as Quotation[];
}

export function getQuotationDetails(quotationId: number): QuotationDetailsResult {
  const db = getDb();
  autoExpireQuotations(db);
  const id = assertSafeInteger(quotationId, 'quotationId');
  const quotation = db.prepare('SELECT * FROM quotations WHERE id = ?').get(id) as
    | Quotation
    | undefined;
  if (!quotation) {
    throw new Error(`Quotation #${id} not found.`);
  }
  const items = db
    .prepare('SELECT * FROM quotation_items WHERE quotation_id = ? ORDER BY id ASC')
    .all(id) as QuotationItem[];
  return { quotation, items };
}

export function createQuotation(input: CreateQuotationInput): QuotationDetailsResult {
  const db = getDb();
  const customerName = input.customer_name.trim();
  if (!customerName) {
    throw new Error('Customer name is required.');
  }
  if (!input.items || input.items.length === 0) {
    throw new Error('At least one item is required for a quotation.');
  }

  const advancePaise = assertSafeInteger(input.advance_paise ?? 0, 'advance_paise');
  if (advancePaise < 0) {
    throw new Error('Advance cannot be negative.');
  }

  const calcResult = calculateBill({
    items: input.items.map((item) => {
      const desc = item.description.trim();
      if (!desc) {
        throw new Error('Every quotation item must have a description.');
      }
      return {
        itemName: desc,
        grossWeightMg: item.est_weight_mg,
        stoneWeightMg: 0,
        ratePer10gPaise: item.rate_per_10g_paise,
        makingChargeType: item.making_charge_type,
        makingChargeValue: item.making_charge_value,
        stoneChargePaise: item.stone_charge_paise ?? 0
      };
    }),
    discountPaise: input.discount_paise ?? 0,
    gstBps: input.gst_bps ?? 300,
    gstMode: input.gst_mode ?? 'INTRA_STATE'
  });

  const rateSnapshot: Record<string, number> = {};
  for (const it of input.items) {
    rateSnapshot[`${it.metal}-${it.purity}`] = it.rate_per_10g_paise;
  }

  const runTx = db.transaction((): QuotationDetailsResult => {
    const shop = db.prepare('SELECT * FROM shop WHERE id = 1').get() as ShopInfo & {
      next_quote_number?: number;
    };
    const seq = shop.next_quote_number ?? 1;
    const year = input.date.slice(0, 4) || String(new Date().getFullYear());
    const quoteNo = `QT-${year}-${String(seq).padStart(4, '0')}`;

    const info = db
      .prepare(
        `INSERT INTO quotations (
          quote_no, customer_id, customer_name, customer_phone, date, valid_till,
          status, rate_snapshot, subtotal_paise, discount_paise,
          cgst_paise, sgst_paise, igst_paise, gst_bps, gst_mode,
          total_paise, advance_paise, terms, notes
        ) VALUES (?, ?, ?, ?, ?, ?, 'DRAFT', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        quoteNo,
        input.customer_id ?? null,
        customerName,
        (input.customer_phone ?? '').trim(),
        input.date.trim(),
        input.valid_till.trim(),
        JSON.stringify(rateSnapshot),
        calcResult.subtotalPaise,
        calcResult.discountPaise,
        calcResult.cgstPaise,
        calcResult.sgstPaise,
        calcResult.igstPaise,
        calcResult.gstBps,
        input.gst_mode ?? 'INTRA_STATE',
        calcResult.grandTotalPaise,
        advancePaise,
        (input.terms ?? '').trim(),
        (input.notes ?? '').trim()
      );

    const quotationId = Number(info.lastInsertRowid);
    const insertItem = db.prepare(
      `INSERT INTO quotation_items (
        quotation_id, metal, purity, description, est_weight_mg,
        rate_per_10g_paise, making_charge_type, making_charge_value,
        making_paise, stone_charge_paise, amount_paise
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (let i = 0; i < input.items.length; i++) {
      const raw = input.items[i];
      const computed = calcResult.items[i];
      insertItem.run(
        quotationId,
        raw.metal.trim(),
        raw.purity.trim(),
        computed.itemName,
        computed.netWeightMg,
        raw.rate_per_10g_paise,
        raw.making_charge_type,
        raw.making_charge_value,
        computed.makingChargePaise,
        computed.stoneChargePaise,
        computed.lineSubtotalPaise
      );
    }

    db.prepare(
      `UPDATE shop SET next_quote_number = COALESCE(next_quote_number, 1) + 1, updated_at = datetime('now') WHERE id = 1`
    ).run();

    return getQuotationDetails(quotationId);
  });

  return runTx();
}

export function updateQuotationStatus(quotationId: number, status: QuoteStatus): Quotation {
  const db = getDb();
  const id = assertSafeInteger(quotationId, 'quotationId');
  db.prepare('UPDATE quotations SET status = ? WHERE id = ?').run(status, id);
  return db.prepare('SELECT * FROM quotations WHERE id = ?').get(id) as Quotation;
}

export function duplicateQuotation(quotationId: number): QuotationDetailsResult {
  const { quotation, items } = getQuotationDetails(quotationId);
  const today = new Date();
  const validTill = new Date(today.getTime() + 3 * 24 * 60 * 60 * 1000);
  return createQuotation({
    customer_id: quotation.customer_id,
    customer_name: quotation.customer_name,
    customer_phone: quotation.customer_phone,
    date: today.toISOString().slice(0, 10),
    valid_till: validTill.toISOString().slice(0, 10),
    items: items.map((it) => ({
      metal: it.metal,
      purity: it.purity,
      description: it.description,
      est_weight_mg: it.est_weight_mg,
      rate_per_10g_paise: it.rate_per_10g_paise,
      making_charge_type: it.making_charge_type,
      making_charge_value: it.making_charge_value,
      stone_charge_paise: it.stone_charge_paise
    })),
    discount_paise: quotation.discount_paise,
    gst_bps: quotation.gst_bps,
    gst_mode: quotation.gst_mode,
    advance_paise: 0,
    terms: quotation.terms,
    notes: quotation.notes
  });
}

export function getCustomerById(customerId: number): Customer | null {
  const db = getDb();
  const id = assertSafeInteger(customerId, 'customerId');
  return (db.prepare('SELECT * FROM customers WHERE id = ?').get(id) as Customer | undefined) ?? null;
}

export function createWhatsAppMessageLog(input: {
  bill_id: number | null;
  customer_id: number | null;
  customer_name: string;
  whatsapp_number: string;
  bill_number: string;
  message_type: WhatsAppMessageType;
  mode: WhatsAppMode;
  idempotency_key: string;
  status: WhatsAppMessageStatus;
  error_details?: string;
  pdf_path?: string;
}): WhatsAppMessageRecord {
  const db = getDb();
  const info = db
    .prepare(
      `INSERT INTO whatsapp_messages (
        bill_id, customer_id, customer_name, whatsapp_number, bill_number,
        message_type, mode, idempotency_key, status, error_details, pdf_path
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.bill_id,
      input.customer_id,
      input.customer_name,
      input.whatsapp_number,
      input.bill_number,
      input.message_type,
      input.mode,
      input.idempotency_key,
      input.status,
      input.error_details ?? '',
      input.pdf_path ?? ''
    );
  return db
    .prepare('SELECT * FROM whatsapp_messages WHERE id = ?')
    .get(info.lastInsertRowid) as WhatsAppMessageRecord;
}

export function updateWhatsAppMessageLog(
  id: number,
  patch: {
    status: WhatsAppMessageStatus;
    provider_message_id?: string | null;
    error_details?: string;
  }
): WhatsAppMessageRecord {
  const db = getDb();
  db.prepare(
    `UPDATE whatsapp_messages
     SET status = ?,
         provider_message_id = COALESCE(?, provider_message_id),
         error_details = ?,
         updated_at = datetime('now')
     WHERE id = ?`
  ).run(
    patch.status,
    patch.provider_message_id ?? null,
    patch.error_details ?? '',
    assertSafeInteger(id, 'whatsapp_message.id')
  );
  return db.prepare('SELECT * FROM whatsapp_messages WHERE id = ?').get(id) as WhatsAppMessageRecord;
}

export function getWhatsAppMessageById(id: number): WhatsAppMessageRecord {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM whatsapp_messages WHERE id = ?')
    .get(assertSafeInteger(id, 'whatsapp_message.id')) as WhatsAppMessageRecord | undefined;
  if (!row) {
    throw new Error(`WhatsApp message #${id} not found.`);
  }
  return row;
}

export function listWhatsAppMessages(limit = 100): WhatsAppMessageRecord[] {
  const db = getDb();
  const safeLimit = Math.min(Math.max(assertSafeInteger(limit, 'limit'), 1), 300);
  return db
    .prepare('SELECT * FROM whatsapp_messages ORDER BY id DESC LIMIT ?')
    .all(safeLimit) as WhatsAppMessageRecord[];
}

export function applyWebhookStatusUpdates(
  updates: Array<{ provider_message_id: string; status: WhatsAppMessageStatus; error_details?: string }>
): void {
  const db = getDb();
  const stmt = db.prepare(
    `UPDATE whatsapp_messages
     SET status = ?,
         error_details = CASE WHEN ? != '' THEN ? ELSE error_details END,
         updated_at = datetime('now')
     WHERE provider_message_id = ?`
  );
  const runAll = db.transaction(() => {
    for (const u of updates) {
      const err = u.error_details ?? '';
      stmt.run(u.status, err, err, u.provider_message_id);
    }
  });
  runAll();
}
