import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error ESM server module
import { JsonLicenseRepo } from '../../license-server/db.mjs';
import {
  activateManagedLicense,
  changeDeviceLimit,
  createManagedLicense,
  extendLicenseExpiry,
  renewLicense,
  resetLicenseDevices,
  updateLicenseStatus
// @ts-expect-error ESM server module
} from '../../license-server/licenseService.mjs';

function makePrivateKeyPem() {
  const { privateKey } = crypto.generateKeyPairSync('ed25519', {
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' }
  });
  return privateKey;
}

const tempDirs: string[] = [];

function createTestRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-phase155-'));
  tempDirs.push(dir);
  return new JsonLicenseRepo(path.join(dir, 'db.json'));
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop();
    if (d) fs.rmSync(d, { recursive: true, force: true });
  }
});

describe('Phase 15.5 – License Management & Audit Logging', () => {
  it('renews, extends, changes device limit, suspends/revokes/reactivates without silently altering validity dates', async () => {
    const repo = createTestRepo();
    const privateKeyPem = makePrivateKeyPem();

    const created = await createManagedLicense(repo, {
      customer_name: 'Ratan Jewellers',
      customer_mobile: '9876543210',
      plan_days: 30,
      max_devices: 2,
      activation_policy: 'ON_FIRST_ACTIVATION',
      actor_id: 'admin1'
    });
    expect(created.ok).toBe(true);
    const licId = created.license.license_id;

    // Extending an unactivated ON_FIRST_ACTIVATION license by extraDays alone must NOT invent a date
    const badExtend = await extendLicenseExpiry(repo, { licenseId: licId, extraDays: 10, actorId: 'admin1' });
    expect(badExtend.ok).toBe(false);
    expect(badExtend.statusCode).toBe(400);

    // Activate on device 1
    const act1 = await activateManagedLicense(repo, {
      licenseKey: created.license.license_key,
      machineHash: 'mach-01',
      deviceName: 'Counter-1',
      platform: 'win32',
      privateKeyPem
    });
    expect(act1.ok).toBe(true);
    const originalExpires = act1.license.expires_at;

    // Change device limit preserves expires_at
    const limitRes = await changeDeviceLimit(repo, { licenseId: licId, maxDevices: 5, actorId: 'admin1' });
    expect(limitRes.ok).toBe(true);
    expect(limitRes.license.max_devices).toBe(5);
    expect(limitRes.license.expires_at).toBe(originalExpires);

    // Suspend & Reactivate preserves expires_at
    await updateLicenseStatus(repo, { licenseId: licId, status: 'SUSPENDED', actorId: 'admin1', reason: 'Hold' });
    const reactRes = await updateLicenseStatus(repo, { licenseId: licId, status: 'ACTIVE', actorId: 'admin1' });
    expect(reactRes.ok).toBe(true);
    expect(reactRes.license.expires_at).toBe(originalExpires);

    // Renew with 180-day plan extends expiry
    const renewRes = await renewLicense(repo, { licenseId: licId, planDays: 180, actorId: 'admin1' });
    expect(renewRes.ok).toBe(true);
    expect(renewRes.license.plan_days).toBe(180);
    expect(Date.parse(renewRes.license.expires_at)).toBeGreaterThan(Date.parse(originalExpires));

    // Reset devices & verify audit log records every admin action
    const resetRes = await resetLicenseDevices(repo, { licenseId: licId, actorId: 'admin1' });
    expect(resetRes.ok).toBe(true);
    expect(resetRes.reset_count).toBe(1);

    const logs = await repo.listAuditLogs({ license_id: licId, limit: 50 });
    const actions = logs.map((l: { action: string }) => l.action);
    expect(actions).toContain('DEVICE_LIMIT_CHANGED');
    expect(actions).toContain('SUSPENDED');
    expect(actions).toContain('REACTIVATED');
    expect(actions).toContain('RENEWED');
    expect(actions).toContain('DEVICES_RESET');
  });

  it('blocks reactivating an already-expired license without explicit renewal/extension', async () => {
    const repo = createTestRepo();
    const privateKeyPem = makePrivateKeyPem();

    const created = await createManagedLicense(repo, {
      customer_name: 'Old Shop',
      customer_mobile: '9111222333',
      plan_days: 7,
      max_devices: 1,
      activation_policy: 'FIXED_START_DATE',
      start_date: '2020-01-01T00:00:00.000Z',
      actor_id: 'admin1'
    });
    expect(created.ok).toBe(true);
    const licId = created.license.license_id;

    await updateLicenseStatus(repo, { licenseId: licId, status: 'REVOKED', actorId: 'admin1' });
    const reactivateExpired = await updateLicenseStatus(repo, {
      licenseId: licId,
      status: 'ACTIVE',
      actorId: 'admin1'
    });
    expect(reactivateExpired.ok).toBe(false);
    expect(reactivateExpired.statusCode).toBe(409);

    // Unused privateKeyPem reference guard
    expect(typeof privateKeyPem).toBe('string');
  });
});
