import { DOCUMENT } from '@angular/common';
import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../../environments/environment';
import type { EntryModalPayload } from './entry-modal.models.js';
import type {
  ClientDetail,
  ClientMatchResult,
  ClientSummary,
  StoredEntry,
} from './entry-repository.service.js';

export interface LocalBookingState {
  calendar: { start: string; end: string } | null;
  revision: string;
}

interface Page<T> {
  records: T[];
  nextCursor: string | null;
}

@Injectable({ providedIn: 'root' })
export class PostgresEntryRepository {
  private readonly http = inject(HttpClient);
  private readonly document = inject(DOCUMENT);

  private get companyId(): string {
    const id = this.document
      .querySelector('meta[name="ecogrand-company"]')
      ?.getAttribute('content');
    if (!id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      throw new Error('A valid PostgreSQL company is required.');
    }
    return id;
  }

  private get entries(): string {
    return `${environment.apiBaseUrl}/entries/postgres/companies/${this.companyId}`;
  }

  private get clients(): string {
    return `${environment.apiBaseUrl}/clients/postgres/companies/${this.companyId}`;
  }

  async create(payload: EntryModalPayload, requestId?: string): Promise<StoredEntry> {
    if (payload.variant !== 'warm-lead' || payload.calendar) {
      throw new Error('Only unscheduled warm leads can be created in this rehearsal.');
    }
    requestId ??= crypto.randomUUID();
    const { variant, form, hedges, followUpNote } = payload;
    return firstValueFrom(
      this.http.post<StoredEntry>(
        this.entries,
        {
          variant,
          form: {
            ...form,
            jobValue: String(form.jobValue ?? ''),
            desiredBudget: form.desiredBudget == null ? undefined : String(form.desiredBudget),
          },
          hedges,
          followUpNote,
        },
        { headers: { 'Idempotency-Key': requestId }, timeout: 20_000 },
      ),
    );
  }

  async listClients(): Promise<ClientSummary[]> {
    return this.pages<ClientSummary>(this.clients);
  }

  async getClientDetail(id: string): Promise<ClientDetail> {
    const url = `${this.clients}/${encodeURIComponent(id)}`;
    const first = await firstValueFrom(
      this.http.get<ClientDetail & { nextCursor: string | null }>(url),
    );
    const history = [...first.history];
    let cursor = first.nextCursor;
    const seen = new Set<string>();
    while (cursor) {
      if (seen.has(cursor)) throw new Error('Repeated history cursor.');
      seen.add(cursor);
      const page = await firstValueFrom(
        this.http.get<{ history: ClientDetail['history']; nextCursor: string | null }>(url, {
          params: { after: cursor },
        }),
      );
      history.push(...page.history);
      cursor = page.nextCursor;
    }
    return { ...first, history };
  }

  async findClientMatch(form: EntryModalPayload['form']): Promise<ClientMatchResult | null> {
    const { firstName, lastName, address, phone, email } = form;
    const result = await firstValueFrom(
      this.http.post<{ match: ClientMatchResult | null }>(`${this.clients}/match`, {
        firstName,
        lastName,
        address,
        phone,
        email,
      }),
    );
    return result.match;
  }

  async accept(id: string): Promise<StoredEntry> {
    return firstValueFrom(
      this.http.post<StoredEntry>(`${this.entries}/${encodeURIComponent(id)}/accept`, {}),
    );
  }

  async readLocalBooking(id: string): Promise<LocalBookingState> {
    return firstValueFrom(
      this.http.get<LocalBookingState>(`${this.entries}/${encodeURIComponent(id)}/calendar`),
    );
  }

  async saveLocalBooking(
    id: string,
    calendar: { start: string; end: string },
    expectedRevision: string,
  ): Promise<void> {
    const url = `${this.entries}/${encodeURIComponent(id)}/calendar`;
    const current = await this.readLocalBooking(id);
    if (current.revision !== expectedRevision) {
      throw new HttpErrorResponse({
        status: 409,
        statusText: 'Conflict',
        error: { message: 'The booking changed. Refresh and retry.' },
      });
    }
    const body = { start: calendar.start, end: calendar.end, expectedRevision };
    if (current.calendar) {
      await firstValueFrom(this.http.patch(url, body));
    } else {
      await firstValueFrom(this.http.put(url, body));
    }
  }

  private async pages<T>(url: string): Promise<T[]> {
    const records: T[] = [];
    let cursor: string | null = null;
    const seen = new Set<string>();
    do {
      const params = cursor ? new HttpParams().set('after', cursor) : new HttpParams();
      const page: Page<T> = await firstValueFrom(this.http.get<Page<T>>(url, { params }));
      records.push(...page.records);
      cursor = page.nextCursor;
      if (cursor && seen.has(cursor)) throw new Error('Repeated page cursor.');
      if (cursor) seen.add(cursor);
    } while (cursor);
    return records;
  }
}
