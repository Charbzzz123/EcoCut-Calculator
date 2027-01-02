import { today } from './business-date';
import { WorkspaceBrandComponent } from './workspace-brand.component';
import type { HubCompany } from './hub-api.service';
import {
  afterNextRender,
  ElementRef,
  Injector,
  viewChild,
  computed,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  combineLatest,
  Subject,
  takeUntil,
  catchError,
  EMPTY,
  from,
  switchMap,
  type Observable,
} from 'rxjs';
import { HubApiService } from './hub-api.service';
import { HubAuthService } from './hub-auth.service';

interface StockItem {
  id: string;
  tag: string;
  name: string;
  status: string;
  unit: string | null;
  minimum: string | null;
  balance: string;
}
interface Movement {
  id: string;
  itemId: string;
  kind: string;
  delta: string;
  effectiveOn: string;
  reason: string;
  jobId: string | null;
  repairId: string | null;
  expenseId: string | null;
  targetId: string | null;
}
interface Register {
  items: StockItem[];
  movements: Movement[];
  jobs: { id: string; label: string }[];
  repairs: { id: string; name: string; description: string }[];
  expenses: { id: string; description: string }[];
}
function milli(value: string): number | null {
  if (!/^\d{1,7}(\.\d{1,3})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  const n = Number(whole) * 1000 + Number(fraction.padEnd(3, '0'));
  return n <= 1000000000 ? n : null;
}
function format(value: string) {
  return (Number(value) / 1000).toLocaleString('en-US', { maximumFractionDigits: 3 });
}
@Component({
  selector: 'app-stock-workspace',
  standalone: true,
  imports: [WorkspaceBrandComponent, FormsModule, RouterLink],
  templateUrl: './stock-workspace.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StockWorkspaceComponent {
  protected readonly identity = signal<HubCompany | null>(null);
  private readonly api = inject(HubApiService);
  private readonly auth = inject(HubAuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly destroy = inject(DestroyRef);
  private readonly cancel = new Subject<void>();
  private readonly injector = inject(Injector);
  private readonly recoveryAlert = viewChild<ElementRef<HTMLElement>>('recoveryAlert');
  protected readonly itemHeading = viewChild<ElementRef<HTMLElement>>('itemHeading');
  protected readonly movements = computed(
    () => new Map(this.data()?.movements.map((m) => [m.id, m])),
  );
  protected readonly linkedJob = signal('');
  protected readonly company = signal('');
  protected readonly data = signal<Register | null>(null);
  protected readonly selected = signal('');
  protected readonly error = signal('');
  protected readonly message = signal('');
  protected readonly busy = signal(false);
  protected readonly recovering = signal(false);
  protected readonly fmt = format;
  protected form = {
    kind: 'setup',
    unit: '',
    minimum: '0',
    quantity: '',
    direction: 'increase',
    effectiveOn: today(),
    reason: '',
    jobId: '',
    repairId: '',
    expenseId: '',
    targetId: '',
  };
  private pending: { key: string; id: string; kind: string; request: Observable<unknown> } | null =
    null;
  constructor() {
    combineLatest([this.route.paramMap, this.route.queryParamMap])
      .pipe(
        switchMap(([p, query]) => {
          this.cancel.next();
          this.pending = null;
          this.recovering.set(false);
          this.busy.set(false);
          this.message.set('');
          this.linkedJob.set(query.get('job') || '');
          const company = p.get('companyId') || '';
          this.identity.set(null);
          this.company.set(company);
          this.data.set(null);
          this.selected.set('');
          this.error.set('');
          return from(this.auth.initialize()).pipe(
            switchMap(() => this.api.companies()),
            switchMap((list) => {
              const active = list.companies.find((c) => c.id === company && c.role === 'owner');
              this.identity.set(active ?? null);
              if (!active) {
                this.error.set('You do not have access to this workspace.');
                return EMPTY;
              }
              return this.api.get<Register>(this.base());
            }),
            catchError(() => {
              this.error.set('Could not load stock.');
              return EMPTY;
            }),
          );
        }),
        takeUntilDestroyed(this.destroy),
      )
      .subscribe((v) => this.data.set(v));
  }
  private base() {
    return '/inventory/postgres/companies/' + encodeURIComponent(this.company()) + '/stock';
  }
  protected current() {
    return this.data()?.items.find((i) => i.id === this.selected());
  }
  protected jobLabel(id: string) {
    return this.data()?.jobs.find((j) => j.id === id)?.label;
  }
  protected select(id: string) {
    if (this.busy() || this.recovering()) return;
    afterNextRender(
      () => {
        const heading = this.itemHeading()?.nativeElement;
        heading?.focus({ preventScroll: true });
        heading?.scrollIntoView({ block: 'start' });
      },
      { injector: this.injector },
    );
    this.selected.set(id);
    this.pending = null;
    this.error.set('');
    this.message.set('');
    this.form = {
      kind: this.current()?.unit ? 'opening' : 'setup',
      unit: '',
      minimum: '0',
      quantity: '',
      direction: 'increase',
      effectiveOn: today(),
      reason: '',
      jobId: '',
      repairId: '',
      expenseId: '',
      targetId: '',
    };
    if (this.current()?.unit && this.data()?.movements.some((m) => m.itemId === id))
      this.form.kind = this.linkedJob() ? 'use' : 'receipt';
    if (this.jobLabel(this.linkedJob())) this.form.jobId = this.linkedJob();
  }
  protected history() {
    return (
      this.data()
        ?.movements.filter((m) => m.itemId === this.selected())
        .slice()
        .reverse() || []
    );
  }
  protected targets() {
    const rows = this.history();
    const reversed = new Set(rows.filter((m) => m.kind === 'reversal').map((m) => m.targetId));
    const live = rows.filter((m) => m.kind !== 'reversal' && !reversed.has(m.id));
    const returned = new Map<string, number>();
    for (const m of live)
      if (m.kind === 'return' && m.targetId)
        returned.set(m.targetId, (returned.get(m.targetId) || 0) + Number(m.delta));
    return live
      .filter((m) => !this.linkedJob() || m.jobId === this.linkedJob())
      .filter((m) =>
        this.form.kind === 'return'
          ? m.kind === 'use' && (returned.get(m.id) || 0) < -Number(m.delta)
          : !returned.has(m.id),
      );
  }
  protected low(i: StockItem) {
    return i.minimum !== null && Number(i.balance) <= Number(i.minimum);
  }
  protected submit() {
    if (this.busy() || this.recovering() || !this.current()) return;
    this.error.set('');
    this.message.set('');
    const f = this.form,
      n = milli(f.kind === 'setup' ? f.minimum : f.quantity);
    if (this.linkedJob() && f.jobId !== this.linkedJob()) {
      this.error.set('This job is unavailable. Check the job in Finance.');
      return;
    }
    if (
      (f.kind !== 'reversal' && n === null) ||
      (f.kind === 'setup' && !f.unit.trim()) ||
      (f.kind !== 'setup' && (!f.reason.trim() || !f.effectiveOn)) ||
      (['return', 'reversal'].includes(f.kind) && !this.targets().some((m) => m.id === f.targetId))
    ) {
      this.error.set('Check the quantity and required fields.');
      return;
    }
    const payload = {
      kind: f.kind,
      unit: f.unit,
      minimum: n,
      quantity: n,
      direction: f.direction,
      effectiveOn: f.effectiveOn,
      reason: f.reason,
      jobId: f.kind === 'use' ? f.jobId : null,
      repairId: f.kind === 'use' ? f.repairId : null,
      expenseId: f.kind === 'receipt' ? f.expenseId : null,
      targetId: ['return', 'reversal'].includes(f.kind) ? f.targetId : '',
    };
    const key = JSON.stringify({ item: this.selected(), ...payload });
    if (this.pending?.key !== key) {
      const id = crypto.randomUUID();
      this.pending = {
        key,
        id,
        kind: f.kind,
        request: this.api.post(this.base() + '/' + this.selected() + '/commands', {
          ...payload,
          id,
        }),
      };
    }
    this.savePending();
  }
  protected canCheckMovement() {
    return this.pending?.kind !== 'setup';
  }
  protected retryOriginal() {
    if (this.recovering()) this.savePending();
  }
  private savePending() {
    if (!this.pending || this.busy()) return;
    this.error.set('');
    this.busy.set(true);
    this.pending.request.pipe(takeUntil(this.cancel), takeUntilDestroyed(this.destroy)).subscribe({
      next: () => {
        this.pending = null;
        this.recovering.set(false);
        this.message.set('Stock saved.');
        this.data.set(null);
        this.busy.set(false);
        this.reload();
      },
      error: (e: unknown) => {
        this.busy.set(false);
        const status = typeof e === 'object' && e !== null && 'status' in e ? e.status : null;
        this.recovering.set(status !== 409 && status !== 400);
        this.error.set(
          status === 409
            ? 'Stock changed or the quantity exceeds the available amount. Reload to check the history.'
            : status === 400
              ? 'Check the quantity, date and movement details.'
              : this.canCheckMovement()
                ? 'Could not confirm the stock save. Check movement history or retry the original save.'
                : 'Could not confirm stock setup. Retry the original save.',
        );
        if (this.recovering())
          afterNextRender(() => this.recoveryAlert()?.nativeElement.focus(), {
            injector: this.injector,
          });
      },
    });
  }
  private selectAfterSave() {
    const msg = this.message();
    this.select(this.selected());
    this.message.set(msg);
  }
  protected reload() {
    if (this.busy()) return;
    this.busy.set(true);
    this.api
      .get<Register>(this.base())
      .pipe(takeUntil(this.cancel), takeUntilDestroyed(this.destroy))
      .subscribe({
        next: (v) => {
          this.busy.set(false);
          this.data.set(v);
          this.error.set('');
          if (this.recovering()) {
            const saved = v.movements.some(
              (m) => m.id === this.pending?.id && m.itemId === this.selected(),
            );
            if (!saved) {
              this.error.set(
                'Movement is not visible in history. Retry the original save to verify.',
              );
              return;
            }
            this.recovering.set(false);
            this.message.set('Movement found in history.');
          }
          if (this.message()) this.selectAfterSave();
        },
        error: () => {
          this.busy.set(false);
          this.error.set(
            this.message()
              ? 'Saved, but balances could not refresh. Reload to see the latest stock.'
              : this.recovering()
                ? 'Could not load movement history. Check again or retry the original save.'
                : 'Could not load stock.',
          );
        },
      });
  }
}
