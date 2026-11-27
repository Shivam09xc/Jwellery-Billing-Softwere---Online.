import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { evaluateLicenseState, isValidLicenseKeyFormat } from '../licenseToken';

describe('Phase 15.3 – License Checker Format & Server-Signed Requirement', () => {
  it('validates expected JWL plan key formats and rejects malformed keys', () => {
    expect(isValidLicenseKeyFormat('JWL-1D-A1B2-C3D4-E5F6')).toBe(true);
    expect(isValidLicenseKeyFormat('JWL-30D-A1B2-C3D4-E5F6-0102')).toBe(true);
    expect(isValidLicenseKeyFormat('JWL-365D-FFFF-0000-ABCD-1234')).toBe(true);

    expect(isValidLicenseKeyFormat('JWL-99D-A1B2-C3D4-E5F6')).toBe(false);
    expect(isValidLicenseKeyFormat('FAKE-KEY-1234')).toBe(false);
    expect(isValidLicenseKeyFormat('')).toBe(false);
  });

  it('never considers a key valid merely from format without a genuine server-signed Ed25519 token', () => {
    const { publicKey } = crypto.generateKeyPairSync('ed25519');
    const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();

    // Passing a valid-looking key string as a token must fail verification
    const res = evaluateLicenseState({
      token: 'JWL-30D-A1B2-C3D4-E5F6-0102',
      publicKeyPem,
      currentMachineHash: 'device-1',
      nowMs: Date.now(),
      lastSeenMs: null
    });
    expect(res.status).toBe('INVALID');
  });
});
