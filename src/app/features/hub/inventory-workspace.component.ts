import { WorkspaceBrandComponent } from './workspace-brand.component';
import type { HubCompany } from './hub-api.service';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  catchError,
  EMPTY,
  expand,
  from,
  map,
  reduce,
  Subject,
  switchMap,
  takeUntil,
  tap,
} from 'rxjs';
import { HubApiService } from './hub-api.service';
import { HubAuthService } from './hub-auth.service';

interface Category {
  id: string;
  name: string;
  archived: boolean;
  revision: number;
}
interface Item {
  id: string;
  tag: string;
  name: string;
  categoryId: string;
  tracking: 'individual' | 'quantity';
  status: 'active' | 'out-of-service' | 'retired' | 'sold';
  manufacturedOn: string | null;
  acquiredOn: string | null;
  employeeId: string | null;
  serial: string | null;
  location: string | null;
  model: string | null;
  warrantyUntil: string | null;
  notes: string | null;
  revision: number;
}
interface ItemPage {
  records: Item[];
  nextCursor: string | null;
}
interface Employee {
  id: string;
  name: string;
  active: boolean;
}
interface EventRow {
  revision: number;
  snapshot: Item;
  reason: string | null;
  recordedAt: string;
}
function blankItem(): Item {
  return {
    id: '',
    tag: '',
    name: '',
    categoryId: '',
    tracking: 'individual',
    status: 'active',
    manufacturedOn: null,
    acquiredOn: null,
    employeeId: null,
    serial: null,
    location: null,
    model: null,
    warrantyUntil: null,
    notes: null,
    revision: 0,
  };
}
@Component({
  selector: 'app-inventory-workspace',
  standalone: true,
  imports: [WorkspaceBrandComponent, FormsModule, RouterLink],
  templateUrl: './inventory-workspace.component.html',

  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InventoryWorkspaceComponent {
  protected readonly identity = signal<HubCompany | null>(null);
  private readonly api = inject(HubApiService);
  private readonly auth = inject(HubAuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroy = inject(DestroyRef);
  private readonly cancel = new Subject<void>();
  private keys = new Map<string, { payload: string; id: string }>();
  protected readonly companyId = signal('');
  protected readonly linkedJob = toSignal(
    this.route.queryParamMap.pipe(map((query) => query.get('job'))),
  );
  protected readonly categories = signal<Category[]>([]);
  protected readonly items = signal<ItemPage>({ records: [], nextCursor: null });
  protected readonly employees = signal<Employee[]>([]);
  protected readonly editor = signal<Item | null>(null);
  protected readonly originalStatus = signal<Item['status']>('active');
  protected readonly categoryEditor = signal<Category | null>(null);
  protected readonly history = signal<EventRow[] | null>(null);
  protected readonly ready = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly message = signal('');
  protected readonly filter = { search: '', status: 'active', unassigned: false };
  protected categoryName = '';
  protected categoryArchived = false;
  protected reason = '';
  constructor() {
    this.route.paramMap
      .pipe(
        tap(() => {
          this.cancel.next();
          this.keys.clear();
          this.identity.set(null);
          this.ready.set(false);
          this.busy.set(false);
          this.error.set('');
          this.message.set('');
          this.categories.set([]);
          this.items.set({ records: [], nextCursor: null });
          this.employees.set([]);
          this.editor.set(null);
          this.categoryEditor.set(null);
          this.history.set(null);
          Object.assign(this.filter, { search: '', status: 'active', unassigned: false });
        }),
        switchMap((params) => {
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
              this.identity.set(company);
              this.ready.set(true);
              this.reload();
              return EMPTY;
            }),
            catchError(() => {
              this.error.set('Inventory could not be loaded. Return to the hub and retry.');
              return EMPTY;
            }),
          );
        }),
        takeUntilDestroyed(this.destroy),
      )
      .subscribe();
  }
  private base() {
    return '/inventory/postgres/companies/' + encodeURIComponent(this.companyId());
  }
  private request<T>(source: import('rxjs').Observable<T>, success: (value: T) => void) {
    this.busy.set(true);
    this.error.set('');
    this.message.set('');
    source.pipe(takeUntil(this.cancel), takeUntilDestroyed(this.destroy)).subscribe({
      next: (value) => {
        this.busy.set(false);
        success(value);
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.error.set(
          typeof e === 'object' && e !== null && 'status' in e && e.status === 409
            ? 'This record changed or the name or tag is already used. Reload and check your details.'
            : 'Could not complete the request. Check the details and retry.',
        );
      },
    });
  }
  protected reload() {
    this.request(this.api.get<Category[]>(this.base() + '/categories'), (categories) =>
      this.categories.set(categories),
    );
    this.loadItems();
    this.api
      .workspace(this.companyId(), 'crew')
      .pipe(
        expand((page) =>
          page.nextCursor ? this.api.workspace(this.companyId(), 'crew', page.nextCursor) : EMPTY,
        ),
        reduce(
          (all: Employee[], page) => [
            ...all,
            ...page.records.map((r) => ({
              id: String(r['id']),
              name: String(r['fullName'] || r['id']),
              active: r['status'] === 'active',
            })),
          ],
          [],
        ),
        takeUntil(this.cancel),
        takeUntilDestroyed(this.destroy),
      )
      .subscribe({
        next: (list) => this.employees.set(list),
        error: () => this.error.set('Crew list could not be loaded.'),
      });
  }
  protected loadItems(after?: string) {
    const q = new URLSearchParams();
    if (after) q.set('after', after);
    if (this.filter.search.trim()) q.set('search', this.filter.search.trim());
    if (this.filter.status) q.set('status', this.filter.status);
    if (this.filter.unassigned) q.set('unassigned', 'true');
    this.request(this.api.get<ItemPage>(this.base() + '/items?' + q), (page) =>
      this.items.set(page),
    );
  }
  protected editCategory(category?: Category) {
    this.categoryEditor.set(category ?? { id: '', name: '', archived: false, revision: 0 });
    this.categoryName = category?.name ?? '';
    this.categoryArchived = category?.archived ?? false;
    this.error.set('');
    this.message.set('');
  }
  private key(operation: string, payload: unknown) {
    const serialized = JSON.stringify(payload),
      prior = this.keys.get(operation);
    if (prior?.payload === serialized) return prior.id;
    const id = crypto.randomUUID();
    this.keys.set(operation, { payload: serialized, id });
    return id;
  }
  protected saveCategory() {
    const c = this.categoryEditor();
    if (!c) return;
    const data = { name: this.categoryName, archived: this.categoryArchived };
    const op = 'category:' + c.id;
    const requestId = this.key(op, { data, revision: c.revision });
    const path = this.base() + '/categories';
    const result = c.id
      ? this.api.patch<Category>(path + '/' + c.id, { requestId, revision: c.revision, data })
      : this.api.post<Category>(path, { requestId, data });
    this.request(result, () => {
      this.keys.delete(op);
      this.categoryEditor.set(null);
      this.reload();
      this.message.set('Category saved.');
    });
  }
  protected editItem(item?: Item) {
    this.editor.set(
      item
        ? { ...item }
        : { ...blankItem(), categoryId: this.categories().find((c) => !c.archived)?.id ?? '' },
    );
    this.originalStatus.set(item?.status ?? 'active');
    this.reason = '';
    this.history.set(null);
    this.error.set('');
    this.message.set('');
  }
  protected saveItem() {
    const item = this.editor();
    if (!item) return;
    const { id, revision, ...data } = item;
    const op = 'item:' + id,
      requestId = this.key(op, { data, revision, reason: this.reason });
    const path = this.base() + '/items';
    const result = id
      ? this.api.patch<Item>(path + '/' + id, {
          requestId,
          revision,
          data,
          reason: this.reason || null,
        })
      : this.api.post<Item>(path, { requestId, data, reason: this.reason || null });
    this.request(result, () => {
      this.keys.delete(op);
      this.editor.set(null);
      this.history.set(null);
      this.loadItems();
      this.message.set('Equipment saved.');
    });
  }
  protected viewHistory(item: Item) {
    this.editor.set(null);
    this.request(
      this.api.get<EventRow[]>(this.base() + '/items/' + item.id + '/history'),
      (events) => this.history.set(events),
    );
  }
  protected categoryLabel(id: string) {
    return this.categories().find((c) => c.id === id)?.name ?? 'Category';
  }
  protected employeeLabel(id: string | null) {
    return id
      ? (this.employees().find((e) => e.id === id)?.name ?? 'Assigned employee unavailable')
      : 'Unassigned';
  }
  protected age(date: string | null) {
    if (!date) return 'Unknown';
    const now = new Date(),
      d = new Date(date + 'T00:00:00');
    let years = now.getFullYear() - d.getFullYear();
    if (
      now.getMonth() < d.getMonth() ||
      (now.getMonth() === d.getMonth() && now.getDate() < d.getDate())
    )
      years--;
    return Math.max(0, years) + ' years';
  }
}
