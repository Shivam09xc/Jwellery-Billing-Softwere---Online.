import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  evaluateLicenseState,
  LICENSE_PLAN_DAYS,
  signLicenseToken,
  verifyLicenseToken
} from '../licenseToken';
// @ts-expect-error ESM JS server store tested directly
import { activateLicenseKey, generateLicenseKey } from '../../license-server/store.mjs';

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
});

const tempDirs: string[] = [];

function makeTempDbFile(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jwl-lic-test-'));
  tempDirs.push(dir);
  return path.join(dir, 'licenses.json');
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Ed25519 licensing & server activation', () => {
  it('generates keys for 1, 7, 30, 180, and 365-day plans and enforces one key per machine', () => {
    const dbFile = makeTempDbFile();
    const machineA = 'sha256-machine-A';
    const machineB = 'sha256-machine-B';
    const now = new Date('2026-11-25T10:00:00.000Z');

    for (const plan of LICENSE_PLAN_DAYS) {
      const record = generateLicenseKey(dbFile, plan);
      expect(record.plan_days).toBe(plan);

      const actA = activateLicenseKey({
        dbFile,
        privateKeyPem: privateKey,
        licenseKey: record.key,
        machineHash: machineA,
        now
      });
      expect(actA.ok).toBe(true);
      expect(actA.token).toBeTruthy();

      const verified = verifyLicenseToken(actA.token, publicKey);
      expect(verified?.plan_days).toBe(plan);
      expect(verified?.machine_hash).toBe(machineA);

      // Re-activating same key on same machine succeeds
      const actASecond = activateLicenseKey({
        dbFile,
        privateKeyPem: privateKey,
        licenseKey: record.key,
        machineHash: machineA,
        now
      });
      expect(actASecond.ok).toBe(true);

      // Activating same key on a different machine is rejected
      const actB = activateLicenseKey({
        dbFile,
        privateKeyPem: privateKey,
        licenseKey: record.key,
        machineHash: machineB,
        now
      });
      expect(actB.ok).toBe(false);
      expect(actB.statusCode).toBe(403);
    }
  });

  it('detects expiry, machine mismatch, and clock rollback offline', () => {
    const issued = new Date('2026-11-25T10:00:00.000Z');
    const expires = new Date('2026-12-02T10:00:00.000Z'); // 7 days
    const token = signLicenseToken(
      {
        key: 'JWL-7D-1111-2222-3333',
        plan_days: 7,
        machine_hash: 'machine-1',
        issued_at: issued.toISOString(),
        expires_at: expires.toISOString()
      },
      privateKey
    );

    // Active within window
    const active = evaluateLicenseState({
      token,
      publicKeyPem: publicKey,
      currentMachineHash: 'machine-1',
      nowMs: Date.parse('2026-11-28T10:00:00.000Z'),
      lastSeenMs: Date.parse('2026-11-27T10:00:00.000Z')
    });
    expect(active.status).toBe('ACTIVE');

    // Machine mismatch
    const mismatch = evaluateLicenseState({
      token,
      publicKeyPem: publicKey,
      currentMachineHash: 'machine-2',
      nowMs: Date.parse('2026-11-28T10:00:00.000Z'),
      lastSeenMs: null
    });
    expect(mismatch.status).toBe('MACHINE_MISMATCH');

    // Clock rollback (> 5 min behind lastSeenMs)
    const rollback = evaluateLicenseState({
      token,
      publicKeyPem: publicKey,
      currentMachineHash: 'machine-1',
      nowMs: Date.parse('2026-11-26T10:00:00.000Z'),
      lastSeenMs: Date.parse('2026-11-28T10:00:00.000Z')
    });
    expect(rollback.status).toBe('CLOCK_ROLLBACK');

    // Expired
    const expired = evaluateLicenseState({
      token,
      publicKeyPem: publicKey,
      currentMachineHash: 'machine-1',
      nowMs: Date.parse('2026-12-03T10:00:00.000Z'),
      lastSeenMs: Date.parse('2026-12-01T10:00:00.000Z')
    });
    expect(expired.status).toBe('EXPIRED');
  });
});
