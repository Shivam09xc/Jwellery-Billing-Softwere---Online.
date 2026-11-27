import { useEffect, useState, type FormEvent } from 'react';
import { DEFAULT_LICENSE_SERVER_URL } from '@shared/appConfig';
import { assertSecureServerUrl } from '@shared/licenseCommon';
import {
  Activity,
  Check,
  Copy,
  Download,
  Eye,
  KeyRound,
  LayoutDashboard,
  LogOut,
  PlusCircle,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2
} from 'lucide-react';
import * as XLSX from 'xlsx';
import type {
  AdminStats,
  LicenseActivation,
  LicenseAuditLog,
  ManagedLicense
} from './types';

type Tab = 'dashboard' | 'generate' | 'licenses' | 'audit';

const STATUS_BADGES: Record<string, string> = {
  GENERATED: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
  UNACTIVATED: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
  ACTIVE: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
  EXPIRED: 'border-neutral-600 bg-neutral-800 text-neutral-300',
  SUSPENDED: 'border-orange-500/40 bg-orange-500/15 text-orange-300',
  REVOKED: 'border-rose-500/40 bg-rose-500/15 text-rose-300'
};

export function App() {
  const [serverUrl, setServerUrl] = useState(
    () => sessionStorage.getItem('bs_lm_server') || DEFAULT_LICENSE_SERVER_URL
  );
  const [token, setToken] = useState(() => sessionStorage.getItem('bs_lm_token') || '');
  const [adminName, setAdminName] = useState(() => sessionStorage.getItem('bs_lm_user') || '');

  // Login form
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginErr, setLoginErr] = useState<string | null>(null);

  // Navigation & global state
  const [tab, setTab] = useState<Tab>('dashboard');
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [licenses, setLicenses] = useState<ManagedLicense[]>([]);
  const [auditLogs, setAuditLogs] = useState<LicenseAuditLog[]>([]);
  const [loading, setLoading] = useState(false);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);
  const [bannerErr, setBannerErr] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  // Generator form
  const [custName, setCustName] = useState('');
  const [custMobile, setCustMobile] = useState('');
  const [custEmail, setCustEmail] = useState('');
  const [planDays, setPlanDays] = useState<1 | 7 | 30 | 180 | 365>(30);
  const [maxDevices, setMaxDevices] = useState(1);
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [activationPolicy, setActivationPolicy] = useState<'ON_FIRST_ACTIVATION' | 'FIXED_START_DATE'>(
    'ON_FIRST_ACTIVATION'
  );
  const [adminNotes, setAdminNotes] = useState('');
  const [generatedLicense, setGeneratedLicense] = useState<ManagedLicense | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);

  // Details & confirmation modals
  const [detailData, setDetailData] = useState<{
    license: ManagedLicense;
    activations: LicenseActivation[];
    customer_activations?: LicenseActivation[];
    audit_logs: LicenseAuditLog[];
  } | null>(null);
  const [detailSubTab, setDetailSubTab] = useState<'devices' | 'customer_history' | 'logs'>('devices');
  const [renewPlanDays, setRenewPlanDays] = useState<1 | 7 | 30 | 180 | 365>(30);
  const [extendDaysInput, setExtendDaysInput] = useState(30);
  const [extendDateInput, setExtendDateInput] = useState('');
  const [deviceLimitInput, setDeviceLimitInput] = useState(1);
  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    message: string;
    danger?: boolean;
    onConfirm: () => Promise<void>;
  } | null>(null);

  async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
    const base = assertSecureServerUrl(serverUrl);
    const res = await fetch(`${base}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(init?.headers || {})
      }
    });
    const data = (await res.json()) as T & { error?: string };
    if (res.status === 401 && token) {
      handleLogout();
      throw new Error('Admin session expired. Please sign in again.');
    }
    if (!res.ok) {
      throw new Error(data.error || `Request failed (HTTP ${res.status})`);
    }
    return data;
  }

  async function refreshAll() {
    if (!token) return;
    setLoading(true);
    setBannerErr(null);
    try {
      const [st, lics, logs] = await Promise.all([
        apiFetch<{ stats: AdminStats }>('/api/admin/stats'),
        apiFetch<{ licenses: ManagedLicense[] }>('/api/admin/licenses'),
        apiFetch<{ logs: LicenseAuditLog[] }>('/api/admin/audit-logs?limit=100')
      ]);
      setStats(st.stats);
      setLicenses(lics.licenses);
      setAuditLogs(logs.logs);
    } catch (err) {
      setBannerErr(err instanceof Error ? err.message : 'Failed to load data.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (token) {
      void refreshAll();
    }
  }, [token]);

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setLoginBusy(true);
    setLoginErr(null);
    try {
      const base = assertSecureServerUrl(serverUrl);
      const res = await fetch(`${base}/api/admin/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });
      const data = (await res.json()) as {
        ok?: boolean;
        token?: string;
        admin?: { username: string };
        error?: string;
      };
      if (!res.ok || !data.ok || !data.token) {
        throw new Error(data.error || 'Login failed.');
      }
      sessionStorage.setItem('bs_lm_server', base);
      sessionStorage.setItem('bs_lm_token', data.token);
      sessionStorage.setItem('bs_lm_user', data.admin?.username || username);
      setToken(data.token);
      setAdminName(data.admin?.username || username);
      setPassword('');
    } catch (err) {
      setLoginErr(err instanceof Error ? err.message : 'Unable to connect to server.');
    } finally {
      setLoginBusy(false);
    }
  }

  function handleLogout() {
    sessionStorage.removeItem('bs_lm_token');
    sessionStorage.removeItem('bs_lm_user');
    setToken('');
    setAdminName('');
  }

  async function handleGenerateLicense(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setBannerMsg(null);
    setBannerErr(null);
    setGeneratedLicense(null);
    try {
      const res = await apiFetch<{ ok: boolean; license: ManagedLicense }>('/api/licenses/generate', {
        method: 'POST',
        body: JSON.stringify({
          customer_name: custName,
          customer_mobile: custMobile,
          customer_email: custEmail,
          plan_days: planDays,
          max_devices: maxDevices,
          start_date: startDate || null,
          activation_policy: activationPolicy,
          admin_notes: adminNotes
        })
      });
      setGeneratedLicense(res.license);
      setBannerMsg(`License ${res.license.license_id} generated and saved (status: GENERATED).`);
      setCustName('');
      setCustMobile('');
      setCustEmail('');
      setAdminNotes('');
      await refreshAll();
    } catch (err) {
      setBannerErr(err instanceof Error ? err.message : 'Failed to generate license.');
    } finally {
      setLoading(false);
    }
  }

  async function handleCopyKey(keyText: string) {
    await navigator.clipboard.writeText(keyText);
    setCopiedKey(true);
    setTimeout(() => setCopiedKey(false), 2000);
  }

  async function openLicenseDetails(licenseId: string) {
    setLoading(true);
    setBannerErr(null);
    try {
      const data = await apiFetch<{
        license: ManagedLicense;
        activations: LicenseActivation[];
        customer_activations?: LicenseActivation[];
        audit_logs: LicenseAuditLog[];
      }>(`/api/admin/licenses/${encodeURIComponent(licenseId)}`);
      setDetailData(data);
      setRenewPlanDays(data.license.plan_days);
      setDeviceLimitInput(data.license.max_devices);
      setExtendDaysInput(30);
      setExtendDateInput('');
    } catch (err) {
      setBannerErr(err instanceof Error ? err.message : 'Failed to load license details.');
    } finally {
      setLoading(false);
    }
  }

  function handleExportExcel() {
    const rows = filteredLicenses.map((l) => ({
      'License ID': l.license_id,
      'License Key': l.license_key,
      'Customer Name': l.customer_name,
      Mobile: l.customer_mobile,
      Email: l.customer_email,
      Plan: l.plan_label,
      Status: l.status,
      'Active Devices': l.active_device_count,
      'Max Devices': l.max_devices,
      'Activation Policy': l.activation_policy,
      'Created At': l.created_at,
      'Activated At': l.activated_at || '',
      'Expires At': l.expires_at || '',
      Notes: l.admin_notes || ''
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Licenses');
    XLSX.writeFile(wb, `bs-jewellers-licenses-${new Date().toISOString().slice(0, 10)}.xlsx`);
  }

  const filteredLicenses = licenses.filter((l) => {
    const matchesStatus =
      statusFilter === 'ALL' ||
      l.status === statusFilter ||
      (statusFilter === 'GENERATED' && l.status === 'UNACTIVATED');
    if (!matchesStatus) return false;
    if (!search.trim()) return true;
    const q = search.trim().toLowerCase();
    return (
      l.license_key.toLowerCase().includes(q) ||
      l.license_id.toLowerCase().includes(q) ||
      l.customer_name.toLowerCase().includes(q) ||
      l.customer_mobile.toLowerCase().includes(q) ||
      l.customer_email.toLowerCase().includes(q)
    );
  });

  if (!token) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-neutral-950 p-6">
        <div className="w-full max-w-md rounded-2xl border border-amber-500/30 bg-neutral-900 p-8 shadow-2xl">
          <div className="mb-6 flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-amber-400 to-amber-600 text-neutral-950">
              <KeyRound className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-amber-400">
                B.S License Manager
              </h1>
              <p className="text-xs text-neutral-400">Authorized Admin Console</p>
            </div>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-neutral-300">
                Central Server URL
              </label>
              <input
                type="url"
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
                required
                className="mt-1 w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 font-mono text-xs text-neutral-100 focus:border-amber-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-neutral-300">Admin Username</label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                className="mt-1 w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm text-neutral-100 focus:border-amber-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-neutral-300">Password</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className="mt-1 w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm text-neutral-100 focus:border-amber-500 focus:outline-none"
              />
            </div>

            {loginErr && (
              <p className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                {loginErr}
              </p>
            )}

            <button
              type="submit"
              disabled={loginBusy}
              className="w-full rounded-lg bg-gradient-to-r from-amber-400 to-amber-600 px-4 py-2.5 text-sm font-bold text-neutral-950 hover:from-amber-300 hover:to-amber-500 disabled:opacity-50"
            >
              {loginBusy ? 'Signing in...' : 'Sign In to License Manager'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-neutral-950 text-neutral-100">
      {/* Sidebar */}
      <aside className="flex w-64 shrink-0 flex-col border-r border-amber-500/20 bg-neutral-900">
        <div className="border-b border-amber-500/20 px-5 py-5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-gradient-to-br from-amber-400 to-amber-600 text-neutral-950">
              <KeyRound className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-bold text-amber-400">B.S License Manager</p>
              <p className="text-[11px] text-neutral-400">Admin: {adminName}</p>
            </div>
          </div>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {(
            [
              ['dashboard', 'Dashboard', LayoutDashboard],
              ['generate', 'Generate License', PlusCircle],
              ['licenses', 'Licenses', ShieldCheck],
              ['audit', 'Audit Logs', Activity]
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`flex w-full items-center gap-3 rounded-lg px-3.5 py-2.5 text-sm font-medium transition ${
                tab === id
                  ? 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/40'
                  : 'text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100'
              }`}
            >
              <Icon className="h-4 w-4" />
              {label}
            </button>
          ))}
        </nav>

        <div className="border-t border-neutral-800 p-4">
          <button
            type="button"
            onClick={handleLogout}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-xs font-semibold text-neutral-300 hover:border-rose-500/50 hover:text-rose-300"
          >
            <LogOut className="h-4 w-4" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto p-6 lg:p-8">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-amber-400">
              {tab === 'dashboard' && 'License Overview Dashboard'}
              {tab === 'generate' && 'License Key Generator'}
              {tab === 'licenses' && 'All Licenses & Customers'}
              {tab === 'audit' && 'License Audit History'}
            </h1>
            <p className="text-xs text-neutral-400">Connected to {serverUrl}</p>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void refreshAll()}
            className="inline-flex items-center gap-2 rounded-lg border border-amber-500/30 bg-neutral-900 px-3.5 py-2 text-xs font-semibold text-amber-300 hover:bg-neutral-800 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {bannerMsg && (
          <div className="mb-4 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-xs font-medium text-emerald-300">
            {bannerMsg}
          </div>
        )}
        {bannerErr && (
          <div className="mb-4 rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs font-medium text-rose-300">
            {bannerErr}
          </div>
        )}

        {/* DASHBOARD */}
        {tab === 'dashboard' && (
          <div className="space-y-6">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {[
                ['Total Generated Licenses', stats?.total_generated ?? 0, 'text-amber-400'],
                ['Active Licenses', stats?.active ?? 0, 'text-emerald-400'],
                ['Registered (Awaiting Activation)', stats?.registered ?? 0, 'text-amber-300'],
                ['Expired Licenses', stats?.expired ?? 0, 'text-neutral-300'],
                ['Suspended Licenses', stats?.suspended ?? 0, 'text-orange-400'],
                ['Revoked Licenses', stats?.revoked ?? 0, 'text-rose-400'],
                ['Total Activated Devices', stats?.total_activated_devices ?? 0, 'text-sky-400']
              ].map(([label, value, color]) => (
                <div
                  key={String(label)}
                  className="rounded-xl border border-amber-500/20 bg-neutral-900 p-4"
                >
                  <p className="text-xs text-neutral-400">{label}</p>
                  <p className={`mt-2 font-mono text-2xl font-bold ${color}`}>{value}</p>
                </div>
              ))}
            </div>

            <div className="rounded-xl border border-neutral-800 bg-neutral-900 p-5">
              <h2 className="mb-3 text-sm font-semibold text-amber-300">Recent Audit Activity</h2>
              <div className="space-y-2 text-xs">
                {auditLogs.slice(0, 8).map((log) => (
                  <div
                    key={log.log_id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-neutral-950 px-3 py-2"
                  >
                    <div>
                      <span className="font-semibold text-amber-400">{log.action}</span>
                      <span className="mx-2 text-neutral-600">•</span>
                      <span className="text-neutral-300">{log.details}</span>
                    </div>
                    <span className="font-mono text-[11px] text-neutral-500">
                      {new Date(log.created_at).toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* GENERATE LICENSE */}
        {tab === 'generate' && (
          <div className="grid gap-6 lg:grid-cols-12">
            <form
              onSubmit={handleGenerateLicense}
              className="space-y-4 rounded-xl border border-amber-500/20 bg-neutral-900 p-6 lg:col-span-7"
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-neutral-300">
                    Customer Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={custName}
                    onChange={(e) => setCustName(e.target.value)}
                    placeholder="e.g. Shree Ganesh Jewellers"
                    className="mt-1 w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm focus:border-amber-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-300">
                    Mobile Number
                  </label>
                  <input
                    type="text"
                    value={custMobile}
                    onChange={(e) => setCustMobile(e.target.value)}
                    placeholder="9876543210"
                    className="mt-1 w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm focus:border-amber-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-300">Email</label>
                  <input
                    type="email"
                    value={custEmail}
                    onChange={(e) => setCustEmail(e.target.value)}
                    placeholder="owner@jewellers.in"
                    className="mt-1 w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm focus:border-amber-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-300">License Plan</label>
                  <select
                    value={planDays}
                    onChange={(e) => setPlanDays(Number(e.target.value) as 1 | 7 | 30 | 180 | 365)}
                    className="mt-1 w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm focus:border-amber-500 focus:outline-none"
                  >
                    <option value={1}>1 Day</option>
                    <option value={7}>7 Days</option>
                    <option value={30}>1 Month (30 Days)</option>
                    <option value={180}>6 Months (180 Days)</option>
                    <option value={365}>1 Year (365 Days)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-300">Device Limit</label>
                  <input
                    type="number"
                    min={1}
                    max={25}
                    value={maxDevices}
                    onChange={(e) => setMaxDevices(Math.max(1, Number(e.target.value) || 1))}
                    className="mt-1 w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm focus:border-amber-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-300">Start Date</label>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm focus:border-amber-500 focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-neutral-300">
                    Activation Policy
                  </label>
                  <select
                    value={activationPolicy}
                    onChange={(e) =>
                      setActivationPolicy(
                        e.target.value as 'ON_FIRST_ACTIVATION' | 'FIXED_START_DATE'
                      )
                    }
                    className="mt-1 w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm focus:border-amber-500 focus:outline-none"
                  >
                    <option value="ON_FIRST_ACTIVATION">
                      Start expiry countdown on first customer activation
                    </option>
                    <option value="FIXED_START_DATE">
                      Fixed expiry from selected Start Date
                    </option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-neutral-300">Admin Notes</label>
                  <textarea
                    rows={2}
                    value={adminNotes}
                    onChange={(e) => setAdminNotes(e.target.value)}
                    placeholder="Payment reference, branch info, etc."
                    className="mt-1 w-full rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm focus:border-amber-500 focus:outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-amber-400 to-amber-600 px-5 py-2.5 text-sm font-bold text-neutral-950 hover:from-amber-300 hover:to-amber-500 disabled:opacity-50"
              >
                <KeyRound className="h-4 w-4" />
                {loading ? 'Generating...' : 'Generate License'}
              </button>
            </form>

            <div className="rounded-xl border border-amber-500/20 bg-neutral-900 p-6 lg:col-span-5">
              <h2 className="text-sm font-semibold text-amber-400">Generated License Key</h2>
              {!generatedLicense ? (
                <p className="mt-4 text-xs text-neutral-500">
                  Fill out the customer &amp; plan details on the left and click{' '}
                  <strong className="text-neutral-300">Generate License</strong>. Keys are stored in
                  the central database with status <code className="text-amber-300">GENERATED</code>.
                </p>
              ) : (
                <div className="mt-4 space-y-3">
                  <div className="rounded-xl border border-amber-500/40 bg-neutral-950 p-4">
                    <p className="text-[11px] text-neutral-400">License Key</p>
                    <p className="mt-1 break-all font-mono text-base font-bold text-amber-300">
                      {generatedLicense.license_key}
                    </p>
                    <button
                      type="button"
                      onClick={() => void handleCopyKey(generatedLicense.license_key)}
                      className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-amber-500/20 px-3 py-1.5 text-xs font-semibold text-amber-300 hover:bg-amber-500/30"
                    >
                      {copiedKey ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedKey ? 'Copied!' : 'Copy License Key'}
                    </button>
                  </div>
                  <dl className="grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded-lg bg-neutral-950 p-2.5">
                      <dt className="text-neutral-500">License ID</dt>
                      <dd className="mt-0.5 truncate font-mono text-neutral-200">
                        {generatedLicense.license_id}
                      </dd>
                    </div>
                    <div className="rounded-lg bg-neutral-950 p-2.5">
                      <dt className="text-neutral-500">Status</dt>
                      <dd className="mt-0.5 font-semibold text-amber-300">
                        {generatedLicense.status}
                      </dd>
                    </div>
                    <div className="rounded-lg bg-neutral-950 p-2.5">
                      <dt className="text-neutral-500">Customer</dt>
                      <dd className="mt-0.5 text-neutral-200">{generatedLicense.customer_name}</dd>
                    </div>
                    <div className="rounded-lg bg-neutral-950 p-2.5">
                      <dt className="text-neutral-500">Plan &amp; Devices</dt>
                      <dd className="mt-0.5 text-neutral-200">
                        {generatedLicense.plan_label} • {generatedLicense.max_devices} device(s)
                      </dd>
                    </div>
                  </dl>
                </div>
              )}
            </div>
          </div>
        )}

        {/* LICENSES TABLE */}
        {tab === 'licenses' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-neutral-800 bg-neutral-900 p-4">
              <div className="flex flex-1 flex-wrap items-center gap-3">
                <div className="relative min-w-[240px] flex-1">
                  <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-neutral-500" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search license key, ID, customer name, mobile, email..."
                    className="w-full rounded-lg border border-neutral-700 bg-neutral-950 py-2 pr-3 pl-9 text-xs text-neutral-100 focus:border-amber-500 focus:outline-none"
                  />
                </div>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-2 text-xs text-neutral-100"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="GENERATED">GENERATED</option>
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="EXPIRED">EXPIRED</option>
                  <option value="SUSPENDED">SUSPENDED</option>
                  <option value="REVOKED">REVOKED</option>
                </select>
              </div>
              <button
                type="button"
                onClick={handleExportExcel}
                className="inline-flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2 text-xs font-semibold text-amber-300 hover:bg-amber-500/20"
              >
                <Download className="h-3.5 w-3.5" />
                Export to Excel
              </button>
            </div>

            <div className="overflow-x-auto rounded-xl border border-neutral-800 bg-neutral-900">
              <table className="min-w-full divide-y divide-neutral-800 text-left text-xs">
                <thead className="bg-neutral-950 text-[11px] font-semibold uppercase text-neutral-400">
                  <tr>
                    <th className="px-4 py-3">License Key</th>
                    <th className="px-4 py-3">Customer</th>
                    <th className="px-4 py-3">Plan</th>
                    <th className="px-4 py-3">Devices</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Expires</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-800">
                  {filteredLicenses.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-neutral-500">
                        No matching licenses found.
                      </td>
                    </tr>
                  ) : (
                    filteredLicenses.map((lic) => (
                      <tr key={lic.license_id} className="hover:bg-neutral-800/40">
                        <td className="px-4 py-3 font-mono font-semibold text-amber-300">
                          {lic.license_key}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-neutral-100">{lic.customer_name}</div>
                          <div className="text-[11px] text-neutral-400">
                            {lic.customer_mobile || lic.customer_email || '—'}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-neutral-300">{lic.plan_label}</td>
                        <td className="px-4 py-3 font-mono text-neutral-300">
                          {lic.active_device_count} / {lic.max_devices}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-block rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${
                              STATUS_BADGES[lic.status] || STATUS_BADGES.EXPIRED
                            }`}
                          >
                            {lic.status}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-mono text-neutral-400">
                          {lic.expires_at ? lic.expires_at.slice(0, 10) : 'On activation'}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleCopyKey(lic.license_key)}
                              className="rounded border border-neutral-700 px-2 py-1 text-[11px] text-neutral-300 hover:border-amber-500/50 hover:text-amber-300"
                            >
                              <Copy className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void openLicenseDetails(lic.license_id)}
                              className="inline-flex items-center gap-1 rounded border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-[11px] font-semibold text-amber-300 hover:bg-amber-500/20"
                            >
                              <Eye className="h-3 w-3" />
                              Details
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* AUDIT LOGS */}
        {tab === 'audit' && (
          <div className="overflow-x-auto rounded-xl border border-neutral-800 bg-neutral-900">
            <table className="min-w-full divide-y divide-neutral-800 text-left text-xs">
              <thead className="bg-neutral-950 text-[11px] font-semibold uppercase text-neutral-400">
                <tr>
                  <th className="px-4 py-3">Timestamp</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">License Key</th>
                  <th className="px-4 py-3">Actor</th>
                  <th className="px-4 py-3">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-800">
                {auditLogs.map((log) => (
                  <tr key={log.log_id}>
                    <td className="px-4 py-2.5 font-mono text-neutral-400">
                      {new Date(log.created_at).toLocaleString()}
                    </td>
                    <td className="px-4 py-2.5 font-semibold text-amber-300">{log.action}</td>
                    <td className="px-4 py-2.5 font-mono text-neutral-300">
                      {log.license_key || '—'}
                    </td>
                    <td className="px-4 py-2.5 text-neutral-300">
                      {log.actor_type}: {log.actor_id}
                    </td>
                    <td className="px-4 py-2.5 text-neutral-300">{log.details}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* LICENSE DETAILS MODAL */}
        {detailData && (
          <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/75 p-4">
            <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-amber-500/30 bg-neutral-900 p-6 shadow-2xl">
              <div className="flex items-start justify-between gap-4 border-b border-neutral-800 pb-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-mono text-sm font-bold text-amber-300">
                      {detailData.license.license_key}
                    </p>
                    <span
                      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                        STATUS_BADGES[detailData.license.status] ||
                        'border-neutral-700 text-neutral-300'
                      }`}
                    >
                      {detailData.license.status}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-neutral-400">
                    {detailData.license.customer_name} • {detailData.license.customer_mobile || 'No mobile'} •{' '}
                    {detailData.license.plan_label} • Devices {detailData.license.active_device_count}/
                    {detailData.license.max_devices}
                  </p>
                  <p className="mt-0.5 text-[11px] text-neutral-500">
                    Created: {detailData.license.created_at.slice(0, 10)} • Activated:{' '}
                    {detailData.license.activated_at ? detailData.license.activated_at.slice(0, 10) : 'Not yet'} •
                    Expires: {detailData.license.expires_at ? detailData.license.expires_at.slice(0, 10) : 'On activation'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDetailData(null)}
                  className="rounded-lg border border-neutral-700 px-3 py-1 text-xs text-neutral-300 hover:bg-neutral-800"
                >
                  Close
                </button>
              </div>

              {/* Status & Device Reset Actions */}
              <div className="mt-4 flex flex-wrap gap-2">
                {detailData.license.status !== 'SUSPENDED' && detailData.license.status !== 'REVOKED' && (
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmAction({
                        title: 'Suspend License',
                        message: `Suspend ${detailData.license.license_key}? Customer desktop app will be blocked on next online check.`,
                        onConfirm: async () => {
                          await apiFetch(`/api/admin/licenses/${detailData.license.license_id}/suspend`, {
                            method: 'POST',
                            body: JSON.stringify({ reason: 'Suspended by admin' })
                          });
                          await openLicenseDetails(detailData.license.license_id);
                          await refreshAll();
                        }
                      })
                    }
                    className="rounded-lg border border-orange-500/40 bg-orange-500/15 px-3 py-1.5 text-xs font-semibold text-orange-300"
                  >
                    Suspend
                  </button>
                )}

                {detailData.license.status !== 'REVOKED' && (
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmAction({
                        title: 'Revoke License',
                        message: `Revoke ${detailData.license.license_key}? The customer will be locked out until explicitly reactivated.`,
                        danger: true,
                        onConfirm: async () => {
                          await apiFetch(`/api/admin/licenses/${detailData.license.license_id}/revoke`, {
                            method: 'POST',
                            body: JSON.stringify({ reason: 'Revoked by admin' })
                          });
                          await openLicenseDetails(detailData.license.license_id);
                          await refreshAll();
                        }
                      })
                    }
                    className="rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-300"
                  >
                    Revoke
                  </button>
                )}

                {(detailData.license.status === 'SUSPENDED' ||
                  detailData.license.status === 'REVOKED') && (
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmAction({
                        title: 'Reactivate License',
                        message: `Reactivate ${detailData.license.license_key}? Validity dates will remain unchanged.`,
                        onConfirm: async () => {
                          await apiFetch(`/api/admin/licenses/${detailData.license.license_id}/reactivate`, {
                            method: 'POST',
                            body: JSON.stringify({ reason: 'Reactivated by admin' })
                          });
                          await openLicenseDetails(detailData.license.license_id);
                          await refreshAll();
                        }
                      })
                    }
                    className="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-300"
                  >
                    Reactivate
                  </button>
                )}

                <button
                  type="button"
                  onClick={() =>
                    setConfirmAction({
                      title: 'Reset All Device Activations',
                      message: `Deactivate all active devices for ${detailData.license.license_key}?`,
                      onConfirm: async () => {
                        await apiFetch(`/api/admin/licenses/${detailData.license.license_id}/reset-device`, {
                          method: 'POST',
                          body: JSON.stringify({})
                        });
                        await openLicenseDetails(detailData.license.license_id);
                        await refreshAll();
                      }
                    })
                  }
                  className="rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-xs font-semibold text-sky-300"
                >
                  Reset Device Activation
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setConfirmAction({
                      title: 'Delete License Permanently',
                      message: `Permanently delete ${detailData.license.license_key} and all device activations?`,
                      danger: true,
                      onConfirm: async () => {
                        await apiFetch(`/api/admin/licenses/${detailData.license.license_id}`, {
                          method: 'DELETE'
                        });
                        setDetailData(null);
                        await refreshAll();
                      }
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete
                </button>
              </div>

              {/* Renew, Extend Expiry & Device Limit Controls */}
              <div className="mt-4 grid gap-3 rounded-xl border border-neutral-800 bg-neutral-950/70 p-3.5 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold uppercase text-neutral-400">
                    Renew Plan
                  </label>
                  <div className="flex gap-1.5">
                    <select
                      value={renewPlanDays}
                      onChange={(e) => setRenewPlanDays(Number(e.target.value) as 1 | 7 | 30 | 180 | 365)}
                      className="w-full rounded-lg border border-neutral-800 bg-neutral-900 px-2.5 py-1.5 text-xs text-neutral-200"
                    >
                      <option value={1}>1 Day</option>
                      <option value={7}>7 Days</option>
                      <option value={30}>1 Month</option>
                      <option value={180}>6 Months</option>
                      <option value={365}>1 Year</option>
                    </select>
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmAction({
                          title: 'Renew License',
                          message: `Renew ${detailData.license.license_key} with plan (${renewPlanDays} day(s))?`,
                          onConfirm: async () => {
                            await apiFetch(`/api/admin/licenses/${detailData.license.license_id}/renew`, {
                              method: 'POST',
                              body: JSON.stringify({ plan_days: renewPlanDays })
                            });
                            await openLicenseDetails(detailData.license.license_id);
                            await refreshAll();
                          }
                        })
                      }
                      className="shrink-0 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1.5 text-xs font-semibold text-amber-300"
                    >
                      Renew
                    </button>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-semibold uppercase text-neutral-400">
                    Extend Expiry (Days / Date)
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="number"
                      min={1}
                      max={3650}
                      value={extendDaysInput}
                      onChange={(e) => setExtendDaysInput(Number(e.target.value))}
                      className="w-20 rounded-lg border border-neutral-800 bg-neutral-900 px-2 py-1.5 text-xs text-neutral-200"
                      title="Extra days"
                    />
                    <input
                      type="date"
                      value={extendDateInput}
                      onChange={(e) => setExtendDateInput(e.target.value)}
                      className="w-full rounded-lg border border-neutral-800 bg-neutral-900 px-2 py-1.5 text-xs text-neutral-200"
                      title="Or explicit new expiry date"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmAction({
                          title: 'Extend Expiry Date',
                          message: extendDateInput
                            ? `Set expiry date of ${detailData.license.license_key} to ${extendDateInput}?`
                            : `Extend expiry of ${detailData.license.license_key} by ${extendDaysInput} day(s)?`,
                          onConfirm: async () => {
                            await apiFetch(`/api/admin/licenses/${detailData.license.license_id}/extend`, {
                              method: 'POST',
                              body: JSON.stringify(
                                extendDateInput
                                  ? { new_expires_at: new Date(`${extendDateInput}T23:59:59.000Z`).toISOString() }
                                  : { extra_days: extendDaysInput }
                              )
                            });
                            await openLicenseDetails(detailData.license.license_id);
                            await refreshAll();
                          }
                        })
                      }
                      className="shrink-0 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1.5 text-xs font-semibold text-amber-300"
                    >
                      Extend
                    </button>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-semibold uppercase text-neutral-400">
                    Change Device Limit
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={deviceLimitInput}
                      onChange={(e) => setDeviceLimitInput(Number(e.target.value))}
                      className="w-full rounded-lg border border-neutral-800 bg-neutral-900 px-2.5 py-1.5 text-xs text-neutral-200"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmAction({
                          title: 'Change Device Limit',
                          message: `Change device limit for ${detailData.license.license_key} to ${deviceLimitInput}?`,
                          onConfirm: async () => {
                            await apiFetch(`/api/admin/licenses/${detailData.license.license_id}/device-limit`, {
                              method: 'POST',
                              body: JSON.stringify({ max_devices: deviceLimitInput })
                            });
                            await openLicenseDetails(detailData.license.license_id);
                            await refreshAll();
                          }
                        })
                      }
                      className="shrink-0 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-xs font-semibold text-emerald-300"
                    >
                      Update
                    </button>
                  </div>
                </div>
              </div>

              {/* Details Sub-Tabs */}
              <div className="mt-5 flex gap-2 border-b border-neutral-800 pb-2">
                {[
                  ['devices', `Activated Devices (${detailData.activations.length})`],
                  [
                    'customer_history',
                    `Customer Activation History (${detailData.customer_activations?.length ?? detailData.activations.length})`
                  ],
                  ['logs', `License Activity Logs (${detailData.audit_logs.length})`]
                ].map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() =>
                      setDetailSubTab(key as 'devices' | 'customer_history' | 'logs')
                    }
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                      detailSubTab === key
                        ? 'bg-amber-500/20 text-amber-300'
                        : 'text-neutral-400 hover:bg-neutral-800'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {detailSubTab === 'devices' && (
                <div className="mt-3">
                  {detailData.activations.length === 0 ? (
                    <p className="text-xs text-neutral-500">No devices activated yet.</p>
                  ) : (
                    <div className="space-y-2">
                      {detailData.activations.map((act) => (
                        <div
                          key={act.activation_id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-neutral-950 p-3 text-xs"
                        >
                          <div>
                            <p className="font-semibold text-neutral-200">
                              {act.device_name} ({act.platform}) —{' '}
                              <span
                                className={
                                  act.status === 'ACTIVE' ? 'text-emerald-400' : 'text-neutral-500'
                                }
                              >
                                {act.status}
                              </span>
                            </p>
                            <p className="font-mono text-[11px] text-neutral-500">
                              {act.machine_hash} • Activated {act.activated_at.slice(0, 10)}
                            </p>
                          </div>
                          {act.status === 'ACTIVE' && (
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmAction({
                                  title: 'Deactivate Device',
                                  message: `Deactivate ${act.device_name}? This frees 1 device slot.`,
                                  onConfirm: async () => {
                                    await apiFetch(
                                      `/api/admin/licenses/${detailData.license.license_id}/deactivate-device`,
                                      {
                                        method: 'POST',
                                        body: JSON.stringify({ machine_hash: act.machine_hash })
                                      }
                                    );
                                    await openLicenseDetails(detailData.license.license_id);
                                    await refreshAll();
                                  }
                                })
                              }
                              className="rounded border border-rose-500/40 px-2.5 py-1 text-[11px] text-rose-300 hover:bg-rose-500/10"
                            >
                              Deactivate
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {detailSubTab === 'customer_history' && (
                <div className="mt-3 space-y-2">
                  {(detailData.customer_activations ?? detailData.activations).length === 0 ? (
                    <p className="text-xs text-neutral-500">No activation history for this customer.</p>
                  ) : (
                    (detailData.customer_activations ?? detailData.activations).map((act) => (
                      <div
                        key={`${act.license_id}-${act.activation_id}`}
                        className="rounded-lg bg-neutral-950 p-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-neutral-200">
                            {act.device_name} ({act.platform})
                          </span>
                          <span
                            className={
                              act.status === 'ACTIVE' ? 'text-emerald-400' : 'text-neutral-500'
                            }
                          >
                            {act.status}
                          </span>
                        </div>
                        <p className="mt-1 font-mono text-[11px] text-amber-300/80">
                          {act.license_key || detailData.license.license_key}
                          {act.plan_label ? ` (${act.plan_label})` : ''}
                        </p>
                        <p className="text-[11px] text-neutral-500">
                          Activated: {new Date(act.activated_at).toLocaleString()} • Last seen:{' '}
                          {new Date(act.last_seen_at).toLocaleString()}
                        </p>
                      </div>
                    ))
                  )}
                </div>
              )}

              {detailSubTab === 'logs' && (
                <div className="mt-3 space-y-2">
                  {detailData.audit_logs.length === 0 ? (
                    <p className="text-xs text-neutral-500">No activity logs recorded yet.</p>
                  ) : (
                    detailData.audit_logs.map((log) => (
                      <div
                        key={log.log_id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-neutral-950 p-3 text-xs"
                      >
                        <div>
                          <span className="rounded bg-amber-500/15 px-2 py-0.5 font-mono text-[11px] text-amber-300">
                            {log.action}
                          </span>
                          <span className="ml-2 text-neutral-200">{log.details}</span>
                          <p className="mt-1 text-[11px] text-neutral-500">
                            Actor: {log.actor_type} ({log.actor_id})
                            {log.machine_hash ? ` • Machine: ${log.machine_hash}` : ''}
                          </p>
                        </div>
                        <span className="text-[11px] text-neutral-500">
                          {new Date(log.created_at).toLocaleString()}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* CONFIRMATION DIALOG */}
        {confirmAction && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
            <div className="w-full max-w-md rounded-xl border border-amber-500/30 bg-neutral-900 p-6 shadow-2xl">
              <div className="flex items-center gap-2.5">
                <ShieldAlert className="h-5 w-5 text-amber-400" />
                <h3 className="text-sm font-bold text-neutral-100">{confirmAction.title}</h3>
              </div>
              <p className="mt-2 text-xs text-neutral-300">{confirmAction.message}</p>
              <div className="mt-5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmAction(null)}
                  className="rounded-lg border border-neutral-700 px-3.5 py-1.5 text-xs font-semibold text-neutral-300 hover:bg-neutral-800"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const fn = confirmAction.onConfirm;
                    setConfirmAction(null);
                    void fn().catch((err) =>
                      setBannerErr(err instanceof Error ? err.message : 'Action failed.')
                    );
                  }}
                  className={`rounded-lg px-4 py-1.5 text-xs font-bold ${
                    confirmAction.danger
                      ? 'bg-rose-600 text-white hover:bg-rose-500'
                      : 'bg-amber-500 text-neutral-950 hover:bg-amber-400'
                  }`}
                >
                  Confirm
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
