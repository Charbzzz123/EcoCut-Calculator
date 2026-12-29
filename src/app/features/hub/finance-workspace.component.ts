import { today } from './business-date';
import { WorkspaceBrandComponent } from './workspace-brand.component';
import type { HubCompany } from './hub-api.service';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { catchError, combineLatest, EMPTY, from, Subject, switchMap, takeUntil, tap } from 'rxjs';
import { HubApiService } from './hub-api.service';
import { HubAuthService } from './hub-auth.service';
import { WorkspaceContractSaves, type ContractChangeCommand } from './workspace-contract-saves';

interface Account {
  id: string;
  name: string;
  kind: string;
  openingCents: string;
  openingOn: string;
}
interface Job {
  jobId: string;
  label: string;
  acceptedAt: string | null;
  calendar?: { start?: string };
  contractId: string | null;
}
interface Change {
  id: string;
  kind: string;
  cents: string | null;
  targetId: string | null;
  accountId: string | null;
  effectiveOn: string;
  note: string | null;
}
interface Contract {
  id: string;
  jobId: string;
  agreedCents: number;
  acceptedOn: string;
  dueOn: string | null;
  history: Change[];
  balance: {
    status: string;
    agreedCents: number;
    receivedCents: number;
    outstandingCents: number;
    creditDueCents: number;
    writtenOffCents?: number;
  };
}
interface CashRow {
  id: string;
  jobId: string | null;
  effectiveOn: string;
  accountName: string;
  cents: string;
}
interface CashPage {
  records: CashRow[];
  totalCents: string;
  nextOffset: number | null;
}
interface JobsPage {
  records: Job[];
  nextCursor: string | null;
}
function money(value: string): number | null {
  if (!/^\d{1,13}(\.\d{1,2})?$/.test(value.trim())) return null;
  const [whole, fraction = ''] = value.trim().split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(cents) ? cents : null;
}
@Component({
  selector: 'app-finance-workspace',
  standalone: true,
  imports: [WorkspaceBrandComponent, FormsModule, RouterLink],
  templateUrl: './finance-workspace.component.html',

  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinanceWorkspaceComponent {
  private readonly injector = inject(Injector);
  protected readonly contractHeading = viewChild<ElementRef<HTMLElement>>('contractHeading');
  protected readonly labor = signal<
    { hours: number; open: number; unverified: number } | null | 'error'
  >(null);
  private readonly changeJob = new Subject<void>();
  protected readonly identity = signal<HubCompany | null>(null);
  private readonly api = inject(HubApiService);
  private readonly auth = inject(HubAuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroy = inject(DestroyRef);
  private readonly cancel = new Subject<void>();
  private keys = new Map<string, { payload: string; id: string }>();
  protected readonly companyId = signal('');
  protected readonly accounts = signal<Account[]>([]);
  protected readonly jobs = signal<Job[]>([]);
  protected readonly next = signal<string | null>(null);
  protected readonly selected = signal<Job | null>(null);
  protected readonly contract = signal<Contract | null>(null);
  protected readonly historyEntries = computed(
    () => new Map(this.contract()?.history.map((entry) => [entry.id, entry])),
  );
  protected readonly reversedEntries = computed(
    () =>
      new Set(
        this.contract()
          ?.history.filter((entry) => entry.kind === 'reverse')
          .map((entry) => entry.targetId),
      ),
  );
  private readonly contractSaves = inject(WorkspaceContractSaves);
  protected readonly changeState = computed(() =>
    this.contractSaves.current(this.companyId(), this.contract()?.id ?? ''),
  );
  private readonly recoveryHeading = viewChild<ElementRef<HTMLElement>>('recoveryHeading');
  protected readonly recoveryMessage = signal('');
  protected readonly error = signal('');
  protected readonly message = signal('');
  protected readonly busy = signal(false);
  protected readonly ready = signal(false);
  protected readonly cash = signal<CashPage | null>(null);
  protected readonly form = {
    search: '',
    outstanding: false,
    cashFrom: today().slice(0, 7) + '-01',
    cashTo: today(),
    accountName: '',
    accountKind: 'cash',
    opening: '0.00',
    openingOn: today(),
    agreed: '',
    acceptedOn: today(),
    dueOn: '',
    kind: 'payment',
    amount: '',
    accountId: '',
    method: '',
    targetId: '',
    effectiveOn: today(),
    note: '',
  };
  constructor() {
    combineLatest([this.route.paramMap, this.route.queryParamMap])
      .pipe(
        tap(() => {
          this.cancel.next();
          this.keys.clear();
          this.recoveryMessage.set('');
          this.accounts.set([]);
          this.jobs.set([]);
          this.next.set(null);
          this.cash.set(null);
          this.selected.set(null);
          this.labor.set(null);
          this.contract.set(null);
          this.identity.set(null);
          this.ready.set(false);
          this.error.set('');
          this.message.set('');
          this.busy.set(false);
          Object.assign(this.form, {
            search: '',
            outstanding: false,
            cashFrom: today().slice(0, 7) + '-01',
            cashTo: today(),
            accountName: '',
            accountKind: 'cash',
            opening: '0.00',
            openingOn: today(),
            agreed: '',
            acceptedOn: today(),
            dueOn: '',
            kind: 'payment',
            amount: '',
            accountId: '',
            method: '',
            targetId: '',
            effectiveOn: today(),
            note: '',
          });
        }),
        switchMap(([params, query]) => {
          const id = params.get('companyId') ?? '';
          this.companyId.set(id);
          return from(this.auth.initialize()).pipe(
            switchMap(() => this.api.companies()),
            switchMap((list) => {
              const company = list.companies.find((c) => c.id === id && c.role === 'owner');
              if (!company) {
                this.error.set('You do not have access to this workspace.');
                return EMPTY;
              }
              if (this.auth.state() !== 'signed-in') {
                void this.router.navigateByUrl('/hub');
                return EMPTY;
              }
              this.identity.set(company);
              this.ready.set(true);
              this.load();
              const job = query.get('job');
              if (job) this.openJob(job);
              return EMPTY;
            }),
            catchError(() => {
              this.error.set('Finance could not be loaded. Return to the hub and retry.');
              return EMPTY;
            }),
          );
        }),
        takeUntilDestroyed(this.destroy),
      )
      .subscribe({
        error: () => this.error.set('Finance could not be loaded. Return to the hub and retry.'),
      });
    void this.auth.initialize();
  }
  private base() {
    return '/finance/postgres/companies/' + encodeURIComponent(this.companyId());
  }
  private request<T>(
    source: import('rxjs').Observable<T>,
    success: (value: T) => void,
    failure?: (error: { status?: number }) => void,
  ) {
    this.busy.set(true);
    this.error.set('');
    this.message.set('');
    source.pipe(takeUntil(this.cancel), takeUntilDestroyed(this.destroy)).subscribe({
      next: (value) => {
        this.busy.set(false);
        success(value);
      },
      error: (error: { status?: number }) => {
        this.busy.set(false);
        this.error.set('Could not complete the request. Check the details and retry.');
        failure?.(error);
      },
    });
  }
  protected load(after?: string) {
    const query = new URLSearchParams();
    if (after) query.set('after', after);
    if (this.form.outstanding) query.set('outstanding', 'true');
    if (this.form.search.trim()) query.set('search', this.form.search.trim());
    this.request(this.api.get<JobsPage>(this.base() + '/jobs?' + query.toString()), (page) => {
      this.jobs.set(page.records);
      this.next.set(page.nextCursor);
    });
    this.api
      .get<Account[]>(this.base() + '/accounts')
      .pipe(takeUntil(this.cancel), takeUntilDestroyed(this.destroy))
      .subscribe({
        next: (a) => this.accounts.set(a),
        error: () => this.error.set('Accounts could not be loaded.'),
      });
  }
  protected loadCash(offset = 0) {
    const query = new URLSearchParams({
      from: this.form.cashFrom,
      to: this.form.cashTo,
      offset: String(offset),
    });
    this.request(
      this.api.get<CashPage>(this.base() + '/cash-activity?' + query.toString()),
      (page) => this.cash.set(page),
    );
  }
  private key(operation: string, payload: unknown) {
    const serialized = JSON.stringify(payload);
    const prior = this.keys.get(operation);
    if (prior?.payload === serialized) return prior.id;
    const id = crypto.randomUUID();
    this.keys.set(operation, { payload: serialized, id });
    return id;
  }
  protected addAccount() {
    const openingCents = money(this.form.opening);
    if (openingCents === null) {
      this.error.set('Enter a valid opening amount.');
      return;
    }
    const payload = {
      name: this.form.accountName,
      kind: this.form.accountKind,
      openingCents,
      openingOn: this.form.openingOn,
    };
    const id = this.key('account', payload);
    this.request(this.api.post(this.base() + '/accounts', { ...payload, id }), () => {
      this.keys.delete('account');
      this.form.accountName = '';
      this.form.opening = '0.00';
      this.load();
      this.message.set('Account saved.');
    });
  }
  protected accountName(id: string) {
    return this.accounts().find((a) => a.id === id)?.name || 'Unavailable account';
  }
  protected openJob(id: string) {
    this.changeJob.next();
    this.request(
      this.api
        .get<Job>(this.base() + '/job?id=' + encodeURIComponent(id))
        .pipe(takeUntil(this.changeJob)),
      (job) => {
        afterNextRender(
          () => {
            const heading = this.contractHeading()?.nativeElement;
            heading?.focus({ preventScroll: true });
            heading?.scrollIntoView({ block: 'start' });
          },
          {
            injector: this.injector,
          },
        );
        if (this.selected()?.jobId !== job.jobId) {
          this.recoveryMessage.set('');
          Object.assign(this.form, {
            kind: 'payment',
            amount: '',
            accountId: '',
            method: '',
            targetId: '',
            effectiveOn: today(),
            note: '',
          });
        }
        this.selected.set(job);
        this.labor.set(null);
        this.api
          .runTotals(this.companyId(), job.jobId)
          .pipe(takeUntil(this.changeJob), takeUntil(this.cancel), takeUntilDestroyed(this.destroy))
          .subscribe({
            next: (summary) => this.labor.set(summary),
            error: () => this.labor.set('error'),
          });
        this.contract.set(null);
        this.form.agreed = '';
        this.form.dueOn = '';
        this.form.acceptedOn = job.acceptedAt?.slice(0, 10) || today();
        if (job.contractId) this.openContract(job.contractId);
      },
    );
  }
  private openContract(id: string) {
    this.request(
      this.api
        .get<Contract>(this.base() + '/contracts/' + encodeURIComponent(id))
        .pipe(takeUntil(this.changeJob)),
      (c) => {
        this.contract.set(c);
        const state = this.changeState();
        if (state?.status === 'saved' && c.history.some((entry) => entry.id === state.command.id)) {
          this.changeSaved(c, state.command.id, 'The original change was already recorded.');
        }
      },
    );
  }
  protected createContract() {
    const job = this.selected();
    const agreedCents = money(this.form.agreed);
    if (!job || agreedCents === null) {
      this.error.set('Enter a valid agreed amount.');
      return;
    }
    const payload = {
      jobId: job.jobId,
      agreedCents,
      acceptedOn: this.form.acceptedOn,
      dueOn: this.form.dueOn || null,
    };
    const id = this.key('contract', payload);
    this.request(this.api.post<Contract>(this.base() + '/contracts', { ...payload, id }), (c) => {
      this.keys.delete('contract');
      this.contract.set(c);
      this.selected.set({ ...job, contractId: c.id });
      this.jobs.update((jobs) =>
        jobs.map((item) => (item.jobId === job.jobId ? { ...item, contractId: c.id } : item)),
      );
      this.message.set('Contract saved.');
    });
  }
  protected postChange() {
    const c = this.contract();
    if (!c || this.busy() || this.changeState()) return;
    const kind = this.form.kind;
    const cents = ['payment', 'refund', 'amend', 'writeoff'].includes(kind)
      ? money(this.form.amount)
      : null;
    if (['payment', 'refund', 'amend', 'writeoff'].includes(kind) && cents === null) {
      this.error.set('Enter a valid amount.');
      return;
    }
    const payload = {
      kind,
      cents,
      targetId: ['refund', 'reverse'].includes(kind) ? this.form.targetId : null,
      accountId: ['payment', 'refund'].includes(kind) ? this.form.accountId : null,
      method: ['payment', 'refund'].includes(kind) ? this.form.method || null : null,
      effectiveOn: this.form.effectiveOn,
      note: this.form.note || null,
    };
    this.submitChange(c.id, { ...payload, id: this.key('change:' + c.id, payload) });
  }

  protected retryChange() {
    const state = this.changeState();
    const contract = this.contract();
    if (state?.status === 'uncertain' && contract && !this.busy())
      this.submitChange(contract.id, state.command);
  }

  protected reviewChange() {
    const state = this.changeState();
    const contract = this.contract();
    if (!state || state.status === 'pending' || !contract || this.busy()) return;
    const command = state.command;
    this.request(
      this.api.get<Contract>(this.base() + '/contracts/' + encodeURIComponent(contract.id)),
      (current) => {
        this.contract.set(current);
        if (current.history.some((entry) => entry.id === command.id)) {
          this.changeSaved(current, command.id, 'The original change was already recorded.');
        } else {
          this.recoveryMessage.set(
            'The change is not in the current history. Retrying sends the original details.',
          );
        }
      },
      () => {
        this.error.set('');
        this.recoveryMessage.set(
          'Could not load saved history. Check again or retry the original request.',
        );
      },
    );
  }

  private submitChange(contractId: string, command: ContractChangeCommand) {
    const source = this.contractSaves.submit<Contract>(this.companyId(), contractId, command);
    if (!source) return;
    this.recoveryMessage.set('');
    this.request(
      source,
      (updated) => this.changeSaved(updated, command.id, 'Change recorded.'),
      (error) => {
        if (this.changeState()?.status !== 'uncertain') return;
        this.error.set('');
        if (error?.status === 409)
          this.recoveryMessage.set(
            'The original request was rejected. Check the contract history before recording another change.',
          );
        afterNextRender(() => this.recoveryHeading()?.nativeElement.focus(), {
          injector: this.injector,
        });
      },
    );
  }

  private changeSaved(updated: Contract, commandId: string, message: string) {
    const recovered = this.changeState() !== undefined;
    this.keys.delete('change:' + updated.id);
    this.contractSaves.acknowledge(this.companyId(), updated.id, commandId);
    this.contract.set(updated);
    this.recoveryMessage.set('');
    Object.assign(this.form, {
      amount: '',
      targetId: '',
      note: '',
      method: '',
      kind: 'payment',
    });
    this.cash.set(null);
    this.message.set(message);
    if (recovered) this.contractHeading()?.nativeElement.focus();
  }

  protected dollars(cents: number | string) {
    const value = BigInt(cents);
    const absolute = value < 0n ? -value : value;
    const whole = absolute / 100n;
    const signed = value < 0n ? (whole === 0n ? -0 : -whole) : whole;
    const fraction = String(absolute % 100n).padStart(2, '0');
    return new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' })
      .formatToParts(signed)
      .map((part) => (part.type === 'fraction' ? fraction : part.value))
      .join('');
  }
  protected status(c: Contract) {
    if (c.balance.status === 'canceled') return 'Canceled';
    if (c.balance.creditDueCents) return 'Credit due';
    if (!c.balance.outstandingCents)
      return c.balance.writtenOffCents ? 'Settled with write-off' : 'Paid';
    if (c.dueOn && c.dueOn < today()) return 'Overdue';
    return c.balance.receivedCents ? 'Partially paid' : 'Unpaid';
  }
}
