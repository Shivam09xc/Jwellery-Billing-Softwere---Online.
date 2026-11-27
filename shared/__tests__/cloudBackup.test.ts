import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error ESM server module
import { activateLicenseKey, generateLicenseKey } from '../../license-server/store.mjs';
// @ts-expect-error ESM server module
import { getR2ConfigFromEnv, presignR2Url } from '../../license-server/r2.mjs';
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
const SAMPLE_SHA = 'a'.repeat(64);
const SAMPLE_SHA_2 = 'b'.repeat(64);

function createTestEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jewel-r2-test-'));
  tempDirs.push(dir);
  const dbFile = path.join(dir, 'licenses.json');
  const backupDbFile = path.join(dir, 'cloud-backups.json');

  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

  const r2Config = getR2ConfigFromEnv({
    R2_ACCOUNT_ID: 'acc_test_123',
    R2_ACCESS_KEY_ID: 'r2_key_test',
    R2_SECRET_ACCESS_KEY: 'r2_secret_test',
    R2_BUCKET_NAME: 'bs-jewellers-backups',
    R2_REGION: 'auto',
    CLOUD_BACKUP_MAX_FILE_BYTES: '1000',
    CLOUD_BACKUP_QUOTA_BYTES: '1500',
    CLOUD_BACKUP_URL_TTL_SECONDS: '300'
  });

  const recA = generateLicenseKey(dbFile, 30);
  const actA = activateLicenseKey({
    dbFile,
    privateKeyPem,
    licenseKey: recA.key,
    machineHash: 'machine-a-hash'
  });

  const recB = generateLicenseKey(dbFile, 365);
  const actB = activateLicenseKey({
    dbFile,
    privateKeyPem,
    licenseKey: recB.key,
    machineHash: 'machine-b-hash'
  });

  return { dbFile, backupDbFile, privateKeyPem, r2Config, recA, actA, recB, actB };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Cloudflare R2 Cloud Backup Infrastructure (@aws-sdk/client-s3)', () => {
  it('generates short-lived presigned URLs via @aws-sdk/s3-request-presigner', async () => {
    const { r2Config } = createTestEnv();
    const urlStr = await presignR2Url({
      config: r2Config,
      method: 'PUT',
      objectKey: 'backups/JWL-30D-TEST/b1_backup.jwlbackup.enc',
      expiresInSeconds: 300,
      contentType: 'application/octet-stream',
      contentLength: 512
    });

    const parsed = new URL(urlStr);
    expect(parsed.origin).toBe('https://acc_test_123.r2.cloudflarestorage.com');
    expect(parsed.pathname).toBe('/bs-jewellers-backups/backups/JWL-30D-TEST/b1_backup.jwlbackup.enc');
    expect(parsed.searchParams.get('X-Amz-Algorithm')).toBe('AWS4-HMAC-SHA256');
    expect(parsed.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(parsed.searchParams.get('X-Amz-Credential')).toContain('/auto/s3/aws4_request');
    expect(parsed.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('rejects unencrypted .db filenames and invalid sha256 checksums', async () => {
    const { backupDbFile, r2Config, recA } = createTestEnv();

    const unencrypted = await createBackupUploadUrl({
      backupDbFile,
      r2Config,
      customerKey: recA.key,
      fileName: 'plain.db',
      sizeBytes: 500,
      sha256: SAMPLE_SHA
    });
    expect(unencrypted.ok).toBe(false);
    expect(unencrypted.statusCode).toBe(400);

    const badSha = await createBackupUploadUrl({
      backupDbFile,
      r2Config,
      customerKey: recA.key,
      fileName: 'valid.jwlbackup.enc',
      sizeBytes: 500,
      sha256: 'not-a-sha'
    });
    expect(badSha.ok).toBe(false);
    expect(badSha.statusCode).toBe(400);
  });

  it('authenticates valid license tokens and rejects invalid or mismatched machine requests', () => {
    const { dbFile, privateKeyPem, actA } = createTestEnv();

    const okAuth = authenticateBackupRequest({
      dbFile,
      privateKeyPem,
      authHeader: `Bearer ${actA.token}`,
      machineHash: 'machine-a-hash'
    });
    expect(okAuth.ok).toBe(true);

    const missing = authenticateBackupRequest({
      dbFile,
      privateKeyPem,
      authHeader: '',
      machineHash: 'machine-a-hash'
    });
    expect(missing.ok).toBe(false);
    expect(missing.statusCode).toBe(401);

    const wrongMachine = authenticateBackupRequest({
      dbFile,
      privateKeyPem,
      authHeader: `Bearer ${actA.token}`,
      machineHash: 'other-machine'
    });
    expect(wrongMachine.ok).toBe(false);
    expect(wrongMachine.statusCode).toBe(403);
  });

  it('isolates backups per customer and prevents cross-customer access', async () => {
    const { backupDbFile, r2Config, recA, recB } = createTestEnv();

    const safeKey = buildCustomerObjectKey(recA.key, '../evil/../../secret.jwlbackup.enc', 'b1');
    expect(safeKey).toBe(`backups/${recA.key}/b1_secret.jwlbackup.enc`);

    const upA = await createBackupUploadUrl({
      backupDbFile,
      r2Config,
      customerKey: recA.key,
      fileName: 'shop-a.jwlbackup.enc',
      sizeBytes: 600,
      sha256: SAMPLE_SHA
    });
    expect(upA.ok).toBe(true);
    expect(upA.object_key?.startsWith(`backups/${recA.key}/`)).toBe(true);

    const confirmByB = await confirmBackupUpload({
      backupDbFile,
      r2Config,
      customerKey: recB.key,
      backupId: upA.backup_id,
      verifyRemote: false
    });
    expect(confirmByB.ok).toBe(false);
    expect(confirmByB.statusCode).toBe(403);

    const confirmByA = await confirmBackupUpload({
      backupDbFile,
      r2Config,
      customerKey: recA.key,
      backupId: upA.backup_id,
      verifyRemote: false
    });
    expect(confirmByA.ok).toBe(true);

    const dlByB = await createBackupDownloadUrl({
      backupDbFile,
      r2Config,
      customerKey: recB.key,
      backupId: upA.backup_id
    });
    expect(dlByB.ok).toBe(false);
    expect(dlByB.statusCode).toBe(403);

    const delByB = await deleteCustomerBackup({
      backupDbFile,
      r2Config,
      customerKey: recB.key,
      backupId: upA.backup_id,
      deleteRemote: false
    });
    expect(delByB.ok).toBe(false);
    expect(delByB.statusCode).toBe(403);

    expect(listCustomerBackups({ backupDbFile, r2Config, customerKey: recB.key }).backups).toHaveLength(0);
    expect(listCustomerBackups({ backupDbFile, r2Config, customerKey: recA.key }).backups).toHaveLength(1);

    const dlByA = await createBackupDownloadUrl({
      backupDbFile,
      r2Config,
      customerKey: recA.key,
      backupId: upA.backup_id
    });
    expect(dlByA.ok).toBe(true);
    expect(dlByA.expires_in_seconds).toBe(300);
  });

  it('enforces max file size and per-customer storage quotas', async () => {
    const { backupDbFile, r2Config, recA } = createTestEnv();

    const tooLarge = await createBackupUploadUrl({
      backupDbFile,
      r2Config,
      customerKey: recA.key,
      fileName: 'huge.jwlbackup.enc',
      sizeBytes: 1200,
      sha256: SAMPLE_SHA
    });
    expect(tooLarge.ok).toBe(false);
    expect(tooLarge.statusCode).toBe(413);

    const first = await createBackupUploadUrl({
      backupDbFile,
      r2Config,
      customerKey: recA.key,
      fileName: 'first.jwlbackup.enc',
      sizeBytes: 900,
      sha256: SAMPLE_SHA
    });
    expect(first.ok).toBe(true);
    await confirmBackupUpload({
      backupDbFile,
      r2Config,
      customerKey: recA.key,
      backupId: first.backup_id,
      verifyRemote: false
    });

    const overQuota = await createBackupUploadUrl({
      backupDbFile,
      r2Config,
      customerKey: recA.key,
      fileName: 'second.jwlbackup.enc',
      sizeBytes: 700,
      sha256: SAMPLE_SHA_2
    });
    expect(overQuota.ok).toBe(false);
    expect(overQuota.statusCode).toBe(413);

    await deleteCustomerBackup({
      backupDbFile,
      r2Config,
      customerKey: recA.key,
      backupId: first.backup_id,
      deleteRemote: false
    });

    const afterFree = await createBackupUploadUrl({
      backupDbFile,
      r2Config,
      customerKey: recA.key,
      fileName: 'second.jwlbackup.enc',
      sizeBytes: 700,
      sha256: SAMPLE_SHA_2
    });
    expect(afterFree.ok).toBe(true);
  });
});
