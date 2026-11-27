import type { CloudBackupSettings } from './types';

export function shouldRunDailyCloudBackup(
  settings: Pick<CloudBackupSettings, 'enabled' | 'auto_daily' | 'last_backup_at'>,
  todayDateStr: string
): boolean {
  if (!settings.enabled || !settings.auto_daily) {
    return false;
  }
  if (!settings.last_backup_at) {
    return true;
  }
  return settings.last_backup_at.slice(0, 10) !== todayDateStr;
}

export function shouldRunCloseBackup(
  settings: Pick<
    CloudBackupSettings,
    'enabled' | 'backup_on_close' | 'last_backup_at' | 'close_backup_min_age_hours'
  >,
  nowMs: number = Date.now()
): boolean {
  if (!settings.enabled || !settings.backup_on_close) {
    return false;
  }
  if (!settings.last_backup_at) {
    return true;
  }
  const lastMs = Date.parse(settings.last_backup_at);
  if (Number.isNaN(lastMs)) {
    return true;
  }
  const minAgeMs = Math.max(1, settings.close_backup_min_age_hours || 6) * 60 * 60 * 1000;
  return nowMs - lastMs >= minAgeMs;
}
