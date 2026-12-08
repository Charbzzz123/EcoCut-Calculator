import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { PayrollPreviewStore, payrollTotals } from './payroll-preview.store.js';

describe('PayrollPreviewStore', () => {
  let store: PayrollPreviewStore;
  const period = {
    from: '2026-11-15',
    through: '2026-11-21',
    reference: 'Statement 1',
    gross: 100000,
    withheld: 20000,
    employer: 10000,
  };

  beforeEach(() => {
    store = TestBed.inject(PayrollPreviewStore);
  });

  it('preserves approved costs and guards against cross-company and overlapping reviews', () => {
    expect(() => store.approve('ecoair', 'cut-hourly', 'cut-1')).toThrow('selected company');
    expect(() => store.approve('ecoair', 'air-hourly', 'air-1')).toThrow('effective');
    store.approve('ecocut', 'cut-hourly', 'cut-1');
    store.approve('ecocut', 'cut-hourly', 'cut-2');
    expect(store.hourlyEstimate('ecocut', period)).toEqual({ job: 12500, overhead: 9000 });
    expect(() =>
      store.addRate('ecocut', 'cut-hourly', { kind: 'Hourly', on: '2026-11-14', cents: 2700 }),
    ).toThrow('after approved hours');
    store.reconcile('ecocut', period);
    expect(() => store.reconcile('ecocut', { ...period, reference: 'Other' })).toThrow('overlaps');
    expect(() =>
      store.reconcile('ecocut', {
        ...period,
        from: '2026-11-22',
        through: '2026-11-30',
        reference: 'statement 1',
      }),
    ).toThrow('already recorded');
    expect(store.reviews('ecoair')).toEqual([]);
  });

  it('keeps labor costs distinct from the dated cash records', () => {
    store.approve('ecocut', 'cut-hourly', 'cut-1');
    store.approve('ecocut', 'cut-hourly', 'cut-2');
    expect(() => store.reconcile('ecocut', { ...period, withheld: 100001 })).toThrow(
      'withholdings',
    );
    store.reconcile('ecocut', period);
    const id = store.reviews('ecocut')[0].id;
    expect(() => store.settle('ecoair', id, 'payday', '2026-11-22')).toThrow('unavailable');
    expect(() => store.settle('ecocut', id, 'payday', '2026-11-14')).toThrow('precede');
    store.settle('ecocut', id, 'payday', '2026-11-22');
    expect(payrollTotals(store.reviews('ecocut')[0])).toMatchObject({
      cash: 80000,
      outstanding: 30000,
    });
    expect(() => store.settle('ecocut', id, 'payday', '2026-11-22')).toThrow('already recorded');
    store.settle('ecocut', id, 'remittance', '2026-11-25');
    expect(payrollTotals(store.reviews('ecocut')[0])).toMatchObject({
      labor: 110000,
      cash: 110000,
      outstanding: 0,
    });
  });
});
