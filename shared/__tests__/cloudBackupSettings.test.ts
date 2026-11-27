import { describe, expect, it } from 'vitest';
import { shouldRunCloseBackup, shouldRunDailyCloudBackup } from '../cloudBackupSchedule';

describe('Cloud Backup Schedule Rules (Phase 14.3)', () => {
  it('runs daily backup only when enabled, auto_daily is on, and not yet backed up today', () => {
    expect(
      shouldRunDailyCloudBackup({ enabled: false, auto_daily: true, last_backup_at: null }, '2026-11-26')
    ).toBe(false);

    expect(
      shouldRunDailyCloudBackup({ enabled: true, auto_daily: false, last_backup_at: null }, '2026-11-26')
    ).toBe(false);

    expect(
      shouldRunDailyCloudBackup({ enabled: true, auto_daily: true, last_backup_at: null }, '2026-11-26')
    ).toBe(true);

    expect(
      shouldRunDailyCloudBackup(
        { enabled: true, auto_daily: true, last_backup_at: '2026-11-26T09:00:00.000Z' },
        '2026-11-26'
      )
    ).toBe(false);

    expect(
      shouldRunDailyCloudBackup(
        { enabled: true, auto_daily: true, last_backup_at: '2026-11-25T18:00:00.000Z' },
        '2026-11-26'
      )
    ).toBe(true);
  });

  it('runs close backup only when enabled, backup_on_close is on, and previous backup is not recent', () => {
    const now = Date.parse('2026-11-26T18:00:00.000Z');

    expect(
      shouldRunCloseBackup(
        {
          enabled: false,
          backup_on_close: true,
          last_backup_at: null,
          close_backup_min_age_hours: 6
        },
        now
      )
    ).toBe(false);

    // Recent backup (2 hours ago < 6h) -> skip
    expect(
      shouldRunCloseBackup(
        {
          enabled: true,
          backup_on_close: true,
          last_backup_at: '2026-11-26T16:00:00.000Z',
          close_backup_min_age_hours: 6
        },
        now
      )
    ).toBe(false);

    // Stale backup (7 hours ago >= 6h) -> run
    expect(
      shouldRunCloseBackup(
        {
          enabled: true,
          backup_on_close: true,
          last_backup_at: '2026-11-26T11:00:00.000Z',
          close_backup_min_age_hours: 6
        },
        now
      )
    ).toBe(true);
  });
});
