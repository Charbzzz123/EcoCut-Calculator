import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { BackChipComponent } from '@shared/ui/back-chip/back-chip.component.js';
import { BrandBannerComponent } from '@shared/ui/brand-banner/brand-banner.component.js';
import type { DemoCompany } from '../expenses/expense-ledger.js';
import { formatCad, parseCad, todayInToronto } from '../finance-money.js';
import {
  PAY_TYPES,
  PayrollPreviewStore,
  payrollTotals,
  type PayType,
} from './payroll-preview.store.js';

type Action = 'rate' | 'shift' | 'approval' | 'review' | 'settlement';

@Component({
  selector: 'app-payroll-preview',
  imports: [BackChipComponent, BrandBannerComponent, ReactiveFormsModule],
  templateUrl: './payroll-preview.component.html',
  styleUrls: ['../finances-shell.component.scss', '../finance-preview.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PayrollPreviewComponent {
  private readonly store = inject(PayrollPreviewStore);
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly company = signal<DemoCompany>('ecocut');
  protected readonly selected = signal('cut-hourly');
  protected readonly selectedReview = signal('');
  protected readonly message = signal('');
  protected readonly error = signal<{ action: Action; text: string } | null>(null);
  protected readonly payTypes = PAY_TYPES;
  protected readonly money = formatCad;
  protected readonly people = computed(() => this.store.people(this.company()));
  protected readonly employee = computed(() =>
    this.people().find((row) => row.id === this.selected()),
  );
  protected readonly shifts = computed(() =>
    this.employee() ? this.store.hours(this.company(), this.selected()) : [],
  );
  protected readonly reviews = computed(() =>
    this.store.reviews(this.company()).map((row) => ({
      ...row,
      totals: payrollTotals(row),
      estimate: this.store.hourlyEstimate(row.company, row),
    })),
  );
  protected readonly rate = this.fb.group({
    kind: this.fb.control<PayType>('Hourly'),
    on: '',
    amount: '',
  });
  protected readonly shift = this.fb.group({
    on: '',
    start: '',
    end: '',
    allocation: this.fb.control<'Job' | 'Overhead'>('Job'),
  });
  protected readonly review = this.fb.group({
    from: '',
    through: '',
    reference: '',
    gross: '',
    withheld: '0',
    employer: '0',
  });
  protected readonly settlement = this.fb.group({ on: todayInToronto() });

  protected switchCompany(value: string): void {
    this.company.set(value === 'ecoair' ? 'ecoair' : 'ecocut');
    this.selectEmployee(this.people()[0]?.id ?? '');
    this.review.reset();
    this.selectReview('');
  }

  protected selectEmployee(id: string): void {
    this.selected.set(id);
    this.rate.reset();
    this.shift.reset();
    this.clearFeedback();
  }

  protected selectReview(id: string): void {
    this.selectedReview.set(id);
    this.settlement.reset({ on: todayInToronto() });
    this.clearFeedback();
  }

  protected saveRate(): void {
    this.submit('rate', 'Pay rate saved.', () => {
      const { kind, on, amount } = this.rate.getRawValue();
      this.store.addRate(this.company(), this.selected(), { kind, on, cents: parseCad(amount) });
      this.rate.reset();
    });
  }

  protected saveShift(): void {
    this.submit('shift', 'Hours added for review.', () => {
      this.store.addShift(this.company(), {
        ...this.shift.getRawValue(),
        workerId: this.selected(),
      });
      this.shift.reset();
    });
  }

  protected approve(id: string): void {
    this.submit('approval', 'Hours approved.', () =>
      this.store.approve(this.company(), this.selected(), id),
    );
  }

  protected reconcile(): void {
    this.submit('review', 'Payroll statement saved and period locked.', () => {
      const { from, through, reference, gross, withheld, employer } = this.review.getRawValue();
      this.store.reconcile(this.company(), {
        from,
        through,
        reference,
        gross: parseCad(gross),
        withheld: parseCad(withheld),
        employer: parseCad(employer),
      });
      this.review.reset();
    });
  }

  protected settle(id: string, kind: 'payday' | 'remittance'): void {
    this.submit('settlement', 'External payment recorded.', () => {
      this.store.settle(this.company(), id, kind, this.settlement.controls.on.value);
    });
  }

  private clearFeedback(): void {
    this.error.set(null);
    this.message.set('');
  }

  private submit(action: Action, message: string, save: () => void): void {
    this.clearFeedback();
    try {
      save();
      this.message.set(message);
    } catch (error) {
      this.error.set({
        action,
        text: error instanceof Error ? error.message : 'Could not save this entry.',
      });
    }
  }
}
