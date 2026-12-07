import { Injectable, signal } from '@angular/core';
import {
  addActivity,
  expenseState,
  requireDate,
  type DemoCompany,
  type Expense,
  type ExpenseActivity,
} from './expense-ledger.js';

const SAMPLE_EXPENSES: readonly Expense[] = [
  {
    id: 'demo-repair',
    company: 'ecocut',
    on: '2026-11-16',
    cents: 22000,
    category: 'maintenance',
    description: 'Trimmer service',
    vendor: 'Sample Tool Shop',
    jobId: '',
    reference: 'DEMO-220',
    history: [],
  },
  {
    id: 'demo-filters',
    company: 'ecoair',
    on: '2026-11-18',
    cents: 8500,
    category: 'materials',
    description: 'Replacement filters',
    vendor: 'Sample Air Supply',
    jobId: 'air-1',
    reference: 'DEMO-085',
    history: [],
  },
];

@Injectable({ providedIn: 'root' })
export class ExpensesPreviewStore {
  private readonly records = signal(SAMPLE_EXPENSES);

  list(company: DemoCompany): readonly Expense[] {
    return this.records().filter((expense) => expense.company === company);
  }

  create(expense: Omit<Expense, 'id' | 'history'>): void {
    requireDate(expense.on);
    if (!Number.isSafeInteger(expense.cents) || expense.cents <= 0) {
      throw new Error('Enter an expense amount greater than zero.');
    }
    if (!expense.description.trim()) throw new Error('Describe what you paid for.');
    const normalize = (value: string) => value.trim().toLowerCase();
    if (
      expense.reference &&
      this.list(expense.company).some(
        (item) =>
          !expenseState(item).reversed &&
          normalize(item.reference) === normalize(expense.reference) &&
          normalize(item.vendor) === normalize(expense.vendor),
      )
    )
      throw new Error('That vendor and receipt reference already exist.');

    this.records.update((rows) => [...rows, { ...expense, id: crypto.randomUUID(), history: [] }]);
  }

  record(company: DemoCompany, id: string, activity: Omit<ExpenseActivity, 'cashCents'>): void {
    const expense = this.list(company).find((row) => row.id === id);
    if (!expense) throw new Error('This expense is unavailable in the selected company.');
    const updated = addActivity(expense, activity);
    this.records.update((rows) => rows.map((row) => (row === expense ? updated : row)));
  }

  receipt(company: DemoCompany, id: string): Expense | undefined {
    return SAMPLE_EXPENSES.find((row) => row.company === company && row.id === id);
  }
}
