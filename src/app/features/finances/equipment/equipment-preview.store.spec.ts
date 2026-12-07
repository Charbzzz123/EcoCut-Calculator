import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { ExpensesPreviewStore } from '../expenses/expenses-preview.store.js';
import {
  allowedStatuses,
  currentStatus,
  EquipmentPreviewStore,
} from './equipment-preview.store.js';

describe('EquipmentPreviewStore', () => {
  let store: EquipmentPreviewStore;
  let expenses: ExpensesPreviewStore;

  beforeEach(() => {
    store = TestBed.inject(EquipmentPreviewStore);
    expenses = TestBed.inject(ExpensesPreviewStore);
  });

  it('scopes asset writes and prevents an expense from being linked twice', () => {
    const service = {
      on: '2026-11-20',
      type: 'Repair',
      work: 'Replaced bearings',
      provider: '',
      expenseId: 'demo-repair',
    } as const;
    expect(() => store.service('ecoair', 'trimmer', service)).toThrow('selected company');
    expect(() => store.service('ecoair', 'vacuum', service)).toThrow(
      'unlinked maintenance expense',
    );
    expect(() => store.service('ecocut', 'trimmer', service)).toThrow(
      'unlinked maintenance expense',
    );
    expect(expenses.list('ecocut')).toHaveLength(1);
    expect(store.linkedExpense('ecoair', 'demo-repair')).toBeUndefined();
    store.service('ecocut', 'trimmer', { ...service, expenseId: '' });
    expect(store.list('ecocut')[0].history).toHaveLength(2);
    expect(expenses.list('ecocut')).toHaveLength(1);
  });

  it('keeps a corrected sale in history and rejects invalid or repeated sale payments', () => {
    const sale = {
      status: 'Sold',
      on: '2026-11-20',
      reason: 'Sample sale',
      saleCents: 15000,
    } as const;
    store.changeStatus('ecocut', 'trimmer', sale);
    expect(currentStatus(store.list('ecocut')[0])).toBe('Sold');
    store.changeStatus('ecocut', 'trimmer', {
      status: 'Active',
      on: '2026-11-21',
      reason: 'Wrong asset',
      saleCents: 0,
    });
    expect(currentStatus(store.list('ecocut')[0])).toBe('Active');
    const payment = { on: '2026-11-25', cents: 10000, reference: 'receipt-1' };
    expect(() => store.recordProceeds('ecocut', 'trimmer', payment)).toThrow(
      'Mark the equipment sold',
    );
    store.changeStatus('ecocut', 'trimmer', { ...sale, on: '2026-11-23' });
    expect(() =>
      store.recordProceeds('ecocut', 'trimmer', { ...payment, on: '2026-11-22' }),
    ).toThrow('2026-11-23');
    store.recordProceeds('ecocut', 'trimmer', payment);
    expect(() =>
      store.recordProceeds('ecocut', 'trimmer', { ...payment, reference: 'RECEIPT-1' }),
    ).toThrow('already recorded');
    const asset = store.list('ecocut')[0];
    expect(allowedStatuses(asset)).toEqual([]);
    expect(asset.statusHistory).toHaveLength(3);
    expect(asset.payments).toEqual([payment]);
  });
});
