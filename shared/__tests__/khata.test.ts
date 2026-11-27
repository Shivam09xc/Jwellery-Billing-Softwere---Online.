import { describe, expect, it } from 'vitest';
import type { LedgerEntry } from '../types';
import { computeKhataStatement } from '../khata';

function makeEntry(
  id: number,
  entry_type: LedgerEntry['entry_type'],
  amount_paise: number
): LedgerEntry {
  return {
    id,
    bill_id: null,
    customer_id: 1,
    entry_type,
    amount_paise,
    payment_mode: 'CASH',
    description: `Entry ${id}`,
    created_at: '2026-11-25 10:00:00'
  };
}

describe('Khata statement calculation', () => {
  it('computes opening, running, debit/credit totals, and closing balance accurately', () => {
    const prior = [
      makeEntry(1, 'DEBIT', 500_000), // +5000
      makeEntry(2, 'CREDIT', 200_000) // -2000 -> opening = 3000 (300_000)
    ];
    const period = [
      makeEntry(3, 'DEBIT', 150_000), // +1500 -> 4500
      makeEntry(4, 'CREDIT', 250_000), // -2500 -> 2000
      makeEntry(5, 'RETURN', 50_000) // -500 -> 1500
    ];

    const stmt = computeKhataStatement({
      priorEntries: prior,
      periodEntriesAsc: period
    });

    expect(stmt.openingBalancePaise).toBe(300_000);
    expect(stmt.totalDebitPaise).toBe(150_000);
    expect(stmt.totalCreditPaise).toBe(300_000);
    expect(stmt.closingBalancePaise).toBe(150_000);
    expect(stmt.rows.map((r) => r.runningBalancePaise)).toEqual([450_000, 200_000, 150_000]);
  });
});
