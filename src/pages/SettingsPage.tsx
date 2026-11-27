import { useEffect, useState, type FormEvent } from 'react';
import {
  Cloud,
  Download,
  FolderOpen,
  HardDriveDownload,
  KeyRound,
  RefreshCw,
  RotateCcw,
  Trash2
} from 'lucide-react';
import { resolveServerUrl } from '@shared/appConfig';
import type { LicenseValidationResult } from '@shared/licenseCommon';
import type {
  BackupSettings,
  CloudBackupHistoryItem,
  CloudBackupProgressEvent,
  CloudBackupQuota,
  CloudBackupRetentionPreview,
  CloudBackupSettings,
  ShopInfo
} from '@shared/types';
import {
  DEFAULT_WHATSAPP_TEMPLATE_EN,
  DEFAULT_WHATSAPP_TEMPLATE_HI,
  type WhatsAppMode
} from '@shared/whatsapp';
import { toPlainLanguageError, type AppLang } from '../i18n';

interface SettingsPageProps {
  shop: ShopInfo | null;
  licenseStatus: LicenseValidationResult | null;
  lang: AppLang;
  onChangeLang: (next: AppLang) => void;
  onShopUpdated: () => Promise<void>;
  onLicenseChanged?: () => Promise<void>;
}

export function SettingsPage({
  shop,
  licenseStatus,
  lang,
  onChangeLang,
  onShopUpdated,
  onLicenseChanged
}: SettingsPageProps) {
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [name, setName] = useState(shop?.name ?? '');
  const [phone, setPhone] = useState(shop?.phone ?? '');
  const [gstin, setGstin] = useState(shop?.gstin ?? '');
  const [invoicePrefix, setInvoicePrefix] = useState(shop?.invoice_prefix ?? 'INV');
  const [address, setAddress] = useState(shop?.address ?? '');
  const [waMode, setWaMode] = useState<WhatsAppMode>(shop?.whatsapp_mode ?? 'WEB');
  const [waServerUrl, setWaServerUrl] = useState(resolveServerUrl(shop?.whatsapp_server_url));
  const [waTemplateEn, setWaTemplateEn] = useState(
    shop?.whatsapp_template_en || DEFAULT_WHATSAPP_TEMPLATE_EN
  );
  const [waTemplateHi, setWaTemplateHi] = useState(
    shop?.whatsapp_template_hi || DEFAULT_WHATSAPP_TEMPLATE_HI
  );
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const [backupSettings, setBackupSettings] = useState<BackupSettings | null>(null);
  const [backupMsg, setBackupMsg] = useState<string | null>(null);
  const [backupErr, setBackupErr] = useState<string | null>(null);

  const [cloudSettings, setCloudSettings] = useState<CloudBackupSettings | null>(null);
  const [cloudProgress, setCloudProgress] = useState<CloudBackupProgressEvent | null>(null);
  const [cloudBusy, setCloudBusy] = useState(false);
  const [cloudMsg, setCloudMsg] = useState<string | null>(null);
  const [cloudErr, setCloudErr] = useState<string | null>(null);
  const [recoveryKeyInfo, setRecoveryKeyInfo] = useState<{
    recoveryKey: string;
    warning: string;
  } | null>(null);
  const [cloudHistory, setCloudHistory] = useState<CloudBackupHistoryItem[]>([]);
  const [cloudQuota, setCloudQuota] = useState<CloudBackupQuota | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [retentionPreview, setRetentionPreview] = useState<CloudBackupRetentionPreview | null>(null);
  const [restoreKeyInput, setRestoreKeyInput] = useState('');

  useEffect(() => {
    if (shop) {
      setName(shop.name);
      setPhone(shop.phone);
      setGstin(shop.gstin);
      setInvoicePrefix(shop.invoice_prefix);
      setAddress(shop.address);
      setWaMode(shop.whatsapp_mode ?? 'WEB');
      setWaServerUrl(resolveServerUrl(shop.whatsapp_server_url));
      setWaTemplateEn(shop.whatsapp_template_en || DEFAULT_WHATSAPP_TEMPLATE_EN);
      setWaTemplateHi(shop.whatsapp_template_hi || DEFAULT_WHATSAPP_TEMPLATE_HI);
    }
  }, [shop]);

  useEffect(() => {
    void window.billingApi.getBackupSettings().then(setBackupSettings);
    void window.billingApi.getCloudBackupSettings().then((s) => {
      setCloudSettings(s);
      if (s.enabled) {
        void loadCloudHistory();
      }
    });
    const unsub = window.billingApi.onCloudBackupProgress((evt) => {
      setCloudProgress(evt);
    });
    return unsub;
  }, []);

  async function loadCloudHistory() {
    setHistoryLoading(true);
    try {
      const res = await window.billingApi.listCloudBackups();
      if (res.ok) {
        setCloudHistory(res.backups);
        setCloudQuota(res.quota ?? null);
      } else if (res.error) {
        setCloudErr(res.error);
      }
    } finally {
      setHistoryLoading(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSavedMsg(null);
    await window.billingApi.updateShop({
      name,
      phone,
      gstin,
      invoice_prefix: invoicePrefix,
      address,
      whatsapp_mode: waMode,
      whatsapp_server_url: waServerUrl,
      whatsapp_template_en: waTemplateEn,
      whatsapp_template_hi: waTemplateHi
    });
    await onShopUpdated();
    setSavedMsg(lang === 'hi' ? 'दुकान की सेटिंग्स सेव हो गई।' : 'Shop settings saved.');
  }

  async function handleManualBackup() {
    setBackupMsg(null);
    setBackupErr(null);
    try {
      const res = await window.billingApi.createManualBackup();
      if (res.ok && res.filePath) {
        setBackupMsg(`Backup saved to ${res.filePath}`);
      }
    } catch (err) {
      setBackupErr(toPlainLanguageError(err, lang));
    }
  }

  async function handleRestoreBackup() {
    setBackupMsg(null);
    setBackupErr(null);
    try {
      const res = await window.billingApi.restoreDatabaseFromBackup();
      if (res.ok && res.restoredFrom) {
        await onShopUpdated();
        setBackupMsg(`Database restored from ${res.restoredFrom}`);
      }
    } catch (err) {
      setBackupErr(toPlainLanguageError(err, lang));
    }
  }

  async function handleChooseAutoFolder() {
    setBackupMsg(null);
    setBackupErr(null);
    try {
      const updated = await window.billingApi.chooseAutoBackupFolder();
      setBackupSettings(updated);
      if (updated.auto_backup_dir) {
        setBackupMsg(`Automatic daily backup folder set to ${updated.auto_backup_dir}`);
      }
    } catch (err) {
      setBackupErr(toPlainLanguageError(err, lang));
    }
  }

  async function handleUpdateCloudSetting(patch: Partial<CloudBackupSettings>) {
    setCloudMsg(null);
    setCloudErr(null);
    const updated = await window.billingApi.updateCloudBackupSettings(patch);
    setCloudSettings(updated);
  }

  async function handleCloudBackupNow() {
    setCloudBusy(true);
    setCloudMsg(null);
    setCloudErr(null);
    try {
      const res = await window.billingApi.runCloudBackupNow();
      const refreshed = await window.billingApi.getCloudBackupSettings();
      setCloudSettings(refreshed);
      if (res.ok) {
        setCloudMsg(
          `Cloud backup complete (${((res.sizeBytes ?? 0) / 1024).toFixed(1)} KB encrypted).`
        );
        await loadCloudHistory();
      } else {
        setCloudErr(res.error || 'Cloud backup failed.');
      }
    } catch (err) {
      setCloudErr(toPlainLanguageError(err, lang));
    } finally {
      setCloudBusy(false);
    }
  }

  async function handleShowRecoveryKey() {
    const info = await window.billingApi.getCloudBackupRecoveryKey();
    setRecoveryKeyInfo({ recoveryKey: info.recoveryKey, warning: info.warning });
  }

  async function handleDownloadCloudBackup(backupId: string) {
    setCloudMsg(null);
    setCloudErr(null);
    const res = await window.billingApi.downloadCloudBackup(backupId);
    if (res.ok && res.filePath) {
      setCloudMsg(`Encrypted backup downloaded to ${res.filePath}`);
    } else if (!res.canceled && res.error) {
      setCloudErr(res.error);
    }
  }

  async function handleDeleteCloudBackup(backupId: string) {
    setCloudMsg(null);
    setCloudErr(null);
    const res = await window.billingApi.deleteCloudBackup(backupId);
    if (res.ok) {
      setCloudMsg('Cloud backup deleted.');
      await loadCloudHistory();
    } else if (!res.canceled && res.error) {
      setCloudErr(res.error);
    }
  }

  async function handlePreviewRetention() {
    if (!cloudSettings) return;
    setCloudErr(null);
    const res = await window.billingApi.previewCloudBackupRetention({
      daily_keep: cloudSettings.retention.daily_keep,
      weekly_keep: cloudSettings.retention.weekly_keep,
      monthly_keep: cloudSettings.retention.monthly_keep
    });
    if (res.ok && res.preview) {
      setRetentionPreview(res.preview);
    } else if (res.error) {
      setCloudErr(res.error);
    }
  }

  async function handleEnableAndApplyRetention() {
    if (!cloudSettings) return;
    setCloudBusy(true);
    setCloudErr(null);
    try {
      await handleUpdateCloudSetting({
        retention: { ...cloudSettings.retention, enabled: true }
      });
      const res = await window.billingApi.applyCloudBackupRetention({
        daily_keep: cloudSettings.retention.daily_keep,
        weekly_keep: cloudSettings.retention.weekly_keep,
        monthly_keep: cloudSettings.retention.monthly_keep
      });
      if (res.ok) {
        setRetentionPreview(null);
        setCloudMsg(`Retention policy enabled. Pruned ${res.deletedCount ?? 0} old backup(s).`);
        await loadCloudHistory();
      } else if (res.error) {
        setCloudErr(res.error);
      }
    } finally {
      setCloudBusy(false);
    }
  }

  async function handleRestoreCloudBackup(backupId: string) {
    setCloudBusy(true);
    setCloudMsg(null);
    setCloudErr(null);
    try {
      const res = await window.billingApi.restoreCloudBackup({
        backupId,
        recoveryKey: restoreKeyInput.trim() || undefined
      });
      if (res.ok) {
        await onShopUpdated();
        const migNote = res.migratedFromSchema
          ? ` (migrated schema v${res.migratedFromSchema} -> v${res.currentSchema})`
          : '';
        setCloudMsg(
          `Restored ${res.restoredFiles ?? 1} file(s)${migNote}. Safety backup: ${res.safetyBackupPath ?? 'created'}`
        );
      } else if (!res.canceled && res.error) {
        setCloudErr(res.error);
      }
    } finally {
      setCloudBusy(false);
    }
  }

  async function handleRestoreCloudBackupFromFile() {
    setCloudBusy(true);
    setCloudMsg(null);
    setCloudErr(null);
    try {
      const res = await window.billingApi.restoreCloudBackupFromFile({
        recoveryKey: restoreKeyInput.trim() || undefined
      });
      if (res.ok) {
        await onShopUpdated();
        const migNote = res.migratedFromSchema
          ? ` (migrated schema v${res.migratedFromSchema} -> v${res.currentSchema})`
          : '';
        setCloudMsg(
          `Restored ${res.restoredFiles ?? 1} file(s)${migNote}. Safety backup: ${res.safetyBackupPath ?? 'created'}`
        );
      } else if (!res.canceled && res.error) {
        setCloudErr(res.error);
      }
    } finally {
      setCloudBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-stone-900">
            {lang === 'hi' ? 'सेटिंग्स (Settings)' : 'Settings'}
          </h1>
          <p className="text-sm text-stone-500">
            {lang === 'hi'
              ? 'दुकान का विवरण, भाषा, बैकअप/रीस्टोर और लाइसेंस।'
              : 'Shop profile, language, backup/restore, and license status.'}
          </p>
        </div>

        <div className="inline-flex rounded-lg border border-stone-200 bg-white p-1 text-xs">
          <button
            type="button"
            onClick={() => onChangeLang('en')}
            className={`rounded-md px-3 py-1.5 font-medium ${
              lang === 'en' ? 'bg-amber-500 text-stone-950' : 'text-stone-600'
            }`}
          >
            English
          </button>
          <button
            type="button"
            onClick={() => onChangeLang('hi')}
            className={`rounded-md px-3 py-1.5 font-medium ${
              lang === 'hi' ? 'bg-amber-500 text-stone-950' : 'text-stone-600'
            }`}
          >
            हिन्दी
          </button>
        </div>
      </div>

      <form
        onSubmit={handleSubmit}
        className="grid gap-4 rounded-xl border border-stone-200 bg-white p-5 shadow-xs sm:grid-cols-2"
      >
        <div>
          <label className="block text-xs font-medium text-stone-600">Shop Name</label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
            required
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-stone-600">Phone</label>
          <input
            type="text"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-stone-600">GSTIN</label>
          <input
            type="text"
            value={gstin}
            onChange={(e) => setGstin(e.target.value)}
            className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm font-mono uppercase"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-stone-600">Invoice Prefix</label>
          <input
            type="text"
            value={invoicePrefix}
            onChange={(e) => setInvoicePrefix(e.target.value)}
            className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm font-mono uppercase"
          />
        </div>
        <div className="sm:col-span-2">
          <label className="block text-xs font-medium text-stone-600">Address</label>
          <textarea
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            rows={2}
            className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
          />
        </div>

        <div className="border-t border-stone-200 pt-4 sm:col-span-2">
          <h2 className="text-sm font-semibold text-stone-800">
            WhatsApp Bill Sharing &amp; Thank You Templates
          </h2>
          <p className="text-xs text-stone-500">
            Use placeholders <code className="font-mono">{'{{bill_no}}'}</code> and{' '}
            <code className="font-mono">{'{{total_amount}}'}</code>.
          </p>
        </div>

        <div>
          <label className="block text-xs font-medium text-stone-600">WhatsApp Mode</label>
          <select
            value={waMode}
            onChange={(e) => setWaMode(e.target.value as WhatsAppMode)}
            className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
          >
            <option value="WEB">WhatsApp Web (Free Manual Attach)</option>
            <option value="CLOUD">WhatsApp Business Cloud API (Backend)</option>
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-stone-600">
            Cloud API Backend URL
          </label>
          <input
            type="url"
            value={waServerUrl}
            onChange={(e) => setWaServerUrl(e.target.value)}
            className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm font-mono"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-stone-600">
            English Thank You Template
          </label>
          <textarea
            value={waTemplateEn}
            onChange={(e) => setWaTemplateEn(e.target.value)}
            rows={6}
            className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-xs"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-stone-600">
            Hindi Thank You Template (हिन्दी)
          </label>
          <textarea
            value={waTemplateHi}
            onChange={(e) => setWaTemplateHi(e.target.value)}
            rows={6}
            className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-xs"
          />
        </div>
        <div className="flex items-center gap-4 sm:col-span-2">
          <button
            type="submit"
            className="rounded-lg bg-amber-500 px-5 py-2 text-sm font-semibold text-stone-950 hover:bg-amber-400"
          >
            {lang === 'hi' ? 'सेटिंग्स सेव करें' : 'Save Settings'}
          </button>
          {savedMsg && <span className="text-xs font-medium text-emerald-700">{savedMsg}</span>}
        </div>
      </form>

      {/* Backup & Restore */}
      <div className="space-y-4 rounded-xl border border-stone-200 bg-white p-5 shadow-xs">
        <div>
          <h2 className="text-sm font-semibold text-stone-800">
            {lang === 'hi' ? 'डेटाबेस बैकअप व रीस्टोर' : 'Backup & Restore'}
          </h2>
          <p className="text-xs text-stone-500">
            One-click SQLite backup/restore plus automatic daily backup to your chosen folder.
          </p>
        </div>

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => void handleManualBackup()}
            className="inline-flex items-center gap-2 rounded-lg bg-stone-900 px-4 py-2 text-xs font-semibold text-white hover:bg-stone-800"
          >
            <HardDriveDownload className="h-4 w-4" />
            One-Click Backup
          </button>
          <button
            type="button"
            onClick={() => void handleRestoreBackup()}
            className="inline-flex items-center gap-2 rounded-lg border border-stone-300 bg-white px-4 py-2 text-xs font-semibold text-stone-800 hover:bg-stone-50"
          >
            <RotateCcw className="h-4 w-4" />
            Restore from Backup
          </button>
          <button
            type="button"
            onClick={() => void handleChooseAutoFolder()}
            className="inline-flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100"
          >
            <FolderOpen className="h-4 w-4" />
            Set Daily Auto-Backup Folder
          </button>
        </div>

        <div className="rounded-lg bg-stone-50 p-3 text-xs text-stone-600">
          <p>
            Auto-Backup Folder:{' '}
            <span className="font-mono text-stone-900">
              {backupSettings?.auto_backup_dir || 'Not configured'}
            </span>
          </p>
          <p className="mt-1">
            Last Auto-Backup:{' '}
            <span className="font-mono text-stone-900">
              {backupSettings?.last_auto_backup_date || 'Never'}
            </span>
          </p>
        </div>

        {backupMsg && <p className="text-xs font-medium text-emerald-700">{backupMsg}</p>}
        {backupErr && <p className="text-xs font-medium text-rose-700">{backupErr}</p>}
      </div>

      {/* Cloud Backup (Optional) */}
      <div className="space-y-4 rounded-xl border border-stone-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-stone-800">
              <Cloud className="h-4 w-4 text-amber-600" />
              Cloud Backup (Optional)
            </h2>
            <p className="text-xs text-stone-500">
              AES-256-GCM encrypted backup to Cloudflare R2 via your licensed backend. Billing works
              offline even if cloud backup is disabled or unreachable.
            </p>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-stone-800">
            <input
              type="checkbox"
              checked={Boolean(cloudSettings?.enabled)}
              onChange={(e) => void handleUpdateCloudSetting({ enabled: e.target.checked })}
              className="h-4 w-4 accent-amber-500"
            />
            Enable Online Backup
          </label>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-medium text-stone-600">
              Cloud Backup Server URL
            </label>
            <input
              type="url"
              value={resolveServerUrl(cloudSettings?.server_url)}
              onChange={(e) =>
                setCloudSettings((prev) =>
                  prev ? { ...prev, server_url: e.target.value } : prev
                )
              }
              onBlur={(e) => void handleUpdateCloudSetting({ server_url: e.target.value })}
              className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm font-mono"
            />
          </div>
          <div className="flex flex-col justify-end gap-2 text-xs text-stone-700">
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={Boolean(cloudSettings?.auto_daily)}
                disabled={!cloudSettings?.enabled}
                onChange={(e) => void handleUpdateCloudSetting({ auto_daily: e.target.checked })}
                className="h-4 w-4 accent-amber-500"
              />
              Automatic daily cloud backup
            </label>
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={Boolean(cloudSettings?.backup_on_close)}
                disabled={!cloudSettings?.enabled}
                onChange={(e) =>
                  void handleUpdateCloudSetting({ backup_on_close: e.target.checked })
                }
                className="h-4 w-4 accent-amber-500"
              />
              Backup on application close (if previous backup is older than{' '}
              {cloudSettings?.close_backup_min_age_hours ?? 6}h)
            </label>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={cloudBusy || !cloudSettings?.enabled}
            onClick={() => void handleCloudBackupNow()}
            className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-stone-950 hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Cloud className="h-4 w-4" />
            {cloudBusy ? 'Backing up...' : 'Backup Now'}
          </button>

          <button
            type="button"
            onClick={() => void handleShowRecoveryKey()}
            className="inline-flex items-center gap-2 rounded-lg border border-stone-300 bg-white px-4 py-2 text-xs font-semibold text-stone-800 hover:bg-stone-50"
          >
            <KeyRound className="h-4 w-4" />
            View Recovery Key
          </button>

          <button
            type="button"
            disabled={cloudBusy}
            onClick={() => void handleRestoreCloudBackupFromFile()}
            className="inline-flex items-center gap-2 rounded-lg border border-stone-300 bg-white px-4 py-2 text-xs font-semibold text-stone-800 hover:bg-stone-50 disabled:opacity-50"
          >
            <RotateCcw className="h-4 w-4" />
            Restore from Encrypted File
          </button>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-stone-600">
            Recovery Key for Cross-Device Restore (optional if restoring on the original device)
          </label>
          <input
            type="text"
            value={restoreKeyInput}
            onChange={(e) => setRestoreKeyInput(e.target.value)}
            placeholder="JWL-REC-XXXX-XXXX-..."
            className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-1.5 font-mono text-xs"
          />
        </div>

        {cloudProgress && cloudProgress.stage !== 'idle' && (
          <div className="space-y-1.5 rounded-lg bg-stone-50 p-3 text-xs">
            <div className="flex items-center justify-between text-stone-700">
              <span className="font-medium">{cloudProgress.message}</span>
              <span className="font-mono">{cloudProgress.percent}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-stone-200">
              <div
                className={`h-full transition-all ${
                  cloudProgress.stage === 'error'
                    ? 'bg-rose-500'
                    : cloudProgress.stage === 'done'
                      ? 'bg-emerald-600'
                      : 'bg-amber-500'
                }`}
                style={{ width: `${Math.max(0, Math.min(100, cloudProgress.percent))}%` }}
              />
            </div>
          </div>
        )}

        <div className="rounded-lg bg-stone-50 p-3 text-xs text-stone-600">
          <p>
            Last Successful Cloud Backup:{' '}
            <span className="font-mono text-stone-900">
              {cloudSettings?.last_backup_at
                ? new Date(cloudSettings.last_backup_at).toLocaleString()
                : 'Never'}
            </span>
            {cloudSettings?.last_backup_size_bytes
              ? ` (${(cloudSettings.last_backup_size_bytes / 1024).toFixed(1)} KB)`
              : ''}
          </p>
        </div>

        {cloudMsg && <p className="text-xs font-medium text-emerald-700">{cloudMsg}</p>}
        {(cloudErr || cloudSettings?.last_error) && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
            <span>{cloudErr || cloudSettings?.last_error}</span>
            <button
              type="button"
              disabled={cloudBusy || !cloudSettings?.enabled}
              onClick={() => void handleCloudBackupNow()}
              className="inline-flex items-center gap-1 rounded-md bg-rose-700 px-3 py-1 font-semibold text-white hover:bg-rose-600 disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Retry
            </button>
          </div>
        )}

        {recoveryKeyInfo && (
          <div className="space-y-1.5 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs">
            <p className="font-semibold text-amber-950">Your Backup Recovery Key:</p>
            <p className="select-all break-all rounded bg-white px-2.5 py-1.5 font-mono text-stone-900">
              {recoveryKeyInfo.recoveryKey}
            </p>
            <p className="text-[11px] text-amber-900">{recoveryKeyInfo.warning}</p>
          </div>
        )}

        {/* Retention Policy */}
        <div className="space-y-3 border-t border-stone-200 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-stone-800">
                Retention Policy (Never Deletes Silently)
              </h3>
              <p className="text-[11px] text-stone-500">
                Keep the newest daily, weekly, and monthly backups. Preview before enabling or
                pruning older backups.
              </p>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                cloudSettings?.retention.enabled
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-stone-100 text-stone-600'
              }`}
            >
              {cloudSettings?.retention.enabled ? 'Enabled' : 'Disabled'}
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-[11px] font-medium text-stone-600">
                Daily Backups to Keep
              </label>
              <input
                type="number"
                min={1}
                max={90}
                value={cloudSettings?.retention.daily_keep ?? 7}
                onChange={(e) =>
                  setCloudSettings((prev) =>
                    prev
                      ? {
                          ...prev,
                          retention: {
                            ...prev.retention,
                            daily_keep: Math.max(1, Number(e.target.value) || 7)
                          }
                        }
                      : prev
                  )
                }
                className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-stone-600">
                Weekly Backups to Keep
              </label>
              <input
                type="number"
                min={1}
                max={52}
                value={cloudSettings?.retention.weekly_keep ?? 4}
                onChange={(e) =>
                  setCloudSettings((prev) =>
                    prev
                      ? {
                          ...prev,
                          retention: {
                            ...prev.retention,
                            weekly_keep: Math.max(1, Number(e.target.value) || 4)
                          }
                        }
                      : prev
                  )
                }
                className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-stone-600">
                Monthly Backups to Keep
              </label>
              <input
                type="number"
                min={1}
                max={60}
                value={cloudSettings?.retention.monthly_keep ?? 12}
                onChange={(e) =>
                  setCloudSettings((prev) =>
                    prev
                      ? {
                          ...prev,
                          retention: {
                            ...prev.retention,
                            monthly_keep: Math.max(1, Number(e.target.value) || 12)
                          }
                        }
                      : prev
                  )
                }
                className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-1.5 text-xs"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!cloudSettings?.enabled}
              onClick={() => void handlePreviewRetention()}
              className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-semibold text-stone-800 hover:bg-stone-50 disabled:opacity-50"
            >
              Preview Retention Impact
            </button>
            {cloudSettings?.retention.enabled && (
              <button
                type="button"
                onClick={() =>
                  void handleUpdateCloudSetting({
                    retention: { ...cloudSettings.retention, enabled: false }
                  })
                }
                className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-semibold text-stone-600 hover:bg-stone-50"
              >
                Disable Retention
              </button>
            )}
          </div>

          {retentionPreview && (
            <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
              <p className="font-semibold">
                Retention Preview: {retentionPreview.keep_count} backup(s) will be kept,{' '}
                {retentionPreview.delete_count} older backup(s) will be permanently deleted.
              </p>
              <p className="text-[11px]">
                Backups outside the last {cloudSettings?.retention.daily_keep ?? 7} daily,{' '}
                {cloudSettings?.retention.weekly_keep ?? 4} weekly, and{' '}
                {cloudSettings?.retention.monthly_keep ?? 12} monthly slots are removed only when
                you confirm below.
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={cloudBusy}
                  onClick={() => void handleEnableAndApplyRetention()}
                  className="rounded-md bg-amber-600 px-3 py-1.5 font-semibold text-white hover:bg-amber-500 disabled:opacity-50"
                >
                  Confirm &amp; Enable Retention
                </button>
                <button
                  type="button"
                  onClick={() => setRetentionPreview(null)}
                  className="rounded-md border border-stone-300 bg-white px-3 py-1.5 font-semibold text-stone-700"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Cloud Backup History */}
        <div className="space-y-3 border-t border-stone-200 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-stone-800">Cloud Backup History</h3>
              {cloudQuota && (
                <p className="text-[11px] text-stone-500">
                  Storage Used: {(cloudQuota.used_bytes / (1024 * 1024)).toFixed(2)} MB /{' '}
                  {(cloudQuota.quota_bytes / (1024 * 1024)).toFixed(0)} MB (
                  {cloudQuota.backup_count} backups)
                </p>
              )}
            </div>
            <button
              type="button"
              disabled={historyLoading || !cloudSettings?.enabled}
              onClick={() => void loadCloudHistory()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-semibold text-stone-800 hover:bg-stone-50 disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {historyLoading ? 'Loading...' : 'Refresh History'}
            </button>
          </div>

          {cloudHistory.length === 0 ? (
            <p className="rounded-lg bg-stone-50 p-3 text-xs text-stone-500">
              No cloud backups found for this license yet.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-stone-200">
              <table className="min-w-full divide-y divide-stone-200 text-left text-xs">
                <thead className="bg-stone-50 text-[11px] font-semibold text-stone-600">
                  <tr>
                    <th className="px-3 py-2">Date &amp; Time</th>
                    <th className="px-3 py-2">Size</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Device</th>
                    <th className="px-3 py-2">App Version</th>
                    <th className="px-3 py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 bg-white">
                  {cloudHistory.map((item) => (
                    <tr key={item.id}>
                      <td className="px-3 py-2 font-mono text-stone-800">
                        {new Date(item.created_at).toLocaleString()}
                      </td>
                      <td className="px-3 py-2 font-mono text-stone-700">
                        {(item.size_bytes / 1024).toFixed(1)} KB
                      </td>
                      <td className="px-3 py-2">
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-emerald-800">
                          {item.status}
                        </span>
                      </td>
                      <td className="px-3 py-2 font-mono text-stone-600">{item.device_id}</td>
                      <td className="px-3 py-2 font-mono text-stone-600">v{item.app_version}</td>
                      <td className="px-3 py-2 text-right">
                        <div className="inline-flex gap-1.5">
                          <button
                            type="button"
                            disabled={cloudBusy}
                            onClick={() => void handleRestoreCloudBackup(item.id)}
                            className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Restore
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDownloadCloudBackup(item.id)}
                            className="inline-flex items-center gap-1 rounded border border-stone-300 px-2 py-1 text-[11px] font-medium text-stone-700 hover:bg-stone-50"
                          >
                            <Download className="h-3 w-3" />
                            Download
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteCloudBackup(item.id)}
                            className="inline-flex items-center gap-1 rounded border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100"
                          >
                            <Trash2 className="h-3 w-3" />
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* License Status */}
      <div className="rounded-xl border border-stone-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-stone-800">License Status</h2>
          {!confirmSignOut ? (
            <button
              type="button"
              onClick={() => setConfirmSignOut(true)}
              className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
            >
              Sign Out / Switch License Key
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <span className="text-xs text-rose-700">Deactivate this PC&apos;s license?</span>
              <button
                type="button"
                disabled={signingOut}
                onClick={async () => {
                  setSigningOut(true);
                  try {
                    await window.billingApi.deactivateLicenseOnline();
                    if (onLicenseChanged) {
                      await onLicenseChanged();
                    }
                  } finally {
                    setSigningOut(false);
                    setConfirmSignOut(false);
                  }
                }}
                className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
              >
                {signingOut ? 'Signing Out...' : 'Confirm Sign Out'}
              </button>
              <button
                type="button"
                disabled={signingOut}
                onClick={() => setConfirmSignOut(false)}
                className="rounded-lg border border-stone-300 px-2.5 py-1.5 text-xs text-stone-700 hover:bg-stone-100"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
        <dl className="mt-3 grid gap-3 text-xs sm:grid-cols-3">
          <div className="rounded-lg bg-stone-50 p-3">
            <dt className="text-stone-500">Status &amp; Plan</dt>
            <dd className="mt-1 font-mono font-semibold text-emerald-700">
              {licenseStatus?.status ?? 'UNKNOWN'}
              {licenseStatus?.payload ? ` (${licenseStatus.payload.plan_days}d)` : ''}
            </dd>
          </div>
          <div className="rounded-lg bg-stone-50 p-3">
            <dt className="text-stone-500">Expires At</dt>
            <dd className="mt-1 font-mono text-stone-800">
              {licenseStatus?.payload?.expires_at.slice(0, 10) ?? '—'}
            </dd>
          </div>
          <div className="rounded-lg bg-stone-50 p-3">
            <dt className="text-stone-500">Key</dt>
            <dd className="mt-1 font-mono text-stone-800">
              {licenseStatus?.payload?.key ?? '—'}
            </dd>
          </div>
        </dl>
        {licenseStatus && (
          <p className="mt-3 break-all font-mono text-[11px] text-stone-500">
            Machine Hash: {licenseStatus.machine_hash}
          </p>
        )}
      </div>
    </div>
  );
}
