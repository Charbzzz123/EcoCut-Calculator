import { Injectable, signal } from '@angular/core';
import { requireDate, type DemoCompany } from '../expenses/expense-ledger.js';

export const PAY_TYPES = ['Hourly', 'Biweekly salary', 'Monthly salary'] as const;
export type PayType = (typeof PAY_TYPES)[number];
export interface Rate {
  on: string;
  kind: PayType;
  cents: number;
}
interface Worker {
  id: string;
  company: DemoCompany;
  name: string;
  rates: readonly Rate[];
}
interface Shift {
  id: string;
  workerId: string;
  on: string;
  start: string;
  end: string;
  allocation: 'Job' | 'Overhead';
  approved?: { rate: Rate; estimate: number | null };
}
interface Statement {
  from: string;
  through: string;
  reference: string;
  gross: number;
  withheld: number;
  employer: number;
}
type Settlement = 'payday' | 'remittance';
interface Review extends Statement {
  id: string;
  company: DemoCompany;
  payday?: string;
  remittance?: string;
}

const WORKERS: readonly Worker[] = [
  {
    id: 'cut-hourly',
    company: 'ecocut',
    name: 'Sample Crew Member',
    rates: [
      { on: '2026-11-01', kind: 'Hourly', cents: 2500 },
      { on: '2026-11-16', kind: 'Hourly', cents: 3000 },
    ],
  },
  {
    id: 'cut-salary',
    company: 'ecocut',
    name: 'Sample Supervisor',
    rates: [{ on: '2026-11-01', kind: 'Biweekly salary', cents: 160000 }],
  },
  { id: 'air-hourly', company: 'ecoair', name: 'Sample Technician', rates: [] },
];
const SHIFTS: readonly Shift[] = [
  {
    id: 'cut-1',
    workerId: 'cut-hourly',
    on: '2026-11-15',
    start: '08:00',
    end: '13:00',
    allocation: 'Job',
  },
  {
    id: 'cut-2',
    workerId: 'cut-hourly',
    on: '2026-11-16',
    start: '09:00',
    end: '12:00',
    allocation: 'Overhead',
  },
  {
    id: 'air-1',
    workerId: 'air-hourly',
    on: '2026-11-16',
    start: '08:00',
    end: '12:00',
    allocation: 'Job',
  },
];

export function rateOn(rates: readonly Rate[], on: string): Rate | undefined {
  return [...rates].reverse().find((rate) => rate.on <= on);
}

function minutes(time: string): number {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('Enter a valid start and end time.');
  const [hour, minute] = time.split(':').map(Number);
  return hour * 60 + minute;
}

export function payrollTotals(
  record: Pick<Review, 'gross' | 'withheld' | 'employer' | 'payday' | 'remittance'>,
) {
  const net = record.gross - record.withheld;
  const remittance = record.withheld + record.employer;
  const labor = record.gross + record.employer;
  const cash = (record.payday ? net : 0) + (record.remittance ? remittance : 0);
  return { net, remittance, labor, cash, outstanding: labor - cash };
}

@Injectable({ providedIn: 'root' })
export class PayrollPreviewStore {
  private readonly workers = signal(WORKERS);
  private readonly shifts = signal(SHIFTS);
  private readonly statements = signal<readonly Review[]>([]);

  people(company: DemoCompany) {
    return this.workers().filter((worker) => worker.company === company);
  }

  hours(company: DemoCompany, workerId: string) {
    const worker = this.worker(company, workerId);
    return this.shifts()
      .filter((shift) => shift.workerId === workerId)
      .map((shift) => ({
        ...shift,
        rate: shift.approved?.rate ?? rateOn(worker.rates, shift.on),
      }));
  }

  reviews(company: DemoCompany) {
    return this.statements().filter((statement) => statement.company === company);
  }

  hourlyEstimate(company: DemoCompany, period: Pick<Statement, 'from' | 'through'>) {
    let job = 0;
    let overhead = 0;
    for (const worker of this.people(company)) {
      for (const shift of this.hours(company, worker.id)) {
        const estimate = shift.approved?.estimate;
        if (estimate == null || shift.on < period.from || shift.on > period.through) continue;
        if (shift.allocation === 'Job') job += estimate;
        else overhead += estimate;
      }
    }
    return { job, overhead };
  }

  addRate(company: DemoCompany, id: string, rate: Rate): void {
    const worker = this.worker(company, id);
    requireDate(rate.on);
    if (!PAY_TYPES.includes(rate.kind) || !Number.isSafeInteger(rate.cents) || rate.cents <= 0) {
      throw new Error('Enter a valid pay type and amount greater than zero.');
    }
    if (worker.rates.some((existing) => existing.on === rate.on))
      throw new Error('A rate already starts on that date.');
    if (
      this.reviews(company).some((period) => period.through >= rate.on) ||
      this.hours(company, id).some((shift) => shift.approved && shift.on >= rate.on)
    ) {
      throw new Error('Use an effective date after approved hours and reviewed payroll.');
    }
    this.workers.update((rows) =>
      rows.map((row) =>
        row === worker
          ? { ...worker, rates: [...worker.rates, rate].sort((a, b) => a.on.localeCompare(b.on)) }
          : row,
      ),
    );
  }

  addShift(company: DemoCompany, input: Omit<Shift, 'id' | 'approved'>): void {
    this.worker(company, input.workerId);
    requireDate(input.on);
    if (minutes(input.start) >= minutes(input.end))
      throw new Error('Enter a shift that ends after it starts on the same day.');
    if (this.reviewedDay(company, input.on)) throw new Error('That pay period is already locked.');
    if (
      this.hours(company, input.workerId).some(
        (shift) => shift.on === input.on && shift.start < input.end && input.start < shift.end,
      )
    ) {
      throw new Error('This time overlaps another shift.');
    }
    this.shifts.update((rows) => [...rows, { ...input, id: crypto.randomUUID() }]);
  }

  approve(company: DemoCompany, workerId: string, shiftId: string): void {
    const shift = this.hours(company, workerId).find((row) => row.id === shiftId);
    if (!shift || shift.approved || this.reviewedDay(company, shift.on)) {
      throw new Error('This shift is unavailable for approval.');
    }
    const { rate } = shift;
    if (!rate) throw new Error('Add a rate effective on or before this shift.');
    const duration = minutes(shift.end) - minutes(shift.start);
    const estimate = rate.kind === 'Hourly' ? Math.round((rate.cents * duration) / 60) : null;
    this.shifts.update((rows) =>
      rows.map((row) => (row.id === shift.id ? { ...row, approved: { rate, estimate } } : row)),
    );
  }

  reconcile(company: DemoCompany, input: Statement): void {
    requireDate(input.from);
    requireDate(input.through);
    if (input.from > input.through) throw new Error('The pay period ends before it starts.');
    const reference = input.reference.trim();
    if (!reference) throw new Error('Enter the provider statement reference.');
    if (
      [input.gross, input.withheld, input.employer].some(
        (value) => !Number.isSafeInteger(value) || value < 0,
      ) ||
      input.gross < input.withheld ||
      !Number.isSafeInteger(input.gross + input.employer)
    ) {
      throw new Error('Use valid amounts and keep withholdings at or below gross pay.');
    }
    const reviews = this.reviews(company);
    if (reviews.some((row) => row.reference.toLowerCase() === reference.toLowerCase())) {
      throw new Error('That provider reference is already recorded.');
    }
    if (reviews.some((row) => input.from <= row.through && row.from <= input.through)) {
      throw new Error('This period overlaps an existing review.');
    }
    if (
      this.people(company).some((worker) =>
        this.hours(company, worker.id).some(
          (shift) => shift.on >= input.from && shift.on <= input.through && !shift.approved,
        ),
      )
    ) {
      throw new Error('Approve all recorded hours in this period before locking the review.');
    }
    this.statements.update((rows) => [
      ...rows,
      { ...input, reference, company, id: crypto.randomUUID() },
    ]);
  }

  settle(company: DemoCompany, id: string, kind: Settlement, on: string): void {
    const review = this.reviews(company).find((row) => row.id === id);
    if (!review || review[kind])
      throw new Error('This payment is unavailable or already recorded.');
    requireDate(on);
    if (on < review.from)
      throw new Error('The payment date cannot precede the start of the pay period.');
    const totals = payrollTotals(review);
    if ((kind === 'payday' ? totals.net : totals.remittance) === 0) {
      throw new Error('There is no balance for this payment.');
    }
    this.statements.update((rows) =>
      rows.map((row) => (row === review ? { ...row, [kind]: on } : row)),
    );
  }

  private worker(company: DemoCompany, id: string): Worker {
    const worker = this.people(company).find((row) => row.id === id);
    if (!worker) throw new Error('This employee is unavailable in the selected company.');
    return worker;
  }

  private reviewedDay(company: DemoCompany, on: string): boolean {
    return this.reviews(company).some((row) => row.from <= on && on <= row.through);
  }
}
