import crypto from 'node:crypto';
import {
  DEFAULT_OFFLINE_GRACE_DAYS,
  LICENSE_PLAN_DAYS,
  assertSecureServerUrl,
  isValidLicenseKeyFormat,
  type LicensePlanDays,
  type LicenseServerDetails,
  type LicenseStatus,
  type LicenseTokenPayload,
  type LicenseValidationResult
} from './licenseCommon';

export {
  DEFAULT_OFFLINE_GRACE_DAYS,
  LICENSE_PLAN_DAYS,
  assertSecureServerUrl,
  isValidLicenseKeyFormat,
  type LicensePlanDays,
  type LicenseServerDetails,
  type LicenseStatus,
  type LicenseTokenPayload,
  type LicenseValidationResult
};

const CLOCK_ROLLBACK_TOLERANCE_MS = 5 * 60 * 1000; // 5 minutes

export function signLicenseToken(payload: LicenseTokenPayload, privateKeyPem: string): string {
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.sign(null, Buffer.from(payloadB64, 'utf8'), privateKeyPem);
  return `${payloadB64}.${sig.toString('base64url')}`;
}

export function verifyLicenseToken(
  token: string,
  publicKeyPem: string
): LicenseTokenPayload | null {
  const parts = token.trim().split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  try {
    const sigBuf = Buffer.from(sigB64, 'base64url');
    const valid = crypto.verify(null, Buffer.from(payloadB64, 'utf8'), publicKeyPem, sigBuf);
    if (!valid) return null;

    const parsed = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8')
    ) as LicenseTokenPayload;
    if (
      !parsed.key ||
      !parsed.machine_hash ||
      !parsed.issued_at ||
      !parsed.expires_at ||
      !LICENSE_PLAN_DAYS.includes(parsed.plan_days)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function evaluateLicenseState(params: {
  token: string | null;
  publicKeyPem: string;
  currentMachineHash: string;
  nowMs: number;
  lastSeenMs: number | null;
  lastOnlineVerifiedAtMs?: number | null;
  offlineGraceDays?: number;
}): LicenseValidationResult {
  const {
    token,
    publicKeyPem,
    currentMachineHash,
    nowMs,
    lastSeenMs,
    lastOnlineVerifiedAtMs = null,
    offlineGraceDays = DEFAULT_OFFLINE_GRACE_DAYS
  } = params;

  if (!token || !token.trim()) {
    return {
      status: 'UNACTIVATED',
      machine_hash: currentMachineHash,
      payload: null,
      reason: 'No license token found.'
    };
  }

  const payload = verifyLicenseToken(token, publicKeyPem);
  if (!payload) {
    return {
      status: 'INVALID',
      machine_hash: currentMachineHash,
      payload: null,
      reason: 'Invalid license signature or corrupted token.'
    };
  }

  if (payload.machine_hash !== currentMachineHash) {
    return {
      status: 'MACHINE_MISMATCH',
      machine_hash: currentMachineHash,
      payload,
      reason: 'This license key is bound to a different machine.'
    };
  }

  const issuedMs = Date.parse(payload.issued_at);
  if (
    (lastSeenMs !== null && nowMs < lastSeenMs - CLOCK_ROLLBACK_TOLERANCE_MS) ||
    (!Number.isNaN(issuedMs) && nowMs < issuedMs - CLOCK_ROLLBACK_TOLERANCE_MS)
  ) {
    return {
      status: 'CLOCK_ROLLBACK',
      machine_hash: currentMachineHash,
      payload,
      reason: 'System clock rollback detected. Please restore the correct date/time.'
    };
  }

  const expiresMs = Date.parse(payload.expires_at);
  if (Number.isNaN(expiresMs) || nowMs > expiresMs) {
    return {
      status: 'EXPIRED',
      machine_hash: currentMachineHash,
      payload,
      reason: `License expired on ${payload.expires_at}.`
    };
  }

  const normalizedGraceDays = Number.isFinite(offlineGraceDays)
    ? Math.max(0, Number(offlineGraceDays))
    : DEFAULT_OFFLINE_GRACE_DAYS;
  const anchorMs =
    lastOnlineVerifiedAtMs !== null && Number.isFinite(lastOnlineVerifiedAtMs)
      ? lastOnlineVerifiedAtMs
      : issuedMs;
  if (normalizedGraceDays > 0 && !Number.isNaN(anchorMs)) {
    const graceMs = normalizedGraceDays * 24 * 60 * 60 * 1000;
    if (nowMs - anchorMs > graceMs) {
      return {
        status: 'OFFLINE_GRACE_EXPIRED',
        machine_hash: currentMachineHash,
        payload,
        reason: `Offline grace period (${normalizedGraceDays} days) expired. Connect to the internet to revalidate your license.`
      };
    }
  }

  return {
    status: 'ACTIVE',
    machine_hash: currentMachineHash,
    payload
  };
}
