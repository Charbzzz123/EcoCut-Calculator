import { today } from './business-date';
import { WorkspaceBrandComponent } from './workspace-brand.component';
import type { HubCompany } from './hub-api.service';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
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

interface Category {
  id: string;
  name: string;
}
interface Settlement {
  id: string;
  kind: string;
  cents: string;
  accountId: string;
  targetId: string | null;
  effectiveOn: string;
  note: string | null;
}
interface Bill {
  id: string;
  categoryId: string;
  supplier: string;
  reference: string | null;
  description: string;
  dueOn: string;
  cents: string;
  paidCents: string;
  remainingCents: string;
  jobId: string | null;
  assetId: string | null;
  provider: string | null;
  invoice: string | null;
  estimateCents: string | null;
  history: Settlement[];
}
interface Register {
  categories: Category[];
  bills: Bill[];
}
interface LinkPage {
  records: { id?: string; jobId?: string; name?: string; tag?: string; label?: string }[];
  nextCursor: string | null;
}
interface Account {
  id: string;
  name: string;
}
function cents(s: string): number | null {
  if (!/^\d{1,13}(\.\d{1,2})?$/.test(s.trim())) return null;
  const [a, b = ''] = s.trim().split('.');
  const n = Number(a) * 100 + Number(b.padEnd(2, '0'));
  return Number.isSafeInteger(n) ? n : null;
}
@Component({
  selector: 'app-expenses-workspace',
  standalone: true,
  imports: [WorkspaceBrandComponent, FormsModule, RouterLink],
  templateUrl: './expenses-workspace.component.html',

  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExpensesWorkspaceComponent {
  protected readonly identity = signal<HubCompany | null>(null);
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(HubApiService);
  private readonly auth = inject(HubAuthService);
  private readonly destroy = inject(DestroyRef);
  private readonly cancel = new Subject<void>();
  private readonly injector = inject(Injector);
  private readonly recoveryAlert = viewChild<ElementRef<HTMLElement>>('recoveryAlert');
  private pending: { id: string; request: Observable<unknown>; done: () => void } | null = null;
  protected readonly linkedJob = signal('');
  protected readonly companyId = signal('');
  protected readonly register = signal<Register>({ categories: [], bills: [] });
  protected readonly accounts = signal<Account[]>([]);
  protected readonly linkedLabel = signal('');
  protected readonly jobs = signal<{ id: string; label: string }[]>([]);
  protected readonly assets = signal<{ id: string; label: string }[]>([]);
  private linksLoaded = false;
  protected readonly ready = signal(false);
  protected readonly busy = signal(false);
  protected readonly recovering = signal(false);
  protected readonly registerStale = signal(false);
  protected readonly writesBlocked = computed(
    () => this.busy() || this.recovering() || this.registerStale(),
  );
  protected readonly error = signal('');
  protected readonly message = signal('');
  protected readonly selected = signal<Bill | null>(null);
  protected readonly filter = signal('open');
  protected categoryName = '';
  protected form = this.blank();
  protected payment = {
    amount: '',
    accountId: '',
    method: '',
    effectiveOn: today(),
    note: '',
    targetId: '',
  };
  private blank() {
    return {
      categoryId: '',
      supplier: '',
      reference: '',
      description: '',
      dueOn: today(),
      amount: '',
      accountId: '',
      method: '',
      effectiveOn: today(),
      jobId: '',
      assetId: '',
      provider: '',
      invoice: '',
      estimate: '',
    };
  }
  constructor() {
    combineLatest([this.route.paramMap, this.route.queryParamMap])
      .pipe(
        tap(([, query]) => {
          this.linkedJob.set(query.get('job') || '');
          this.cancel.next();
          this.pending = null;
          this.recovering.set(false);
          this.registerStale.set(false);
          this.identity.set(null);
          this.ready.set(false);
          this.busy.set(false);
          this.error.set('');
          this.message.set('');
          this.selected.set(null);
          this.register.set({ categories: [], bills: [] });
          this.accounts.set([]);
          this.jobs.set([]);
          this.assets.set([]);
          this.linksLoaded = false;
          this.form = this.blank();
          this.linkedLabel.set('');
          this.payment = {
            amount: '',
            accountId: '',
            method: '',
            effectiveOn: today(),
            note: '',
            targetId: '',
          };
          this.categoryName = '';
        }),
        switchMap(([params]) => {
          const id = params.get('companyId') || '';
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
              this.refreshRegister();
              this.loadAccounts();
              const job = this.linkedJob();
              if (job)
                this.api
                  .get<{ jobId: string; label: string }>(
                    this.base() + '/job?id=' + encodeURIComponent(job),
                  )
                  .pipe(takeUntil(this.cancel), takeUntilDestroyed(this.destroy))
                  .subscribe({
                    next: (r) => {
                      if (r.jobId === job) this.linkedLabel.set(r.label);
                    },
                    error: () =>
                      this.error.set(
                        'This job is unavailable. Return to Finance to check the job.',
                      ),
                  });
              return EMPTY;
            }),
            catchError(() => {
              this.error.set('Could not load expenses.');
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
  private refreshRegister(checked?: () => void) {
    this.busy.set(true);
    this.api
      .get<Register>(this.base() + '/expenses')
      .pipe(takeUntil(this.cancel), takeUntilDestroyed(this.destroy))
      .subscribe({
        next: (r) => {
          this.register.set(r);
          const id = this.selected()?.id;
          if (id) this.selected.set(r.bills.find((b) => b.id === id) || null);
          this.busy.set(false);
          this.registerStale.set(false);
          checked?.();
        },
        error: () => {
          this.busy.set(false);
          this.registerStale.set(true);
          this.error.set(
            this.recovering()
              ? 'Could not check the expense register. Check again or retry the original save.'
              : this.message()
                ? 'Saved, but the expense register could not refresh.'
                : 'Could not load the expense register.',
          );
        },
      });
  }
  private loadAccounts() {
    this.api
      .get<Account[]>(this.base() + '/accounts')
      .pipe(takeUntil(this.cancel), takeUntilDestroyed(this.destroy))
      .subscribe({
        next: (a) => this.accounts.set(a),
        error: () => this.error.set('Could not load accounts.'),
      });
  }
  protected loadLinks() {
    if (this.linksLoaded) return;
    this.linksLoaded = true;
    const load = (path: string, save: (rows: LinkPage['records']) => void) => {
      const fetchPage = (cursor?: string) =>
        this.api.get<LinkPage>(path + (cursor ? '?after=' + encodeURIComponent(cursor) : ''));
      fetchPage()
        .pipe(
          expand((p) => (p.nextCursor ? fetchPage(p.nextCursor) : EMPTY)),
          reduce((all: LinkPage['records'], p) => all.concat(p.records), []),
          takeUntil(this.cancel),
          takeUntilDestroyed(this.destroy),
        )
        .subscribe({
          next: save,
          error: () => {
            this.linksLoaded = false;
            this.error.set('Linked records could not be loaded.');
          },
        });
    };
    if (!this.linkedJob())
      load(this.base() + '/jobs', (rows) =>
        this.jobs.set(
          rows.filter((r) => !!r.jobId).map((r) => ({ id: r.jobId!, label: r.label || r.jobId! })),
        ),
      );
    load(
      '/inventory/postgres/companies/' + encodeURIComponent(this.companyId()) + '/items',
      (rows) =>
        this.assets.set(
          rows
            .filter((r) => !!r.id)
            .map((r) => ({ id: r.id!, label: (r.tag || '') + ' ' + (r.name || r.id) })),
        ),
    );
  }
  protected checkRegister() {
    if (this.busy()) return;
    this.error.set('');
    this.refreshRegister(() => {
      const id = this.pending?.id;
      if (!this.recovering() || !id) return;
      const register = this.register();
      const bill = register.bills.find((b) => b.id === id || b.history.some((h) => h.id === id));
      if (!bill && !register.categories.some((category) => category.id === id)) {
        this.error.set(
          'Original save is not visible in the register. Retry the original save to verify.',
        );
        return;
      }
      this.completeSave('Original save found in the register.');
      if (bill) {
        this.filter.set('all');
        this.selected.set(bill);
      }
    });
  }
  protected retryOriginal() {
    if (this.recovering()) this.savePending();
  }
  private send(kind: string, data: unknown, done: () => void) {
    if (this.writesBlocked()) return;
    const id = crypto.randomUUID();
    this.pending = {
      id,
      done,
      request: this.api.post(this.base() + '/expenses/commands', { id, kind, data }),
    };
    this.savePending();
  }
  private completeSave(message: string) {
    this.pending?.done();
    this.pending = null;
    this.recovering.set(false);
    this.message.set(message);
  }
  private savePending() {
    if (!this.pending || this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.message.set('');
    this.pending.request.pipe(takeUntil(this.cancel), takeUntilDestroyed(this.destroy)).subscribe({
      next: () => {
        this.completeSave('Saved.');
        this.refreshRegister();
        this.loadAccounts();
      },
      error: (e: unknown) => {
        this.busy.set(false);
        const status = typeof e === 'object' && e !== null && 'status' in e ? e.status : null;
        this.recovering.set(status !== 400 && status !== 409);
        this.error.set(
          status === 409
            ? 'Duplicate reference or conflicting payment. Check the register.'
            : status === 400
              ? 'Check the expense details before saving.'
              : 'Could not confirm the expense save. Check the register or retry the original save.',
        );
        if (this.recovering())
          afterNextRender(() => this.recoveryAlert()?.nativeElement.focus(), {
            injector: this.injector,
          });
        else {
          this.pending = null;
          this.registerStale.set(status === 409);
        }
      },
    });
  }
  protected addCategory() {
    if (this.categoryName.trim())
      this.send('category', { name: this.categoryName.trim() }, () => (this.categoryName = ''));
  }
  protected addBill() {
    if (this.linkedJob() && !this.linkedLabel()) return;
    const f = this.form,
      amount = cents(f.amount),
      estimate = f.estimate.trim() ? cents(f.estimate) : null;
    if (!amount || (f.estimate.trim() && estimate === null)) {
      this.error.set('Enter valid CAD amounts.');
      return;
    }
    this.send(
      'bill',
      {
        categoryId: f.categoryId,
        supplier: f.supplier,
        reference: f.reference || null,
        description: f.description,
        dueOn: f.dueOn,
        cents: amount,
        jobId: this.linkedJob() || f.jobId || null,
        assetId: f.assetId || null,
        provider: f.provider || null,
        invoice: f.provider ? f.invoice : null,
        estimateCents: f.provider ? estimate : null,
        accountId: f.accountId || null,
        method: f.accountId ? f.method : null,
        effectiveOn: f.accountId ? f.effectiveOn : null,
      },
      () => (this.form = this.blank()),
    );
  }
  protected open(b: Bill) {
    if (this.writesBlocked()) return;
    this.selected.set(b);
    this.payment = {
      amount: '',
      accountId: '',
      method: '',
      effectiveOn: today(),
      note: '',
      targetId: '',
    };
    this.error.set('');
    this.message.set('');
  }
  protected pay() {
    const b = this.selected(),
      p = this.payment,
      n = cents(p.amount);
    if (!b || !n) {
      this.error.set('Enter a valid payment amount.');
      return;
    }
    this.send(
      'payment',
      {
        billId: b.id,
        accountId: p.accountId,
        method: p.method,
        cents: n,
        effectiveOn: p.effectiveOn,
        note: p.note || null,
      },
      () =>
        (this.payment = {
          amount: '',
          accountId: '',
          method: '',
          effectiveOn: today(),
          note: '',
          targetId: '',
        }),
    );
  }
  protected reverse() {
    const b = this.selected(),
      p = this.payment;
    if (b && p.targetId && p.note.trim())
      this.send(
        'reversal',
        { billId: b.id, targetId: p.targetId, effectiveOn: p.effectiveOn, note: p.note },
        () =>
          (this.payment = {
            amount: '',
            accountId: '',
            method: '',
            effectiveOn: today(),
            note: '',
            targetId: '',
          }),
      );
  }
  protected label(id: string) {
    return this.register().categories.find((c) => c.id === id)?.name || id;
  }
  protected dollars(n: string | number) {
    return (Number(n) / 100).toLocaleString('en-CA', { style: 'currency', currency: 'CAD' });
  }
  protected status(b: Bill) {
    if (Number(b.remainingCents) === 0) return 'Paid';
    const now = today(),
      soon = new Date();
    soon.setDate(soon.getDate() + 7);
    const end = [
      soon.getFullYear(),
      String(soon.getMonth() + 1).padStart(2, '0'),
      String(soon.getDate()).padStart(2, '0'),
    ].join('-');
    return b.dueOn < now ? 'Overdue' : b.dueOn <= end ? 'Due soon' : 'Upcoming';
  }
  protected visible(b: Bill) {
    const f = this.filter();
    return f === 'all' || (f === 'open' ? Number(b.remainingCents) > 0 : this.status(b) === f);
  }
  protected variance(b: Bill) {
    return b.estimateCents === null ? null : Number(b.cents) - Number(b.estimateCents);
  }
  protected canReverse(b: Bill, s: Settlement) {
    return s.kind === 'payment' && !b.history.some((x) => x.targetId === s.id);
  }
}
