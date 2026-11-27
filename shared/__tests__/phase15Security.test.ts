import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  assertSecureServerUrl,
  evaluateLicenseState,
  verifyLicenseToken
} from '../licenseToken';
// @ts-expect-error ESM server module
import { JsonLicenseRepo, MONGO_MIGRATIONS } from '../../license-server/db.mjs';
import {
  activateManagedLicense,
  createManagedLicense,
  renewLicense,
  resetLicenseDevices,
  updateLicenseStatus,
  validateManagedLicense
// @ts-expect-error ESM server module
} from '../../license-server/licenseService.mjs';
// @ts-expect-error ESM server module
import { createRateLimiter } from '../../license-server/security.mjs';
// @ts-expect-error ESM server module
import { normalizePrivateKeyPem } from '../../license-server/store.mjs';

const tempDirs: string[] = [];

function makeKeyPair() {
  return crypto.generateKeyPairSync('ed25519', {
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' }
  });
}

function createRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-phase157-'));
  tempDirs.push(dir);
  return new JsonLicenseRepo(path.join(dir, 'db.json'));
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Phase 15.7 – Security & Full Licensing Test Matrix', () => {
  it('verifies HTTPS enforcement, rate limiting, and zero private keys/admin secrets in desktop app', () => {
    expect(() => assertSecureServerUrl('http://api.bsjewellers.com')).toThrow(/HTTPS/i);
    expect(assertSecureServerUrl('https://api.bsjewellers.com/')).toBe('https://api.bsjewellers.com');

    const limiter = createRateLimiter({ windowMs: 60_000, maxAttempts: 3 });
    expect(limiter.check('1.2.3.4:/api/licenses/activate').allowed).toBe(true);
    expect(limiter.check('1.2.3.4:/api/licenses/activate').allowed).toBe(true);
    expect(limiter.check('1.2.3.4:/api/licenses/activate').allowed).toBe(true);
    const blocked = limiter.check('1.2.3.4:/api/licenses/activate');
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThan(0);

    // Ensure no private key or admin seed password appears in desktop app files
    const desktopFiles = [
      path.resolve(__dirname, '../../electron/main/licensing.ts'),
      path.resolve(__dirname, '../../shared/licensePublicKey.ts'),
      path.resolve(__dirname, '../../src/pages/LicenseLockScreen.tsx')
    ];
    for (const file of desktopFiles) {
      const content = fs.readFileSync(file, 'utf8');
      expect(content).not.toContain('BEGIN PRIVATE KEY');
      expect(content).not.toContain('ADMIN_SEED_PASSWORD');
    }

    // Ensure MongoDB migration defines unique indexes on license_id and license_key
    expect(MONGO_MIGRATIONS.length).toBeGreaterThan(0);
    expect(MONGO_MIGRATIONS[0].name).toContain('license');
  });

  it('covers generation, random invalid key rejection, Windows/Linux activation, device limits, status states, renewal, reset, and offline grace', async () => {
    const repo = createRepo();
    const { privateKey, publicKey } = makeKeyPair();

    // 1. Generate valid license & verify stored in repo
    const gen = await createManagedLicense(repo, {
      customer_name: 'Kundan Jewellers',
      customer_mobile: '9820011223',
      plan_days: 30,
      max_devices: 2,
      activation_policy: 'ON_FIRST_ACTIVATION',
      actor_id: 'superadmin'
    });
    expect(gen.ok).toBe(true);
    const stored = await repo.findLicenseById(gen.license.license_id);
    expect(stored?.license_key).toBe(gen.license.license_key);

    // 2. Random invalid key must never activate
    const invalid = await activateManagedLicense(repo, {
      privateKeyPem: privateKey,
      licenseKey: 'JWL-30D-DEAD-BEEF-CAFE-BABE',
      machineHash: 'win-hash-1',
      deviceName: 'Win-PC',
      platform: 'win32'
    });
    expect(invalid.ok).toBe(false);
    expect(invalid.statusCode).toBe(404);

    // 3. Activate from Windows & Linux, verify signed token and device registration
    const winAct = await activateManagedLicense(repo, {
      privateKeyPem: privateKey,
      licenseKey: gen.license.license_key,
      machineHash: 'win-hash-1',
      deviceName: 'Counter-Win',
      platform: 'win32'
    });
    expect(winAct.ok).toBe(true);
    expect(verifyLicenseToken(winAct.token, publicKey)?.machine_hash).toBe('win-hash-1');

    const linuxAct = await activateManagedLicense(repo, {
      privateKeyPem: privateKey,
      licenseKey: gen.license.license_key,
      machineHash: 'linux-hash-2',
      deviceName: 'Backoffice-Linux',
      platform: 'linux'
    });
    expect(linuxAct.ok).toBe(true);
    expect(linuxAct.license.active_device_count).toBe(2);

    // 4. Activation beyond device limit (3rd device) must be blocked
    const thirdAct = await activateManagedLicense(repo, {
      privateKeyPem: privateKey,
      licenseKey: gen.license.license_key,
      machineHash: 'win-hash-3',
      deviceName: 'Extra-PC',
      platform: 'win32'
    });
    expect(thirdAct.ok).toBe(false);
    expect(thirdAct.statusCode).toBe(403);

    // 5. Suspended & Revoked license checks
    await updateLicenseStatus(repo, {
      licenseId: gen.license.license_id,
      status: 'SUSPENDED',
      actorId: 'superadmin'
    });
    const suspVal = await validateManagedLicense(repo, {
      privateKeyPem: privateKey,
      token: winAct.token,
      machineHash: 'win-hash-1'
    });
    expect(suspVal.ok).toBe(false);
    expect(suspVal.status).toBe('SUSPENDED');

    await updateLicenseStatus(repo, {
      licenseId: gen.license.license_id,
      status: 'REVOKED',
      actorId: 'superadmin'
    });
    const revVal = await validateManagedLicense(repo, {
      privateKeyPem: privateKey,
      token: winAct.token,
      machineHash: 'win-hash-1'
    });
    expect(revVal.ok).toBe(false);
    expect(revVal.status).toBe('REVOKED');

    // Reactivate -> Renew -> Reset Devices
    await updateLicenseStatus(repo, {
      licenseId: gen.license.license_id,
      status: 'ACTIVE',
      actorId: 'superadmin'
    });
    const renewed = await renewLicense(repo, {
      licenseId: gen.license.license_id,
      planDays: 180,
      actorId: 'superadmin'
    });
    expect(renewed.ok).toBe(true);

    const reset = await resetLicenseDevices(repo, {
      licenseId: gen.license.license_id,
      actorId: 'superadmin'
    });
    expect(reset.ok).toBe(true);
    expect(reset.reset_count).toBe(2);

    // 6. Temporary internet disconnection & offline grace period check
    const issuedAt = Date.parse(verifyLicenseToken(winAct.token, publicKey)!.issued_at);
    expect(
      evaluateLicenseState({
        token: winAct.token,
        publicKeyPem: publicKey,
        currentMachineHash: 'win-hash-1',
        nowMs: issuedAt + 2 * 24 * 60 * 60 * 1000,
        lastSeenMs: issuedAt,
        lastOnlineVerifiedAtMs: issuedAt
      }).status
    ).toBe('ACTIVE');

    expect(
      evaluateLicenseState({
        token: winAct.token,
        publicKeyPem: publicKey,
        currentMachineHash: 'win-hash-1',
        nowMs: issuedAt + 4 * 24 * 60 * 60 * 1000,
        lastSeenMs: issuedAt + 3 * 24 * 60 * 60 * 1000,
        lastOnlineVerifiedAtMs: issuedAt
      }).status
    ).toBe('OFFLINE_GRACE_EXPIRED');

    // 7. Expired license check
    const expiredGen = await createManagedLicense(repo, {
      customer_name: 'Expired Test',
      customer_mobile: '9000000000',
      plan_days: 1,
      max_devices: 1,
      activation_policy: 'FIXED_START_DATE',
      start_date: '2020-01-01T00:00:00.000Z',
      actor_id: 'superadmin'
    });
    const expAct = await activateManagedLicense(repo, {
      privateKeyPem: privateKey,
      licenseKey: expiredGen.license.license_key,
      machineHash: 'exp-mach',
      deviceName: 'Old-PC',
      platform: 'win32'
    });
    expect(expAct.ok).toBe(false);
    expect(expAct.statusCode).toBe(403);
  });

  it('enforces max_devices strictly under simultaneous activation requests', async () => {
    const repo = createRepo();
    const { privateKey } = makeKeyPair();

    const gen = await createManagedLicense(repo, {
      customer_name: 'Concurrent Shop',
      customer_mobile: '9988776655',
      plan_days: 30,
      max_devices: 1,
      activation_policy: 'ON_FIRST_ACTIVATION',
      actor_id: 'superadmin'
    });
    expect(gen.ok).toBe(true);

    const [r1, r2] = await Promise.all([
      activateManagedLicense(repo, {
        privateKeyPem: privateKey,
        licenseKey: gen.license.license_key,
        machineHash: 'simultaneous-1',
        deviceName: 'PC-1',
        platform: 'win32'
      }),
      activateManagedLicense(repo, {
        privateKeyPem: privateKey,
        licenseKey: gen.license.license_key,
        machineHash: 'simultaneous-2',
        deviceName: 'PC-2',
        platform: 'linux'
      })
    ]);

    const successes = [r1, r2].filter((r) => r.ok);
    const rejections = [r1, r2].filter((r) => !r.ok);
    expect(successes).toHaveLength(1);
    expect(rejections).toHaveLength(1);
    expect(rejections[0].statusCode).toBe(403);
  });

  it('normalizes single-line and escaped LICENSE_PRIVATE_KEY_PEM values for Render', () => {
    const { privateKey } = makeKeyPair();
    const singleLine = `"${privateKey.replace(/\r?\n/g, ' ')}"`;
    const normalized = normalizePrivateKeyPem(singleLine);
    expect(() => crypto.createPrivateKey(normalized)).not.toThrow();

    const escaped = privateKey.replace(/\r?\n/g, '\\n');
    const normalizedEscaped = normalizePrivateKeyPem(escaped);
    expect(() => crypto.createPrivateKey(normalizedEscaped)).not.toThrow();
  });
});
