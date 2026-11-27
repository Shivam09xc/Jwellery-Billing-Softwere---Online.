import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  ClockAlert,
  Copy,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldAlert,
  Wifi,
  WifiOff
} from 'lucide-react';
import { DEFAULT_LICENSE_SERVER_URL } from '@shared/appConfig';
import { isValidLicenseKeyFormat, type LicenseValidationResult } from '@shared/licenseCommon';

interface LicenseLockScreenProps {
  licenseStatus: LicenseValidationResult;
  onActivated: (next: LicenseValidationResult) => void;
  onRecheck: () => Promise<void>;
}

export function LicenseLockScreen({
  licenseStatus,
  onActivated,
  onRecheck
}: LicenseLockScreenProps) {
  const [serverUrl, setServerUrl] = useState(DEFAULT_LICENSE_SERVER_URL);
  const [licenseKey, setLicenseKey] = useState('');
  const [offlineToken, setOfflineToken] = useState('');
  const [showOffline, setShowOffline] = useState(false);
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [connStatus, setConnStatus] = useState<'checking' | 'online' | 'offline'>('checking');

  const isExpired = licenseStatus.status === 'EXPIRED';
  const isGraceExpired = licenseStatus.status === 'OFFLINE_GRACE_EXPIRED';
  const isRollback = licenseStatus.status === 'CLOCK_ROLLBACK';
  const isSuspendedOrRevoked =
    licenseStatus.status === 'SUSPENDED' ||
    licenseStatus.status === 'REVOKED' ||
    licenseStatus.status === 'DEACTIVATED';

  const checkConnection = useCallback(async (urlToCheck: string) => {
    setConnStatus('checking');
    try {
      const res = await window.billingApi.checkLicenseServerConnection(urlToCheck);
      setConnStatus(res.online ? 'online' : 'offline');
    } catch {
      setConnStatus('offline');
    }
  }, []);

  useEffect(() => {
    void checkConnection(serverUrl);
  }, [checkConnection, serverUrl]);

  async function handleOnlineActivate(e: FormEvent) {
    e.preventDefault();
    setError(null);

    const trimmedKey = licenseKey.trim().toUpperCase();
    if (!isValidLicenseKeyFormat(trimmedKey)) {
      setError('Invalid license key format. Expected e.g. JWL-30D-XXXX-XXXX-XXXX-XXXX.');
      return;
    }

    setLoading(true);
    try {
      const next = await window.billingApi.activateLicenseOnline({
        licenseKey: trimmedKey,
        serverUrl
      });
      if (next.status !== 'ACTIVE') {
        setError(next.reason || `Activation rejected (${next.status}).`);
        return;
      }
      onActivated(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Activation failed');
    } finally {
      setLoading(false);
    }
  }

  async function handleOfflineActivate(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const next = await window.billingApi.activateLicenseWithToken(offlineToken);
      onActivated(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid offline token');
    } finally {
      setLoading(false);
    }
  }

  function copyMachineId() {
    void navigator.clipboard.writeText(licenseStatus.machine_hash);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  const details = licenseStatus.server_details;

  return (
    <div className="flex min-h-screen items-center justify-center bg-stone-950 p-6 text-stone-100">
      <div className="w-full max-w-xl rounded-2xl border border-amber-500/30 bg-stone-900 p-7 shadow-2xl">
        {/* Header + Internet Connection Status */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className={`flex h-11 w-11 items-center justify-center rounded-xl ${
                isRollback || isSuspendedOrRevoked
                  ? 'bg-rose-500/20 text-rose-400'
                  : isExpired
                    ? 'bg-amber-500/20 text-amber-400'
                    : 'bg-amber-500/20 text-amber-400'
              }`}
            >
              {isRollback ? (
                <ClockAlert className="h-6 w-6" />
              ) : isExpired || isSuspendedOrRevoked ? (
                <Lock className="h-6 w-6" />
              ) : (
                <KeyRound className="h-6 w-6" />
              )}
            </div>
            <div>
              <h1 className="text-xl font-bold text-white">
                {isRollback
                  ? 'System Clock Tampering Detected'
                  : isSuspendedOrRevoked
                    ? `License ${licenseStatus.status}`
                    : isGraceExpired
                      ? 'Offline Grace Period Expired'
                      : isExpired
                        ? 'License Expired'
                        : 'B.S Jewellers — License Checker'}
              </h1>
              <p className="text-xs text-stone-400">
                {licenseStatus.reason || 'Activate your license online with the central server.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void checkConnection(serverUrl)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold ${
              connStatus === 'online'
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                : connStatus === 'offline'
                  ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                  : 'border-stone-700 bg-stone-800 text-stone-300'
            }`}
          >
            {connStatus === 'online' ? (
              <Wifi className="h-3.5 w-3.5" />
            ) : connStatus === 'offline' ? (
              <WifiOff className="h-3.5 w-3.5" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            )}
            {connStatus === 'online'
              ? 'Server Online'
              : connStatus === 'offline'
                ? 'Offline'
                : 'Checking...'}
          </button>
        </div>

        {/* Status, Expiry, Customer & Device Info */}
        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-stone-800 bg-stone-950/70 p-3 text-xs">
            <p className="text-stone-400">License Status &amp; Expiry</p>
            <p className="mt-1 font-mono font-bold text-amber-300">{licenseStatus.status}</p>
            <p className="mt-0.5 text-[11px] text-stone-400">
              Expires:{' '}
              {licenseStatus.payload?.expires_at
                ? new Date(licenseStatus.payload.expires_at).toLocaleDateString()
                : 'Not activated'}
            </p>
          </div>

          <div className="rounded-xl border border-stone-800 bg-stone-950/70 p-3 text-xs">
            <p className="text-stone-400">Customer &amp; Device Activation</p>
            <p className="mt-1 font-semibold text-stone-100">
              {details?.customer_name || 'Unregistered Device'}
              {details?.plan_label ? ` (${details.plan_label})` : ''}
            </p>
            <p className="mt-0.5 text-[11px] text-stone-400">
              {details?.max_devices
                ? `Devices: ${details.active_device_count ?? 0} / ${details.max_devices}`
                : 'Device not yet registered'}
            </p>
          </div>
        </div>

        <div className="mt-3 rounded-xl border border-stone-800 bg-stone-950/70 p-3">
          <div className="flex items-center justify-between text-xs text-stone-400">
            <span>Device Machine ID (2-factor bound)</span>
            <button
              type="button"
              onClick={copyMachineId}
              className="inline-flex items-center gap-1 text-amber-400 hover:text-amber-300"
            >
              <Copy className="h-3 w-3" />
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <p className="mt-1 break-all font-mono text-[11px] text-stone-300">
            {licenseStatus.machine_hash}
          </p>
        </div>

        {isRollback ? (
          <div className="mt-5 space-y-4">
            <div className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Your system date/time appears earlier than the last verified run. Restore your
                OS clock and click Re-check.
              </span>
            </div>
            <button
              type="button"
              onClick={() => void onRecheck()}
              className="w-full rounded-lg bg-amber-500 py-2.5 text-sm font-semibold text-stone-950 hover:bg-amber-400"
            >
              Re-check System Clock
            </button>
          </div>
        ) : (
          <div className="mt-5 space-y-4">
            {!showOffline ? (
              <form onSubmit={handleOnlineActivate} className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-stone-300">
                    Central License Server URL
                  </label>
                  <input
                    type="url"
                    value={serverUrl}
                    onChange={(e) => setServerUrl(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 font-mono text-xs text-white focus:border-amber-500 focus:outline-none"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-300">License Key</label>
                  <input
                    type="text"
                    value={licenseKey}
                    onChange={(e) => setLicenseKey(e.target.value)}
                    placeholder="JWL-30D-XXXX-XXXX-XXXX-XXXX"
                    className="mt-1 w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 font-mono text-sm uppercase text-white focus:border-amber-500 focus:outline-none"
                    required
                  />
                </div>
                {error && (
                  <p className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                    {error}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-lg bg-amber-500 py-2.5 text-sm font-bold text-stone-950 hover:bg-amber-400 disabled:opacity-50"
                >
                  {loading
                    ? 'Verifying with Server...'
                    : isExpired
                      ? 'Renew & Activate License'
                      : 'Activate License'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleOfflineActivate} className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-stone-300">
                    Signed License Token (Ed25519)
                  </label>
                  <textarea
                    value={offlineToken}
                    onChange={(e) => setOfflineToken(e.target.value)}
                    rows={3}
                    placeholder="Paste signed token..."
                    className="mt-1 w-full rounded-lg border border-stone-700 bg-stone-950 px-3 py-2 font-mono text-xs text-white"
                    required
                  />
                </div>
                {error && <p className="text-xs text-rose-400">{error}</p>}
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-lg bg-amber-500 py-2.5 text-sm font-bold text-stone-950 hover:bg-amber-400 disabled:opacity-50"
                >
                  Verify &amp; Activate Token
                </button>
              </form>
            )}

            <button
              type="button"
              onClick={() => {
                setShowOffline((v) => !v);
                setError(null);
              }}
              className="w-full text-center text-xs text-stone-400 underline hover:text-stone-200"
            >
              {showOffline ? 'Use Online License Key instead' : 'Have an offline signed token?'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
