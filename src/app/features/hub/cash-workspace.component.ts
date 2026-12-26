import { today } from './business-date';
import { WorkspaceBrandComponent } from './workspace-brand.component';
import type { HubCompany } from './hub-api.service';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  combineLatest,
  catchError,
  expand,
  reduce,
  EMPTY,
  from,
  Subject,
  switchMap,
  takeUntil,
  tap,
  type Observable,
} from 'rxjs';
import { HubApiService } from './hub-api.service';
import { HubAuthService } from './hub-auth.service';
interface Account {
  id: string;
  name: string;
  kind: string;
  balanceCents: string;
}
interface Activity {
  id: string;
  source: string;
  method: string | null;
  cents: string;
  accountName: string;
  jobId: string | null;
}
interface Count {
  id: string;
  accountId: string;
  countedOn: string;
  expectedCents: string;
  countedCents: string;
  note: string | null;
}
interface Movement {
  targetId: string | null;
  id: string;
  kind: string;
  cents: string;
  effectiveOn: string;
  note: string;
}
interface Cash {
  accounts: Account[];
  counts: Count[];
  movements: Movement[];
  activity: Activity[];
  truncated: boolean;
  totals: { receipts: string; spending: string; proceeds: string };
}
interface Job {
  jobId: string;
  label: string;
  contractId: string | null;
  outstandingCents?: number;
}
interface Bill {
  id: string;
  supplier: string;
  dueOn: string;
  remainingCents: string;
}
function cents(s: string): number | null {
  if (!/^\d{1,13}(\.\d{1,2})?$/.test(s.trim())) return null;
  const [a, b = ''] = s.trim().split('.');
  const n = Number(a) * 100 + Number(b.padEnd(2, '0'));
  return Number.isSafeInteger(n) ? n : null;
}
@Component({
  selector: 'app-cash-workspace',
  standalone: true,
  imports: [NgTemplateOutlet, WorkspaceBrandComponent, FormsModule, RouterLink],
  templateUrl: './cash-workspace.component.html',

  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CashWorkspaceComponent {
  protected readonly identity = signal<HubCompany | null>(null);
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(HubApiService);
  private readonly auth = inject(HubAuthService);
  private readonly destroy = inject(DestroyRef);
  private readonly cancel = new Subject<void>();
  private readonly pending = new Map<string, { payload: string; body: unknown }>();
  protected readonly linkedJob = signal('');
  protected readonly companyId = signal('');
  protected readonly ready = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly message = signal('');
  protected readonly data = signal<Cash | null>(null);
  protected readonly jobs = signal<Job[]>([]);
  protected readonly bills = signal<Bill[]>([]);
  protected day = today();
  protected movement = {
    kind: 'transfer',
    fromAccount: '',
    toAccount: '',
    amount: '',
    note: '',
    effectiveOn: today(),
  };
  protected reversal = { targetId: '', effectiveOn: today(), note: '' };
  protected count = { accountId: '', amount: '', note: '', effectiveOn: today() };
  protected split = {
    contractId: '',
    effectiveOn: today(),
    note: '',
    tenders: [
      { accountId: '', amount: '', method: 'cash' },
      { accountId: '', amount: '', method: 'e-transfer' },
    ],
  };
  constructor() {
    combineLatest([this.route.paramMap, this.route.queryParamMap])
      .pipe(
        tap(([, query]) => {
          this.linkedJob.set(query.get('job') || '');
          this.cancel.next();
          this.pending.clear();
          this.identity.set(null);
          this.ready.set(false);
          this.busy.set(false);
          this.data.set(null);
          this.jobs.set([]);
          this.bills.set([]);
          this.error.set('');
          this.message.set('');
          this.day = today();
          this.movement = {
            kind: 'transfer',
            fromAccount: '',
            toAccount: '',
            amount: '',
            note: '',
            effectiveOn: today(),
          };
          this.reversal = { targetId: '', effectiveOn: today(), note: '' };
          this.count = { accountId: '', amount: '', note: '', effectiveOn: today() };
          this.split = {
            contractId: '',
            effectiveOn: today(),
            note: '',
            tenders: [
              { accountId: '', amount: '', method: 'cash' },
              { accountId: '', amount: '', method: 'e-transfer' },
            ],
          };
        }),
        switchMap(([p]) => {
          const id = p.get('companyId') || '';
          this.companyId.set(id);
          return from(this.auth.initialize()).pipe(
            switchMap(() => this.api.companies()),
            switchMap((list) => {
              const company = list.companies.find((c) => c.id === id && c.role === 'owner');
              if (!company) {
                this.error.set('You do not have access to this workspace.');
                return EMPTY;
              }
              this.identity.set(company);
              this.ready.set(true);
              this.reload();
              return EMPTY;
            }),
            catchError(() => {
              this.error.set('Could not load Finance.');
              return EMPTY;
            }),
          );
        }),
        takeUntilDestroyed(this.destroy),
      )
      .subscribe();
  }
  private base() {
    return '/finance/postgres/companies/' + encodeURIComponent(this.companyId());
  }
  private readonly refresh = new Subject<void>();
  protected readonly loadingJobs = signal(false);
  protected reload() {
    this.refresh.next();
    this.error.set('');
    this.loadingJobs.set(true);
    const base = this.base();
    const load = <T>(source: Observable<T>, save: (v: T) => void) =>
      source
        .pipe(takeUntil(this.refresh), takeUntil(this.cancel), takeUntilDestroyed(this.destroy))
        .subscribe({
          next: save,
          error: () => {
            this.error.set('Could not load Finance data.');
          },
        });
    load(this.api.get<Cash>(base + '/cash?on=' + encodeURIComponent(this.day)), (v) =>
      this.data.set(v),
    );
    load(this.api.get<{ bills: Bill[] }>(base + '/expenses'), (v) => this.bills.set(v.bills));
    const pages = (cursor?: string) =>
      this.api.get<{ records: Job[]; nextCursor: string | null }>(
        base + '/jobs?outstanding=true' + (cursor ? '&after=' + encodeURIComponent(cursor) : ''),
      );
    load(
      pages().pipe(
        expand((p) => (p.nextCursor ? pages(p.nextCursor) : EMPTY)),
        reduce((a: Job[], p) => a.concat(p.records), []),
        catchError(() => {
          this.loadingJobs.set(false);
          this.jobs.set([]);
          this.split.contractId = '';
          this.error.set(
            'Could not check outstanding balances. Reload before recording a payment.',
          );
          return EMPTY;
        }),
      ),
      (v) => {
        this.jobs.set(v.filter((j) => !!j.contractId));
        this.loadingJobs.set(false);
        if (this.linkedJob())
          this.split.contractId =
            this.jobs().find((j) => j.jobId === this.linkedJob())?.contractId || '';
        else if (!this.splitJob()) this.split.contractId = '';
      },
    );
  }
  private send(kind: string, data: Record<string, unknown>, done: () => void) {
    if (this.busy()) return;
    const payload = JSON.stringify({ kind, ...data });
    let pending = this.pending.get(kind);
    if (pending?.payload !== payload) {
      const body: Record<string, unknown> = { id: crypto.randomUUID(), kind, ...data };
      if (kind === 'split')
        (body as { tenders: { id: string }[] }).tenders = (data['tenders'] as object[]).map(
          (t) => ({ ...t, id: crypto.randomUUID() }),
        ) as { id: string }[];
      pending = { payload, body };
      this.pending.set(kind, pending);
    }
    this.busy.set(true);
    this.error.set('');
    this.message.set('');
    this.api
      .post(this.base() + '/cash/commands', pending.body)
      .pipe(takeUntil(this.cancel), takeUntilDestroyed(this.destroy))
      .subscribe({
        next: () => {
          this.pending.delete(kind);
          this.busy.set(false);
          this.message.set('Saved.');
          done();
          this.reload();
        },
        error: (e: unknown) => {
          this.busy.set(false);
          this.error.set(
            typeof e === 'object' && e !== null && 'status' in e && e.status === 409
              ? 'This period was counted or the request conflicts. Check the history.'
              : 'Could not save. Check the details and retry.',
          );
        },
      });
  }
  protected move() {
    const f = this.movement,
      n = cents(f.amount);
    if (!n || !f.note.trim()) {
      this.error.set('Enter an amount and reason.');
      return;
    }
    this.send(
      f.kind,
      {
        effectiveOn: f.effectiveOn,
        note: f.note,
        cents: n,
        fromAccount: f.kind === 'funding' ? null : f.fromAccount,
        toAccount: f.kind === 'withdrawal' ? null : f.toAccount,
      },
      () => {
        f.amount = '';
        f.note = '';
      },
    );
  }
  protected recordCount() {
    const f = this.count,
      n = cents(f.amount);
    if (n === null) {
      this.error.set('Enter a valid cash count.');
      return;
    }
    this.send(
      'count',
      { accountId: f.accountId, cents: n, effectiveOn: f.effectiveOn, note: f.note || null },
      () => {
        f.amount = '';
        f.note = '';
      },
    );
  }
  protected canReverse(m: Movement) {
    return m.kind !== 'reversal' && !this.data()?.movements.some((x) => x.targetId === m.id);
  }
  protected reverseMovement() {
    const f = this.reversal;
    if (!f.targetId || !f.note.trim()) {
      this.error.set('Choose a movement and explain the correction.');
      return;
    }
    this.send(
      'reversal',
      { targetId: f.targetId, effectiveOn: f.effectiveOn, note: f.note },
      () => {
        f.targetId = '';
        f.note = '';
      },
    );
  }
  protected addTender() {
    if (this.split.tenders.length < 10)
      this.split.tenders.push({ accountId: '', amount: '', method: 'other' });
  }
  protected splitJob() {
    return this.jobs().find((j) => j.contractId === this.split.contractId);
  }
  protected total() {
    return this.split.tenders.reduce((sum, t) => sum + (cents(t.amount) ?? 0), 0);
  }
  protected recordSplit() {
    if (this.loadingJobs()) return;
    this.message.set('');
    const job = this.splitJob();
    if (!job || (this.linkedJob() && this.linkedJob() !== job.jobId)) {
      this.error.set('Choose an outstanding contract.');
      return;
    }
    if (job.outstandingCents !== undefined && this.total() > job.outstandingCents) {
      this.error.set('The total exceeds the outstanding balance. No payment was recorded.');
      return;
    }
    const f = this.split,
      tenders = f.tenders.map((t) => ({
        accountId: t.accountId,
        method: t.method,
        cents: cents(t.amount),
      }));
    if (!f.contractId || tenders.some((t) => !t.cents || !t.accountId)) {
      this.error.set('Complete every tender.');
      return;
    }
    this.send(
      'split',
      { contractId: f.contractId, effectiveOn: f.effectiveOn, note: f.note || null, tenders },
      () => {
        f.note = '';
        f.tenders = [
          { accountId: '', amount: '', method: 'cash' },
          { accountId: '', amount: '', method: 'e-transfer' },
        ];
      },
    );
  }
  protected money(n: string | number) {
    return (Number(n) / 100).toLocaleString('en-CA', { style: 'currency', currency: 'CAD' });
  }
  protected accountName(id: string) {
    return this.data()?.accounts.find((a) => a.id === id)?.name || id;
  }
  protected dueBills() {
    return this.bills().filter((b) => Number(b.remainingCents) > 0 && b.dueOn <= this.day);
  }
}
