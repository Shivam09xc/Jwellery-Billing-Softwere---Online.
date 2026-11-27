import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_OFFLINE_GRACE_DAYS,
  evaluateLicenseState,
  signLicenseToken
} from '../licenseToken';

function makeKeyPair() {
  return crypto.generateKeyPairSync('ed25519', {
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' }
  });
}

describe('Phase 15.6 – Device Binding & Offline Grace Support', () => {
  it('enforces the default 3-day offline grace period and allows configurable grace periods', () => {
    expect(DEFAULT_OFFLINE_GRACE_DAYS).toBe(3);

    const { privateKey, publicKey } = makeKeyPair();
    const baseMs = Date.parse('2026-11-01T00:00:00.000Z');
    const expiresMs = Date.parse('2026-12-01T00:00:00.000Z');
    const token = signLicenseToken(
      {
        key: 'JWL-30D-AAAA-BBBB-CCCC-DDDD',
        plan_days: 30,
        machine_hash: 'device-hash-01',
        issued_at: new Date(baseMs).toISOString(),
        expires_at: new Date(expiresMs).toISOString()
      },
      privateKey
    );

    // Within 3 days offline -> ACTIVE
    const withinGrace = evaluateLicenseState({
      token,
      publicKeyPem: publicKey,
      currentMachineHash: 'device-hash-01',
      nowMs: baseMs + 2 * 24 * 60 * 60 * 1000,
      lastSeenMs: baseMs + 24 * 60 * 60 * 1000,
      lastOnlineVerifiedAtMs: baseMs
    });
    expect(withinGrace.status).toBe('ACTIVE');

    // Past 3 days offline -> OFFLINE_GRACE_EXPIRED
    const pastDefaultGrace = evaluateLicenseState({
      token,
      publicKeyPem: publicKey,
      currentMachineHash: 'device-hash-01',
      nowMs: baseMs + 4 * 24 * 60 * 60 * 1000,
      lastSeenMs: baseMs + 3 * 24 * 60 * 60 * 1000,
      lastOnlineVerifiedAtMs: baseMs
    });
    expect(pastDefaultGrace.status).toBe('OFFLINE_GRACE_EXPIRED');

    // Configurable 7-day grace period -> still ACTIVE at day 4
    const customGrace = evaluateLicenseState({
      token,
      publicKeyPem: publicKey,
      currentMachineHash: 'device-hash-01',
      nowMs: baseMs + 4 * 24 * 60 * 60 * 1000,
      lastSeenMs: baseMs + 3 * 24 * 60 * 60 * 1000,
      lastOnlineVerifiedAtMs: baseMs,
      offlineGraceDays: 7
    });
    expect(customGrace.status).toBe('ACTIVE');
  });

  it('detects suspicious clock rollbacks against both lastSeenMs and server issued_at', () => {
    const { privateKey, publicKey } = makeKeyPair();
    const issuedMs = Date.parse('2026-11-10T12:00:00.000Z');
    const token = signLicenseToken(
      {
        key: 'JWL-30D-1111-2222-3333-4444',
        plan_days: 30,
        machine_hash: 'device-hash-02',
        issued_at: new Date(issuedMs).toISOString(),
        expires_at: '2026-12-10T12:00:00.000Z'
      },
      privateKey
    );

    const beforeIssued = evaluateLicenseState({
      token,
      publicKeyPem: publicKey,
      currentMachineHash: 'device-hash-02',
      nowMs: issuedMs - 60 * 60 * 1000,
      lastSeenMs: null
    });
    expect(beforeIssued.status).toBe('CLOCK_ROLLBACK');

    const beforeLastSeen = evaluateLicenseState({
      token,
      publicKeyPem: publicKey,
      currentMachineHash: 'device-hash-02',
      nowMs: issuedMs + 30 * 60 * 1000,
      lastSeenMs: issuedMs + 2 * 60 * 60 * 1000
    });
    expect(beforeLastSeen.status).toBe('CLOCK_ROLLBACK');
  });
});
