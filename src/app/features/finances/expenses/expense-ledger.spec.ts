import { describe, expect, it } from 'vitest';
import {
  addActivity,
  expenseState,
  expenseTotals,
  requireDate,
  type Expense,
} from './expense-ledger.js';

const expense: Expense = {
  company: 'ecocut',
  id: 'repair',
  on: '2026-11-16',
  cents: 22000,
  category: 'maintenance',
  description: 'Repair',
  vendor: 'Vendor',
  jobId: '',
  reference: 'receipt',
  history: [],
};
const credit = {
  id: 'credit',
  on: '2026-12-01',
  note: 'Returned part',
  action: { kind: 'credit', cents: 3505 },
} as const;

describe('expense ledger', () => {
  it('counts the paid expense and vendor credit in their own periods', () => {
    const updated = addActivity(expense, credit);
    expect(expenseTotals([updated], '2026-11-01', '2026-11-30').net).toBe(22000);
    expect(expenseTotals([updated], '2026-12-01', '2026-12-31').net).toBe(-3505);
    expect(expenseState(updated).netCents).toBe(18495);
  });

  it('keeps original history when reversing the credit and the expense', () => {
    const updated = addActivity(expense, credit);
    expect(() =>
      addActivity(updated, {
        id: 'void',
        on: '2026-12-02',
        note: 'Duplicate',
        action: { kind: 'reverse-expense' },
      }),
    ).toThrow('Reverse the vendor credits');
    const corrected = addActivity(updated, {
      id: 'reverse',
      on: '2026-12-02',
      note: 'Wrong credit',
      action: { kind: 'reverse-credit', target: 'credit' },
    });
    const reversed = addActivity(corrected, {
      id: 'void',
      on: '2026-12-03',
      note: 'Duplicate',
      action: { kind: 'reverse-expense' },
    });
    expect(reversed.history.map((item) => item.cashCents)).toEqual([-3505, 3505, -22000]);
    expect(expenseTotals([reversed], '', '')).toEqual({
      paid: 22000,
      credits: 0,
      corrections: -22000,
      net: 0,
    });
    expect(expenseState(reversed).reversed).toBe(true);
    expect(() => addActivity(reversed, { ...credit, id: 'new', on: '2026-12-04' })).toThrow(
      'already been reversed',
    );
    expect(expense.history).toEqual([]);
  });

  it('rejects impossible dates, duplicate entries, and credits above the balance', () => {
    const updated = addActivity(expense, credit);
    expect(() => requireDate('2026-02-29')).toThrow('valid date');
    expect(() => requireDate('2028-02-29')).not.toThrow();
    expect(() => addActivity(updated, credit)).toThrow('already been recorded');
    expect(() =>
      addActivity(updated, {
        ...credit,
        id: 'too-much',
        action: { kind: 'credit', cents: 18496 },
      }),
    ).toThrow('remaining expense');
    expect(() => addActivity(updated, { ...credit, id: 'early', on: '2026-11-30' })).toThrow(
      'last activity',
    );
  });
});
