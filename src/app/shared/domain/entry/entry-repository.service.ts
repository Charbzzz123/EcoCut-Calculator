import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type {
  ClientRelationshipStatus,
  EntryModalPayload,
  SalesStatus,
} from './entry-modal.models.js';
import { environment } from '../../../../environments/environment';
import { PostgresEntryRepository, type LocalBookingState } from './postgres-entry-repository.js';

export interface StoredEntry extends EntryModalPayload {
  id: string;
  createdAt: string;
  salesStatus?: SalesStatus;
  salesStatusChangedAt?: string;
  followUpNote?: string;
}

export interface ClientSummary {
  clientId: string;
  firstName: string;
  lastName: string;
  fullName: string;
  address: string;
  phone: string;
  email?: string;
  jobsCount: number;
  relationshipStatus?: ClientRelationshipStatus;
  openOpportunityCount?: number;
  toScheduleCount?: number;
  acceptedOpportunityCount?: number;
  lastJobDate: string | null;
  nextJobDate?: string | null;
  lastCalendarEventId?: string;
}

export interface ClientHistoryEntry {
  entryId: string;
  createdAt: string;
  clientNameSnapshot?: string | null;
  displayLabel?: string;
  variant: EntryModalPayload['variant'];
  salesStatus?: SalesStatus;
  salesStatusChangedAt?: string;
  followUpNote?: string;
  jobValue: string;
  jobType: string;
  location: string;
  contactPhone: string;
  contactEmail?: string;
  desiredBudget?: string;
  additionalDetails?: string;
  calendar?: EntryModalPayload['calendar'];
  execution?: {
    status: 'scheduled' | 'running' | 'completed';
    startedAt?: string | null;
    endedAt?: string | null;
    completionNote?: string | null;
    completedByRole?: 'owner' | 'manager' | null;
    totalHours: number;
    crew: {
      employeeId: string;
      fullName: string;
      hoursWorked: number;
    }[];
    updatedAt: string;
  };
  hedges: EntryModalPayload['hedges'];
  hedgePlan: string[];
  form: EntryModalPayload['form'];
}

export interface ClientDetail extends ClientSummary {
  history: ClientHistoryEntry[];
}

export interface UpdateClientPayload {
  firstName?: string;
  lastName?: string;
  address?: string;
  phone?: string;
  email?: string;
}

export type ClientMatchReason = 'email' | 'phone-address' | 'phone-name' | 'name-address';

export interface ClientMatchResult {
  client: ClientSummary;
  matchedBy: ClientMatchReason;
  descriptor: string;
}

@Injectable({ providedIn: 'root' })
export class EntryRepositoryService {
  private readonly http = inject(HttpClient);
  private readonly postgres = inject(PostgresEntryRepository);
  readonly localBookings =
    environment.postgresRehearsal === true;
  private readonly baseUrl = `${environment.apiBaseUrl}/entries`;

  async create(payload: EntryModalPayload, requestId?: string): Promise<StoredEntry> {
    if (this.localBookings) return this.postgres.create(payload, requestId);
    const options = requestId
      ? { headers: { 'Idempotency-Key': requestId }, timeout: 20_000 }
      : undefined;
    return firstValueFrom(this.http.post<StoredEntry>(this.baseUrl, payload, options));
  }

  async updateEntry(entryId: string, payload: EntryModalPayload): Promise<StoredEntry> {
    if (this.localBookings) throw new Error('Entry editing is unavailable in this rehearsal.');
    return firstValueFrom(this.http.patch<StoredEntry>(`${this.baseUrl}/${entryId}`, payload));
  }

  async updateSalesStatus(
    entryId: string,
    update: {
      salesStatus: SalesStatus;
      calendar?: EntryModalPayload['calendar'] | null;
      followUpNote?: string | null;
    },
  ): Promise<StoredEntry> {
    if (this.localBookings) {
      if (update.salesStatus !== 'accepted' || update.calendar || update.followUpNote) {
        throw new Error('This status change is unavailable in this rehearsal.');
      }
      return this.postgres.accept(entryId);
    }
    return firstValueFrom(
      this.http.patch<StoredEntry>(`${this.baseUrl}/${entryId}/sales-status`, update),
    );
  }

  async deleteEntry(entryId: string): Promise<void> {
    if (this.localBookings) throw new Error('Deletion is unavailable in this rehearsal.');
    return firstValueFrom(this.http.delete<void>(`${this.baseUrl}/${entryId}`));
  }

  async listClients(): Promise<ClientSummary[]> {
    if (this.localBookings) return this.postgres.listClients();
    return firstValueFrom(this.http.get<ClientSummary[]>(`${this.baseUrl}/clients`));
  }

  async getClientDetail(clientId: string): Promise<ClientDetail> {
    if (this.localBookings) return this.postgres.getClientDetail(clientId);
    return firstValueFrom(this.http.get<ClientDetail>(`${this.baseUrl}/clients/${clientId}`));
  }

  async findClientMatch(form: EntryModalPayload['form']): Promise<ClientMatchResult | null> {
    if (this.localBookings) return this.postgres.findClientMatch(form);
    return firstValueFrom(
      this.http.post<ClientMatchResult | null>(`${this.baseUrl}/clients/match`, { form }),
    );
  }

  async updateClient(clientId: string, payload: UpdateClientPayload): Promise<ClientSummary> {
    if (this.localBookings) throw new Error('Client editing is unavailable in this rehearsal.');
    return firstValueFrom(
      this.http.patch<ClientSummary>(`${this.baseUrl}/clients/${clientId}`, payload),
    );
  }

  async deleteClient(clientId: string): Promise<void> {
    if (this.localBookings) throw new Error('Deletion is unavailable in this rehearsal.');
    return firstValueFrom(this.http.delete<void>(`${this.baseUrl}/clients/${clientId}`));
  }

  async readLocalBooking(id: string): Promise<LocalBookingState> {
    if (!this.localBookings) throw new Error('Local booking is unavailable.');
    return this.postgres.readLocalBooking(id);
  }

  async saveLocalBooking(
    id: string,
    calendar: { start: string; end: string },
    expectedRevision: string,
  ): Promise<void> {
    if (!this.localBookings) throw new Error('Local booking is unavailable.');
    return this.postgres.saveLocalBooking(id, calendar, expectedRevision);
  }
}
