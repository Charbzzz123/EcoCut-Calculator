import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { EMPTY, catchError, firstValueFrom, from, switchMap } from 'rxjs';
import { ActionDialogService } from '@shared/ui/action-dialog.service.js';
import { WorkspaceBrandComponent } from './workspace-brand.component';
import { type HubCompany, HubApiService } from './hub-api.service';
import { HubAuthService } from './hub-auth.service';

interface ClientRef {
  id: string;
  name: string;
  address: string;
}
interface ClientChoice {
  id: string;
  name: string;
  contact: string;
}
interface HistoryItem {
  revision: number;
  kind: string;
  clientId: string;
  clientName: string;
  previous?: { referrerId?: string | null; householdId?: string | null };
  next?: { referrerId?: string | null; householdId?: string | null };
  note: string;
  actorId: string;
  recordedAt: string;
}
interface Relationships {
  client: ClientRef;
  revision: number;
  referrer: ClientRef | null;
  householdId: string | null;
  members: ClientRef[];
  referred: ClientRef[];
  history: HistoryItem[];
  nextBefore: number | null;
}
type Change =
  | 'set-referrer'
  | 'clear-referrer'
  | 'create-household'
  | 'join-household'
  | 'leave-household';
type SearchMode = 'set-referrer' | 'join-household';

@Component({
  selector: 'app-customer-relationships',
  standalone: true,
  imports: [WorkspaceBrandComponent, FormsModule, RouterLink],
  templateUrl: './customer-relationships.component.html',
  styleUrl: './customer-relationships.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CustomerRelationshipsComponent {
  private readonly api = inject(HubApiService);
  private readonly auth = inject(HubAuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly destroy = inject(DestroyRef);
  private readonly dialogs = inject(ActionDialogService);
  protected readonly company = signal('');
  protected readonly identity = signal<HubCompany | null>(null);
  protected readonly id = signal('');
  protected readonly data = signal<Relationships | null>(null);
  protected readonly error = signal('');
  protected readonly busy = signal(false);
  protected readonly mode = signal<SearchMode | null>(null);
  protected readonly matches = signal<ClientChoice[]>([]);
  protected readonly searched = signal(false);
  protected query = '';
  protected note = '';
  private pending: { fingerprint: string; requestId: string } | null = null;
  private generation = 0;

  constructor() {
    this.route.paramMap
      .pipe(
        switchMap((params) => {
          this.generation++;
          const company = params.get('companyId') || '';
          const id = params.get('clientId') || '';
          this.company.set(company);
          this.identity.set(null);
          this.id.set(id);
          this.data.set(null);
          this.error.set('');
          this.mode.set(null);
          this.matches.set([]);
          this.pending = null;
          this.busy.set(true);
          return from(this.auth.initialize()).pipe(
            switchMap(() => this.api.companies()),
            switchMap((list) => {
              const active = list.companies.find((c) => c.id === company && c.role === 'owner');
              if (!active) {
                this.error.set('You do not have access to this workspace.');
                this.busy.set(false);
                return EMPTY;
              }
              this.identity.set(active);
              return this.api.get<Relationships>(this.path(company, id));
            }),
            catchError(() => {
              this.error.set('Relationships could not be loaded.');
              this.busy.set(false);
              return EMPTY;
            }),
          );
        }),
        takeUntilDestroyed(this.destroy),
      )
      .subscribe((data) => {
        this.data.set(data);
        this.busy.set(false);
      });
  }
  private path(company = this.company(), id = this.id()) {
    return (
      '/relationships/postgres/companies/' +
      encodeURIComponent(company) +
      '/' +
      encodeURIComponent(id)
    );
  }
  protected async reload() {
    const gen = this.generation;
    this.busy.set(true);
    this.error.set('');
    try {
      const data = await firstValueFrom(this.api.get<Relationships>(this.path()));
      if (gen === this.generation) {
        this.data.set(data);
        this.cancelSearch();
        this.pending = null;
      }
    } catch {
      if (gen === this.generation) this.error.set('Relationships could not be loaded.');
    } finally {
      if (gen === this.generation) this.busy.set(false);
    }
  }
  protected startSearch(mode: SearchMode) {
    this.mode.set(mode);
    this.query = '';
    this.note = '';
    this.matches.set([]);
    this.searched.set(false);
    this.error.set('');
  }
  protected cancelSearch() {
    this.mode.set(null);
    this.matches.set([]);
    this.searched.set(false);
    this.query = '';
    this.note = '';
  }
  protected async search() {
    if (this.query.trim().length < 2 || this.busy()) return;
    const gen = this.generation;
    this.busy.set(true);
    this.error.set('');
    try {
      const page = await firstValueFrom(
        this.api.workspace(this.company(), 'clients', undefined, { q: this.query.trim() }),
      );
      if (gen === this.generation) {
        this.matches.set(
          page.records
            .filter((r) => r['clientId'] !== this.id())
            .map((r) => ({
              id: String(r['clientId']),
              name: String(r['fullName']),
              contact: [r['address'], r['email'], r['phone']].filter(Boolean).join(' · '),
            })),
        );
        this.searched.set(true);
      }
    } catch {
      if (gen === this.generation) this.error.set('Client search failed.');
    } finally {
      if (gen === this.generation) this.busy.set(false);
    }
  }
  protected async change(kind: Change, targetId?: string) {
    const data = this.data();
    if (!data || this.busy()) return;
    const gen = this.generation;
    const target = this.matches().find((match) => match.id === targetId);
    const targetLabel = target ? [target.name, target.contact].filter(Boolean).join(' · ') : '';
    const message = target
      ? kind === 'set-referrer'
        ? `Record ${targetLabel} as the referrer for ${data.client.name}?`
        : `Move ${data.client.name} into the household of ${targetLabel}? Their job histories stay separate.`
      : kind === 'create-household'
        ? 'This will create a household for this client.'
        : 'The change will be recorded in relationship history.';
    if (
      !(await this.dialogs.confirm({
        title: 'Change customer relationship?',
        message,
        confirmLabel: 'Save change',
      }))
    )
      return;
    if (gen !== this.generation) return;
    const command = {
      revision: data.revision,
      kind,
      ...(targetId ? { targetId } : {}),
      note: this.note.trim(),
    };
    const fingerprint = JSON.stringify([this.company(), this.id(), command]);
    if (!this.pending || this.pending.fingerprint !== fingerprint)
      this.pending = { fingerprint, requestId: crypto.randomUUID() };
    this.busy.set(true);
    this.error.set('');
    try {
      await firstValueFrom(
        this.api.post(this.path(), { ...command, requestId: this.pending.requestId }),
      );
      if (gen !== this.generation) return;
      this.pending = null;
      await this.reload();
    } catch {
      if (gen === this.generation)
        this.error.set('Change could not be confirmed. Retry or reload.');
    } finally {
      if (gen === this.generation) this.busy.set(false);
    }
  }
  protected async copyAddress(member: ClientRef) {
    const gen = this.generation;
    if (
      !member.address ||
      !(await this.dialogs.confirm({
        title: 'Copy address?',
        message:
          'Replace this client’s address with ' +
          member.address +
          '? Future edits remain independent.',
        confirmLabel: 'Copy address',
      }))
    )
      return;
    if (gen !== this.generation) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await firstValueFrom(
        this.api.patch(
          '/clients/postgres/companies/' +
            encodeURIComponent(this.company()) +
            '/' +
            encodeURIComponent(this.id()) +
            '/contact',
          { address: member.address },
        ),
      );
      if (gen === this.generation) await this.reload();
    } catch {
      if (gen === this.generation)
        this.error.set('Address could not be saved. Check for a matching client.');
    } finally {
      if (gen === this.generation) this.busy.set(false);
    }
  }
  protected async older() {
    const data = this.data();
    if (!data?.nextBefore || this.busy()) return;
    const gen = this.generation;
    this.busy.set(true);
    try {
      const page = await firstValueFrom(
        this.api.get<Relationships>(this.path() + '?before=' + data.nextBefore),
      );
      if (gen === this.generation)
        this.data.set({
          ...data,
          history: [...data.history, ...page.history],
          nextBefore: page.nextBefore,
        });
    } catch {
      if (gen === this.generation) this.error.set('History could not be loaded.');
    } finally {
      if (gen === this.generation) this.busy.set(false);
    }
  }
}
