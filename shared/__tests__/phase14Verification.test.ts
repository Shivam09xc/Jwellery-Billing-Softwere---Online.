import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  decryptBackupPayload,
  decompressAndUnpackBackup,
  encryptBackupPayload,
  generateRecoveryKey,
  packAndCompressBackup,
  sha256Buffer,
  validateBackupOwnershipAndCompatibility
} from '../cloudBackupCrypto';
import { computeRetentionPlan } from '../cloudBackupRetention';
import { shouldRunCloseBackup, shouldRunDailyCloudBackup } from '../cloudBackupSchedule';
// @ts-expect-error ESM server module
import { activateLicenseKey, generateLicenseKey } from '../../license-server/store.mjs';
// @ts-expect-error ESM server module
import { getR2ConfigFromEnv } from '../../license-server/r2.mjs';
import {
  authenticateBackupRequest,
  buildCustomerObjectKey,
  confirmBackupUpload,
  createBackupDownloadUrl,
  createBackupUploadUrl,
  deleteCustomerBackup,
  listCustomerBackups
// @ts-expect-error ESM server module
} from '../../license-server/cloudBackup.mjs';

const tempDirs: string[] = [];

function setupHarness() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jewel-p14-6-'));
  tempDirs.push(dir);
  const dbFile = path.join(dir, 'licenses.json');
  const backupDbFile = path.join(dir, 'cloud-backups.json');

  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

  const r2Config = getR2ConfigFromEnv({
    R2_ACCOUNT_ID: 'acc_phase14',
    R2_ACCESS_KEY_ID: 'key_phase14',
    R2_SECRET_ACCESS_KEY: 'secret_phase14',
    R2_BUCKET_NAME: 'bs-jewellers-backups',
    CLOUD_BACKUP_MAX_FILE_BYTES: String(10 * 1024 * 1024),
    CLOUD_BACKUP_QUOTA_BYTES: String(50 * 1024 * 1024),
    CLOUD_BACKUP_URL_TTL_SECONDS: '300'
  });

  const licA = generateLicenseKey(dbFile, 365);
  const actA = activateLicenseKey({
    dbFile,
    privateKeyPem,
    licenseKey: licA.key,
    machineHash: 'device-1-hash'
  });

  const licB = generateLicenseKey(dbFile, 30);
  const actB = activateLicenseKey({
    dbFile,
    privateKeyPem,
    licenseKey: licB.key,
    machineHash: 'device-2-hash'
  });

  return { dir, dbFile, backupDbFile, privateKeyPem, r2Config, licA, actA, licB, actB };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Phase 14.6 – Comprehensive Cloud Backup Verification', () => {
  it('supports manual backup, duplicate backup prevention, and retention/deletion', async () => {
    const { backupDbFile, r2Config, licA } = setupHarness();
    const recoveryKey = generateRecoveryKey();

    const { compressed, manifest } = packAndCompressBackup({
      backupId: 'bk-manual-1',
      accountId: licA.key,
      timestamp: '2026-11-26T10:00:00.000Z',
      appVersion: '0.1.0',
      schemaVersion: 9,
      entries: [
        {
          archive_path: 'database/jewellery-billing.db',
          original_type: 'database',
          data: Buffer.from('SQLite format 3\0manual-snapshot', 'utf8')
        }
      ]
    });
    const encrypted = encryptBackupPayload({ compressedPayload: compressed, manifest, recoveryKey });
    const sha = sha256Buffer(encrypted);

    // 1. Manual upload init + confirm
    const up1 = await createBackupUploadUrl({
      backupDbFile,
      r2Config,
      customerKey: licA.key,
      fileName: 'manual.jwlbackup.enc',
      sizeBytes: encrypted.length,
      sha256: sha,
      schemaVersion: 9,
      appVersion: '0.1.0',
      deviceId: 'laptop-1 (device-1)'
    });
    expect(up1.ok).toBe(true);
    expect(up1.duplicate).toBeUndefined();

    const conf1 = await confirmBackupUpload({
      backupDbFile,
      r2Config,
      customerKey: licA.key,
      backupId: up1.backup_id,
      verifyRemote: false
    });
    expect(conf1.ok).toBe(true);

    // 2. Duplicate backup prevention (identical sha256)
    const dup = await createBackupUploadUrl({
      backupDbFile,
      r2Config,
      customerKey: licA.key,
      fileName: 'manual-again.jwlbackup.enc',
      sizeBytes: encrypted.length,
      sha256: sha,
      schemaVersion: 9
    });
    expect(dup.ok).toBe(true);
    expect(dup.duplicate).toBe(true);
    expect(dup.backup_id).toBe(up1.backup_id);

    // 3. Retention & deletion
    const plan = computeRetentionPlan(
      [
        { id: up1.backup_id!, created_at: '2026-11-26T10:00:00.000Z' },
        { id: 'old-same-day', created_at: '2026-11-26T04:00:00.000Z' }
      ],
      { daily_keep: 7, weekly_keep: 4, monthly_keep: 12 }
    );
    expect(plan.keepIds).toContain(up1.backup_id);
    expect(plan.deleteIds).toEqual(['old-same-day']);

    const delRes = await deleteCustomerBackup({
      backupDbFile,
      r2Config,
      customerKey: licA.key,
      backupId: up1.backup_id!,
      deleteRemote: false
    });
    expect(delRes.ok).toBe(true);
    expect(listCustomerBackups({ backupDbFile, r2Config, customerKey: licA.key }).backups).toHaveLength(0);
  });

  it('handles large PDF attachments and cross-platform archive paths (Windows/Linux)', () => {
    const recoveryKey = generateRecoveryKey();
    // 2 MB simulated PDF attachment
    const largePdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(2 * 1024 * 1024, 0x41)]);

    const { compressed, manifest } = packAndCompressBackup({
      backupId: 'bk-large-pdf',
      accountId: 'JWL-365D-TEST',
      timestamp: '2026-11-26T11:00:00.000Z',
      appVersion: '0.1.0',
      schemaVersion: 9,
      entries: [
        {
          archive_path: 'database/jewellery-billing.db',
          original_type: 'database',
          data: Buffer.from('db-bytes', 'utf8')
        },
        {
          archive_path: 'attachments/purchase-invoices/PUR-001.pdf',
          original_type: 'purchase_invoice',
          data: largePdf
        }
      ]
    });

    // Archive paths must always use forward slashes for Windows + Linux compatibility
    for (const f of manifest.files) {
      expect(f.archive_path).not.toContain('\\');
    }
    const objKey = buildCustomerObjectKey('JWL-365D-TEST', 'C:\\Windows\\Temp\\backup.enc', 'bk-1');
    expect(objKey).not.toContain('\\');

    const encrypted = encryptBackupPayload({ compressedPayload: compressed, manifest, recoveryKey });
    const { compressedPayload } = decryptBackupPayload(encrypted, recoveryKey);
    const unpacked = decompressAndUnpackBackup(compressedPayload);
    expect(unpacked.files.get('attachments/purchase-invoices/PUR-001.pdf')?.equals(largePdf)).toBe(true);
  });

  it('supports scheduled backup rules, cross-device restore, and blocks wrong-account access', async () => {
    const { dbFile, backupDbFile, privateKeyPem, r2Config, licA, actA, licB, actB } = setupHarness();

    // Scheduled daily & on-close checks
    expect(
      shouldRunDailyCloudBackup({ enabled: true, auto_daily: true, last_backup_at: null }, '2026-11-26')
    ).toBe(true);
    expect(
      shouldRunCloseBackup(
        { enabled: true, backup_on_close: true, last_backup_at: null, close_backup_min_age_hours: 6 },
        Date.now()
      )
    ).toBe(true);

    // Auth check for Customer A and Customer B
    expect(
      authenticateBackupRequest({
        dbFile,
        privateKeyPem,
        authHeader: `Bearer ${actA.token}`,
        machineHash: 'device-1-hash'
      }).ok
    ).toBe(true);

    // Customer A creates backup
    const recoveryKey = generateRecoveryKey();
    const { compressed, manifest } = packAndCompressBackup({
      backupId: 'bk-cross-device',
      accountId: licA.key,
      timestamp: '2026-11-26T12:00:00.000Z',
      appVersion: '0.1.0',
      schemaVersion: 8,
      entries: [
        {
          archive_path: 'database/jewellery-billing.db',
          original_type: 'database',
          data: Buffer.from('db-v8', 'utf8')
        }
      ]
    });
    const encrypted = encryptBackupPayload({ compressedPayload: compressed, manifest, recoveryKey });

    const up = await createBackupUploadUrl({
      backupDbFile,
      r2Config,
      customerKey: licA.key,
      fileName: 'cross.jwlbackup.enc',
      sizeBytes: encrypted.length,
      sha256: sha256Buffer(encrypted),
      schemaVersion: 8
    });
    await confirmBackupUpload({
      backupDbFile,
      r2Config,
      customerKey: licA.key,
      backupId: up.backup_id,
      verifyRemote: false
    });

    // Wrong account (Customer B) cannot download Customer A's backup
    const authB = authenticateBackupRequest({
      dbFile,
      privateKeyPem,
      authHeader: `Bearer ${actB.token}`,
      machineHash: 'device-2-hash'
    });
    expect(authB.ok).toBe(true);
    const dlB = await createBackupDownloadUrl({
      backupDbFile,
      r2Config,
      customerKey: licB.key,
      backupId: up.backup_id
    });
    expect(dlB.ok).toBe(false);
    expect(dlB.statusCode).toBe(403);

    // Another authorized device for Customer A can decrypt & validate compatibility + migration
    const { compressedPayload } = decryptBackupPayload(encrypted, recoveryKey);
    const unpacked = decompressAndUnpackBackup(compressedPayload);
    const compat = validateBackupOwnershipAndCompatibility({
      manifest: unpacked.manifest,
      expectedAccountId: licA.key,
      currentSchemaVersion: 9
    });
    expect(compat).toEqual({ needsMigration: true, fromSchema: 8, toSchema: 9 });
  });

  it('keeps all R2 secrets out of Electron, shared, and React renderer code', () => {
    const rootDir = path.resolve(__dirname, '../..');
    const clientDirs = ['src', 'electron', 'shared'];
    const forbidden = ['R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_ACCOUNT_ID'];

    for (const dirName of clientDirs) {
      const fullDir = path.join(rootDir, dirName);
      const stack = [fullDir];
      while (stack.length > 0) {
        const current = stack.pop()!;
        for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
          const entryPath = path.join(current, entry.name);
          if (entry.isDirectory()) {
            if (entry.name !== '__tests__') {
              stack.push(entryPath);
            }
          } else if (/\.(ts|tsx|js|mjs)$/.test(entry.name)) {
            const content = fs.readFileSync(entryPath, 'utf8');
            for (const secretName of forbidden) {
              expect(content).not.toContain(secretName);
            }
          }
        }
      }
    }
  });
});
