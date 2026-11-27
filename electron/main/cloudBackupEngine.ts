import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { app, dialog } from 'electron';
import {
  type ArchiveEntry,
  type BackupManifest,
  RECOVERY_KEY_WARNING,
  decryptBackupPayload,
  decompressAndUnpackBackup,
  encryptBackupPayload,
  generateRecoveryKey,
  normalizeRecoveryKey,
  packAndCompressBackup,
  sha256Buffer,
  validateBackupOwnershipAndCompatibility
} from '@shared/cloudBackupCrypto';
import { verifySqliteBackupFile } from './backup';
import { closeDatabase, getDbInstance, initDatabase } from './db';
import { getLicenseStatus } from './licensing';
import { migrations, runMigrations } from './migrations';
import { getAppPaths } from './paths';

const SETTINGS_FILES = ['backup-settings.json', 'whatsapp-settings.json'];
const ATTACHMENT_DIRS = [
  { dirName: 'purchase-invoices', type: 'purchase_invoice' as const },
  { dirName: 'shared-pdfs', type: 'shared_pdf' as const }
];

function getRecoveryKeyStorePath(): string {
  return path.join(app.getPath('userData'), 'cloud-backup-key.json');
}

export function getOrCreateLocalRecoveryKey(): {
  recoveryKey: string;
  createdNow: boolean;
  warning: string;
} {
  const keyPath = getRecoveryKeyStorePath();
  if (fs.existsSync(keyPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(keyPath, 'utf8')) as { recovery_key?: string };
      if (parsed.recovery_key) {
        return {
          recoveryKey: parsed.recovery_key,
          createdNow: false,
          warning: RECOVERY_KEY_WARNING
        };
      }
    } catch {
      // Regenerate below if corrupted
    }
  }

  const recoveryKey = generateRecoveryKey();
  fs.mkdirSync(path.dirname(keyPath), { recursive: true });
  fs.writeFileSync(
    keyPath,
    JSON.stringify({ recovery_key: recoveryKey, created_at: new Date().toISOString() }, null, 2),
    'utf8'
  );
  return { recoveryKey, createdNow: true, warning: RECOVERY_KEY_WARNING };
}

export function setLocalRecoveryKey(recoveryKey: string): {
  recoveryKey: string;
  warning: string;
} {
  const normalized = normalizeRecoveryKey(recoveryKey);
  const keyPath = getRecoveryKeyStorePath();
  fs.mkdirSync(path.dirname(keyPath), { recursive: true });
  fs.writeFileSync(
    keyPath,
    JSON.stringify({ recovery_key: normalized, updated_at: new Date().toISOString() }, null, 2),
    'utf8'
  );
  return { recoveryKey: normalized, warning: RECOVERY_KEY_WARNING };
}

function collectDirectoryEntries(
  baseDir: string,
  archivePrefix: string,
  originalType: ArchiveEntry['original_type']
): ArchiveEntry[] {
  if (!fs.existsSync(baseDir)) {
    return [];
  }
  const entries: ArchiveEntry[] = [];
  const items = fs.readdirSync(baseDir, { withFileTypes: true });
  for (const item of items) {
    const fullPath = path.join(baseDir, item.name);
    const relPath = `${archivePrefix}/${item.name}`;
    if (item.isDirectory()) {
      entries.push(...collectDirectoryEntries(fullPath, relPath, originalType));
    } else if (item.isFile()) {
      entries.push({
        archive_path: relPath,
        original_type: originalType,
        data: fs.readFileSync(fullPath)
      });
    }
  }
  return entries;
}

export interface CreatedEncryptedBackup {
  backupId: string;
  fileName: string;
  encryptedBytes: Buffer;
  sha256: string;
  sizeBytes: number;
  manifest: BackupManifest;
  recoveryKeyWarning: string;
}

/**
 * Create a safe SQLite snapshot + settings + PDFs/attachments archive,
 * compress it, and encrypt it with AES-256-GCM. Cleans up temp files safely.
 */
export async function createEncryptedCloudBackupBundle(options?: {
  recoveryKey?: string;
}): Promise<CreatedEncryptedBackup> {
  const license = getLicenseStatus();
  const accountId = license.payload?.key || 'UNLICENSED';
  const recoveryKey = options?.recoveryKey
    ? normalizeRecoveryKey(options.recoveryKey)
    : getOrCreateLocalRecoveryKey().recoveryKey;

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jewelpro-cloud-backup-'));
  try {
    // 1. Safe SQLite online snapshot via better-sqlite3 backup API
    const snapshotDbPath = path.join(tempDir, 'jewellery-billing.db');
    const db = getDbInstance();
    await db.backup(snapshotDbPath);

    // 2. Verify snapshot integrity & schema version
    const { schemaVersion } = verifySqliteBackupFile(snapshotDbPath);

    const entries: ArchiveEntry[] = [
      {
        archive_path: 'database/jewellery-billing.db',
        original_type: 'database',
        data: fs.readFileSync(snapshotDbPath)
      }
    ];

    // 3. Settings JSON files
    const userData = app.getPath('userData');
    for (const fileName of SETTINGS_FILES) {
      const fullPath = path.join(userData, fileName);
      if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
        entries.push({
          archive_path: `settings/${fileName}`,
          original_type: 'settings',
          data: fs.readFileSync(fullPath)
        });
      }
    }

    // 4. Associated PDFs and purchase attachments
    for (const dirSpec of ATTACHMENT_DIRS) {
      const dirPath = path.join(userData, dirSpec.dirName);
      entries.push(...collectDirectoryEntries(dirPath, `attachments/${dirSpec.dirName}`, dirSpec.type));
    }

    // 5. Build manifest, compress (gzip), and encrypt (AES-256-GCM)
    const backupId = crypto.randomUUID();
    const timestamp = new Date().toISOString();
    const appVersion = app.getVersion();

    const { compressed, manifest } = packAndCompressBackup({
      backupId,
      accountId,
      timestamp,
      appVersion,
      schemaVersion,
      entries
    });

    const encryptedBytes = encryptBackupPayload({
      compressedPayload: compressed,
      manifest,
      recoveryKey
    });

    const safeStamp = timestamp.replace(/[:.]/g, '-');
    const fileName = `jewelpro-backup-${safeStamp}.jwlbackup.enc`;

    return {
      backupId,
      fileName,
      encryptedBytes,
      sha256: sha256Buffer(encryptedBytes),
      sizeBytes: encryptedBytes.length,
      manifest,
      recoveryKeyWarning: RECOVERY_KEY_WARNING
    };
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

/**
 * Validate, decrypt, verify ownership & compatibility, create a verified local safety backup,
 * ask explicit confirmation, migrate older schemas safely in staging, and restore atomically
 * with automatic rollback on failure.
 */
export async function restoreFromEncryptedCloudBackup(params: {
  encryptedBytes: Buffer;
  recoveryKey?: string;
  expectedSha256?: string;
  skipPrompt?: boolean;
}): Promise<{
  ok: boolean;
  canceled?: boolean;
  manifest?: BackupManifest;
  restoredFiles?: number;
  safetyBackupPath?: string;
  migratedFromSchema?: number;
  currentSchema?: number;
  rolledBack?: boolean;
}> {
  if (params.expectedSha256 && sha256Buffer(params.encryptedBytes) !== params.expectedSha256) {
    throw new Error('Downloaded backup failed SHA-256 integrity verification.');
  }

  const keyToUse = params.recoveryKey
    ? normalizeRecoveryKey(params.recoveryKey)
    : getOrCreateLocalRecoveryKey().recoveryKey;

  const { compressedPayload } = decryptBackupPayload(params.encryptedBytes, keyToUse);
  const { manifest, files } = decompressAndUnpackBackup(compressedPayload);

  // Verify account ownership & schema compatibility
  const license = getLicenseStatus();
  const expectedAccountId = license.payload?.key || 'UNLICENSED';
  const latestSchemaVersion = migrations[migrations.length - 1]?.version ?? 0;
  const compat = validateBackupOwnershipAndCompatibility({
    manifest,
    expectedAccountId,
    currentSchemaVersion: latestSchemaVersion
  });

  const dbBuf = files.get('database/jewellery-billing.db');
  if (!dbBuf) {
    throw new Error('Backup archive does not contain a database snapshot.');
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jewelpro-cloud-restore-'));
  try {
    const tempDbPath = path.join(tempDir, 'restore-check.db');
    fs.writeFileSync(tempDbPath, dbBuf);
    verifySqliteBackupFile(tempDbPath);

    // If older schema, run migrations safely on the staged temp DB before touching live DB
    if (compat.needsMigration) {
      const stagedDb = new Database(tempDbPath);
      try {
        stagedDb.pragma('foreign_keys = ON');
        runMigrations(stagedDb);
      } finally {
        stagedDb.close();
      }
      verifySqliteBackupFile(tempDbPath);
    }

    if (!params.skipPrompt) {
      const migrationNote = compat.needsMigration
        ? `\nSchema will be safely migrated from v${compat.fromSchema} to v${compat.toSchema}.`
        : '';
      const confirm = await dialog.showMessageBox({
        type: 'warning',
        buttons: ['Cancel', 'Restore Backup'],
        defaultId: 0,
        cancelId: 0,
        title: 'Confirm Cloud Backup Restore',
        message: `Restore backup from ${new Date(manifest.timestamp).toLocaleString()}?`,
        detail:
          `Account: ${manifest.account_id}\n` +
          `Files: ${manifest.files.length} (App v${manifest.app_version}, Schema v${manifest.schema_version})` +
          `${migrationNote}\n\n` +
          'A verified local safety backup of your current database will be created first.'
      });
      if (confirm.response !== 1) {
        return { ok: false, canceled: true };
      }
    }

    // Create & verify local safety backup BEFORE overwriting live database
    const paths = getAppPaths();
    const preRestorePath = path.join(
      paths.backupsDir,
      `pre-cloud-restore-${new Date().toISOString().replace(/[:.]/g, '-')}.db`
    );
    const currentDb = getDbInstance();
    await currentDb.backup(preRestorePath);
    verifySqliteBackupFile(preRestorePath);

    // Atomic swap with guaranteed rollback to preRestorePath on any failure
    try {
      closeDatabase();
      for (const suffix of ['-wal', '-shm']) {
        const walPath = `${paths.dbPath}${suffix}`;
        if (fs.existsSync(walPath)) {
          fs.unlinkSync(walPath);
        }
      }
      fs.copyFileSync(tempDbPath, paths.dbPath);
      initDatabase();

      const userData = app.getPath('userData');
      let restoredFiles = 1;

      for (const [archivePath, data] of files.entries()) {
        if (archivePath.startsWith('settings/')) {
          const fileName = path.basename(archivePath);
          if (SETTINGS_FILES.includes(fileName)) {
            fs.writeFileSync(path.join(userData, fileName), data);
            restoredFiles += 1;
          }
        } else if (archivePath.startsWith('attachments/')) {
          const rel = archivePath.slice('attachments/'.length);
          const dest = path.resolve(userData, rel);
          if (dest.startsWith(path.resolve(userData) + path.sep)) {
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            fs.writeFileSync(dest, data);
            restoredFiles += 1;
          }
        }
      }

      return {
        ok: true,
        manifest,
        restoredFiles,
        safetyBackupPath: preRestorePath,
        migratedFromSchema: compat.needsMigration ? compat.fromSchema : undefined,
        currentSchema: compat.toSchema
      };
    } catch (swapErr) {
      // Rollback to verified safety backup
      try {
        closeDatabase();
        for (const suffix of ['-wal', '-shm']) {
          const walPath = `${paths.dbPath}${suffix}`;
          if (fs.existsSync(walPath)) {
            fs.unlinkSync(walPath);
          }
        }
        fs.copyFileSync(preRestorePath, paths.dbPath);
        initDatabase();
      } catch (rollbackErr) {
        throw new Error(
          `Restore failed (${swapErr instanceof Error ? swapErr.message : String(swapErr)}) and rollback also failed (${rollbackErr instanceof Error ? rollbackErr.message : String(rollbackErr)}). Safety backup is preserved at: ${preRestorePath}`
        );
      }
      const errMsg = swapErr instanceof Error ? swapErr.message : String(swapErr);
      throw new Error(`Restore failed and was safely rolled back to previous database: ${errMsg}`);
    }
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}
