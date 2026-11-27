import type { LedgerEntry } from './types';

export interface KhataTransactionRow {
  entry: LedgerEntry;
  debitPaise: number;
  creditPaise: number;
  runningBalancePaise: number;
}

export interface KhataStatement {
  openingBalancePaise: number;
  totalDebitPaise: number;
  totalCreditPaise: number;
  closingBalancePaise: number;
  rows: KhataTransactionRow[];
}

export function ledgerSignedDeltaPaise(entryType: LedgerEntry['entry_type'], amountPaise: number): number {
  return entryType === 'DEBIT' ? amountPaise : -amountPaise;
}

/**
 * Computes opening balance, chronological running balances, total debit/credit,
 * and closing balance in integer paise.
 */
export function computeKhataStatement(params: {
  priorEntries: LedgerEntry[];
  periodEntriesAsc: LedgerEntry[];
}): KhataStatement {
  let openingBalancePaise = 0;
  for (const e of params.priorEntries) {
    openingBalancePaise += ledgerSignedDeltaPaise(e.entry_type, e.amount_paise);
  }

  let running = openingBalancePaise;
  let totalDebitPaise = 0;
  let totalCreditPaise = 0;
  const rows: KhataTransactionRow[] = [];

  for (const entry of params.periodEntriesAsc) {
    const debitPaise = entry.entry_type === 'DEBIT' ? entry.amount_paise : 0;
    const creditPaise = entry.entry_type === 'DEBIT' ? 0 : entry.amount_paise;
    totalDebitPaise += debitPaise;
    totalCreditPaise += creditPaise;
    running += debitPaise - creditPaise;
    rows.push({
      entry,
      debitPaise,
      creditPaise,
      runningBalancePaise: running
    });
  }

  return {
    openingBalancePaise,
    totalDebitPaise,
    totalCreditPaise,
    closingBalancePaise: openingBalancePaise + totalDebitPaise - totalCreditPaise,
    rows
  };
}
