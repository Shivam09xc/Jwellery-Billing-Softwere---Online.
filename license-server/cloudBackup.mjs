import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  deleteR2Object,
  headR2Object,
  presignR2Url,
  readR2ObjectHeaderBytes
} from './r2.mjs';

const ENCRYPTED_MAGIC_HEADER = 'JWLENC1';

function readJsonStore(filePath, fallback) {
  if (!fs.existsSync(filePath)) {
    return fallback;
  }
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function writeJsonStore(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

function sanitizeSegment(value, fallback = 'file') {
  const cleaned = String(value || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/\.{2,}/g, '_');
  return cleaned || fallback;
}

export function buildCustomerObjectKey(customerKey, fileName, backupId) {
  const safeCustomer = sanitizeSegment(customerKey, 'unknown');
  const safeFile = sanitizeSegment(path.basename(String(fileName || 'backup.db')), 'backup.db');
  const safeId = sanitizeSegment(backupId, crypto.randomUUID());
  return `backups/${safeCustomer}/${safeId}_${safeFile}`;
}

export function verifyBearerLicenseToken(token, privateKeyPem) {
  const parts = String(token || '').trim().split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  try {
    const publicKey = crypto.createPublicKey(privateKeyPem);
    const valid = crypto.verify(
      null,
      Buffer.from(payloadB64, 'utf8'),
      publicKey,
      Buffer.from(sigB64, 'base64url')
    );
    if (!valid) return null;
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!payload?.key || !payload?.machine_hash || !payload?.expires_at) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

/**
 * Authenticate every backup request using the Ed25519 license token + machine hash
 * and verify the license record in licenses.json.
 */
export function authenticateBackupRequest({
  dbFile,
  privateKeyPem,
  authHeader,
  machineHash,
  now = new Date()
}) {
  const headerStr = String(authHeader || '').trim();
  const match = headerStr.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return { ok: false, statusCode: 401, error: 'Missing Authorization Bearer license token.' };
  }

  const payload = verifyBearerLicenseToken(match[1], privateKeyPem);
  if (!payload) {
    return { ok: false, statusCode: 401, error: 'Invalid license token signature.' };
  }

  const normalizedMachine = String(machineHash || '').trim();
  if (!normalizedMachine || payload.machine_hash !== normalizedMachine) {
    return { ok: false, statusCode: 403, error: 'Machine hash mismatch for license token.' };
  }

  const expiresMs = Date.parse(payload.expires_at);
  if (Number.isNaN(expiresMs) || now.getTime() > expiresMs) {
    return { ok: false, statusCode: 403, error: 'License has expired.' };
  }

  const licenseDb = readJsonStore(dbFile, { keys: {} });
  const record = licenseDb.keys?.[payload.key];
  if (!record || record.bound_machine_hash !== normalizedMachine) {
    return { ok: false, statusCode: 403, error: 'License is not active for this machine.' };
  }

  return {
    ok: true,
    customerKey: payload.key,
    machineHash: normalizedMachine,
    payload
  };
}

function buildQuotaSummary(records, r2Config) {
  const usedBytes = records.reduce((sum, b) => sum + Number(b.sizeBytes || 0), 0);
  return {
    used_bytes: usedBytes,
    quota_bytes: r2Config.quotaBytes,
    max_file_bytes: r2Config.maxFileBytes,
    remaining_bytes: Math.max(0, r2Config.quotaBytes - usedBytes),
    backup_count: records.length
  };
}

export function getCustomerQuotaSummary(backupDbFile, customerKey, r2Config) {
  const store = readJsonStore(backupDbFile, { backups: {} });
  const records = Object.values(store.backups || {}).filter(
    (b) => b.customerKey === customerKey && b.status === 'uploaded'
  );
  return buildQuotaSummary(records, r2Config);
}

async function resolveQuotaSummary({ backupRepo, backupDbFile, customerKey, r2Config }) {
  if (backupRepo) {
    const records = await backupRepo.listCustomerUploadedBackups(customerKey);
    return buildQuotaSummary(records, r2Config);
  }
  return getCustomerQuotaSummary(backupDbFile, customerKey, r2Config);
}

export async function createBackupUploadUrl({
  backupRepo = null,
  backupDbFile,
  r2Config,
  customerKey,
  fileName,
  sizeBytes,
  sha256,
  schemaVersion = 0,
  appVersion = '0.1.0',
  deviceId = 'unknown-device',
  now = new Date()
}) {
  if (!r2Config?.configured) {
    return { ok: false, statusCode: 503, error: 'Cloud backup storage (R2) is not configured.' };
  }

  const safeName = sanitizeSegment(path.basename(String(fileName || '')), '');
  if (!safeName.toLowerCase().endsWith('.jwlbackup.enc')) {
    return {
      ok: false,
      statusCode: 400,
      error: 'Only encrypted .jwlbackup.enc archives are permitted. Unencrypted backups are rejected.'
    };
  }

  const normalizedSha = String(sha256 || '').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(normalizedSha)) {
    return {
      ok: false,
      statusCode: 400,
      error: 'Valid SHA-256 checksum (64 hex chars) is required.'
    };
  }

  const size = Number(sizeBytes);
  if (!Number.isFinite(size) || size <= 0) {
    return { ok: false, statusCode: 400, error: 'size_bytes must be a positive integer.' };
  }

  if (size > r2Config.maxFileBytes) {
    return {
      ok: false,
      statusCode: 413,
      error: `Backup file exceeds maximum allowed size of ${r2Config.maxFileBytes} bytes.`
    };
  }

  const quota = await resolveQuotaSummary({ backupRepo, backupDbFile, customerKey, r2Config });
  if (quota.used_bytes + size > quota.quota_bytes) {
    return {
      ok: false,
      statusCode: 413,
      error: 'Storage quota exceeded. Delete older cloud backups to free space.',
      quota
    };
  }

  const existingDuplicate = backupRepo
    ? await backupRepo.findUploadedBackupBySha(customerKey, normalizedSha)
    : Object.values(readJsonStore(backupDbFile, { backups: {} }).backups || {}).find(
        (b) => b.customerKey === customerKey && b.status === 'uploaded' && b.sha256 === normalizedSha
      );
  if (existingDuplicate) {
    return {
      ok: true,
      statusCode: 200,
      duplicate: true,
      backup_id: existingDuplicate.id,
      object_key: existingDuplicate.objectKey,
      quota
    };
  }

  const backupId = crypto.randomUUID();
  const objectKey = buildCustomerObjectKey(customerKey, safeName, backupId);
  const contentType = 'application/octet-stream';

  const uploadUrl = await presignR2Url({
    config: r2Config,
    method: 'PUT',
    objectKey,
    expiresInSeconds: r2Config.urlTtlSeconds,
    contentType,
    contentLength: size,
    now
  });

  const newRecord = {
    id: backupId,
    customerKey,
    objectKey,
    fileName: safeName,
    sizeBytes: size,
    sha256: normalizedSha,
    schemaVersion: Number(schemaVersion || 0),
    appVersion: String(appVersion || '0.1.0').trim(),
    deviceId: String(deviceId || 'unknown-device').trim(),
    createdAt: now.toISOString(),
    status: 'pending'
  };
  if (backupRepo) {
    await backupRepo.insertBackupRecord(newRecord);
  } else {
    const store = readJsonStore(backupDbFile, { backups: {} });
    store.backups[backupId] = newRecord;
    writeJsonStore(backupDbFile, store);
  }

  return {
    ok: true,
    statusCode: 200,
    backup_id: backupId,
    object_key: objectKey,
    upload_url: uploadUrl,
    expires_in_seconds: r2Config.urlTtlSeconds,
    required_headers: {
      'Content-Type': contentType,
      'Content-Length': String(size)
    },
    quota
  };
}

export async function confirmBackupUpload({
  backupRepo = null,
  backupDbFile,
  r2Config,
  customerKey,
  backupId,
  verifyRemote = true
}) {
  const store = backupRepo ? null : readJsonStore(backupDbFile, { backups: {} });
  const record = backupRepo ? await backupRepo.findBackupById(backupId) : store.backups?.[backupId];
  if (!record) {
    return { ok: false, statusCode: 404, error: 'Backup record not found.' };
  }
  if (record.customerKey !== customerKey) {
    return { ok: false, statusCode: 403, error: 'Forbidden: backup belongs to another customer.' };
  }

  if (verifyRemote && r2Config?.configured) {
    const head = await headR2Object({ config: r2Config, objectKey: record.objectKey });
    if (!head.exists) {
      return { ok: false, statusCode: 400, error: 'Uploaded object not found in R2 storage.' };
    }
    if (head.contentLength > 0 && head.contentLength !== record.sizeBytes) {
      return { ok: false, statusCode: 400, error: 'Uploaded object size mismatch.' };
    }
    const headerBytes = await readR2ObjectHeaderBytes({
      config: r2Config,
      objectKey: record.objectKey,
      byteCount: ENCRYPTED_MAGIC_HEADER.length
    });
    if (headerBytes.toString('ascii') !== ENCRYPTED_MAGIC_HEADER) {
      await deleteR2Object({ config: r2Config, objectKey: record.objectKey });
      if (backupRepo) {
        await backupRepo.deleteBackupRecord(backupId);
      } else {
        delete store.backups[backupId];
        writeJsonStore(backupDbFile, store);
      }
      return {
        ok: false,
        statusCode: 400,
        error: 'Rejected unencrypted upload: missing JWLENC1 encrypted envelope header.'
      };
    }
  }

  const confirmedAt = new Date().toISOString();
  if (backupRepo) {
    await backupRepo.updateBackupRecord(backupId, { status: 'uploaded', confirmedAt });
  } else {
    record.status = 'uploaded';
    record.confirmedAt = confirmedAt;
    writeJsonStore(backupDbFile, store);
  }

  return {
    ok: true,
    statusCode: 200,
    backup: {
      id: record.id,
      file_name: record.fileName,
      size_bytes: record.sizeBytes,
      sha256: record.sha256,
      schema_version: record.schemaVersion,
      created_at: record.createdAt,
      confirmed_at: confirmedAt
    },
    quota: await resolveQuotaSummary({ backupRepo, backupDbFile, customerKey, r2Config })
  };
}

export function listCustomerBackups({ backupDbFile, r2Config, customerKey }) {
  const rows = Object.values(readJsonStore(backupDbFile, { backups: {} }).backups || {})
    .filter((b) => b.customerKey === customerKey && b.status === 'uploaded')
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

  const backups = rows.map((b) => ({
    id: b.id,
    file_name: b.fileName,
    size_bytes: b.sizeBytes,
    sha256: b.sha256,
    schema_version: b.schemaVersion,
    app_version: b.appVersion || '0.1.0',
    device_id: b.deviceId || 'unknown-device',
    status: b.status,
    created_at: b.createdAt
  }));

  return {
    ok: true,
    statusCode: 200,
    backups,
    quota: buildQuotaSummary(rows, r2Config)
  };
}

export async function listCustomerBackupsAsync({
  backupRepo = null,
  backupDbFile,
  r2Config,
  customerKey
}) {
  if (!backupRepo) {
    return listCustomerBackups({ backupDbFile, r2Config, customerKey });
  }
  const rows = await backupRepo.listCustomerUploadedBackups(customerKey);
  const backups = rows.map((b) => ({
    id: b.id,
    file_name: b.fileName,
    size_bytes: b.sizeBytes,
    sha256: b.sha256,
    schema_version: b.schemaVersion,
    app_version: b.appVersion || '0.1.0',
    device_id: b.deviceId || 'unknown-device',
    status: b.status,
    created_at: b.createdAt
  }));
  return {
    ok: true,
    statusCode: 200,
    backups,
    quota: buildQuotaSummary(rows, r2Config)
  };
}

export async function createBackupDownloadUrl({
  backupRepo = null,
  backupDbFile,
  r2Config,
  customerKey,
  backupId,
  now = new Date()
}) {
  if (!r2Config?.configured) {
    return { ok: false, statusCode: 503, error: 'Cloud backup storage (R2) is not configured.' };
  }

  const record = backupRepo
    ? await backupRepo.findBackupById(backupId)
    : readJsonStore(backupDbFile, { backups: {} }).backups?.[backupId];
  if (!record) {
    return { ok: false, statusCode: 404, error: 'Backup not found.' };
  }
  if (record.customerKey !== customerKey) {
    return { ok: false, statusCode: 403, error: 'Forbidden: cannot access another customer backup.' };
  }
  if (record.status !== 'uploaded') {
    return { ok: false, statusCode: 409, error: 'Backup upload is not confirmed yet.' };
  }
  if (!record.objectKey.startsWith(`backups/${sanitizeSegment(customerKey, 'unknown')}/`)) {
    return { ok: false, statusCode: 403, error: 'Forbidden: invalid object scope.' };
  }

  const downloadUrl = await presignR2Url({
    config: r2Config,
    method: 'GET',
    objectKey: record.objectKey,
    expiresInSeconds: r2Config.urlTtlSeconds,
    now
  });

  return {
    ok: true,
    statusCode: 200,
    backup_id: record.id,
    file_name: record.fileName,
    size_bytes: record.sizeBytes,
    sha256: record.sha256,
    download_url: downloadUrl,
    expires_in_seconds: r2Config.urlTtlSeconds
  };
}

export async function deleteCustomerBackup({
  backupRepo = null,
  backupDbFile,
  r2Config,
  customerKey,
  backupId,
  deleteRemote = true
}) {
  const store = backupRepo ? null : readJsonStore(backupDbFile, { backups: {} });
  const record = backupRepo ? await backupRepo.findBackupById(backupId) : store.backups?.[backupId];
  if (!record) {
    return { ok: false, statusCode: 404, error: 'Backup not found.' };
  }
  if (record.customerKey !== customerKey) {
    return { ok: false, statusCode: 403, error: 'Forbidden: cannot delete another customer backup.' };
  }

  if (deleteRemote && r2Config?.configured) {
    await deleteR2Object({ config: r2Config, objectKey: record.objectKey });
  }

  if (backupRepo) {
    await backupRepo.deleteBackupRecord(backupId);
  } else {
    delete store.backups[backupId];
    writeJsonStore(backupDbFile, store);
  }

  return {
    ok: true,
    statusCode: 200,
    deleted_id: backupId,
    quota: await resolveQuotaSummary({ backupRepo, backupDbFile, customerKey, r2Config })
  };
}
