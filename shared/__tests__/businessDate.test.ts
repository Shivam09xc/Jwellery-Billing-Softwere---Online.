import { describe, expect, it } from 'vitest';
import { getKolkataDateString, msUntilNextKolkataMidnight } from '../businessDate';

describe('Asia/Kolkata (IST) business date helpers', () => {
  it('converts UTC timestamps to Asia/Kolkata YYYY-MM-DD accurately across midnight', () => {
    // 2026-11-25 18:29:59 UTC == 2026-11-25 23:59:59 IST
    const beforeIstMidnight = Date.parse('2026-11-25T18:29:59.000Z');
    expect(getKolkataDateString(beforeIstMidnight)).toBe('2026-11-25');

    // 2026-11-25 18:30:00 UTC == 2026-11-26 00:00:00 IST
    const atIstMidnight = Date.parse('2026-11-25T18:30:00.000Z');
    expect(getKolkataDateString(atIstMidnight)).toBe('2026-11-26');
  });

  it('computes milliseconds until next IST midnight', () => {
    // 23:59:00 IST = 18:29:00 UTC -> 60s + 1s buffer = 61_000 ms
    const oneMinBefore = Date.parse('2026-11-25T18:29:00.000Z');
    expect(msUntilNextKolkataMidnight(oneMinBefore)).toBe(61_000);
  });
});
