import { Injectable, inject, signal } from '@angular/core';
import { expenseState, requireDate, type DemoCompany } from '../expenses/expense-ledger.js';
import { ExpensesPreviewStore } from '../expenses/expenses-preview.store.js';
import { todayInToronto } from '../finance-money.js';

export const STATUSES = ['Active', 'Out of service', 'Retired', 'Sold'] as const;
export type EquipmentStatus = (typeof STATUSES)[number];
export const SERVICE_TYPES = ['Inspection', 'Preventive service', 'Repair'] as const;

interface Service {
  on: string;
  type: (typeof SERVICE_TYPES)[number];
  work: string;
  provider: string;
  expenseId: string;
}

interface StatusChange {
  status: EquipmentStatus;
  on: string;
  reason: string;
  saleCents: number;
}

interface Asset {
  id: string;
  company: DemoCompany;
  tag: string;
  name: string;
  model: string;
  location: string;
  acquiredOn: string;
  history: readonly Service[];
  statusHistory: readonly StatusChange[];
  payments: readonly { on: string; cents: number; reference: string }[];
}

const SAMPLES: readonly Asset[] = [
  {
    id: 'trimmer',
    company: 'ecocut',
    tag: 'CUT-01',
    name: 'Hedge trimmer',
    model: 'Sample cordless',
    location: 'Main shop',
    acquiredOn: '2026-05-01',
    history: [
      {
        on: '2026-11-16',
        type: 'Preventive service',
        work: 'Sharpened blades and checked gearbox.',
        provider: 'Sample Tool Shop',
        expenseId: 'demo-repair',
      },
    ],
    statusHistory: [],
    payments: [],
  },
  {
    id: 'vacuum',
    company: 'ecoair',
    tag: 'AIR-01',
    name: 'Duct vacuum',
    model: 'Sample portable',
    location: 'Service van',
    acquiredOn: '2026-05-02',
    history: [],
    statusHistory: [],
    payments: [],
  },
];

export function currentStatus(asset: Asset): EquipmentStatus {
  return asset.statusHistory.at(-1)?.status ?? 'Active';
}

export function allowedStatuses(asset: Asset): EquipmentStatus[] {
  const status = currentStatus(asset);
  if (status === 'Sold')
    return asset.payments.length ? [] : ['Active', 'Out of service', 'Retired'];
  return STATUSES.filter((option) => option !== status);
}

function validateDate(on: string, earliest: string): void {
  requireDate(on);
  if (on < earliest) throw new Error('Use a date on or after ' + earliest + '.');
  if (on > todayInToronto()) throw new Error('Enter a date that is today or earlier.');
}

@Injectable({ providedIn: 'root' })
export class EquipmentPreviewStore {
  private readonly expenses = inject(ExpensesPreviewStore);
  private readonly records = signal(SAMPLES);

  list(company: DemoCompany): readonly Asset[] {
    return this.records().filter((asset) => asset.company === company);
  }

  create(
    input: Pick<Asset, 'company' | 'tag' | 'name' | 'model' | 'location' | 'acquiredOn'>,
  ): void {
    const tag = input.tag.trim().toUpperCase();
    if (!tag || !input.name.trim()) throw new Error('Enter an asset tag and name.');
    if (this.list(input.company).some((asset) => asset.tag === tag)) {
      throw new Error('This asset tag is already used in the selected company.');
    }
    validateDate(input.acquiredOn, '1900-01-01');
    this.records.update((assets) => [
      {
        ...input,
        tag,
        name: input.name.trim(),
        id: crypto.randomUUID(),
        history: [],
        statusHistory: [],
        payments: [],
      },
      ...assets,
    ]);
  }

  maintenanceExpenses(company: DemoCompany) {
    return this.expenses
      .list(company)
      .filter(
        (expense) =>
          expense.category === 'maintenance' &&
          !expenseState(expense).reversed &&
          !this.list(company).some((asset) =>
            asset.history.some((service) => service.expenseId === expense.id),
          ),
      );
  }

  linkedExpense(company: DemoCompany, expenseId: string) {
    return this.expenses.list(company).find((expense) => expense.id === expenseId);
  }

  service(company: DemoCompany, id: string, service: Service): void {
    const asset = this.find(company, id);
    const current = currentStatus(asset);
    if (current === 'Retired' || current === 'Sold')
      throw new Error('This equipment is no longer in service.');
    validateDate(service.on, asset.acquiredOn);
    if (!service.work.trim()) throw new Error('Describe the work performed.');
    if (
      service.expenseId &&
      !this.maintenanceExpenses(company).some((expense) => expense.id === service.expenseId)
    ) {
      throw new Error('Choose an unlinked maintenance expense from this company.');
    }
    this.replace(asset, {
      history: [...asset.history, service].sort((a, b) => b.on.localeCompare(a.on)),
    });
  }

  changeStatus(company: DemoCompany, id: string, change: StatusChange): void {
    const asset = this.find(company, id);
    if (!allowedStatuses(asset).includes(change.status))
      throw new Error('That status change is unavailable.');
    const latest = [
      asset.acquiredOn,
      asset.statusHistory.at(-1)?.on ?? '',
      asset.history[0]?.on ?? '',
    ]
      .sort()
      .at(-1)!;
    validateDate(change.on, latest);
    if (!change.reason.trim()) throw new Error('Enter a reason or sale reference.');
    if (
      change.status === 'Sold' &&
      (!Number.isSafeInteger(change.saleCents) || change.saleCents <= 0)
    ) {
      throw new Error('Enter a sale amount greater than zero.');
    }
    this.replace(asset, { statusHistory: [...asset.statusHistory, change] });
  }

  recordProceeds(company: DemoCompany, id: string, payment: Asset['payments'][number]): void {
    const asset = this.find(company, id);
    const sale = asset.statusHistory.at(-1);
    if (sale?.status !== 'Sold') throw new Error('Mark the equipment sold first.');
    validateDate(payment.on, sale.on);
    if (!payment.reference.trim()) throw new Error('Enter a payment reference.');
    if (
      asset.payments.some(
        (item) => item.reference.toLowerCase() === payment.reference.toLowerCase(),
      )
    ) {
      throw new Error('This payment reference is already recorded.');
    }
    const remaining = sale.saleCents - asset.payments.reduce((sum, item) => sum + item.cents, 0);
    if (!Number.isSafeInteger(payment.cents) || payment.cents <= 0 || payment.cents > remaining) {
      throw new Error('Enter an amount greater than zero and no more than the sale balance.');
    }
    this.replace(asset, { payments: [...asset.payments, payment] });
  }

  private find(company: DemoCompany, id: string): Asset {
    const asset = this.list(company).find((item) => item.id === id);
    if (!asset) throw new Error('This equipment is unavailable in the selected company.');
    return asset;
  }

  private replace(asset: Asset, change: Partial<Asset>): void {
    this.records.update((assets) =>
      assets.map((item) => (item === asset ? { ...item, ...change } : item)),
    );
  }
}
