import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, BrowserWindow, dialog } from 'electron';
import { DEFAULT_LICENSE_SERVER_URL } from '@shared/appConfig';
import { computeRetentionPlan } from '@shared/cloudBackupRetention';
import { shouldRunCloseBackup, shouldRunDailyCloudBackup } from '@shared/cloudBackupSchedule';
import type {
  CloudBackupHistoryItem,
  CloudBackupProgressEvent,
  CloudBackupQuota,
  CloudBackupRestoreResult,
  CloudBackupRetentionPolicy,
  CloudBackupRetentionPreview,
  CloudBackupRunResult,
  CloudBackupSettings
} from '@shared/types';
import {
  createEncryptedCloudBackupBundle,
  restoreFromEncryptedCloudBackup
} from './cloudBackupEngine';
import { getHashedMachineId, getLicenseStatus } from './licensing';

const DEFAULT_SETTINGS: CloudBackupSettings = {
  enabled: false,
  server_url: DEFAULT_LICENSE_SERVER_URL,
  auto_daily: true,
  backup_on_close: true,
  close_backup_min_age_hours: 6,
  retention: {
    enabled: false,
    daily_keep: 7,
    weekly_keep: 4,
    monthly_keep: 12
  },
  last_backup_at: null,
  last_backup_id: null,
  last_backup_size_bytes: null,
  last_error: null
};

let activeBackupPromise: Promise<CloudBackupRunResult> | null = null;

function getCloudBackupSettingsPath(): string {
  return path.join(app.getPath('userData'), 'cloud-backup-settings.json');
}

function readStoredLicenseToken(): string | null {
  const tokenPath = path.join(app.getPath('userData'), 'license.token');
  if (!fs.existsSync(tokenPath)) {
    return null;
  }
  return fs.readFileSync(tokenPath, 'utf8').trim() || null;
}

export function getCloudBackupSettings(): CloudBackupSettings {
  const filePath = getCloudBackupSettingsPath();
  if (!fs.existsSync(filePath)) {
    return { ...DEFAULT_SETTINGS };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<CloudBackupSettings>;
    return {
      enabled: Boolean(parsed.enabled ?? DEFAULT_SETTINGS.enabled),
      server_url: String(parsed.server_url || DEFAULT_SETTINGS.server_url).trim(),
      auto_daily: Boolean(parsed.auto_daily ?? DEFAULT_SETTINGS.auto_daily),
      backup_on_close: Boolean(parsed.backup_on_close ?? DEFAULT_SETTINGS.backup_on_close),
      close_backup_min_age_hours: Number(
        parsed.close_backup_min_age_hours ?? DEFAULT_SETTINGS.close_backup_min_age_hours
      ),
      retention: {
        enabled: Boolean(parsed.retention?.enabled ?? DEFAULT_SETTINGS.retention.enabled),
        daily_keep: Number(parsed.retention?.daily_keep ?? DEFAULT_SETTINGS.retention.daily_keep),
        weekly_keep: Number(parsed.retention?.weekly_keep ?? DEFAULT_SETTINGS.retention.weekly_keep),
        monthly_keep: Number(
          parsed.retention?.monthly_keep ?? DEFAULT_SETTINGS.retention.monthly_keep
        )
      },
      last_backup_at: parsed.last_backup_at ?? null,
      last_backup_id: parsed.last_backup_id ?? null,
      last_backup_size_bytes:
        typeof parsed.last_backup_size_bytes === 'number' ? parsed.last_backup_size_bytes : null,
      last_error: parsed.last_error ?? null
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function updateCloudBackupSettings(
  patch: Partial<CloudBackupSettings>
): CloudBackupSettings {
  const current = getCloudBackupSettings();
  const next: CloudBackupSettings = {
    ...current,
    ...patch,
    server_url: String(patch.server_url ?? current.server_url).trim().replace(/\/+$/, '') ||
      DEFAULT_SETTINGS.server_url
  };
  const filePath = getCloudBackupSettingsPath();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

function emitProgress(event: CloudBackupProgressEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send('cloud-backup:progress', event);
    }
  }
}

function isNetworkOfflineError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    msg.includes('fetch failed') ||
    msg.includes('econnrefused') ||
    msg.includes('enotfound') ||
    msg.includes('etimedout') ||
    msg.includes('network') ||
    msg.includes('aborted')
  );
}

export async function runCloudBackupNow(options?: {
  timeoutMs?: number;
}): Promise<CloudBackupRunResult> {
  if (activeBackupPromise) {
    return activeBackupPromise;
  }

  activeBackupPromise = (async (): Promise<CloudBackupRunResult> => {
    const settings = getCloudBackupSettings();
    if (!settings.enabled) {
      return {
        ok: false,
        skipped: true,
        error: 'Online cloud backup is disabled. Enable it in Settings > Cloud Backup first.'
      };
    }

    const license = getLicenseStatus();
    const token = readStoredLicenseToken();

    if (license.status !== 'ACTIVE' || !token) {
      const errMsg = 'Active online license is required for cloud backup.';
      updateCloudBackupSettings({ last_error: errMsg });
      emitProgress({ stage: 'error', percent: 0, message: errMsg });
      return { ok: false, error: errMsg };
    }

    const machineHash = getHashedMachineId();
    const baseUrl = settings.server_url.replace(/\/+$/, '');
    const controller = new AbortController();
    const timer = options?.timeoutMs
      ? setTimeout(() => controller.abort(), options.timeoutMs)
      : null;

    try {
      emitProgress({
        stage: 'snapshotting',
        percent: 15,
        message: 'Creating safe SQLite snapshot and collecting documents...'
      });

      emitProgress({
        stage: 'encrypting',
        percent: 40,
        message: 'Compressing and encrypting backup with AES-256-GCM...'
      });
      const bundle = await createEncryptedCloudBackupBundle();

      emitProgress({
        stage: 'uploading',
        percent: 65,
        message: 'Requesting secure upload link...'
      });

      const authHeaders = {
        Authorization: `Bearer ${token}`,
        'x-machine-hash': machineHash,
        'Content-Type': 'application/json'
      };

      const initRes = await fetch(`${baseUrl}/backup/upload-url`, {
        method: 'POST',
        headers: authHeaders,
        signal: controller.signal,
        body: JSON.stringify({
          file_name: bundle.fileName,
          size_bytes: bundle.sizeBytes,
          sha256: bundle.sha256,
          schema_version: bundle.manifest.schema_version,
          app_version: bundle.manifest.app_version,
          device_id: `${os.hostname()} (${machineHash.slice(0, 8)})`
        })
      });

      const initData = (await initRes.json()) as {
        ok?: boolean;
        duplicate?: boolean;
        backup_id?: string;
        upload_url?: string;
        required_headers?: Record<string, string>;
        quota?: CloudBackupQuota;
        error?: string;
      };

      if (!initRes.ok || !initData.ok || !initData.backup_id) {
        throw new Error(initData.error || `Upload initialization failed (HTTP ${initRes.status}).`);
      }

      if (initData.duplicate) {
        const nowIso = new Date().toISOString();
        updateCloudBackupSettings({
          last_backup_at: nowIso,
          last_backup_id: initData.backup_id,
          last_backup_size_bytes: bundle.sizeBytes,
          last_error: null
        });
        emitProgress({
          stage: 'done',
          percent: 100,
          message: 'Identical backup already exists in cloud (duplicate skipped).'
        });
        return {
          ok: true,
          skipped: true,
          backupId: initData.backup_id,
          sizeBytes: bundle.sizeBytes,
          quota: initData.quota,
          reason: 'Duplicate backup prevented.'
        };
      }

      if (!initData.upload_url) {
        throw new Error('Server did not return an upload URL.');
      }

      emitProgress({
        stage: 'uploading',
        percent: 80,
        message: `Uploading encrypted backup (${(bundle.sizeBytes / 1024).toFixed(1)} KB)...`
      });

      const putRes = await fetch(initData.upload_url, {
        method: 'PUT',
        headers: initData.required_headers ?? {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(bundle.sizeBytes)
        },
        body: new Uint8Array(bundle.encryptedBytes),
        signal: controller.signal
      });

      if (!putRes.ok) {
        throw new Error(`Cloud storage upload failed (HTTP ${putRes.status}).`);
      }

      emitProgress({
        stage: 'confirming',
        percent: 92,
        message: 'Verifying upload and updating cloud ledger...'
      });

      const confirmRes = await fetch(`${baseUrl}/backup/confirm`, {
        method: 'POST',
        headers: authHeaders,
        signal: controller.signal,
        body: JSON.stringify({ backup_id: initData.backup_id })
      });

      const confirmData = (await confirmRes.json()) as {
        ok?: boolean;
        quota?: CloudBackupQuota;
        error?: string;
      };

      if (!confirmRes.ok || !confirmData.ok) {
        throw new Error(confirmData.error || `Upload confirmation failed (HTTP ${confirmRes.status}).`);
      }

      const nowIso = new Date().toISOString();
      updateCloudBackupSettings({
        last_backup_at: nowIso,
        last_backup_id: initData.backup_id,
        last_backup_size_bytes: bundle.sizeBytes,
        last_error: null
      });

      emitProgress({
        stage: 'done',
        percent: 100,
        message: 'Encrypted cloud backup completed.'
      });

      return {
        ok: true,
        backupId: initData.backup_id,
        sizeBytes: bundle.sizeBytes,
        quota: confirmData.quota
      };
    } catch (err) {
      const offline = isNetworkOfflineError(err);
      const errMsg = offline
        ? 'Offline or backup server unreachable. Local billing continues uninterrupted.'
        : err instanceof Error
          ? err.message
          : 'Cloud backup failed.';

      updateCloudBackupSettings({ last_error: errMsg });
      emitProgress({ stage: 'error', percent: 0, message: errMsg });
      return { ok: false, offline, error: errMsg };
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
      activeBackupPromise = null;
    }
  })();

  return activeBackupPromise;
}

export async function runAutoDailyCloudBackupIfDue(): Promise<CloudBackupRunResult> {
  const settings = getCloudBackupSettings();
  const today = new Date().toISOString().slice(0, 10);
  if (!shouldRunDailyCloudBackup(settings, today)) {
    return { ok: true, skipped: true, reason: 'Daily cloud backup not due.' };
  }
  return runCloudBackupNow({ timeoutMs: 25_000 });
}

export async function runCloseCloudBackupIfDue(): Promise<CloudBackupRunResult> {
  const settings = getCloudBackupSettings();
  if (!shouldRunCloseBackup(settings, Date.now())) {
    return { ok: true, skipped: true, reason: 'Recent backup exists or backup-on-close disabled.' };
  }
  return runCloudBackupNow({ timeoutMs: 12_000 });
}

function getAuthContext(): {
  ok: true;
  baseUrl: string;
  headers: Record<string, string>;
} | {
  ok: false;
  error: string;
} {
  const settings = getCloudBackupSettings();
  const license = getLicenseStatus();
  const token = readStoredLicenseToken();
  if (license.status !== 'ACTIVE' || !token) {
    return { ok: false, error: 'Active online license is required.' };
  }
  return {
    ok: true,
    baseUrl: settings.server_url.replace(/\/+$/, ''),
    headers: {
      Authorization: `Bearer ${token}`,
      'x-machine-hash': getHashedMachineId(),
      'Content-Type': 'application/json'
    }
  };
}

export async function listCloudBackups(): Promise<{
  ok: boolean;
  backups: CloudBackupHistoryItem[];
  quota?: CloudBackupQuota;
  error?: string;
}> {
  const auth = getAuthContext();
  if (!auth.ok) {
    return { ok: false, backups: [], error: auth.error };
  }
  try {
    const res = await fetch(`${auth.baseUrl}/backup/list`, {
      method: 'GET',
      headers: auth.headers
    });
    const data = (await res.json()) as {
      ok?: boolean;
      backups?: CloudBackupHistoryItem[];
      quota?: CloudBackupQuota;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return { ok: false, backups: [], error: data.error || `Failed (HTTP ${res.status})` };
    }
    return { ok: true, backups: data.backups ?? [], quota: data.quota };
  } catch (err) {
    return {
      ok: false,
      backups: [],
      error: isNetworkOfflineError(err)
        ? 'Offline or backup server unreachable.'
        : err instanceof Error
          ? err.message
          : 'Failed to load backup history.'
    };
  }
}

export async function downloadCloudBackup(backupId: string): Promise<{
  ok: boolean;
  canceled?: boolean;
  filePath?: string;
  error?: string;
}> {
  const auth = getAuthContext();
  if (!auth.ok) {
    return { ok: false, error: auth.error };
  }
  try {
    const res = await fetch(
      `${auth.baseUrl}/backup/download-url?backup_id=${encodeURIComponent(backupId)}`,
      { method: 'GET', headers: auth.headers }
    );
    const data = (await res.json()) as {
      ok?: boolean;
      file_name?: string;
      download_url?: string;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.download_url) {
      return { ok: false, error: data.error || `Failed to get download URL (HTTP ${res.status})` };
    }

    const saveResult = await dialog.showSaveDialog({
      title: 'Save Encrypted Cloud Backup',
      defaultPath: path.join(app.getPath('downloads'), data.file_name || `backup-${backupId}.jwlbackup.enc`),
      filters: [{ name: 'Encrypted Backup', extensions: ['enc', 'jwlbackup.enc'] }]
    });
    if (saveResult.canceled || !saveResult.filePath) {
      return { ok: false, canceled: true };
    }

    const fileRes = await fetch(data.download_url);
    if (!fileRes.ok) {
      return { ok: false, error: `Download failed (HTTP ${fileRes.status}).` };
    }
    const buf = Buffer.from(await fileRes.arrayBuffer());
    fs.writeFileSync(saveResult.filePath, buf);
    return { ok: true, filePath: saveResult.filePath };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Download failed.'
    };
  }
}

export async function deleteCloudBackup(backupId: string): Promise<{
  ok: boolean;
  canceled?: boolean;
  quota?: CloudBackupQuota;
  error?: string;
}> {
  const confirm = await dialog.showMessageBox({
    type: 'warning',
    buttons: ['Cancel', 'Delete Backup'],
    defaultId: 0,
    cancelId: 0,
    title: 'Confirm Cloud Backup Deletion',
    message: 'Delete this encrypted cloud backup permanently?',
    detail: 'This removes the backup file from Cloudflare R2 and cannot be undone.'
  });
  if (confirm.response !== 1) {
    return { ok: false, canceled: true };
  }

  const auth = getAuthContext();
  if (!auth.ok) {
    return { ok: false, error: auth.error };
  }
  try {
    const res = await fetch(`${auth.baseUrl}/backup/${encodeURIComponent(backupId)}`, {
      method: 'DELETE',
      headers: auth.headers
    });
    const data = (await res.json()) as {
      ok?: boolean;
      quota?: CloudBackupQuota;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || `Delete failed (HTTP ${res.status})` };
    }
    return { ok: true, quota: data.quota };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Delete failed.' };
  }
}

export async function previewCloudBackupRetention(
  policy: Omit<CloudBackupRetentionPolicy, 'enabled'>
): Promise<{ ok: boolean; preview?: CloudBackupRetentionPreview; error?: string }> {
  const listRes = await listCloudBackups();
  if (!listRes.ok) {
    return { ok: false, error: listRes.error };
  }
  const plan = computeRetentionPlan(listRes.backups, policy);
  return {
    ok: true,
    preview: {
      keep_count: plan.keepIds.length,
      delete_count: plan.deleteIds.length,
      delete_ids: plan.deleteIds,
      backups_to_delete: plan.toDelete.map((b) => ({
        id: b.id,
        file_name: b.file_name,
        created_at: b.created_at,
        size_bytes: b.size_bytes
      }))
    }
  };
}

export async function applyCloudBackupRetention(
  policy: Omit<CloudBackupRetentionPolicy, 'enabled'>
): Promise<{ ok: boolean; deletedCount?: number; quota?: CloudBackupQuota; error?: string }> {
  const previewRes = await previewCloudBackupRetention(policy);
  if (!previewRes.ok || !previewRes.preview) {
    return { ok: false, error: previewRes.error };
  }
  if (previewRes.preview.delete_count === 0) {
    return { ok: true, deletedCount: 0 };
  }

  const auth = getAuthContext();
  if (!auth.ok) {
    return { ok: false, error: auth.error };
  }

  let deletedCount = 0;
  let lastQuota: CloudBackupQuota | undefined;
  for (const id of previewRes.preview.delete_ids) {
    const res = await fetch(`${auth.baseUrl}/backup/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: auth.headers
    });
    const data = (await res.json()) as { ok?: boolean; quota?: CloudBackupQuota; error?: string };
    if (res.ok && data.ok) {
      deletedCount += 1;
      lastQuota = data.quota;
    }
  }
  return { ok: true, deletedCount, quota: lastQuota };
}

export async function restoreCloudBackup(input: {
  backupId: string;
  recoveryKey?: string;
}): Promise<CloudBackupRestoreResult> {
  const auth = getAuthContext();
  if (!auth.ok) {
    return { ok: false, error: auth.error };
  }

  try {
    const res = await fetch(
      `${auth.baseUrl}/backup/download-url?backup_id=${encodeURIComponent(input.backupId)}`,
      { method: 'GET', headers: auth.headers }
    );
    const data = (await res.json()) as {
      ok?: boolean;
      download_url?: string;
      sha256?: string;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.download_url) {
      return { ok: false, error: data.error || `Failed to get download URL (HTTP ${res.status})` };
    }

    const fileRes = await fetch(data.download_url);
    if (!fileRes.ok) {
      return { ok: false, error: `Failed to download backup from R2 (HTTP ${fileRes.status}).` };
    }
    const encryptedBytes = Buffer.from(await fileRes.arrayBuffer());

    const result = await restoreFromEncryptedCloudBackup({
      encryptedBytes,
      recoveryKey: input.recoveryKey,
      expectedSha256: data.sha256
    });
    return {
      ok: result.ok,
      canceled: result.canceled,
      restoredFiles: result.restoredFiles,
      safetyBackupPath: result.safetyBackupPath,
      migratedFromSchema: result.migratedFromSchema,
      currentSchema: result.currentSchema
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Cloud restore failed.';
    return {
      ok: false,
      rolledBack: msg.includes('safely rolled back'),
      error: msg
    };
  }
}

export async function restoreCloudBackupFromFile(input?: {
  recoveryKey?: string;
}): Promise<CloudBackupRestoreResult> {
  const openResult = await dialog.showOpenDialog({
    title: 'Select Encrypted Cloud Backup (.jwlbackup.enc)',
    properties: ['openFile'],
    filters: [{ name: 'Encrypted Backup', extensions: ['enc'] }]
  });
  if (openResult.canceled || openResult.filePaths.length === 0) {
    return { ok: false, canceled: true };
  }

  try {
    const encryptedBytes = fs.readFileSync(openResult.filePaths[0]);
    const result = await restoreFromEncryptedCloudBackup({
      encryptedBytes,
      recoveryKey: input?.recoveryKey
    });
    return {
      ok: result.ok,
      canceled: result.canceled,
      restoredFiles: result.restoredFiles,
      safetyBackupPath: result.safetyBackupPath,
      migratedFromSchema: result.migratedFromSchema,
      currentSchema: result.currentSchema
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Restore failed.';
    return {
      ok: false,
      rolledBack: msg.includes('safely rolled back'),
      error: msg
    };
  }
}
