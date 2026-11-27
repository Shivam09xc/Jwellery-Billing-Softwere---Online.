import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { app, dialog } from 'electron';
import { getKolkataDateString } from '@shared/businessDate';
import { computePurchaseItem, computePurchaseTotals, type ComputedPurchaseItem } from '@shared/purchase';
import type {
  CreatePurchaseInput,
  PurchaseAuditEntry,
  PurchaseDetailsResult,
  PurchaseItem,
  PurchaseRecord,
  SupplierPurchaseSummary,
  UpdatePurchaseInput
} from '@shared/types';
import { assertSafeInteger } from '@shared/units';
import { getDbInstance } from './db';

function getPurchaseAttachmentsDir(): string {
  const dir = path.join(app.getPath('userData'), 'purchase-invoices');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function copyAttachmentToVault(sourcePath: string | undefined, purchaseNo: string): {
  attachmentPath: string;
  attachmentName: string;
} {
  const trimmed = (sourcePath ?? '').trim();
  if (!trimmed) {
    return { attachmentPath: '', attachmentName: '' };
  }
  if (!fs.existsSync(trimmed)) {
    throw new Error('Selected supplier invoice file does not exist.');
  }
  const originalName = path.basename(trimmed);
  const safeBase = originalName.replace(/[^a-zA-Z0-9._-]/g, '_');
  const destName = `${purchaseNo}-${Date.now()}-${safeBase}`;
  const destPath = path.join(getPurchaseAttachmentsDir(), destName);
  fs.copyFileSync(trimmed, destPath);
  return {
    attachmentPath: destPath,
    attachmentName: originalName
  };
}

function normalizePurchaseItems(input: CreatePurchaseInput): {
  items: ComputedPurchaseItem[];
  summaryMetal: string;
  summaryPurity: string;
  totalWeightMg: number;
  taxablePaise: number;
  gstPaise: number;
  totalPaise: number;
  paidPaise: number;
  pendingPaise: number;
} {
  const gstPaise = assertSafeInteger(input.gst_paise ?? 0, 'gst_paise');
  const paidPaise = assertSafeInteger(input.paid_paise ?? 0, 'paid_paise');

  if (input.items && input.items.length > 0) {
    const computed = input.items.map(computePurchaseItem);
    const totals = computePurchaseTotals({
      items: computed,
      gstPaise,
      paidPaise
    });
    const metals = Array.from(new Set(computed.map((i) => i.metal_type)));
    const purities = Array.from(new Set(computed.map((i) => i.purity)));
    return {
      items: computed,
      summaryMetal: metals.length === 1 ? metals[0] : 'MIXED',
      summaryPurity: purities.length === 1 ? purities[0] : 'MIXED',
      ...totals
    };
  }

  // Fallback for single-summary purchase creation
  const weightMg = assertSafeInteger(input.weight_mg ?? 0, 'weight_mg');
  const taxablePaise = assertSafeInteger(input.taxable_paise ?? 0, 'taxable_paise');
  if (weightMg < 0 || taxablePaise < 0 || gstPaise < 0 || paidPaise < 0) {
    throw new Error('Purchase values cannot be negative.');
  }
  const totalPaise = assertSafeInteger(taxablePaise + gstPaise, 'total_paise');
  if (paidPaise > totalPaise) {
    throw new Error('Paid amount cannot exceed total purchase amount.');
  }
  const metal = (input.metal_type ?? 'GOLD').trim().toUpperCase() || 'GOLD';
  const purity = (input.purity ?? '24K').trim() || '24K';

  return {
    items: [
      {
        item_name: `${metal} ${purity} Purchase`,
        metal_type: metal,
        purity,
        gross_weight_mg: weightMg,
        stone_weight_mg: 0,
        net_weight_mg: weightMg,
        rate_per_10g_paise: 0,
        making_charge_paise: 0,
        line_total_paise: taxablePaise
      }
    ],
    summaryMetal: metal,
    summaryPurity: purity,
    totalWeightMg: weightMg,
    taxablePaise,
    gstPaise,
    totalPaise,
    paidPaise,
    pendingPaise: totalPaise - paidPaise
  };
}

function checkDuplicatePurchase(
  db: Database.Database,
  supplierName: string,
  invoiceRef: string,
  purchaseDate: string,
  excludeId?: number
): void {
  const ref = invoiceRef.trim();
  if (!ref) return;

  const existing = db
    .prepare(
      `SELECT id, purchase_no
       FROM purchases
       WHERE status = 'ACTIVE'
         AND LOWER(TRIM(supplier_name)) = LOWER(?)
         AND LOWER(TRIM(invoice_ref)) = LOWER(?)
         AND purchase_date = ?
         AND (? IS NULL OR id != ?)
       LIMIT 1`
    )
    .get(supplierName.trim(), ref, purchaseDate, excludeId ?? null, excludeId ?? null) as
    | { id: number; purchase_no: string }
    | undefined;

  if (existing) {
    throw new Error(
      `Duplicate purchase blocked: supplier "${supplierName}" invoice "${ref}" on ${purchaseDate} is already recorded as ${existing.purchase_no}.`
    );
  }
}

export function listPurchases(
  filters?: {
    search?: string;
    supplier?: string;
    startDate?: string;
    endDate?: string;
    includeCancelled?: boolean;
  },
  dbOverride?: Database.Database
): PurchaseRecord[] {
  const db = dbOverride ?? getDbInstance();
  const clauses: string[] = [];
  const params: unknown[] = [];

  if (!filters?.includeCancelled) {
    clauses.push(`status = 'ACTIVE'`);
  }
  if (filters?.startDate?.trim() && filters?.endDate?.trim()) {
    clauses.push('purchase_date BETWEEN ? AND ?');
    params.push(filters.startDate.trim(), filters.endDate.trim());
  } else if (filters?.startDate?.trim()) {
    clauses.push('purchase_date >= ?');
    params.push(filters.startDate.trim());
  } else if (filters?.endDate?.trim()) {
    clauses.push('purchase_date <= ?');
    params.push(filters.endDate.trim());
  }
  if (filters?.supplier?.trim()) {
    clauses.push('supplier_name LIKE ?');
    params.push(`%${filters.supplier.trim()}%`);
  }
  if (filters?.search?.trim()) {
    const like = `%${filters.search.trim()}%`;
    clauses.push(
      '(purchase_no LIKE ? OR supplier_name LIKE ? OR supplier_phone LIKE ? OR invoice_ref LIKE ?)'
    );
    params.push(like, like, like, like);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  return db
    .prepare(`SELECT * FROM purchases ${whereSql} ORDER BY purchase_date DESC, id DESC LIMIT 300`)
    .all(...params) as PurchaseRecord[];
}

export function getPurchaseDetails(
  purchaseId: number,
  dbOverride?: Database.Database
): PurchaseDetailsResult {
  const db = dbOverride ?? getDbInstance();
  const purchase = db
    .prepare('SELECT * FROM purchases WHERE id = ?')
    .get(purchaseId) as PurchaseRecord | undefined;
  if (!purchase) {
    throw new Error(`Purchase #${purchaseId} not found.`);
  }
  const items = db
    .prepare('SELECT * FROM purchase_items WHERE purchase_id = ? ORDER BY id ASC')
    .all(purchaseId) as PurchaseItem[];
  const auditLog = db
    .prepare('SELECT * FROM purchase_audit_log WHERE purchase_id = ? ORDER BY id DESC')
    .all(purchaseId) as PurchaseAuditEntry[];
  return { purchase, items, auditLog };
}

export function listSupplierPurchaseSummaries(
  dbOverride?: Database.Database
): SupplierPurchaseSummary[] {
  const db = dbOverride ?? getDbInstance();
  return db
    .prepare(
      `SELECT
         supplier_name,
         MAX(supplier_phone) AS supplier_phone,
         COUNT(*) AS purchase_count,
         COALESCE(SUM(total_paise), 0) AS total_paise,
         COALESCE(SUM(paid_paise), 0) AS paid_paise,
         COALESCE(SUM(pending_paise), 0) AS pending_paise,
         MAX(purchase_date) AS last_purchase_date
       FROM purchases
       WHERE status = 'ACTIVE'
       GROUP BY LOWER(TRIM(supplier_name))
       ORDER BY total_paise DESC, supplier_name ASC`
    )
    .all() as SupplierPurchaseSummary[];
}

export function createPurchase(
  input: CreatePurchaseInput,
  dbOverride?: Database.Database
): PurchaseDetailsResult {
  const db = dbOverride ?? getDbInstance();
  const supplierName = input.supplier_name.trim();
  if (!supplierName) {
    throw new Error('Supplier name is required.');
  }
  const purchaseDate = (input.purchase_date ?? '').trim() || getKolkataDateString();
  const invoiceRef = (input.invoice_ref ?? '').trim();

  checkDuplicatePurchase(db, supplierName, invoiceRef, purchaseDate);
  const calc = normalizePurchaseItems(input);

  const tx = db.transaction(() => {
    const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM purchases').get() as { cnt: number };
    const purchaseNo = `PUR-${purchaseDate.replaceAll('-', '')}-${String(countRow.cnt + 1).padStart(4, '0')}`;
    const { attachmentPath, attachmentName } = copyAttachmentToVault(
      input.attachment_source_path,
      purchaseNo
    );

    const info = db
      .prepare(
        `INSERT INTO purchases (
          purchase_no, supplier_name, supplier_phone, invoice_ref, purchase_date,
          metal_type, purity, weight_mg, taxable_paise, gst_paise, total_paise,
          paid_paise, pending_paise, payment_mode, status, notes,
          attachment_path, attachment_name, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, datetime('now'))`
      )
      .run(
        purchaseNo,
        supplierName,
        (input.supplier_phone ?? '').trim(),
        invoiceRef,
        purchaseDate,
        calc.summaryMetal,
        calc.summaryPurity,
        calc.totalWeightMg,
        calc.taxablePaise,
        calc.gstPaise,
        calc.totalPaise,
        calc.paidPaise,
        calc.pendingPaise,
        (input.payment_mode ?? 'CASH').trim() || 'CASH',
        (input.notes ?? '').trim(),
        attachmentPath,
        attachmentName
      );

    const purchaseId = Number(info.lastInsertRowid);
    const insertItem = db.prepare(
      `INSERT INTO purchase_items (
        purchase_id, item_name, metal_type, purity,
        gross_weight_mg, stone_weight_mg, net_weight_mg,
        rate_per_10g_paise, making_charge_paise, line_total_paise
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const item of calc.items) {
      insertItem.run(
        purchaseId,
        item.item_name,
        item.metal_type,
        item.purity,
        item.gross_weight_mg,
        item.stone_weight_mg,
        item.net_weight_mg,
        item.rate_per_10g_paise,
        item.making_charge_paise,
        item.line_total_paise
      );
    }

    const snapshot = getPurchaseDetails(purchaseId, db);
    db.prepare(
      `INSERT INTO purchase_audit_log (purchase_id, action, reason, snapshot_json)
       VALUES (?, 'CREATED', 'Initial purchase entry', ?)`
    ).run(purchaseId, JSON.stringify({ purchase: snapshot.purchase, items: snapshot.items }));

    return getPurchaseDetails(purchaseId, db);
  });

  return tx();
}

export function updatePurchase(
  input: UpdatePurchaseInput,
  dbOverride?: Database.Database
): PurchaseDetailsResult {
  const db = dbOverride ?? getDbInstance();
  const reason = input.reason.trim();
  if (!reason) {
    throw new Error('Correction reason is required for audit history.');
  }

  const existing = db
    .prepare('SELECT * FROM purchases WHERE id = ?')
    .get(input.id) as PurchaseRecord | undefined;
  if (!existing) {
    throw new Error(`Purchase #${input.id} not found.`);
  }
  if (existing.status === 'CANCELLED') {
    throw new Error('Cancelled purchases cannot be edited.');
  }

  const supplierName = input.supplier_name.trim();
  if (!supplierName) {
    throw new Error('Supplier name is required.');
  }
  const purchaseDate = (input.purchase_date ?? '').trim() || existing.purchase_date;
  const invoiceRef = (input.invoice_ref ?? '').trim();

  checkDuplicatePurchase(db, supplierName, invoiceRef, purchaseDate, existing.id);
  const calc = normalizePurchaseItems(input);

  const tx = db.transaction(() => {
    let attachmentPath = existing.attachment_path;
    let attachmentName = existing.attachment_name;
    if (input.attachment_source_path?.trim()) {
      const copied = copyAttachmentToVault(input.attachment_source_path, existing.purchase_no);
      attachmentPath = copied.attachmentPath;
      attachmentName = copied.attachmentName;
    }

    db.prepare(
      `UPDATE purchases
       SET supplier_name = ?,
           supplier_phone = ?,
           invoice_ref = ?,
           purchase_date = ?,
           metal_type = ?,
           purity = ?,
           weight_mg = ?,
           taxable_paise = ?,
           gst_paise = ?,
           total_paise = ?,
           paid_paise = ?,
           pending_paise = ?,
           payment_mode = ?,
           notes = ?,
           attachment_path = ?,
           attachment_name = ?,
           updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      supplierName,
      (input.supplier_phone ?? '').trim(),
      invoiceRef,
      purchaseDate,
      calc.summaryMetal,
      calc.summaryPurity,
      calc.totalWeightMg,
      calc.taxablePaise,
      calc.gstPaise,
      calc.totalPaise,
      calc.paidPaise,
      calc.pendingPaise,
      (input.payment_mode ?? 'CASH').trim() || 'CASH',
      (input.notes ?? '').trim(),
      attachmentPath,
      attachmentName,
      existing.id
    );

    db.prepare('DELETE FROM purchase_items WHERE purchase_id = ?').run(existing.id);
    const insertItem = db.prepare(
      `INSERT INTO purchase_items (
        purchase_id, item_name, metal_type, purity,
        gross_weight_mg, stone_weight_mg, net_weight_mg,
        rate_per_10g_paise, making_charge_paise, line_total_paise
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const item of calc.items) {
      insertItem.run(
        existing.id,
        item.item_name,
        item.metal_type,
        item.purity,
        item.gross_weight_mg,
        item.stone_weight_mg,
        item.net_weight_mg,
        item.rate_per_10g_paise,
        item.making_charge_paise,
        item.line_total_paise
      );
    }

    const snapshot = getPurchaseDetails(existing.id, db);
    db.prepare(
      `INSERT INTO purchase_audit_log (purchase_id, action, reason, snapshot_json)
       VALUES (?, 'EDITED', ?, ?)`
    ).run(
      existing.id,
      reason,
      JSON.stringify({ purchase: snapshot.purchase, items: snapshot.items })
    );

    return getPurchaseDetails(existing.id, db);
  });

  return tx();
}

export function cancelPurchase(
  purchaseId: number,
  reason: string,
  dbOverride?: Database.Database
): PurchaseDetailsResult {
  const db = dbOverride ?? getDbInstance();
  const trimmedReason = reason.trim();
  if (!trimmedReason) {
    throw new Error('Cancellation reason is required for audit history.');
  }

  const existing = db
    .prepare('SELECT * FROM purchases WHERE id = ?')
    .get(purchaseId) as PurchaseRecord | undefined;
  if (!existing) {
    throw new Error(`Purchase #${purchaseId} not found.`);
  }
  if (existing.status === 'CANCELLED') {
    throw new Error('Purchase is already cancelled.');
  }

  const tx = db.transaction(() => {
    db.prepare(
      `UPDATE purchases
       SET status = 'CANCELLED',
           updated_at = datetime('now')
       WHERE id = ?`
    ).run(purchaseId);

    const snapshot = getPurchaseDetails(purchaseId, db);
    db.prepare(
      `INSERT INTO purchase_audit_log (purchase_id, action, reason, snapshot_json)
       VALUES (?, 'CANCELLED', ?, ?)`
    ).run(
      purchaseId,
      trimmedReason,
      JSON.stringify({ purchase: snapshot.purchase, items: snapshot.items })
    );

    return getPurchaseDetails(purchaseId, db);
  });

  return tx();
}

export async function pickPurchaseAttachment(): Promise<{
  canceled: boolean;
  filePath?: string;
  fileName?: string;
}> {
  const res = await dialog.showOpenDialog({
    title: 'Select Supplier Invoice (PDF or Image)',
    properties: ['openFile'],
    filters: [
      { name: 'Invoice Documents', extensions: ['pdf', 'png', 'jpg', 'jpeg', 'webp'] }
    ]
  });

  if (res.canceled || res.filePaths.length === 0) {
    return { canceled: true };
  }

  const filePath = res.filePaths[0];
  return {
    canceled: false,
    filePath,
    fileName: path.basename(filePath)
  };
}
