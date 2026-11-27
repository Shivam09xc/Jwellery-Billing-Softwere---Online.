import { describe, expect, it } from 'vitest';
import { computeRetentionPlan } from '../cloudBackupRetention';

describe('Cloud Backup Retention Policy (Phase 14.4)', () => {
  it('keeps last 7 daily, 4 weekly, and 12 monthly backups and marks older ones for deletion', () => {
    // Generate 15 daily backups on consecutive days + 2 older backups in prior months
    const backups = [
      // 10 consecutive days in Nov 2026
      ...Array.from({ length: 10 }, (_, idx) => ({
        id: `nov-${10 - idx}`,
        created_at: `2026-11-${String(10 - idx).padStart(2, '0')}T12:00:00.000Z`
      })),
      // Extra backup on same day (should not take extra daily slot)
      { id: 'nov-10-morning', created_at: '2026-11-10T06:00:00.000Z' },
      // Earlier months
      { id: 'oct-15', created_at: '2026-10-15T12:00:00.000Z' },
      { id: 'sep-15', created_at: '2026-09-15T12:00:00.000Z' }
    ];

    const plan = computeRetentionPlan(backups, {
      daily_keep: 7,
      weekly_keep: 4,
      monthly_keep: 12
    });

    // nov-10..nov-4 (7 daily), nov-2 (weekly W45), oct-15 (weekly+monthly), sep-15 (weekly+monthly)
    expect(plan.keepIds).toContain('nov-10');
    expect(plan.keepIds).toContain('nov-4');
    expect(plan.keepIds).toContain('oct-15');
    expect(plan.keepIds).toContain('sep-15');

    // Duplicate same-day morning backup and redundant nov-3/nov-1 not needed for weekly/monthly
    expect(plan.deleteIds).toContain('nov-10-morning');
    expect(plan.deleteIds.length).toBeGreaterThan(0);
  });
});
