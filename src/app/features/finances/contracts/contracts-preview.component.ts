import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import type { ContractBalance } from '../../../../../server/src/finance/contract-balance.js';
import { BackChipComponent } from '@shared/ui/back-chip/back-chip.component.js';
import { BrandBannerComponent } from '@shared/ui/brand-banner/brand-banner.component.js';
import { ContractsPreviewStore, type Activity, type SampleJob } from './contracts-preview.store.js';

const CAD = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' });
const LOCAL_DATE = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Toronto' });
const AMOUNT = /^\d{1,9}(?:\.\d{1,2})?$/;
const ACTIONS = {
  payment: 'Payment or deposit',
  refund: 'Refund',
  amend: 'Change agreed amount',
  reverse: 'Reverse payment or refund',
  cancel: 'Cancel contract',
} as const;

function cents(value: string): number {
  if (!AMOUNT.test(value.trim()))
    throw new Error('Enter a CAD amount with up to two decimal places.');
  const [dollars, fraction = ''] = value.trim().split('.');
  return Number(dollars) * 100 + Number(fraction.padEnd(2, '0'));
}

@Component({
  selector: 'app-contracts-preview',
  imports: [BackChipComponent, BrandBannerComponent, ReactiveFormsModule],
  templateUrl: './contracts-preview.component.html',
  styleUrls: ['../finances-shell.component.scss', './contracts-preview.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ContractsPreviewComponent {
  protected readonly store = inject(ContractsPreviewStore);
  private readonly injector = inject(Injector);
  private readonly editorHeading = viewChild<ElementRef<HTMLElement>>('editorHeading');
  private readonly listHeading = viewChild<ElementRef<HTMLElement>>('listHeading');
  private returnFocus: HTMLElement | null = null;
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly fromJob = inject(ActivatedRoute).snapshot.queryParamMap.get('from') === 'job';
  protected readonly company = signal<SampleJob['company']>('ecocut');
  protected readonly query = signal('');
  protected readonly filter = signal('all');
  protected readonly since = signal('');
  protected readonly until = signal('');
  protected readonly selected = signal<string | null>(null);
  protected readonly error = signal('');
  protected readonly feedback = signal('');
  protected readonly actions = ACTIONS;
  protected readonly form = this.fb.group({
    kind: this.fb.control<keyof typeof ACTIONS>('payment'),
    amount: '',
    on: [LOCAL_DATE.format(new Date()), Validators.required],
    note: '',
    target: '',
  });

  protected readonly jobs = computed(() =>
    this.store.entries().filter((job) => job.company === this.company()),
  );
  protected readonly contracts = computed(() =>
    this.jobs().filter((job) => {
      const balance = job.balance;
      if (
        !balance ||
        (this.since() && job.acceptedOn < this.since()) ||
        (this.until() && job.acceptedOn > this.until())
      )
        return false;
      const search = this.query().trim().toLowerCase();
      return (
        [job.client, job.job, job.id].some((value) => value.toLowerCase().includes(search)) &&
        (this.filter() === 'all' ||
          this.filter() === this.label(balance) ||
          (this.filter() === 'Credit due' && balance.creditDueCents > 0))
      );
    }),
  );
  protected readonly totals = computed(() => {
    const totals = { agreedCents: 0, receivedCents: 0, outstandingCents: 0, creditDueCents: 0 };
    for (const { balance } of this.contracts()) {
      if (!balance) continue;
      totals.agreedCents += balance.agreedCents;
      totals.receivedCents += balance.receivedCents;
      totals.outstandingCents += balance.outstandingCents;
      totals.creditDueCents += balance.creditDueCents;
    }
    return totals;
  });
  protected readonly sampleJobs = computed(() => this.jobs().filter((job) => !job.contract));
  protected readonly editor = computed(() => this.jobs().find((job) => job.id === this.selected()));
  protected readonly money = (amount: number) => CAD.format(amount / 100);

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    await this.store.load();
    const first = this.sampleJobs()[0];
    if (this.fromJob && first && !this.selected()) this.open(first);
  }

  protected label(balance: ContractBalance): string {
    if (balance.status === 'canceled') return 'Canceled';
    if (balance.creditDueCents > 0) return 'Credit due';
    return balance.outstandingCents > 0 ? 'Balance due' : 'Paid';
  }

  protected switchCompany(value: string): void {
    this.company.set(value === 'ecoair' ? 'ecoair' : 'ecocut');
    this.selected.set(null);
    this.returnFocus = null;
    this.error.set('');
    this.feedback.set('');
    this.clearFilters();
  }

  protected clearFilters(): void {
    this.query.set('');
    this.filter.set('all');
    this.since.set('');
    this.until.set('');
  }

  protected open(job: SampleJob, trigger?: HTMLElement): void {
    this.returnFocus = trigger ?? null;
    this.selected.set(job.id);
    this.feedback.set('');
    this.resetForm(job.contract ? '' : (job.quoteCents / 100).toFixed(2));
    afterNextRender(() => this.editorHeading()?.nativeElement.focus(), { injector: this.injector });
  }

  protected close(): void {
    this.selected.set(null);
    this.error.set('');
    const trigger = this.returnFocus;
    this.returnFocus = null;
    afterNextRender(
      () => {
        (trigger?.isConnected ? trigger : this.listHeading()?.nativeElement)?.focus();
      },
      { injector: this.injector },
    );
  }

  protected save(job: SampleJob): void {
    this.error.set('');
    this.feedback.set('');
    try {
      const { amount, kind, on, note, target } = this.form.getRawValue();
      if (!job.contract) {
        this.store.create(job.id, cents(amount));
        this.resetForm('');
        this.feedback.set('Sample contract created.');
        return;
      }

      if (!on) throw new Error('Enter the activity date.');
      if (['amend', 'reverse', 'cancel'].includes(kind) && !note.trim()) {
        throw new Error('Enter a reason for this change.');
      }
      if (['refund', 'reverse'].includes(kind) && !target) {
        throw new Error('Choose a transaction from the history.');
      }

      const base = { id: crypto.randomUUID(), on, note: note.trim() };
      let activity: Activity;
      switch (kind) {
        case 'payment':
        case 'amend':
          activity = { ...base, kind, cents: cents(amount) };
          break;
        case 'refund':
          activity = { ...base, kind, paymentId: target, cents: cents(amount) };
          break;
        case 'reverse':
          activity = { ...base, kind, targetId: target };
          break;
        case 'cancel':
          activity = { ...base, kind };
          break;
      }
      this.store.record(job.id, activity);
      this.resetForm('');
      this.feedback.set('Sample activity recorded.');
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : 'Could not save the change.');
    }
  }

  private resetForm(amount: string): void {
    this.error.set('');
    this.form.reset({
      amount,
      kind: this.editor()?.balance?.status === 'canceled' ? 'refund' : 'payment',
      on: LOCAL_DATE.format(new Date()),
    });
  }
}
