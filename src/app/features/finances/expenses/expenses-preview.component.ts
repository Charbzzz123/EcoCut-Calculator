import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { BackChipComponent } from '@shared/ui/back-chip/back-chip.component.js';
import { BrandBannerComponent } from '@shared/ui/brand-banner/brand-banner.component.js';
import { ContractsPreviewStore } from '../contracts/contracts-preview.store.js';
import { formatCad, parseCad, todayInToronto } from '../finance-money.js';
import {
  categories,
  expenseState,
  expenseTotals,
  type Category,
  type DemoCompany,
  type Expense,
  type ExpenseAction,
} from './expense-ledger.js';
import { ExpensesPreviewStore } from './expenses-preview.store.js';

const ACTIVITY_LABELS = {
  credit: 'Vendor credit',
  'reverse-credit': 'Reverse vendor credit',
  'reverse-expense': 'Reverse expense',
} as const;

@Component({
  selector: 'app-expenses-preview',
  imports: [BackChipComponent, BrandBannerComponent, ReactiveFormsModule],
  templateUrl: './expenses-preview.component.html',
  styleUrls: ['../finances-shell.component.scss', '../finance-preview.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExpensesPreviewComponent {
  private readonly store = inject(ExpensesPreviewStore);
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly jobSource = inject(ContractsPreviewStore);
  protected readonly company = signal<DemoCompany>('ecocut');
  protected readonly query = signal('');
  protected readonly category = signal('');
  protected readonly jobFilter = signal('');
  protected readonly from = signal('');
  protected readonly through = signal('');
  protected readonly selected = signal('');
  protected readonly receipt = signal<Expense | undefined>(undefined);
  protected readonly createError = signal('');
  protected readonly activityError = signal('');
  protected readonly feedback = signal('');
  protected readonly labels = ACTIVITY_LABELS;
  protected readonly categories = categories;
  protected readonly categoryKeys = Object.keys(categories) as Category[];
  protected readonly money = formatCad;
  protected readonly createForm = this.fb.group({
    on: todayInToronto(),
    amount: '',
    category: this.fb.control<Category>('materials'),
    description: '',
    vendor: '',
    reference: '',
    jobId: '',
  });
  protected readonly activityForm = this.fb.group({
    kind: this.fb.control<ExpenseAction['kind']>('credit'),
    on: todayInToronto(),
    amount: '',
    note: '',
    target: '',
  });
  protected readonly jobs = computed(() =>
    this.jobSource.entries().filter((job) => job.company === this.company()),
  );
  protected readonly matching = computed(() => {
    const search = this.query().trim().toLowerCase();
    return this.store
      .list(this.company())
      .filter(
        (row) =>
          (!this.category() || row.category === this.category()) &&
          (!this.jobFilter() || row.jobId === this.jobFilter()) &&
          [row.description, row.vendor, row.reference].some((value) =>
            value.toLowerCase().includes(search),
          ),
      );
  });
  protected readonly totals = computed(() =>
    expenseTotals(this.matching(), this.from(), this.through()),
  );
  protected readonly dateOrderInvalid = computed(() =>
    Boolean(this.from() && this.through() && this.from() > this.through()),
  );
  protected readonly rows = computed(() => {
    const within = (date: string) =>
      (!this.from() || date >= this.from()) && (!this.through() || date <= this.through());
    return this.matching()
      .filter((row) => within(row.on) || row.history.some((item) => within(item.on)))
      .sort((a, b) => b.on.localeCompare(a.on))
      .map((row) => ({ ...row, state: expenseState(row) }));
  });

  constructor() {
    void this.jobSource.load();
  }

  protected switchCompany(value: string): void {
    this.company.set(value === 'ecoair' ? 'ecoair' : 'ecocut');
    this.clearFilters();
    this.closeActivity();
    this.createError.set('');
    this.feedback.set('');
    this.resetCreate();
  }

  protected clearFilters(): void {
    this.query.set('');
    this.category.set('');
    this.jobFilter.set('');
    this.from.set('');
    this.through.set('');
    this.closeActivity();
  }

  protected create(): void {
    this.createError.set('');
    this.feedback.set('');
    try {
      const { amount, description, vendor, reference, jobId, on, category } =
        this.createForm.getRawValue();
      if (jobId && !this.jobs().some((job) => job.id === jobId)) {
        throw new Error('Choose a job from the selected company.');
      }
      this.store.create({
        company: this.company(),
        cents: parseCad(amount),
        description: description.trim(),
        vendor: vendor.trim(),
        reference: reference.trim(),
        jobId,
        on,
        category,
      });
      this.resetCreate();
      this.clearFilters();
      this.feedback.set('Sample expense saved.');
    } catch (error) {
      this.createError.set(error instanceof Error ? error.message : 'Could not save the expense.');
    }
  }

  protected openActivity(id: string): void {
    this.closeActivity();
    this.selected.set(id);
    this.activityForm.reset({ on: todayInToronto() });
  }

  protected closeActivity(): void {
    this.selected.set('');
    this.receipt.set(undefined);
    this.activityError.set('');
  }

  protected record(id: string): void {
    this.activityError.set('');
    this.feedback.set('');
    try {
      const { kind, amount, target, on, note } = this.activityForm.getRawValue();
      let action: ExpenseAction;
      switch (kind) {
        case 'credit':
          action = { kind, cents: parseCad(amount) };
          break;
        case 'reverse-credit':
          action = { kind, target };
          break;
        case 'reverse-expense':
          action = { kind };
          break;
      }
      this.store.record(this.company(), id, {
        id: crypto.randomUUID(),
        on,
        note: note.trim(),
        action,
      });
      this.activityForm.reset({ on: todayInToronto() });
      this.feedback.set('Sample activity saved.');
    } catch (error) {
      this.activityError.set(
        error instanceof Error ? error.message : 'Could not save the activity.',
      );
    }
  }

  protected hasReceipt(id: string): boolean {
    return Boolean(this.store.receipt(this.company(), id));
  }

  protected toggleReceipt(id: string): void {
    this.receipt.set(
      this.receipt()?.id === id ? undefined : this.store.receipt(this.company(), id),
    );
  }

  protected jobName(id: string): string {
    return this.jobs().find((job) => job.id === id)?.job ?? 'Linked sample job';
  }

  private resetCreate(): void {
    this.createForm.reset({ on: todayInToronto() });
  }
}
