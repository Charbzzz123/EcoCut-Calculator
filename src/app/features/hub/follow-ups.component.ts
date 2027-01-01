import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { EMPTY, catchError, firstValueFrom, from, switchMap } from 'rxjs';
import { WorkspaceBrandComponent } from './workspace-brand.component';
import { type HubCompany, HubApiService } from './hub-api.service';
import { HubAuthService } from './hub-auth.service';

interface FollowUp {
  id: string;
  clientName: string;
  jobType: string;
  eligible: boolean;
  salesStatus: string;
  revision: number | null;
  kind: 'create' | 'reschedule' | 'complete' | null;
  action: string | null;
  dueOn: string | null;
  notes: string | null;
}
interface EventRecord {
  revision: number;
  kind: 'create' | 'reschedule' | 'complete';
  action: string;
  dueOn: string;
  notes: string;
  recordedAt: string;
}
interface Page {
  records: FollowUp[];
  today: string;
  timeZone: string;
  nextCursor: string | null;
}
interface HistoryPage {
  records: EventRecord[];
  nextBefore: number | null;
}
type Filter = 'queue' | 'today' | 'overdue' | 'history';
@Component({
  selector: 'app-follow-ups',
  standalone: true,
  imports: [WorkspaceBrandComponent, FormsModule, RouterLink],
  templateUrl: './follow-ups.component.html',
  styleUrl: './follow-ups.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FollowUpsComponent {
  private readonly api = inject(HubApiService);
  private readonly auth = inject(HubAuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly destroy = inject(DestroyRef);
  protected readonly company = signal('');
  protected readonly identity = signal<HubCompany | null>(null);
  protected readonly records = signal<FollowUp[]>([]);
  protected readonly cursor = signal<string | null>(null);
  protected readonly loading = signal(true);
  protected readonly saving = signal(false);
  protected readonly error = signal('');
  protected readonly filter = signal<Filter>('queue');
  protected readonly selected = signal<FollowUp | null>(null);
  protected readonly history = signal<EventRecord[]>([]);
  protected readonly before = signal<number | null>(null);
  protected readonly historyOpen = signal(false);
  protected readonly companyDay = signal<Pick<Page, 'today' | 'timeZone'> | null>(null);
  protected readonly visible = computed(() => {
    const today = this.companyDay()?.today;
    return this.records().filter((r) => {
      const active = !!r.kind && r.kind !== 'complete';
      switch (this.filter()) {
        case 'today':
          return active && r.dueOn === today;
        case 'overdue':
          return active && !!today && !!r.dueOn && r.dueOn < today;
        case 'history':
          return r.revision !== null;
        default:
          return active || r.eligible;
      }
    });
  });
  protected draft = { action: '', dueOn: '', notes: '' };
  private pending: { fingerprint: string; requestId: string } | null = null;
  private generation = 0;

  constructor() {
    this.route.paramMap
      .pipe(
        switchMap((params) => {
          const company = params.get('companyId') || '';
          this.generation++;
          this.company.set(company);
          this.identity.set(null);
          this.companyDay.set(null);
          this.records.set([]);
          this.cursor.set(null);
          this.selected.set(null);
          this.historyOpen.set(false);
          this.error.set('');
          this.loading.set(true);
          this.saving.set(false);
          this.pending = null;
          return from(this.auth.initialize()).pipe(
            switchMap(() => this.api.companies()),
            switchMap((list) => {
              const match = list.companies.find((c) => c.id === company && c.role === 'owner');
              if (!match) {
                this.error.set('You do not have access to this workspace.');
                this.loading.set(false);
                return EMPTY;
              }
              this.identity.set(match);
              return this.api.get<Page>(this.path(company));
            }),
            catchError(() => {
              this.error.set('Follow-ups could not be loaded.');
              this.loading.set(false);
              return EMPTY;
            }),
          );
        }),
        takeUntilDestroyed(this.destroy),
      )
      .subscribe((page) => this.applyPage(page, false));
  }

  private path(company: string) {
    return '/follow-ups/postgres/companies/' + encodeURIComponent(company);
  }
  private applyPage(page: Page, append: boolean) {
    this.records.set(append ? [...this.records(), ...page.records] : page.records);
    this.cursor.set(page.nextCursor);
    this.companyDay.set({ today: page.today, timeZone: page.timeZone });
    this.loading.set(false);
  }
  protected async load(more = false) {
    if (this.loading() || (more && !this.cursor())) return;
    const gen = this.generation;
    const cursor = more ? '?after=' + encodeURIComponent(this.cursor()!) : '';
    this.loading.set(true);
    this.error.set('');
    try {
      const page = await firstValueFrom(this.api.get<Page>(this.path(this.company()) + cursor));
      if (gen === this.generation) {
        if (!more) this.cancel();
        this.applyPage(page, more);
      }
    } catch {
      if (gen === this.generation) this.error.set('Follow-ups could not be loaded. Try again.');
    } finally {
      if (gen === this.generation) this.loading.set(false);
    }
  }
  protected edit(row: FollowUp) {
    this.selected.set(row);
    this.historyOpen.set(false);
    this.draft = {
      action: row.kind === 'complete' ? '' : row.action || '',
      dueOn: row.kind === 'complete' ? '' : row.dueOn || '',
      notes: row.kind === 'complete' ? '' : row.notes || '',
    };
    this.pending = null;
    this.error.set('');
  }
  protected cancel() {
    this.selected.set(null);
    this.historyOpen.set(false);
    this.pending = null;
    this.error.set('');
  }
  protected async save(complete = false) {
    const row = this.selected();
    if (!row || this.saving()) return;
    if (!complete && (!this.draft.action.trim() || !this.draft.dueOn)) return;
    const command = complete
      ? { kind: 'complete', revision: row.revision ?? 0 }
      : {
          kind: row.kind && row.kind !== 'complete' ? 'reschedule' : 'create',
          revision: row.revision ?? 0,
          action: this.draft.action.trim(),
          dueOn: this.draft.dueOn,
          notes: this.draft.notes.trim(),
        };
    const fingerprint = JSON.stringify([this.company(), row.id, command]);
    if (!this.pending || this.pending.fingerprint !== fingerprint)
      this.pending = { fingerprint, requestId: crypto.randomUUID() };
    const gen = this.generation;
    this.saving.set(true);
    this.error.set('');
    try {
      await firstValueFrom(
        this.api.post(this.path(this.company()) + '/' + encodeURIComponent(row.id), {
          ...command,
          requestId: this.pending.requestId,
        }),
      );
      if (gen !== this.generation) return;
      this.cancel();
      this.loading.set(true);
      const page = await firstValueFrom(this.api.get<Page>(this.path(this.company())));
      if (gen === this.generation) this.applyPage(page, false);
    } catch {
      if (gen === this.generation)
        this.error.set(
          this.selected()
            ? 'The change could not be confirmed. Retry the same change or refresh to check it.'
            : 'Change saved. Refresh to reload the queue.',
        );
    } finally {
      if (gen === this.generation) {
        this.saving.set(false);
        this.loading.set(false);
      }
    }
  }
  protected async showHistory(row: FollowUp, more = false) {
    const gen = this.generation;
    const before = more ? this.before() : null;
    this.selected.set(row);
    this.historyOpen.set(true);
    if (!more) {
      this.history.set([]);
      this.before.set(null);
    }
    this.error.set('');
    try {
      const page = await firstValueFrom(
        this.api.get<HistoryPage>(
          this.path(this.company()) +
            '/' +
            encodeURIComponent(row.id) +
            '/history' +
            (before ? '?before=' + before : ''),
        ),
      );
      if (gen !== this.generation || this.selected()?.id !== row.id || !this.historyOpen()) return;
      this.history.set(more ? [...this.history(), ...page.records] : page.records);
      this.before.set(page.nextBefore);
    } catch {
      if (gen === this.generation) this.error.set('History could not be loaded.');
    }
  }
}
