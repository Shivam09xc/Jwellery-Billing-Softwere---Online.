import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error ESM server module
import { JsonLicenseRepo } from '../../license-server/db.mjs';
import {
  activateManagedLicense,
  authenticateAdmin,
  createManagedLicense,
  deactivateDevice,
  deleteManagedLicense,
  extendLicenseExpiry,
  generateSecureLicenseKey,
  seedDefaultAdmin,
  updateLicenseStatus,
  validateManagedLicense
// @ts-expect-error ESM server module
} from '../../license-server/licenseService.mjs';

const tempDirs: string[] = [];

function setupBackend() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jewel-p15-1-'));
  tempDirs.push(dir);
  const repo = new JsonLicenseRepo(path.join(dir, 'license-db-v2.json'));
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  return { repo, privateKeyPem };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Phase 15.1 – Central License Backend', () => {
  it('generates unique cryptographically secure keys across all supported plans', async () => {
    const { repo } = setupBackend();
    const plans = [1, 7, 30, 180, 365];
    const seen = new Set<string>();

    for (const planDays of plans) {
      const res = await createManagedLicense(repo, {
        customer_name: `Shop ${planDays}`,
        customer_mobile: `987654321${planDays % 10}`,
        customer_email: `shop${planDays}@example.com`,
        plan_days: planDays,
        max_devices: 2
      });
      expect(res.ok).toBe(true);
      expect(res.license.license_key).toMatch(new RegExp(`^JWL-${planDays}D-[0-9A-F]{4}-[0-9A-F]{4}-`));
      expect(seen.has(res.license.license_key)).toBe(false);
      seen.add(res.license.license_key);
    }

    // Direct duplicate insert must be rejected by unique constraint
    const key = generateSecureLicenseKey(30);
    await repo.insertLicense({
      license_id: 'LIC-1',
      license_key: key,
      customer_id: 'C1',
      customer_name: 'A',
      customer_mobile: '',
      customer_email: '',
      plan_days: 30,
      plan_label: '1 Month',
      created_at: new Date().toISOString(),
      activated_at: null,
      expires_at: null,
      status: 'UNACTIVATED',
      max_devices: 1,
      active_device_count: 0
    });
    await expect(
      repo.insertLicense({
        license_id: 'LIC-2',
        license_key: key,
        customer_id: 'C2',
        customer_name: 'B',
        customer_mobile: '',
        customer_email: '',
        plan_days: 30,
        plan_label: '1 Month',
        created_at: new Date().toISOString(),
        activated_at: null,
        expires_at: null,
        status: 'UNACTIVATED',
        max_devices: 1,
        active_device_count: 0
      })
    ).rejects.toThrow(/Duplicate/);
  });

  it('enforces max_devices, device deactivation, suspension, and server-side validation', async () => {
    const { repo, privateKeyPem } = setupBackend();

    const created = await createManagedLicense(repo, {
      customer_name: 'B.S Jewellers Test',
      customer_mobile: '9998887776',
      plan_days: 30,
      max_devices: 1
    });
    const key = created.license.license_key;
    const licId = created.license.license_id;

    // Activate on Device 1
    const act1 = await activateManagedLicense(repo, {
      privateKeyPem,
      licenseKey: key,
      machineHash: 'device-1',
      deviceName: 'Counter PC',
      platform: 'win32'
    });
    expect(act1.ok).toBe(true);
    expect(act1.license.active_device_count).toBe(1);

    // Re-activating same Device 1 succeeds without consuming extra slot
    const react1 = await activateManagedLicense(repo, {
      privateKeyPem,
      licenseKey: key,
      machineHash: 'device-1'
    });
    expect(react1.ok).toBe(true);

    // Device 2 rejected (max_devices = 1)
    const act2 = await activateManagedLicense(repo, {
      privateKeyPem,
      licenseKey: key,
      machineHash: 'device-2'
    });
    expect(act2.ok).toBe(false);
    expect(act2.statusCode).toBe(403);

    // Server-side validation passes while ACTIVE
    const valOk = await validateManagedLicense(repo, {
      privateKeyPem,
      token: act1.token,
      machineHash: 'device-1'
    });
    expect(valOk.ok).toBe(true);

    // Suspend -> server-side validation fails immediately (never trusts client token alone)
    await updateLicenseStatus(repo, { licenseId: licId, status: 'SUSPENDED', reason: 'Unpaid' });
    const valSuspended = await validateManagedLicense(repo, {
      privateKeyPem,
      token: act1.token,
      machineHash: 'device-1'
    });
    expect(valSuspended.ok).toBe(false);
    expect(valSuspended.status).toBe('SUSPENDED');

    // Resume + Extend + Deactivate Device 1 -> Device 2 can now activate
    await updateLicenseStatus(repo, { licenseId: licId, status: 'ACTIVE' });
    const ext = await extendLicenseExpiry(repo, { licenseId: licId, extraDays: 15 });
    expect(ext.ok).toBe(true);

    await deactivateDevice(repo, { licenseId: licId, machineHash: 'device-1' });
    const act2After = await activateManagedLicense(repo, {
      privateKeyPem,
      licenseKey: key,
      machineHash: 'device-2',
      deviceName: 'Linux Terminal',
      platform: 'linux'
    });
    expect(act2After.ok).toBe(true);
  });

  it('authenticates admin users and records complete audit history', async () => {
    const { repo, privateKeyPem } = setupBackend();
    await seedDefaultAdmin(repo, 'secret-pass');

    const badLogin = await authenticateAdmin(repo, {
      username: 'admin',
      password: 'wrong',
      privateKeyPem
    });
    expect(badLogin.ok).toBe(false);

    const okLogin = await authenticateAdmin(repo, {
      username: 'admin',
      password: 'secret-pass',
      privateKeyPem
    });
    expect(okLogin.ok).toBe(true);
    expect(okLogin.token).toBeTruthy();

    const created = await createManagedLicense(repo, {
      customer_name: 'Audit Shop',
      plan_days: 365,
      actor_id: 'admin'
    });
    await deleteManagedLicense(repo, {
      licenseId: created.license.license_id,
      actorId: 'admin'
    });

    const logs = await repo.listAuditLogs({ license_id: created.license.license_id });
    expect(logs.map((l: { action: string }) => l.action)).toEqual(['DELETED', 'CREATED']);
  });
});
