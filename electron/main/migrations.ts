import type Database from 'better-sqlite3';
import {
  DEFAULT_WHATSAPP_TEMPLATE_EN,
  DEFAULT_WHATSAPP_TEMPLATE_HI
} from '@shared/whatsapp';

export interface Migration {
  version: number;
  name: string;
  up: (db: Database.Database) => void;
}

export const migrations: Migration[] = [
  {
    version: 1,
    name: '001_initial_schema',
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS shop (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          name TEXT NOT NULL DEFAULT 'My Jewellery Store',
          address TEXT NOT NULL DEFAULT '',
          phone TEXT NOT NULL DEFAULT '',
          gstin TEXT NOT NULL DEFAULT '',
          state_code TEXT NOT NULL DEFAULT '',
          invoice_prefix TEXT NOT NULL DEFAULT 'INV',
          next_bill_number INTEGER NOT NULL DEFAULT 1,
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        INSERT OR IGNORE INTO shop (id, name, invoice_prefix, next_bill_number)
        VALUES (1, 'My Jewellery Store', 'INV', 1);

        CREATE TABLE IF NOT EXISTS rates (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          metal_type TEXT NOT NULL,
          purity TEXT NOT NULL,
          rate_per_gram_paise INTEGER NOT NULL CHECK (rate_per_gram_paise >= 0),
          effective_date TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          UNIQUE (metal_type, purity, effective_date)
        );

        CREATE TABLE IF NOT EXISTS customers (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          phone TEXT NOT NULL DEFAULT '',
          address TEXT NOT NULL DEFAULT '',
          gstin TEXT NOT NULL DEFAULT '',
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE INDEX IF NOT EXISTS idx_customers_name ON customers (name);
        CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers (phone);

        CREATE TABLE IF NOT EXISTS bills (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          bill_number TEXT NOT NULL UNIQUE,
          bill_type TEXT NOT NULL CHECK (bill_type IN ('SALE', 'CANCEL', 'RETURN')),
          reference_bill_id INTEGER REFERENCES bills(id),
          customer_id INTEGER REFERENCES customers(id),
          customer_name TEXT NOT NULL,
          customer_phone TEXT NOT NULL DEFAULT '',
          subtotal_paise INTEGER NOT NULL,
          discount_paise INTEGER NOT NULL DEFAULT 0,
          cgst_paise INTEGER NOT NULL DEFAULT 0,
          sgst_paise INTEGER NOT NULL DEFAULT 0,
          igst_paise INTEGER NOT NULL DEFAULT 0,
          total_paise INTEGER NOT NULL,
          payment_mode TEXT NOT NULL DEFAULT 'CASH',
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE INDEX IF NOT EXISTS idx_bills_created_at ON bills (created_at);
        CREATE INDEX IF NOT EXISTS idx_bills_customer_id ON bills (customer_id);

        CREATE TRIGGER IF NOT EXISTS trg_bills_no_update
        BEFORE UPDATE ON bills
        BEGIN
          SELECT RAISE(ABORT, 'Saved bills are immutable and cannot be edited. Use a CANCEL or RETURN entry.');
        END;

        CREATE TRIGGER IF NOT EXISTS trg_bills_no_delete
        BEFORE DELETE ON bills
        BEGIN
          SELECT RAISE(ABORT, 'Saved bills are immutable and cannot be deleted. Use a CANCEL or RETURN entry.');
        END;

        CREATE TABLE IF NOT EXISTS bill_items (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          bill_id INTEGER NOT NULL REFERENCES bills(id),
          item_name TEXT NOT NULL,
          metal_type TEXT NOT NULL,
          purity TEXT NOT NULL,
          hsn_code TEXT NOT NULL DEFAULT '7113',
          huid TEXT NOT NULL DEFAULT '',
          gross_weight_mg INTEGER NOT NULL CHECK (gross_weight_mg >= 0),
          stone_weight_mg INTEGER NOT NULL DEFAULT 0 CHECK (stone_weight_mg >= 0),
          net_weight_mg INTEGER NOT NULL CHECK (net_weight_mg >= 0),
          rate_per_gram_paise INTEGER NOT NULL CHECK (rate_per_gram_paise >= 0),
          making_charge_paise INTEGER NOT NULL DEFAULT 0,
          stone_charge_paise INTEGER NOT NULL DEFAULT 0,
          line_total_paise INTEGER NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE INDEX IF NOT EXISTS idx_bill_items_bill_id ON bill_items (bill_id);

        CREATE TRIGGER IF NOT EXISTS trg_bill_items_no_update
        BEFORE UPDATE ON bill_items
        BEGIN
          SELECT RAISE(ABORT, 'Saved bill items are immutable and cannot be edited.');
        END;

        CREATE TRIGGER IF NOT EXISTS trg_bill_items_no_delete
        BEFORE DELETE ON bill_items
        BEGIN
          SELECT RAISE(ABORT, 'Saved bill items are immutable and cannot be deleted.');
        END;

        CREATE TABLE IF NOT EXISTS ledger_entries (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          bill_id INTEGER REFERENCES bills(id),
          customer_id INTEGER REFERENCES customers(id),
          entry_type TEXT NOT NULL CHECK (entry_type IN ('DEBIT', 'CREDIT', 'CANCEL', 'RETURN')),
          amount_paise INTEGER NOT NULL,
          payment_mode TEXT NOT NULL DEFAULT 'CASH',
          description TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE INDEX IF NOT EXISTS idx_ledger_customer_id ON ledger_entries (customer_id);
        CREATE INDEX IF NOT EXISTS idx_ledger_bill_id ON ledger_entries (bill_id);

        CREATE TRIGGER IF NOT EXISTS trg_ledger_no_update
        BEFORE UPDATE ON ledger_entries
        BEGIN
          SELECT RAISE(ABORT, 'Ledger entries are immutable and cannot be edited.');
        END;

        CREATE TRIGGER IF NOT EXISTS trg_ledger_no_delete
        BEFORE DELETE ON ledger_entries
        BEGIN
          SELECT RAISE(ABORT, 'Ledger entries are immutable and cannot be deleted.');
        END;

        CREATE TABLE IF NOT EXISTS license (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          license_key TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'TRIAL',
          machine_id TEXT NOT NULL DEFAULT '',
          activated_at TEXT,
          expires_at TEXT,
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        INSERT OR IGNORE INTO license (id, status)
        VALUES (1, 'TRIAL');
      `);
    }
  },
  {
    version: 2,
    name: '002_bill_paid_balance',
    up: (db) => {
      db.exec(`
        ALTER TABLE bills ADD COLUMN paid_paise INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE bills ADD COLUMN balance_paise INTEGER NOT NULL DEFAULT 0;
      `);
    }
  },
  {
    version: 3,
    name: '003_shop_city_and_server',
    up: (db) => {
      db.exec(`
        ALTER TABLE shop ADD COLUMN city TEXT NOT NULL DEFAULT '';
        ALTER TABLE shop ADD COLUMN license_server_url TEXT NOT NULL DEFAULT 'http://localhost:4100';
      `);
    }
  },
  {
    version: 4,
    name: '004_quotations',
    up: (db) => {
      db.exec(`
        ALTER TABLE shop ADD COLUMN next_quote_number INTEGER NOT NULL DEFAULT 1;

        CREATE TABLE IF NOT EXISTS quotations (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          quote_no TEXT NOT NULL UNIQUE,
          customer_id INTEGER REFERENCES customers(id),
          customer_name TEXT NOT NULL,
          customer_phone TEXT NOT NULL DEFAULT '',
          date TEXT NOT NULL,
          valid_till TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'CONVERTED')),
          rate_snapshot TEXT NOT NULL DEFAULT '{}',
          subtotal_paise INTEGER NOT NULL,
          discount_paise INTEGER NOT NULL DEFAULT 0,
          cgst_paise INTEGER NOT NULL DEFAULT 0,
          sgst_paise INTEGER NOT NULL DEFAULT 0,
          igst_paise INTEGER NOT NULL DEFAULT 0,
          gst_bps INTEGER NOT NULL DEFAULT 300,
          gst_mode TEXT NOT NULL DEFAULT 'INTRA_STATE',
          total_paise INTEGER NOT NULL,
          advance_paise INTEGER NOT NULL DEFAULT 0,
          terms TEXT NOT NULL DEFAULT '',
          notes TEXT NOT NULL DEFAULT '',
          converted_bill_id INTEGER REFERENCES bills(id),
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE INDEX IF NOT EXISTS idx_quotations_status ON quotations (status);
        CREATE INDEX IF NOT EXISTS idx_quotations_customer_id ON quotations (customer_id);

        CREATE TABLE IF NOT EXISTS quotation_items (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          quotation_id INTEGER NOT NULL REFERENCES quotations(id) ON DELETE CASCADE,
          metal TEXT NOT NULL,
          purity TEXT NOT NULL,
          description TEXT NOT NULL,
          est_weight_mg INTEGER NOT NULL CHECK (est_weight_mg >= 0),
          rate_per_10g_paise INTEGER NOT NULL CHECK (rate_per_10g_paise >= 0),
          making_charge_type TEXT NOT NULL DEFAULT 'PERCENT',
          making_charge_value INTEGER NOT NULL DEFAULT 0,
          making_paise INTEGER NOT NULL DEFAULT 0,
          stone_charge_paise INTEGER NOT NULL DEFAULT 0,
          amount_paise INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_quotation_items_qid ON quotation_items (quotation_id);
      `);
    }
  },
  {
    version: 5,
    name: '005_whatsapp',
    up: (db) => {
      db.exec(`
        ALTER TABLE customers ADD COLUMN whatsapp_number TEXT NOT NULL DEFAULT '';
        ALTER TABLE customers ADD COLUMN whatsapp_opt_in INTEGER NOT NULL DEFAULT 0;

        ALTER TABLE shop ADD COLUMN whatsapp_mode TEXT NOT NULL DEFAULT 'WEB';
        ALTER TABLE shop ADD COLUMN whatsapp_server_url TEXT NOT NULL DEFAULT 'http://localhost:4100';
        ALTER TABLE shop ADD COLUMN whatsapp_template_en TEXT NOT NULL DEFAULT '';
        ALTER TABLE shop ADD COLUMN whatsapp_template_hi TEXT NOT NULL DEFAULT '';

        CREATE TABLE IF NOT EXISTS whatsapp_messages (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          bill_id INTEGER REFERENCES bills(id),
          customer_id INTEGER REFERENCES customers(id),
          customer_name TEXT NOT NULL,
          whatsapp_number TEXT NOT NULL,
          bill_number TEXT NOT NULL DEFAULT '',
          message_type TEXT NOT NULL CHECK (message_type IN ('INVOICE_PDF', 'THANK_YOU', 'WEB_HANDOFF')),
          mode TEXT NOT NULL CHECK (mode IN ('WEB', 'CLOUD')),
          provider_message_id TEXT,
          idempotency_key TEXT NOT NULL UNIQUE,
          status TEXT NOT NULL CHECK (status IN ('PENDING', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'MANUAL_HANDOFF')),
          error_details TEXT NOT NULL DEFAULT '',
          pdf_path TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE INDEX IF NOT EXISTS idx_wa_messages_bill_id ON whatsapp_messages (bill_id);
        CREATE INDEX IF NOT EXISTS idx_wa_messages_status ON whatsapp_messages (status);
      `);

      db.prepare(
        `UPDATE shop
         SET whatsapp_template_en = ?, whatsapp_template_hi = ?
         WHERE id = 1`
      ).run(DEFAULT_WHATSAPP_TEMPLATE_EN, DEFAULT_WHATSAPP_TEMPLATE_HI);
    }
  },
  {
    version: 6,
    name: '006_quotation_conversion_audit',
    up: (db) => {
      db.exec(`
        ALTER TABLE quotations ADD COLUMN converted_at TEXT;
        ALTER TABLE bills ADD COLUMN source_quotation_id INTEGER REFERENCES quotations(id);
      `);
    }
  },
  {
    version: 7,
    name: '007_purchases',
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS purchases (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          purchase_no TEXT NOT NULL UNIQUE,
          supplier_name TEXT NOT NULL,
          supplier_phone TEXT NOT NULL DEFAULT '',
          invoice_ref TEXT NOT NULL DEFAULT '',
          purchase_date TEXT NOT NULL,
          metal_type TEXT NOT NULL DEFAULT 'GOLD',
          purity TEXT NOT NULL DEFAULT '24K',
          weight_mg INTEGER NOT NULL DEFAULT 0 CHECK (weight_mg >= 0),
          taxable_paise INTEGER NOT NULL DEFAULT 0,
          gst_paise INTEGER NOT NULL DEFAULT 0,
          total_paise INTEGER NOT NULL CHECK (total_paise >= 0),
          paid_paise INTEGER NOT NULL DEFAULT 0,
          payment_mode TEXT NOT NULL DEFAULT 'CASH',
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE INDEX IF NOT EXISTS idx_purchases_date ON purchases (purchase_date);
      `);
    }
  },
  {
    version: 8,
    name: '008_purchase_register',
    up: (db) => {
      db.exec(`
        ALTER TABLE purchases ADD COLUMN status TEXT NOT NULL DEFAULT 'ACTIVE';
        ALTER TABLE purchases ADD COLUMN pending_paise INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE purchases ADD COLUMN attachment_path TEXT NOT NULL DEFAULT '';
        ALTER TABLE purchases ADD COLUMN attachment_name TEXT NOT NULL DEFAULT '';
        ALTER TABLE purchases ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';

        UPDATE purchases
        SET pending_paise = CASE WHEN total_paise > paid_paise THEN total_paise - paid_paise ELSE 0 END,
            updated_at = created_at;

        CREATE INDEX IF NOT EXISTS idx_purchases_supplier ON purchases (supplier_name);
        CREATE INDEX IF NOT EXISTS idx_purchases_status ON purchases (status);

        CREATE TABLE IF NOT EXISTS purchase_items (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
          item_name TEXT NOT NULL,
          metal_type TEXT NOT NULL DEFAULT 'GOLD',
          purity TEXT NOT NULL DEFAULT '24K',
          gross_weight_mg INTEGER NOT NULL DEFAULT 0 CHECK (gross_weight_mg >= 0),
          stone_weight_mg INTEGER NOT NULL DEFAULT 0 CHECK (stone_weight_mg >= 0),
          net_weight_mg INTEGER NOT NULL DEFAULT 0 CHECK (net_weight_mg >= 0),
          rate_per_10g_paise INTEGER NOT NULL DEFAULT 0 CHECK (rate_per_10g_paise >= 0),
          making_charge_paise INTEGER NOT NULL DEFAULT 0 CHECK (making_charge_paise >= 0),
          line_total_paise INTEGER NOT NULL DEFAULT 0 CHECK (line_total_paise >= 0),
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE INDEX IF NOT EXISTS idx_purchase_items_pid ON purchase_items (purchase_id);

        CREATE TABLE IF NOT EXISTS purchase_audit_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
          action TEXT NOT NULL CHECK (action IN ('CREATED', 'EDITED', 'CANCELLED')),
          reason TEXT NOT NULL DEFAULT '',
          snapshot_json TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE INDEX IF NOT EXISTS idx_purchase_audit_pid ON purchase_audit_log (purchase_id);
      `);
    }
  },
  {
    version: 9,
    name: '009_old_jewellery_exchange',
    up: (db) => {
      db.exec(`
        ALTER TABLE bills ADD COLUMN exchange_credit_paise INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE bills ADD COLUMN net_payable_paise INTEGER NOT NULL DEFAULT 0;

        CREATE TABLE IF NOT EXISTS old_jewellery_items (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          bill_id INTEGER NOT NULL REFERENCES bills(id),
          metal_type TEXT NOT NULL,
          description TEXT NOT NULL,
          purity TEXT NOT NULL,
          gross_weight_mg INTEGER NOT NULL CHECK (gross_weight_mg >= 0),
          stone_weight_mg INTEGER NOT NULL DEFAULT 0 CHECK (stone_weight_mg >= 0),
          other_deduction_weight_mg INTEGER NOT NULL DEFAULT 0 CHECK (other_deduction_weight_mg >= 0),
          net_weight_mg INTEGER NOT NULL CHECK (net_weight_mg >= 0),
          rate_per_gram_paise INTEGER NOT NULL CHECK (rate_per_gram_paise >= 0),
          deduction_type TEXT NOT NULL DEFAULT 'PERCENT' CHECK (deduction_type IN ('PERCENT', 'FLAT')),
          deduction_value INTEGER NOT NULL DEFAULT 0 CHECK (deduction_value >= 0),
          deduction_paise INTEGER NOT NULL DEFAULT 0 CHECK (deduction_paise >= 0),
          credit_paise INTEGER NOT NULL CHECK (credit_paise >= 0),
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE INDEX IF NOT EXISTS idx_old_jewellery_bill_id ON old_jewellery_items (bill_id);

        CREATE TRIGGER IF NOT EXISTS trg_old_jewellery_no_update
        BEFORE UPDATE ON old_jewellery_items
        BEGIN
          SELECT RAISE(ABORT, 'Saved old jewellery exchange items are immutable and cannot be edited.');
        END;

        CREATE TRIGGER IF NOT EXISTS trg_old_jewellery_no_delete
        BEFORE DELETE ON old_jewellery_items
        BEGIN
          SELECT RAISE(ABORT, 'Saved old jewellery exchange items are immutable and cannot be deleted.');
        END;
      `);
    }
  },
  {
    version: 10,
    name: '010_exchange_rate_mode',
    up: (db) => {
      db.exec(`
        ALTER TABLE old_jewellery_items ADD COLUMN rate_mode TEXT NOT NULL DEFAULT 'PURITY_ADJUSTED';
        ALTER TABLE old_jewellery_items ADD COLUMN purity_bps INTEGER NOT NULL DEFAULT 10000;
        ALTER TABLE old_jewellery_items ADD COLUMN effective_rate_per_gram_paise INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE old_jewellery_items ADD COLUMN gross_value_paise INTEGER NOT NULL DEFAULT 0;
      `);
    }
  },
  {
    version: 11,
    name: '011_bill_advance_credit_and_snapshot',
    up: (db) => {
      db.exec(`
        ALTER TABLE bills ADD COLUMN advance_credit_paise INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE bills ADD COLUMN exchange_snapshot_json TEXT NOT NULL DEFAULT '';
        ALTER TABLE bills ADD COLUMN client_request_id TEXT;
        CREATE UNIQUE INDEX IF NOT EXISTS idx_bills_client_request_id
          ON bills (client_request_id) WHERE client_request_id IS NOT NULL;
      `);
    }
  },
  {
    version: 12,
    name: '012_old_jewellery_vouchers',
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS old_jewellery_vouchers (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          voucher_no TEXT NOT NULL UNIQUE,
          voucher_type TEXT NOT NULL CHECK (voucher_type IN ('DIRECT_PURCHASE', 'EXCHANGE')),
          bill_id INTEGER REFERENCES bills(id),
          customer_id INTEGER REFERENCES customers(id),
          customer_name TEXT NOT NULL,
          customer_phone TEXT NOT NULL DEFAULT '',
          voucher_date TEXT NOT NULL,
          metal_type TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          purity TEXT NOT NULL,
          gross_weight_mg INTEGER NOT NULL CHECK (gross_weight_mg >= 0),
          stone_weight_mg INTEGER NOT NULL DEFAULT 0 CHECK (stone_weight_mg >= 0),
          other_deduction_weight_mg INTEGER NOT NULL DEFAULT 0 CHECK (other_deduction_weight_mg >= 0),
          net_weight_mg INTEGER NOT NULL CHECK (net_weight_mg >= 0),
          rate_per_gram_paise INTEGER NOT NULL CHECK (rate_per_gram_paise >= 0),
          rate_mode TEXT NOT NULL DEFAULT 'PURITY_ADJUSTED',
          purity_bps INTEGER NOT NULL DEFAULT 10000,
          effective_rate_per_gram_paise INTEGER NOT NULL DEFAULT 0,
          gross_value_paise INTEGER NOT NULL DEFAULT 0,
          deduction_type TEXT NOT NULL DEFAULT 'PERCENT' CHECK (deduction_type IN ('PERCENT', 'FLAT')),
          deduction_value INTEGER NOT NULL DEFAULT 0,
          deduction_paise INTEGER NOT NULL DEFAULT 0,
          final_value_paise INTEGER NOT NULL CHECK (final_value_paise >= 0),
          payment_mode TEXT NOT NULL DEFAULT 'CASH',
          paid_paise INTEGER NOT NULL DEFAULT 0,
          pending_paise INTEGER NOT NULL DEFAULT 0,
          notes TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE INDEX IF NOT EXISTS idx_ojv_date ON old_jewellery_vouchers (voucher_date);
        CREATE INDEX IF NOT EXISTS idx_ojv_customer ON old_jewellery_vouchers (customer_id);
        CREATE INDEX IF NOT EXISTS idx_ojv_bill ON old_jewellery_vouchers (bill_id);
      `);
    }
  }
];

export function runMigrations(db: Database.Database): number {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const appliedRows = db
    .prepare('SELECT version FROM schema_migrations ORDER BY version ASC')
    .all() as Array<{ version: number }>;
  const appliedSet = new Set(appliedRows.map((row) => row.version));

  const applyMigration = db.transaction((migration: Migration) => {
    migration.up(db);
    db.prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)').run(
      migration.version,
      migration.name
    );
  });

  for (const migration of migrations) {
    if (!appliedSet.has(migration.version)) {
      applyMigration(migration);
    }
  }

  const latest = db
    .prepare('SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations')
    .get() as { version: number };
  return latest.version;
}
