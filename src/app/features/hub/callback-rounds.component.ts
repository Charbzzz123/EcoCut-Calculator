import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { HubApiService } from './hub-api.service';
import { HubAuthService } from './hub-auth.service';

interface Round {
  id: string;
  name: string;
  total: number;
  remaining: number;
}
interface Member {
  client_id: string;
  name: string;
  completed: string | null;
  reason: string;
  revision: number | null;
  outcome: string | null;
  note: string | null;
  nextOn: string | null;
  history: {
    revision: number;
    outcome: string;
    note: string;
    recordedAt: string;
    actorId: string;
  }[];
}
interface RoundDetail {
  id: string;
  name: string;
  retryDays: number;
  members: Member[];
}
@Component({
  selector: 'app-callback-rounds',
  standalone: true,
  imports: [FormsModule, RouterLink],
  templateUrl: './callback-rounds.component.html',
  styleUrl: './retention.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CallbackRoundsComponent {
  private readonly api = inject(HubApiService);
  private readonly auth = inject(HubAuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly destroy = inject(DestroyRef);
  protected readonly company = signal('');
  protected readonly rounds = signal<Round[]>([]);
  protected readonly detail = signal<RoundDetail | null>(null);
  protected readonly selected = signal<Member | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected draft = { name: '', from: '', to: '', service: '', retryDays: 3, maxRetries: 3 };
  protected outcome = 'no-answer';
  protected note = '';
  protected nextOn = '';
  protected confirmed = false;
  private correcting = false;
  private generation = 0;
  private pending: { fingerprint: string; id: string; requestId: string } | null = null;
  constructor() {
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroy)).subscribe((p) => {
      this.generation++;
      this.company.set(p.get('companyId') || '');
      this.detail.set(null);
      this.selected.set(null);
      this.pending = null;
      void this.load();
    });
  }
  private path() {
    return '/retention/postgres/companies/' + encodeURIComponent(this.company()) + '/rounds';
  }
  private async load(id?: string) {
    const gen = this.generation;
    this.busy.set(true);
    this.error.set('');
    try {
      await this.auth.initialize();
      const list = await firstValueFrom(this.api.companies());
      if (!list.companies.some((c) => c.id === this.company() && c.role === 'owner'))
        throw new Error();
      const rounds = await firstValueFrom(this.api.get<Round[]>(this.path()));
      const detail = id
        ? await firstValueFrom(this.api.get<RoundDetail>(this.path() + '/' + id))
        : null;
      if (gen !== this.generation) return;
      this.rounds.set(rounds);
      this.detail.set(detail);
      this.choose(
        detail?.members.find(
          (m) =>
            m.reason === 'eligible' &&
            (!m.outcome || m.outcome === 'no-answer' || m.outcome === 'book-later'),
        ) ?? null,
      );
    } catch {
      if (gen === this.generation) this.error.set('Callback rounds could not be loaded.');
    } finally {
      if (gen === this.generation) this.busy.set(false);
    }
  }
  protected open(id: string) {
    void this.load(id);
  }
  protected back() {
    void this.load();
  }
  protected refresh() {
    void this.load(this.detail()?.id);
  }
  protected choose(m: Member | null, correcting = false) {
    this.selected.set(m);
    this.correcting = correcting;
    this.confirmed = false;
    this.outcome = correcting && m?.outcome ? m.outcome : 'no-answer';
    this.note = m?.note ?? '';
    this.nextOn = correcting ? (m?.nextOn ?? '') : '';
    if (m && !this.nextOn) {
      const d = new Date();
      d.setDate(d.getDate() + (this.detail()?.retryDays ?? 3));
      this.nextOn = [
        d.getFullYear(),
        String(d.getMonth() + 1).padStart(2, '0'),
        String(d.getDate()).padStart(2, '0'),
      ].join('-');
    }
  }
  private async write(path: string, body: Record<string, unknown>, roundId?: string) {
    if (this.busy()) return;
    const gen = this.generation,
      fingerprint = JSON.stringify([path, body]);
    if (this.pending?.fingerprint !== fingerprint)
      this.pending = { fingerprint, id: crypto.randomUUID(), requestId: crypto.randomUUID() };
    const pending = this.pending;
    this.busy.set(true);
    this.error.set('');
    try {
      await firstValueFrom(
        this.api.post(this.path() + path.replace(':new', pending.id), {
          ...body,
          requestId: pending.requestId,
        }),
      );
      if (gen !== this.generation) return;
      this.pending = null;
      this.busy.set(false);
      await this.load(roundId ?? pending.id);
    } catch {
      if (gen === this.generation)
        this.error.set('Could not save. Refresh to check current contact restrictions or changes.');
    } finally {
      if (gen === this.generation) this.busy.set(false);
    }
  }
  protected start() {
    void this.write('/:new', { ...this.draft, service: this.draft.service.trim() || null });
  }
  protected save() {
    const m = this.selected(),
      round = this.detail();
    if (!m || !round || (this.outcome === 'do-not-contact' && !this.confirmed)) return;
    void this.write(
      '/' + round.id + '/clients/' + m.client_id,
      {
        revision: m.revision ?? 0,
        advance: !this.correcting,
        confirmed: this.confirmed,
        outcome: this.outcome,
        note: this.note,
        nextOn: ['no-answer', 'book-later'].includes(this.outcome) ? this.nextOn : null,
      },
      round.id,
    );
  }
}
