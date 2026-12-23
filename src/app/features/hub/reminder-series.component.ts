import {
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
  output,
  effect,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { HubApiService } from './hub-api.service';

type Frequency = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly';
interface Template {
  title: string;
  notes: string;
  frequency: Frequency;
  interval: number;
  assigneeId: string | null;
  active: boolean;
}
interface Series {
  id: string;
  revision: number;
  template: Template;
}
interface Preview {
  ids: string[];
  clients: { id: string; name: string }[];
  token: string;
  total: number;
  excluded: number;
  owners: string[];
}
@Component({
  selector: 'app-reminder-series',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './reminder-series.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ReminderSeriesComponent {
  readonly company = input.required<string>();
  readonly changed = output<void>();
  private readonly api = inject(HubApiService);
  protected readonly series = signal<Series[]>([]);
  protected readonly owners = signal<string[]>([]);
  protected readonly preview = signal<Preview | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected mode: 'personal' | 'bulk' = 'personal';
  protected filter = { from: '', to: '', service: '' };
  protected dueOn = '';
  protected draft: Template = {
    title: '',
    notes: '',
    frequency: 'weekly',
    interval: 1,
    assigneeId: null,
    active: true,
  };
  protected editing: Series | null = null;
  private pending: { fingerprint: string; id: string } | null = null;
  private generation = 0;
  constructor() {
    effect(() => {
      const company = this.company();
      this.generation++;
      this.preview.set(null);
      this.editing = null;
      this.pending = null;
      if (company) void this.load();
    });
  }
  private path() {
    return (
      '/retention/postgres/companies/' + encodeURIComponent(this.company()) + '/reminder-series'
    );
  }
  private async load() {
    const gen = this.generation;
    try {
      const result = await firstValueFrom(
        this.api.get<{ series: Series[]; owners: string[] }>(this.path()),
      );
      if (gen === this.generation) {
        this.series.set(result.series);
        this.owners.set(result.owners);
      }
    } catch {
      if (gen === this.generation) this.error.set('Reminder series could not be loaded.');
    }
  }
  protected invalidate() {
    this.preview.set(null);
  }
  protected changeMode() {
    this.invalidate();
    if (this.mode === 'personal' && this.draft.frequency === 'none') this.draft.frequency = 'weekly';
  }
  private currentFilter() {
    return { ...this.filter, service: this.filter.service.trim() || null };
  }
  protected async find() {
    if (this.busy()) return;
    const gen = this.generation;
    this.busy.set(true);
    this.error.set('');
    this.preview.set(null);
    try {
      const p = await firstValueFrom(
        this.api.post<Preview>(this.path() + '/preview', { filter: this.currentFilter() }),
      );
      if (gen === this.generation) {
        this.preview.set(p);
        this.owners.set(p.owners);
      }
    } catch {
      if (gen === this.generation)
        this.error.set('Preview failed. Check the dates or narrow the selection.');
    } finally {
      if (gen === this.generation) this.busy.set(false);
    }
  }
  protected edit(s: Series) {
    this.editing = s;
    this.draft = { ...s.template };
  }
  protected cancel() {
    this.editing = null;
    this.reset();
  }
  private reset() {
    this.draft = {
      title: '',
      notes: '',
      frequency: 'weekly',
      interval: 1,
      assigneeId: null,
      active: true,
    };
    this.dueOn = '';
    this.preview.set(null);
    this.pending = null;
  }
  protected async save() {
    if (this.busy() || (this.mode === 'bulk' && !this.editing && !this.preview()?.ids.length))
      return;
    const gen = this.generation;
    const path = this.path() + (this.editing ? '/' + this.editing.id : '');
    const body = this.editing
      ? { revision: this.editing.revision, template: { ...this.draft } }
      : {
          filter: this.mode === 'bulk' ? this.currentFilter() : null,
          token: this.mode === 'bulk' ? this.preview()!.token : null,
          dueOn: this.dueOn,
          template: { ...this.draft },
        };
    const fingerprint = JSON.stringify([path, body]);
    if (this.pending?.fingerprint !== fingerprint)
      this.pending = { fingerprint, id: crypto.randomUUID() };
    this.busy.set(true);
    this.error.set('');
    try {
      await firstValueFrom(this.api.post(path, { ...body, requestId: this.pending.id }));
      if (gen !== this.generation) return;
      this.editing = null;
      this.reset();
      await this.load();
      this.changed.emit();
    } catch {
      if (gen === this.generation)
        this.error.set('Could not save. Refresh the preview or series before retrying.');
    } finally {
      if (gen === this.generation) this.busy.set(false);
    }
  }
}
