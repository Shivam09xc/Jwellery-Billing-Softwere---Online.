import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { app, dialog } from 'electron';
import type { BackupSettings } from '@shared/types';
import { closeDatabase, getDbInstance, initDatabase } from './db';
import { getAppPaths } from './paths';

function getBackupConfigPath(): string {
  return path.join(app.getPath('userData'), 'backup-settings.json');
}

export function getBackupSettings(): BackupSettings {
  const configPath = getBackupConfigPath();
  if (!fs.existsSync(configPath)) {
    return { auto_backup_dir: '', last_auto_backup_date: null };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as Partial<BackupSettings>;
    return {
      auto_backup_dir: parsed.auto_backup_dir ?? '',
      last_auto_backup_date: parsed.last_auto_backup_date ?? null
    };
  } catch {
    return { auto_backup_dir: '', last_auto_backup_date: null };
  }
}

function saveBackupSettings(settings: BackupSettings): void {
  const configPath = getBackupConfigPath();
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, JSON.stringify(settings, null, 2), 'utf8');
}

export async function chooseAutoBackupFolder(): Promise<BackupSettings> {
  const result = await dialog.showOpenDialog({
    title: 'Choose Automatic Daily Backup Folder',
    properties: ['openDirectory', 'createDirectory']
  });
  const current = getBackupSettings();
  if (result.canceled || result.filePaths.length === 0) {
    return current;
  }
  const updated: BackupSettings = {
    ...current,
    auto_backup_dir: result.filePaths[0]
  };
  saveBackupSettings(updated);
  await runAutoDailyBackupIfDue();
  return getBackupSettings();
}

export async function runAutoDailyBackupIfDue(): Promise<{ ran: boolean; filePath?: string }> {
  const settings = getBackupSettings();
  if (!settings.auto_backup_dir) {
    return { ran: false };
  }
  const today = new Date().toISOString().slice(0, 10);
  if (settings.last_auto_backup_date === today) {
    return { ran: false };
  }
  if (!fs.existsSync(settings.auto_backup_dir)) {
    fs.mkdirSync(settings.auto_backup_dir, { recursive: true });
  }
  const destPath = path.join(settings.auto_backup_dir, `jewellery-auto-backup-${today}.db`);
  const db = getDbInstance();
  await db.backup(destPath);
  saveBackupSettings({ ...settings, last_auto_backup_date: today });
  return { ran: true, filePath: destPath };
}

function formatBackupTimestamp(date = new Date()): string {
  const istMs = date.getTime() + (5 * 60 + 30) * 60 * 1000;
  const d = new Date(istMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}_${pad(
    d.getUTCHours()
  )}-${pad(d.getUTCMinutes())}-${pad(d.getUTCSeconds())}`;
}

export function verifySqliteBackupFile(filePath: string): { schemaVersion: number } {
  if (!fs.existsSync(filePath)) {
    throw new Error('Backup file does not exist.');
  }
  const checkDb = new Database(filePath, { readonly: true });
  try {
    const integrity = checkDb.pragma('integrity_check', { simple: true }) as string;
    if (String(integrity).toLowerCase() !== 'ok') {
      throw new Error(`Backup failed SQLite integrity check: ${integrity}`);
    }
    const tables = checkDb
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all() as Array<{ name: string }>;
    const names = new Set(tables.map((t) => t.name));
    const required = ['bills', 'bill_items', 'customers', 'ledger_entries', 'shop', 'schema_migrations'];
    for (const reqTable of required) {
      if (!names.has(reqTable)) {
        throw new Error(`Invalid backup file: missing required table "${reqTable}".`);
      }
    }
    const verRow = checkDb
      .prepare('SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations')
      .get() as { version: number };
    return { schemaVersion: verRow.version };
  } finally {
    checkDb.close();
  }
}

export async function createManualBackup(): Promise<{
  ok: boolean;
  canceled?: boolean;
  filePath?: string;
}> {
  const paths = getAppPaths();
  const stamp = formatBackupTimestamp();
  const saveResult = await dialog.showSaveDialog({
    title: 'Save Database Backup',
    defaultPath: path.join(paths.backupsDir, `jewellery-backup-${stamp}.db`),
    filters: [{ name: 'SQLite Database', extensions: ['db'] }]
  });
  if (saveResult.canceled || !saveResult.filePath) {
    return { ok: false, canceled: true };
  }
  const db = getDbInstance();
  await db.backup(saveResult.filePath);
  try {
    verifySqliteBackupFile(saveResult.filePath);
  } catch (err) {
    if (fs.existsSync(saveResult.filePath)) {
      fs.unlinkSync(saveResult.filePath);
    }
    throw err;
  }
  return { ok: true, filePath: saveResult.filePath };
}

export async function restoreDatabaseFromBackup(): Promise<{
  ok: boolean;
  canceled?: boolean;
  restoredFrom?: string;
}> {
  const openResult = await dialog.showOpenDialog({
    title: 'Restore Database Backup',
    properties: ['openFile'],
    filters: [{ name: 'SQLite Database', extensions: ['db'] }]
  });
  if (openResult.canceled || openResult.filePaths.length === 0) {
    return { ok: false, canceled: true };
  }

  const sourcePath = openResult.filePaths[0];
  verifySqliteBackupFile(sourcePath);

  const confirm = await dialog.showMessageBox({
    type: 'warning',
    buttons: ['Cancel', 'Restore Database'],
    defaultId: 0,
    cancelId: 0,
    title: 'Confirm Database Restore',
    message: `Overwrite current live database with "${path.basename(sourcePath)}"?`,
    detail:
      'A safety backup of your current database will be created automatically before restoring.'
  });
  if (confirm.response !== 1) {
    return { ok: false, canceled: true };
  }

  const paths = getAppPaths();
  const preRestorePath = path.join(
    paths.backupsDir,
    `pre-restore-${formatBackupTimestamp()}.db`
  );
  const currentDb = getDbInstance();
  await currentDb.backup(preRestorePath);

  closeDatabase();
  fs.copyFileSync(sourcePath, paths.dbPath);
  initDatabase();

  return { ok: true, restoredFrom: sourcePath };
}
