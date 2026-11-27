declare const __BS_LICENSE_SERVER_URL__: string | undefined;

function readConfiguredServerUrl(): string {
  if (typeof __BS_LICENSE_SERVER_URL__ !== 'undefined' && __BS_LICENSE_SERVER_URL__.trim()) {
    return __BS_LICENSE_SERVER_URL__.trim().replace(/\/+$/, '');
  }
  const procEnv =
    typeof process !== 'undefined' && process.env
      ? process.env.BS_LICENSE_SERVER_URL || process.env.VITE_LICENSE_SERVER_URL
      : '';
  if (procEnv && procEnv.trim()) {
    return procEnv.trim().replace(/\/+$/, '');
  }
  return 'https://bs-jewellers-license-api.onrender.com';
}

export const DEFAULT_LICENSE_SERVER_URL = readConfiguredServerUrl();

/**
 * Resolves a stored/configured server URL, upgrading legacy localhost defaults
 * automatically when a production HTTPS server URL is configured.
 */
export function resolveServerUrl(configured?: string | null): string {
  const trimmed = String(configured || '').trim().replace(/\/+$/, '');
  if (!trimmed) {
    return DEFAULT_LICENSE_SERVER_URL;
  }
  if (
    trimmed === 'http://localhost:4100' &&
    DEFAULT_LICENSE_SERVER_URL.startsWith('https://')
  ) {
    return DEFAULT_LICENSE_SERVER_URL;
  }
  return trimmed;
}
