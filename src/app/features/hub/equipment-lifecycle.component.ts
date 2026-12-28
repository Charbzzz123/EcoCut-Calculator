import { WorkspaceBrandComponent } from './workspace-brand.component';
import type { HubCompany } from './hub-api.service';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  catchError,
  EMPTY,
  from,
  map,
  Subject,
  switchMap,
  takeUntil,
  tap,
  type Observable,
} from 'rxjs';
import { HubApiService } from './hub-api.service';
import { HubAuthService } from './hub-auth.service';
interface Work {
  id: string;
  kind: string;
  workedOn: string;
  completedOn: string | null;
  nextDue: string | null;
  downtimeStart: string | null;
  downtimeEnd: string | null;
  description: string;
  expenseId: string | null;
  cents: string | null;
  paidCents: string;
  supplier: string | null;
  reversalId: string | null;
  reason: string | null;
}
interface Sale {
  id: string;
  soldOn: string;
  cents: string;
  reference: string;
  cancelId: string | null;
  reason: string | null;
  receivedCents: string;
}
interface Receipt {
  id: string;
  saleId: string;
  kind: string;
  cents: string;
  targetId: string | null;
  effectiveOn: string;
  method: string | null;
  note: string | null;
}
interface Lifecycle {
  item: { id: string; name: string; tag: string; status: string; tracking: string };
  work: Work[];
  sales: Sale[];
  receipts: Receipt[];
}
interface Due {
  id: string;
  name: string;
  tag: string;
  nextDue: string;
}
interface Expense {
  id: string;
  description: string;
  supplier: string;
  cents: string;
  assetId: string | null;
}
interface Category {
  id: string;
  name: string;
}
interface Account {
  id: string;
  name: string;
}
function today() {
  const d = new Date();
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-');
}
function cents(s: string) {
  if (!/^\d{1,13}(\.\d{1,2})?$/.test(s.trim())) return null;
  const [a, b = ''] = s.trim().split('.');
  const n = Number(a) * 100 + Number(b.padEnd(2, '0'));
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}
@Component({
  selector: 'app-equipment-lifecycle',
  standalone: true,
  imports: [WorkspaceBrandComponent, FormsModule, RouterLink],
  templateUrl: './equipment-lifecycle.component.html',

  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EquipmentLifecycleComponent {
  protected readonly identity = signal<HubCompany | null>(null);
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(HubApiService);
  private readonly auth = inject(HubAuthService);
  private readonly destroy = inject(DestroyRef);
  private readonly cancel = new Subject<void>();
  private pending: { payload: string; id: string } | null = null;
  protected readonly company = signal('');
  protected readonly linkedJob = toSignal(
    this.route.queryParamMap.pipe(map((query) => query.get('job'))),
  );
  protected readonly itemId = signal('');
  protected readonly ready = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly message = signal('');
  protected readonly data = signal<Lifecycle | null>(null);
  protected readonly due = signal<Due[]>([]);
  protected readonly expenses = signal<Expense[]>([]);
  protected readonly categories = signal<Category[]>([]);
  protected readonly accounts = signal<Account[]>([]);
  protected work = {
    kind: 'service',
    workedOn: today(),
    completedOn: '',
    nextDue: '',
    downtimeStart: '',
    downtimeEnd: '',
    description: '',
    cost: 'none',
    expenseId: '',
    categoryId: '',
    supplier: '',
    amount: '',
    dueOn: today(),
    accountId: '',
    effectiveOn: today(),
  };
  protected sale = { soldOn: today(), amount: '', reference: '' };
  protected receipt = { saleId: '', amount: '', accountId: '', effectiveOn: today(), method: '' };
  protected correction = {
    kind: 'reverse-work',
    targetId: '',
    saleId: '',
    effectiveOn: today(),
    reason: '',
  };
  constructor() {
    this.route.paramMap
      .pipe(
        tap(() => {
          this.cancel.next();
          this.pending = null;
          this.identity.set(null);
          this.ready.set(false);
          this.busy.set(false);
          this.data.set(null);
          this.due.set([]);
          this.expenses.set([]);
          this.categories.set([]);
          this.accounts.set([]);
          this.error.set('');
          this.message.set('');
          this.work = {
            kind: 'service',
            workedOn: today(),
            completedOn: '',
            nextDue: '',
            downtimeStart: '',
            downtimeEnd: '',
            description: '',
            cost: 'none',
            expenseId: '',
            categoryId: '',
            supplier: '',
            amount: '',
            dueOn: today(),
            accountId: '',
            effectiveOn: today(),
          };
          this.sale = { soldOn: today(), amount: '', reference: '' };
          this.receipt = {
            saleId: '',
            amount: '',
            accountId: '',
            effectiveOn: today(),
            method: '',
          };
          this.correction = {
            kind: 'reverse-work',
            targetId: '',
            saleId: '',
            effectiveOn: today(),
            reason: '',
          };
        }),
        switchMap((p) => {
          const company = p.get('companyId') || '',
            item = p.get('itemId') || '';
          this.company.set(company);
          this.itemId.set(item);
          return from(this.auth.initialize()).pipe(
            switchMap(() => this.api.companies()),
            switchMap((list) => {
              const active = list.companies.find((c) => c.id === company && c.role === 'owner');
              this.identity.set(active ?? null);
              if (!active) {
                this.error.set('You do not have access to this workspace.');
                return EMPTY;
              }
              this.ready.set(true);
              this.reload();
              return EMPTY;
            }),
            catchError(() => {
              this.error.set('Could not load equipment.');
              return EMPTY;
            }),
          );
        }),
        takeUntilDestroyed(this.destroy),
      )
      .subscribe();
  }
  private base() {
    return '/inventory/postgres/companies/' + encodeURIComponent(this.company()) + '/lifecycle';
  }
  private finance() {
    return '/finance/postgres/companies/' + encodeURIComponent(this.company());
  }
  private load<T>(source: Observable<T>, save: (v: T) => void) {
    source
      .pipe(takeUntil(this.cancel), takeUntilDestroyed(this.destroy))
      .subscribe({ next: save, error: () => this.error.set('Could not load equipment records.') });
  }
  protected reload() {
    const id = this.itemId();
    if (!id) {
      this.load(this.api.get<Due[]>(this.base() + '/due'), (v) => this.due.set(v));
      return;
    }
    this.load(this.api.get<Lifecycle>(this.base() + '/' + id), (v) => this.data.set(v));
    this.load(
      this.api.get<{ categories: Category[]; bills: Expense[] }>(this.finance() + '/expenses'),
      (v) => {
        this.categories.set(v.categories);
        this.expenses.set(v.bills.filter((b) => !b.assetId || b.assetId === id));
      },
    );
    this.load(this.api.get<Account[]>(this.finance() + '/accounts'), (v) => this.accounts.set(v));
  }
  private send(kind: string, data: Record<string, unknown>, expense?: Record<string, unknown>) {
    if (this.busy()) return;
    const payload = JSON.stringify({ kind, data, expense });
    if (this.pending?.payload !== payload) this.pending = { payload, id: crypto.randomUUID() };
    this.busy.set(true);
    this.error.set('');
    this.message.set('');
    this.api
      .post(this.base() + '/' + this.itemId() + '/commands', {
        id: this.pending.id,
        kind,
        data,
        expense,
      })
      .pipe(takeUntil(this.cancel), takeUntilDestroyed(this.destroy))
      .subscribe({
        next: () => {
          this.pending = null;
          this.busy.set(false);
          this.message.set('Saved.');
          if (kind === 'work') {
            this.work.description = '';
            this.work.amount = '';
            this.work.expenseId = '';
            this.work.cost = 'none';
            this.work.completedOn = '';
            this.work.nextDue = '';
            this.work.downtimeStart = '';
            this.work.downtimeEnd = '';
          }
          if (kind === 'sale') {
            this.sale.amount = '';
            this.sale.reference = '';
          }
          if (kind === 'receipt') {
            this.receipt.saleId = '';
            this.receipt.amount = '';
          }
          if (kind.startsWith('reverse') || kind === 'cancel-sale' || kind === 'complete-work') {
            this.correction.targetId = '';
            this.correction.saleId = '';
            this.correction.reason = '';
          }
          this.reload();
        },
        error: (e: unknown) => {
          this.busy.set(false);
          this.error.set(
            typeof e === 'object' && e !== null && 'status' in e && e.status === 409
              ? 'This record already has a conflicting entry. Review the history.'
              : 'Could not save. Check the details and retry.',
          );
        },
      });
  }
  protected saveWork() {
    const w = this.work;
    let expense: Record<string, unknown> | undefined;
    if (w.cost === 'new') {
      const n = cents(w.amount);
      if (!n || !w.categoryId || !w.supplier) {
        this.error.set('Complete the expense details.');
        return;
      }
      expense = {
        categoryId: w.categoryId,
        supplier: w.supplier,
        description: w.description,
        dueOn: w.dueOn,
        cents: n,
        accountId: w.accountId || null,
        effectiveOn: w.accountId ? w.effectiveOn : null,
        reference: null,
      };
    }
    if ((w.cost === 'existing' && !w.expenseId) || (w.kind === 'purchase' && w.cost === 'none')) {
      this.error.set('Link a purchase or repair expense.');
      return;
    }
    this.send(
      'work',
      {
        kind: w.kind,
        workedOn: w.workedOn,
        completedOn: w.completedOn || null,
        nextDue: w.nextDue || null,
        downtimeStart: w.downtimeStart || null,
        downtimeEnd: w.downtimeEnd || null,
        description: w.description,
        expenseId: w.cost === 'existing' ? w.expenseId : null,
      },
      expense,
    );
  }
  protected saveSale() {
    const n = cents(this.sale.amount);
    if (!n) {
      this.error.set('Enter a valid sale price.');
      return;
    }
    this.send('sale', { soldOn: this.sale.soldOn, cents: n, reference: this.sale.reference });
  }
  protected saveReceipt() {
    const r = this.receipt,
      n = cents(r.amount);
    if (!n) {
      this.error.set('Enter a valid receipt amount.');
      return;
    }
    this.send('receipt', {
      saleId: r.saleId,
      cents: n,
      accountId: r.accountId,
      effectiveOn: r.effectiveOn,
      method: r.method || null,
    });
  }
  protected correct() {
    const c = this.correction;
    const data =
      c.kind === 'complete-work'
        ? { targetId: c.targetId, completedOn: c.effectiveOn }
        : c.kind === 'reverse-work'
          ? { targetId: c.targetId, effectiveOn: c.effectiveOn, reason: c.reason }
          : c.kind === 'cancel-sale'
            ? { saleId: c.saleId, effectiveOn: c.effectiveOn, reason: c.reason }
            : {
                saleId: c.saleId,
                targetId: c.targetId,
                effectiveOn: c.effectiveOn,
                reason: c.reason,
              };
    this.send(c.kind, data);
  }
  protected chooseCorrection(kind: string, targetId: string, saleId = '') {
    this.correction = { kind, targetId, saleId, effectiveOn: today(), reason: '' };
  }
  protected readonly totals = computed(() => {
    const d = this.data();
    return {
      cost:
        d?.work.filter((w) => !w.reversalId && w.cents).reduce((n, w) => n + Number(w.cents), 0) ||
        0,
      paid: d?.work.filter((w) => !w.reversalId).reduce((n, w) => n + Number(w.paidCents), 0) || 0,
      proceeds:
        d?.sales.filter((s) => !s.cancelId).reduce((n, s) => n + Number(s.receivedCents), 0) || 0,
    };
  });
  protected canReverseReceipt(d: Lifecycle, r: Receipt) {
    return (
      !d.receipts.some((x) => x.targetId === r.id) &&
      !d.sales.find((s) => s.id === r.saleId)?.cancelId
    );
  }
  protected money(n: string | number) {
    return (Number(n) / 100).toLocaleString('en-CA', { style: 'currency', currency: 'CAD' });
  }
}
