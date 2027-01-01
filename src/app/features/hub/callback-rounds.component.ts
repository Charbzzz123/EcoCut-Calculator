import { WorkspaceBrandComponent } from './workspace-brand.component';
import type { HubCompany } from './hub-api.service';
import {
  afterNextRender,
  computed,
  ElementRef,
  Injector,
  viewChild,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormsModule, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { HubApiService } from './hub-api.service';
import { HubAuthService } from './hub-auth.service';

interface WorkMatch {
  id: string;
  address: string | null;
  createdAt: string;
  status: string;
  calendar: { start: string } | null;
  revision: string | null;
  execution: string | null;
}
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
  work: { opportunityId: string; state: string } | null;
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
  service: string | null;
  members: Member[];
}
@Component({
  selector: 'app-callback-rounds',
  standalone: true,
  imports: [WorkspaceBrandComponent, FormsModule, ReactiveFormsModule, RouterLink],
  templateUrl: './callback-rounds.component.html',
  styleUrl: './retention.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CallbackRoundsComponent {
  private readonly api = inject(HubApiService);
  private readonly auth = inject(HubAuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly destroy = inject(DestroyRef);
  protected readonly identity = signal<HubCompany | null>(null);
  protected readonly company = signal('');
  protected readonly rounds = signal<Round[]>([]);
  protected readonly detail = signal<RoundDetail | null>(null);
  private readonly injector = inject(Injector);
  private readonly alertMessage = viewChild<ElementRef<HTMLElement>>('alertMessage');
  private readonly roundTitle = viewChild<ElementRef<HTMLElement>>('roundTitle');
  private readonly cardTitle = viewChild<ElementRef<HTMLElement>>('cardTitle');
  protected readonly nextCard = computed(
    () =>
      this.detail()?.members.find(
        (m) =>
          m.reason === 'eligible' &&
          (!m.outcome || ['no-answer', 'book-later'].includes(m.outcome)),
      ) ?? null,
  );
  protected readonly needsReview = computed(() =>
    this.detail()?.members.some((m) => this.canReview(m)),
  );
  protected canReview(m: Member) {
    return (
      !m.work &&
      (m.reason === 'existing work' || (m.reason === 'eligible' && m.outcome === 'interested')) &&
      (!m.outcome || ['interested', 'no-answer', 'book-later'].includes(m.outcome))
    );
  }
  protected readonly selected = signal<Member | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly refreshRequired = signal(false);
  protected draft = { name: '', from: '', to: '', service: '', retryDays: 3, maxRetries: 3 };
  protected outcome = 'no-answer';
  protected note = '';
  protected nextOn = '';
  protected confirmed = false;
  protected readonly workMatches = signal<WorkMatch[] | null>(null);
  protected workService = '';
  protected workId = '';
  protected jobValue = '';
  protected bookingStart = '';
  protected bookingEnd = '';
  protected bookNow = false;
  protected readonly workConfirmed = new FormControl(false, { nonNullable: true });
  protected preparingWork = false;
  private correcting = false;
  private generation = 0;
  private pending: { fingerprint: string; id: string; requestId: string } | null = null;
  constructor() {
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroy)).subscribe((p) => {
      this.generation++;
      this.identity.set(null);
      this.company.set(p.get('companyId') || '');
      this.rounds.set([]);
      this.draft = { name: '', from: '', to: '', service: '', retryDays: 3, maxRetries: 3 };
      this.detail.set(null);
      this.refreshRequired.set(false);
      this.choose(null);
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
      if (gen !== this.generation) return;
      const active = list.companies.find((c) => c.id === this.company() && c.role === 'owner');
      if (!active) throw new Error();
      this.identity.set(active);
      const rounds = await firstValueFrom(this.api.get<Round[]>(this.path()));
      const detail = id
        ? await firstValueFrom(this.api.get<RoundDetail>(this.path() + '/' + id))
        : null;
      if (gen !== this.generation) return;
      this.rounds.set(rounds);
      const recovering = this.refreshRequired();
      this.detail.set(detail);
      this.refreshRequired.set(false);
      const next = this.nextCard();
      this.choose(next);
      if (recovering && !next)
        afterNextRender(() => this.roundTitle()?.nativeElement.focus(), {
          injector: this.injector,
        });
    } catch {
      if (gen === this.generation) {
        this.error.set('Callback rounds could not be loaded.');
        if (this.refreshRequired()) this.focusAlert();
      }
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
    this.error.set('');
    this.preparingWork = false;
    this.resetMatches();
    this.selected.set(m);
    if (m)
      afterNextRender(() => this.cardTitle()?.nativeElement.focus(), { injector: this.injector });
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
  protected prepareWork(m: Member) {
    this.choose(m);
    this.preparingWork = true;
    this.workService = this.detail()?.service ?? '';

    this.note = '';
    if (this.workService) void this.findWork();
  }
  protected resetMatches() {
    this.workMatches.set(null);
    this.workId = '';
    this.jobValue = '';
    this.resetBooking();
  }
  protected resetBooking() {
    this.bookNow = false;
    this.bookingStart = '';
    this.bookingEnd = '';
    this.workConfirmed.reset();
  }
  protected match() {
    return this.workMatches()?.find((m) => m.id === this.workId);
  }
  protected canBook() {
    const match = this.match();
    return (
      !this.workMatches()?.length ||
      (!!match &&
        !match.calendar &&
        (!match.revision || match.revision === '0') &&
        match.execution !== 'running')
    );
  }
  private readonly dateTime = new Intl.DateTimeFormat('en-CA', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  protected describe(match: WorkMatch) {
    const label = match.calendar
      ? 'Booked ' + this.dateTime.format(new Date(match.calendar.start))
      : match.status === 'open'
        ? 'Open quote'
        : 'Accepted';
    return [label, match.address, 'Created ' + this.dateTime.format(new Date(match.createdAt))]
      .filter(Boolean)
      .join(' · ');
  }
  protected async findWork() {
    const m = this.selected(),
      r = this.detail();
    if (this.busy() || !m || !r || !this.workService.trim()) return;
    const gen = this.generation;
    this.resetMatches();
    this.busy.set(true);
    this.error.set('');
    try {
      const result = await firstValueFrom(
        this.api.get<{
          matches: WorkMatch[];
        }>(
          this.path() +
            '/' +
            r.id +
            '/clients/' +
            m.client_id +
            '/work?service=' +
            encodeURIComponent(this.workService),
        ),
      );
      if (gen !== this.generation) return;
      this.workMatches.set(result.matches);
      this.workId = result.matches.length === 1 ? result.matches[0].id : '';
    } catch {
      if (gen === this.generation) this.error.set('Matching work could not be loaded.');
    } finally {
      if (gen === this.generation) this.busy.set(false);
    }
  }
  protected saveWork() {
    const m = this.selected(),
      r = this.detail();
    if (
      !m ||
      !r ||
      !this.workConfirmed.value ||
      !this.workMatches() ||
      (this.workMatches()?.length && !this.match()) ||
      !this.note.trim()
    )
      return;
    let booking: { start: string; end: string } | null = null;
    if (this.bookNow && this.canBook()) {
      const start = new Date(this.bookingStart),
        end = new Date(this.bookingEnd);
      if (
        !Number.isFinite(start.getTime()) ||
        !Number.isFinite(end.getTime()) ||
        start >= end ||
        start.getTime() <= Date.now()
      ) {
        this.error.set('Choose a future start and a later end.');
        return;
      }
      booking = { start: start.toISOString(), end: end.toISOString() };
    }
    void this.write(
      '/' + r.id + '/clients/' + m.client_id + '/work',
      {
        revision: m.revision ?? 0,
        service: this.workService,
        opportunityId: this.workId || null,
        ...(this.workId ? { expectedBookingRevision: this.match()?.revision ?? '0' } : {}),
        jobValue: this.jobValue,
        booking,
        note: this.note,
        confirmed: true,
      },
      r.id,
    );
  }
  private async write(path: string, body: Record<string, unknown>, roundId?: string) {
    if (this.busy() || this.refreshRequired()) return;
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
      this.choose(null);
      this.busy.set(false);
      await this.load(roundId ?? pending.id);
    } catch (error: unknown) {
      if (gen !== this.generation) return;
      if (
        typeof error === 'object' &&
        error !== null &&
        'status' in error &&
        error.status === 409
      ) {
        this.choose(null);
        this.pending = null;
        this.refreshRequired.set(true);
        this.error.set(
          'Contact permissions, the booking or the round changed. Refresh before continuing.',
        );
      } else
        this.error.set('Could not confirm the save. Retry the same details or refresh to check.');
      this.focusAlert();
    } finally {
      if (gen === this.generation) this.busy.set(false);
    }
  }
  private focusAlert() {
    afterNextRender(() => this.alertMessage()?.nativeElement.focus(), { injector: this.injector });
  }
  protected start() {
    void this.write('/:new', { ...this.draft, service: this.draft.service.trim() || null });
  }
  protected save() {
    const m = this.selected(),
      round = this.detail();
    if (!m || !round || (this.outcome === 'do-not-contact' && !this.confirmed)) return;
    if (this.outcome === 'interested') {
      const note = this.note;
      this.prepareWork(m);
      this.note = note;
      return;
    }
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
