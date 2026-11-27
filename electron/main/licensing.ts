import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app, safeStorage } from 'electron';
import { machineIdSync } from 'node-machine-id';
import { DEFAULT_LICENSE_SERVER_URL, resolveServerUrl } from '@shared/appConfig';
import { LICENSE_PUBLIC_KEY_PEM } from '@shared/licensePublicKey';
import {
  assertSecureServerUrl,
  DEFAULT_OFFLINE_GRACE_DAYS,
  evaluateLicenseState,
  isValidLicenseKeyFormat,
  type LicenseServerDetails,
  type LicenseValidationResult
} from '@shared/licenseToken';

function getTokenPath(): string {
  return path.join(app.getPath('userData'), 'license.token');
}

function getLicenseMetaPath(): string {
  return path.join(app.getPath('userData'), 'license-meta.json');
}

function getClockPath(): string {
  return path.join(app.getPath('userData'), 'license-clock.json');
}

function getDeviceIdentityPath(): string {
  return path.join(app.getPath('userData'), 'device-identity.dat');
}

export function getOrCreateInstallationId(): string {
  const idPath = getDeviceIdentityPath();
  if (fs.existsSync(idPath)) {
    const raw = fs.readFileSync(idPath, 'utf8').trim();
    if (raw.startsWith('enc:') && safeStorage.isEncryptionAvailable()) {
      try {
        return safeStorage.decryptString(Buffer.from(raw.slice(4), 'base64'));
      } catch {
        // Fall through to regenerate only if corrupted
      }
    } else if (raw.startsWith('raw:')) {
      return raw.slice(4);
    } else if (raw) {
      return raw;
    }
  }

  const generated = `${crypto.randomUUID()}-${crypto.randomBytes(16).toString('hex')}`;
  fs.mkdirSync(path.dirname(idPath), { recursive: true });
  if (safeStorage.isEncryptionAvailable()) {
    const encrypted = safeStorage.encryptString(generated).toString('base64');
    fs.writeFileSync(idPath, `enc:${encrypted}`, { encoding: 'utf8', mode: 0o600 });
  } else {
    fs.writeFileSync(idPath, `raw:${generated}`, { encoding: 'utf8', mode: 0o600 });
  }
  return generated;
}

export function getConfiguredOfflineGraceDays(meta?: LicenseServerDetails | null): number {
  const envDays = process.env.OFFLINE_GRACE_DAYS ? Number(process.env.OFFLINE_GRACE_DAYS) : NaN;
  if (Number.isFinite(envDays) && envDays >= 0) return envDays;
  if (typeof meta?.offline_grace_days === 'number' && meta.offline_grace_days >= 0) {
    return meta.offline_grace_days;
  }
  return DEFAULT_OFFLINE_GRACE_DAYS;
}

export function getHashedMachineId(): string {
  const installationId = getOrCreateInstallationId();
  const rawMachineId = machineIdSync(true);
  const cpuModel = os.cpus()[0]?.model ?? '';
  return crypto
    .createHash('sha256')
    .update(`${installationId}|${rawMachineId}|${cpuModel}`, 'utf8')
    .digest('hex');
}

function readStoredToken(): string | null {
  const tokenPath = getTokenPath();
  if (!fs.existsSync(tokenPath)) return null;
  return fs.readFileSync(tokenPath, 'utf8').trim();
}

function readLastSeenMs(): number | null {
  const clockPath = getClockPath();
  if (!fs.existsSync(clockPath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(clockPath, 'utf8')) as { last_seen_ms?: number };
    return typeof parsed.last_seen_ms === 'number' ? parsed.last_seen_ms : null;
  } catch {
    return null;
  }
}

function writeLastSeenMs(ms: number): void {
  const clockPath = getClockPath();
  fs.mkdirSync(path.dirname(clockPath), { recursive: true });
  fs.writeFileSync(clockPath, JSON.stringify({ last_seen_ms: ms }), 'utf8');
}

function readServerMeta(): (LicenseServerDetails & { server_url?: string }) | null {
  const metaPath = getLicenseMetaPath();
  if (!fs.existsSync(metaPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(metaPath, 'utf8')) as LicenseServerDetails & {
      server_url?: string;
    };
  } catch {
    return null;
  }
}

function writeServerMeta(meta: LicenseServerDetails & { server_url?: string }): void {
  const metaPath = getLicenseMetaPath();
  fs.mkdirSync(path.dirname(metaPath), { recursive: true });
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf8');
}

export function getLicenseStatus(): LicenseValidationResult {
  const currentMachineHash = getHashedMachineId();
  const token = readStoredToken();
  const lastSeenMs = readLastSeenMs();
  const nowMs = Date.now();
  const serverMeta = readServerMeta();
  const lastOnlineVerifiedAtMs = serverMeta?.last_online_verified_at
    ? Date.parse(serverMeta.last_online_verified_at)
    : null;
  const offlineGraceDays = getConfiguredOfflineGraceDays(serverMeta);

  const result = evaluateLicenseState({
    token,
    publicKeyPem: LICENSE_PUBLIC_KEY_PEM,
    currentMachineHash,
    nowMs,
    lastSeenMs,
    lastOnlineVerifiedAtMs:
      lastOnlineVerifiedAtMs !== null && !Number.isNaN(lastOnlineVerifiedAtMs)
        ? lastOnlineVerifiedAtMs
        : null,
    offlineGraceDays
  });

  if (result.status === 'ACTIVE' || result.status === 'EXPIRED') {
    if (lastSeenMs === null || nowMs > lastSeenMs) {
      writeLastSeenMs(nowMs);
    }
  }

  return serverMeta ? { ...result, server_details: serverMeta } : result;
}

export async function checkLicenseServerConnection(
  serverUrl = DEFAULT_LICENSE_SERVER_URL
): Promise<{ online: boolean; serverUrl: string; error?: string }> {
  const baseUrl = assertSecureServerUrl(serverUrl);
  try {
    const res = await fetch(`${baseUrl}/health`, {
      headers: { 'x-client-app': 'bs-jewellers-desktop' },
      signal: AbortSignal.timeout(3500)
    });
    if (!res.ok) {
      return { online: false, serverUrl: baseUrl, error: `HTTP ${res.status}` };
    }
    return { online: true, serverUrl: baseUrl };
  } catch (err) {
    return {
      online: false,
      serverUrl: baseUrl,
      error: err instanceof Error ? err.message : 'Server unreachable'
    };
  }
}

export async function activateLicenseOnline(input: {
  licenseKey: string;
  serverUrl: string;
}): Promise<LicenseValidationResult> {
  const normalizedKey = input.licenseKey.trim().toUpperCase();
  if (!isValidLicenseKeyFormat(normalizedKey)) {
    throw new Error('Invalid license key format. Expected e.g. JWL-30D-XXXX-XXXX-XXXX-XXXX.');
  }

  const machineHash = getHashedMachineId();
  const baseUrl = assertSecureServerUrl(input.serverUrl);
  const response = await fetch(`${baseUrl}/api/licenses/activate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-client-app': 'bs-jewellers-desktop'
    },
    body: JSON.stringify({
      license_key: normalizedKey,
      machine_hash: machineHash,
      device_name: os.hostname(),
      platform: process.platform
    })
  });

  const body = (await response.json()) as {
    token?: string;
    error?: string;
    license?: {
      customer_name?: string;
      customer_mobile?: string;
      plan_label?: string;
      active_device_count?: number;
      max_devices?: number;
    };
  };
  if (!response.ok || !body.token) {
    throw new Error(body.error || `Activation failed (HTTP ${response.status}).`);
  }

  const result = activateLicenseWithToken(body.token);
  const serverDetails: LicenseServerDetails & { server_url: string } = {
    server_url: baseUrl,
    customer_name: body.license?.customer_name,
    customer_mobile: body.license?.customer_mobile,
    plan_label: body.license?.plan_label,
    active_device_count: body.license?.active_device_count,
    max_devices: body.license?.max_devices,
    online_verified: true,
    last_online_verified_at: result.payload?.issued_at || new Date().toISOString(),
    offline_grace_days: getConfiguredOfflineGraceDays()
  };
  writeServerMeta(serverDetails);

  return { ...result, server_details: serverDetails };
}

export async function validateLicenseOnline(
  serverUrl?: string
): Promise<LicenseValidationResult> {
  const local = getLicenseStatus();
  const token = readStoredToken();
  if (!token) {
    return local;
  }

  const meta = readServerMeta();
  const baseUrl = assertSecureServerUrl(resolveServerUrl(serverUrl || meta?.server_url));

  try {
    const res = await fetch(`${baseUrl}/api/licenses/validate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-client-app': 'bs-jewellers-desktop'
      },
      signal: AbortSignal.timeout(4000),
      body: JSON.stringify({
        token,
        machine_hash: local.machine_hash
      })
    });
    const data = (await res.json()) as {
      ok?: boolean;
      status?: LicenseValidationResult['status'];
      token?: string;
      error?: string;
      license?: {
        customer_name?: string;
        customer_mobile?: string;
        plan_label?: string;
        active_device_count?: number;
        max_devices?: number;
      };
    };

    if (!res.ok || !data.ok) {
      return {
        status: data.status || 'INVALID',
        machine_hash: local.machine_hash,
        payload: local.payload,
        reason: data.error || 'License rejected by central server.',
        server_details: { ...(meta || {}), online_verified: false }
      };
    }

    const serverDetails: LicenseServerDetails & { server_url: string } = {
      server_url: baseUrl,
      customer_name: data.license?.customer_name ?? meta?.customer_name,
      customer_mobile: data.license?.customer_mobile ?? meta?.customer_mobile,
      plan_label: data.license?.plan_label ?? meta?.plan_label,
      active_device_count: data.license?.active_device_count ?? meta?.active_device_count,
      max_devices: data.license?.max_devices ?? meta?.max_devices,
      online_verified: true,
      last_online_verified_at: new Date().toISOString(),
      offline_grace_days: getConfiguredOfflineGraceDays(meta)
    };
    writeServerMeta(serverDetails);

    if (data.token && data.token !== token) {
      const updated = activateLicenseWithToken(data.token);
      return { ...updated, server_details: serverDetails };
    }
    return { ...getLicenseStatus(), server_details: serverDetails };
  } catch {
    // Offline: keep local Ed25519 evaluation
    return {
      ...local,
      server_details: meta ? { ...meta, online_verified: false } : undefined
    };
  }
}

export async function deactivateLicenseOnline(
  serverUrl?: string
): Promise<{ ok: boolean; error?: string }> {
  const token = readStoredToken();
  const machineHash = getHashedMachineId();
  if (!token) {
    return { ok: false, error: 'No active license token on this device.' };
  }
  const meta = readServerMeta();
  const baseUrl = assertSecureServerUrl(resolveServerUrl(serverUrl || meta?.server_url));
  const res = await fetch(`${baseUrl}/api/licenses/deactivate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-client-app': 'bs-jewellers-desktop'
    },
    body: JSON.stringify({ token, machine_hash: machineHash })
  });
  const data = (await res.json()) as { ok?: boolean; error?: string };
  if (!res.ok || !data.ok) {
    return { ok: false, error: data.error || `Deactivation failed (HTTP ${res.status}).` };
  }
  if (fs.existsSync(getTokenPath())) fs.unlinkSync(getTokenPath());
  if (fs.existsSync(getLicenseMetaPath())) fs.unlinkSync(getLicenseMetaPath());
  return { ok: true };
}

export function activateLicenseWithToken(token: string): LicenseValidationResult {
  const currentMachineHash = getHashedMachineId();
  const nowMs = Date.now();
  const lastSeenMs = readLastSeenMs();

  const result = evaluateLicenseState({
    token: token.trim(),
    publicKeyPem: LICENSE_PUBLIC_KEY_PEM,
    currentMachineHash,
    nowMs,
    lastSeenMs
  });

  if (result.status !== 'ACTIVE') {
    throw new Error(result.reason || `License token rejected (${result.status}).`);
  }

  const tokenPath = getTokenPath();
  fs.mkdirSync(path.dirname(tokenPath), { recursive: true });
  fs.writeFileSync(tokenPath, token.trim(), 'utf8');
  writeLastSeenMs(Math.max(lastSeenMs ?? 0, nowMs));

  return result;
}
