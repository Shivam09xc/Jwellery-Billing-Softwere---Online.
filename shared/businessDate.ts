const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000; // UTC+05:30

/**
 * Returns the YYYY-MM-DD business date in Asia/Kolkata (IST) for any timestamp.
 * Independent of the host OS timezone.
 */
export function getKolkataDateString(nowMs: number = Date.now()): string {
  const istDate = new Date(nowMs + IST_OFFSET_MS);
  const year = istDate.getUTCFullYear();
  const month = String(istDate.getUTCMonth() + 1).padStart(2, '0');
  const day = String(istDate.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Returns milliseconds remaining until the next 00:00:01 Asia/Kolkata midnight.
 */
export function msUntilNextKolkataMidnight(nowMs: number = Date.now()): number {
  const istNow = nowMs + IST_OFFSET_MS;
  const dayMs = 24 * 60 * 60 * 1000;
  const msIntoDay = ((istNow % dayMs) + dayMs) % dayMs;
  return dayMs - msIntoDay + 1000;
}
