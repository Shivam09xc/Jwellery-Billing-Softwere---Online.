export interface RetentionCandidate {
  id: string;
  created_at: string;
}

export interface RetentionPolicyCounts {
  daily_keep: number;
  weekly_keep: number;
  monthly_keep: number;
}

export interface RetentionPlanResult<T extends RetentionCandidate = RetentionCandidate> {
  keepIds: string[];
  deleteIds: string[];
  keptByReason: Record<string, string[]>;
  toDelete: T[];
}

function getIsoWeekKey(date: Date): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

/**
 * Compute which backups to keep (last N daily, M weekly, K monthly) and which to prune.
 * Pure function — never deletes anything on its own.
 */
export function computeRetentionPlan<T extends RetentionCandidate>(
  backups: T[],
  policy: RetentionPolicyCounts
): RetentionPlanResult<T> {
  const dailyLimit = Math.max(0, Math.floor(policy.daily_keep));
  const weeklyLimit = Math.max(0, Math.floor(policy.weekly_keep));
  const monthlyLimit = Math.max(0, Math.floor(policy.monthly_keep));

  const sorted = [...backups].sort(
    (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)
  );

  const dailyBuckets = new Set<string>();
  const weeklyBuckets = new Set<string>();
  const monthlyBuckets = new Set<string>();

  const keepSet = new Set<string>();
  const keptByReason: Record<string, string[]> = {};

  for (const item of sorted) {
    const dt = new Date(item.created_at);
    if (Number.isNaN(dt.getTime())) {
      keepSet.add(item.id);
      keptByReason[item.id] = ['invalid-date-safe-keep'];
      continue;
    }

    const dayKey = dt.toISOString().slice(0, 10);
    const weekKey = getIsoWeekKey(dt);
    const monthKey = dt.toISOString().slice(0, 7);

    const reasons: string[] = [];

    if (dailyBuckets.size < dailyLimit && !dailyBuckets.has(dayKey)) {
      dailyBuckets.add(dayKey);
      reasons.push('daily');
    }
    if (weeklyBuckets.size < weeklyLimit && !weeklyBuckets.has(weekKey)) {
      weeklyBuckets.add(weekKey);
      reasons.push('weekly');
    }
    if (monthlyBuckets.size < monthlyLimit && !monthlyBuckets.has(monthKey)) {
      monthlyBuckets.add(monthKey);
      reasons.push('monthly');
    }

    if (reasons.length > 0) {
      keepSet.add(item.id);
      keptByReason[item.id] = reasons;
    }
  }

  const toDelete = sorted.filter((b) => !keepSet.has(b.id));
  return {
    keepIds: sorted.filter((b) => keepSet.has(b.id)).map((b) => b.id),
    deleteIds: toDelete.map((b) => b.id),
    keptByReason,
    toDelete
  };
}
