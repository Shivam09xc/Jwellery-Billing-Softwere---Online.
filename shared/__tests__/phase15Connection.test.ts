import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { assertSecureServerUrl } from '../licenseToken';
// @ts-expect-error ESM server module
import { JsonLicenseRepo } from '../../license-server/db.mjs';
import {
  activateManagedLicense,
  createManagedLicense,
  deactivateClientDevice,
  resetLicenseDevices
// @ts-expect-error ESM server module
} from '../../license-server/licenseService.mjs';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Phase 15.4 – Online Connection, HTTPS & Device Reset/Deactivate', () => {
  it('enforces HTTPS for remote servers while allowing localhost for local development', () => {
    expect(assertSecureServerUrl('https://license.bsjewellers.com/')).toBe(
      'https://license.bsjewellers.com'
    );
    expect(assertSecureServerUrl('http://localhost:4100')).toBe('http://localhost:4100');
    expect(assertSecureServerUrl('http://127.0.0.1:4100')).toBe('http://127.0.0.1:4100');
    expect(() => assertSecureServerUrl('http://license.bsjewellers.com')).toThrow(/HTTPS is required/);
  });

  it('supports client device deactivation and admin reset-device', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jewel-p15-4-'));
    tempDirs.push(dir);
    const repo = new JsonLicenseRepo(path.join(dir, 'license-db.json'));
    const { privateKey } = crypto.generateKeyPairSync('ed25519');
    const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

    const created = await createManagedLicense(repo, {
      customer_name: 'Multi Device Shop',
      plan_days: 30,
      max_devices: 2
    });
    const licId = created.license.license_id;
    const key = created.license.license_key;

    const act1 = await activateManagedLicense(repo, {
      privateKeyPem,
      licenseKey: key,
      machineHash: 'dev-1'
    });
    await activateManagedLicense(repo, {
      privateKeyPem,
      licenseKey: key,
      machineHash: 'dev-2'
    });

    // Client self-deactivate dev-1
    const deact = await deactivateClientDevice(repo, {
      privateKeyPem,
      token: act1.token,
      machineHash: 'dev-1'
    });
    expect(deact.ok).toBe(true);
    expect(deact.license.active_device_count).toBe(1);

    // Admin reset all remaining devices
    const reset = await resetLicenseDevices(repo, { licenseId: licId, actorId: 'admin' });
    expect(reset.ok).toBe(true);
    expect(reset.reset_count).toBe(1);
    expect(reset.license.active_device_count).toBe(0);
  });
});
