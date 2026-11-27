export const LICENSE_PLAN_DAYS = [1, 7, 30, 180, 365] as const;
export type LicensePlanDays = (typeof LICENSE_PLAN_DAYS)[number];

export interface LicenseTokenPayload {
  key: string;
  plan_days: LicensePlanDays;
  machine_hash: string;
  issued_at: string;
  expires_at: string;
}

export type LicenseStatus =
  | 'ACTIVE'
  | 'UNACTIVATED'
  | 'EXPIRED'
  | 'OFFLINE_GRACE_EXPIRED'
  | 'SUSPENDED'
  | 'REVOKED'
  | 'DEACTIVATED'
  | 'CLOCK_ROLLBACK'
  | 'MACHINE_MISMATCH'
  | 'INVALID';

export const DEFAULT_OFFLINE_GRACE_DAYS = 3;

export interface LicenseServerDetails {
  customer_name?: string;
  customer_mobile?: string;
  plan_label?: string;
  active_device_count?: number;
  max_devices?: number;
  online_verified?: boolean;
  last_online_verified_at?: string;
  offline_grace_days?: number;
}

export interface LicenseValidationResult {
  status: LicenseStatus;
  machine_hash: string;
  payload: LicenseTokenPayload | null;
  reason?: string;
  server_details?: LicenseServerDetails;
}

const LICENSE_KEY_FORMAT_RX =
  /^JWL-(1|7|30|180|365)D-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}(-[0-9A-F]{4})?$/i;

export function isValidLicenseKeyFormat(licenseKey: string): boolean {
  return LICENSE_KEY_FORMAT_RX.test(String(licenseKey || '').trim());
}

/**
 * Enforce HTTPS for all remote connections; allow http:// only for localhost/127.0.0.1 in local dev.
 */
export function assertSecureServerUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid server URL.');
  }

  const isLocalhost =
    parsed.hostname === 'localhost' ||
    parsed.hostname === '127.0.0.1' ||
    parsed.hostname === '::1';

  if (parsed.protocol === 'https:') {
    return trimmed;
  }
  if (parsed.protocol === 'http:' && isLocalhost) {
    return trimmed;
  }
  throw new Error('Insecure connection blocked: HTTPS is required for remote license servers.');
}
