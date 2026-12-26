import { WorkspaceBrandComponent } from './workspace-brand.component';
import type { HubCompany } from './hub-api.service';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { HubApiService } from './hub-api.service';
import { HubAuthService } from './hub-auth.service';
import { ReminderSeriesComponent } from './reminder-series.component';

interface Preferences {
  permission: 'unknown' | 'granted' | 'denied';
  doNotContact: boolean;
  callsOnly: boolean;
  emailOptOut: boolean;
  smsOptOut: boolean;
}
interface Preference {
  phoneReview: boolean;
  clientName: string;
  revision: number;
  preferences: Preferences;
  reason?: string;
}
interface Reminder {
  clientName: string;
  id: string;
  clientId: string | null;
  kind: 'task' | 'callback';
  revision: number;
  title: string;
  dueOn: string;
  notes: string;
  status: 'pending' | 'complete' | 'review';
  assigneeId?: string | null;
  seriesId?: string | null;
}
interface Season {
  name: string;
  startOn: string;
}
interface Settings {
  revision: number;
  seasons: Season[];
}
interface Preview {
  total: number;
  eligible: number;
  records: { id: string; name: string; completed: string; reason: string }[];
  nextCursor: string | null;
}

@Component({
  selector: 'app-retention',
  standalone: true,
  imports: [WorkspaceBrandComponent, FormsModule, RouterLink, ReminderSeriesComponent],
  templateUrl: './retention.component.html',
  styleUrl: './retention.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RetentionComponent {
  private readonly api = inject(HubApiService);
  private readonly auth = inject(HubAuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly destroy = inject(DestroyRef);
  protected readonly identity = signal<HubCompany | null>(null);
  protected readonly company = signal('');
  protected readonly client = signal('');
  protected readonly history = signal<
    { revision: number; reason: string; recordedAt: string; actorId: string }[]
  >([]);
  protected readonly preference = signal<Preference | null>(null);
  protected readonly settings = signal<Settings>({ revision: 0, seasons: [] });
  protected readonly reminders = signal<Reminder[]>([]);
  protected readonly preview = signal<Preview | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly ready = signal(false);
  protected draft: Preferences = {
    permission: 'unknown',
    doNotContact: false,
    callsOnly: false,
    emailOptOut: false,
    smsOptOut: false,
  };
  protected reason = '';
  protected confirmed = false;
  protected seasons: Season[] = [];
  protected reminder = {
    title: '',
    dueOn: '',
    notes: '',
    clientId: '',
    kind: 'task' as 'task' | 'callback',
  };
  protected filter = { from: '', to: '', service: '' };
  protected editing: Reminder | null = null;
  private generation = 0;
  private pending: { fingerprint: string; id: string } | null = null;

  constructor() {
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroy)).subscribe((params) => {
      this.generation++;
      this.ready.set(false);
      this.identity.set(null);
      this.company.set(params.get('companyId') || '');
      this.client.set(params.get('clientId') || '');
      this.preference.set(null);
      this.history.set([]);
      this.settings.set({ revision: 0, seasons: [] });
      this.seasons = [];
      this.filter = { from: '', to: '', service: '' };
      this.confirmed = false;
      this.reason = '';
      this.preview.set(null);
      this.reminders.set([]);
      this.pending = null;
      this.newId = null;
      this.editing = null;
      this.reminder = {
        title: '',
        dueOn: '',
        notes: '',
        clientId: this.client(),
        kind: this.client() ? 'callback' : 'task',
      };
      void this.load();
    });
  }
  private path() {
    return '/retention/postgres/companies/' + encodeURIComponent(this.company());
  }
  private async load() {
    const gen = this.generation;
    this.busy.set(true);
    this.error.set('');
    try {
      await this.auth.initialize();
      const companies = await firstValueFrom(this.api.companies());
      if (gen !== this.generation) return;
      const active = companies.companies.find((c) => c.id === this.company() && c.role === 'owner');
      if (!active) throw new Error();
      this.identity.set(active);
      this.ready.set(true);
      const path = this.path();
      if (this.client()) {
        const pref = await firstValueFrom(
          this.api.get<Preference>(path + '/clients/' + this.client()),
        );
        if (gen !== this.generation) return;

        const history = await firstValueFrom(
          this.api.get<{ revision: number; reason: string; recordedAt: string; actorId: string }[]>(
            path + '/clients/' + this.client() + '/history',
          ),
        );
        if (gen !== this.generation) return;
        this.preference.set(pref);
        this.history.set(history);
        this.draft = { ...pref.preferences };
        this.reason = '';
        this.confirmed = false;
        this.reminder.clientId = this.client();
        this.reminder.kind = 'callback';
        const reminders = await firstValueFrom(this.api.get<Reminder[]>(path + '/reminders'));
        if (gen !== this.generation) return;
        this.reminders.set(
          reminders.filter((r) => r.clientId === this.client() && r.kind === 'callback'),
        );
      } else {
        const [settings, reminders] = await Promise.all([
          firstValueFrom(this.api.get<Settings>(path + '/seasons')),
          firstValueFrom(this.api.get<Reminder[]>(path + '/reminders')),
        ]);
        if (gen !== this.generation) return;
        this.settings.set(settings);
        this.seasons = settings.seasons.map((s) => ({ ...s }));
        this.reminders.set(reminders);
      }
    } catch {
      if (gen === this.generation) this.error.set('Retention workspace could not be loaded.');
    } finally {
      if (gen === this.generation) this.busy.set(false);
    }
  }
  private async save(path: string, body: Record<string, unknown>) {
    if (this.busy()) return;
    const gen = this.generation;
    const fingerprint = JSON.stringify([path, body]);
    if (this.pending?.fingerprint !== fingerprint)
      this.pending = { fingerprint, id: crypto.randomUUID() };
    this.busy.set(true);
    this.error.set('');
    try {
      await firstValueFrom(
        this.api.post(this.path() + path, { ...body, requestId: this.pending.id }),
      );
      if (gen !== this.generation) return;
      this.pending = null;
      this.newId = null;
      this.editing = null;
      this.reminder = {
        title: '',
        dueOn: '',
        notes: '',
        clientId: this.client(),
        kind: this.client() ? 'callback' : 'task',
      };
      this.busy.set(false);
      await this.load();
    } catch {
      if (gen === this.generation)
        this.error.set('Could not save. Refresh if another operator changed this record.');
    } finally {
      if (gen === this.generation) this.busy.set(false);
    }
  }
  protected refresh() {
    this.editing = null;
    this.newId = null;
    this.reminder = {
      title: '',
      dueOn: '',
      notes: '',
      clientId: this.client(),
      kind: this.client() ? 'callback' : 'task',
    };
    this.pending = null;
    void this.load();
  }
  protected savePreference() {
    if (!this.confirmed || !this.reason.trim()) return;
    void this.save('/clients/' + this.client(), {
      revision: this.preference()?.revision ?? 0,
      preferences: this.draft,
      reason: this.reason,
    });
  }
  protected addSeason() {
    this.seasons.push({ name: '', startOn: '' });
  }
  protected saveSeasons() {
    void this.save('/seasons', { revision: this.settings().revision, seasons: this.seasons });
  }
  protected callbackHeld() {
    const pref = this.preference()?.preferences;
    return (
      this.client() &&
      (!pref ||
        this.preference()?.phoneReview ||
        pref.doNotContact ||
        pref.callsOnly ||
        pref.permission !== 'granted')
    );
  }
  protected saveReminder() {
    if (this.callbackHeld()) return;
    if (this.client() && this.reminders().length && !this.editing) return;
    const current = this.editing;
    const id = current?.id ?? this.reminderId();
    void this.save('/reminders/' + id, {
      revision: current?.revision ?? 0,
      clientId: this.reminder.clientId || null,
      kind: this.reminder.kind,
      title: this.reminder.title,
      dueOn: this.reminder.dueOn,
      notes: this.reminder.notes,
      status: 'pending',
    });
  }
  private newId: string | null = null;
  private reminderId() {
    return (this.newId ??= crypto.randomUUID());
  }
  protected edit(r: Reminder) {
    this.editing = r;
    this.reminder = {
      title: r.title,
      dueOn: r.dueOn,
      notes: r.notes,
      clientId: r.clientId ?? '',
      kind: r.kind,
    };
  }
  protected complete(r: Reminder) {
    void this.save('/reminders/' + r.id, {
      revision: r.revision,
      clientId: r.clientId,
      kind: r.kind,
      title: r.title,
      dueOn: r.dueOn,
      notes: r.notes,
      status: 'complete',
    });
  }
  protected async search(more = false) {
    const gen = this.generation;
    const q = new URLSearchParams({ from: this.filter.from, to: this.filter.to });
    if (this.filter.service) q.set('service', this.filter.service);
    if (more && this.preview()?.nextCursor) q.set('after', this.preview()!.nextCursor!);
    this.busy.set(true);
    this.error.set('');
    try {
      const page = await firstValueFrom(this.api.get<Preview>(this.path() + '/preview?' + q));
      if (gen === this.generation)
        this.preview.set({
          ...page,
          records: more ? [...(this.preview()?.records ?? []), ...page.records] : page.records,
        });
    } catch {
      if (gen === this.generation) this.error.set('Preview could not be loaded.');
    } finally {
      if (gen === this.generation) this.busy.set(false);
    }
  }
}
