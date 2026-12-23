import { isDeepStrictEqual } from 'node:util';
import {
  Injectable,
  Inject,
  BadRequestException,
  ConflictException,
  Logger,
  NotFoundException,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { CommunicationsChatsService } from '../communications/chats/communications-chats.service';
import {
  resolveClientName,
  resolveJobTimestamp,
  resolveRelationshipStatus,
  toClientHistoryEntry,
} from './client-history';
import { SALES_STATUSES } from './dto/create-entry.dto';
import type {
  CreateEntryDto,
  EntryFormDto,
  SalesStatus,
} from './dto/create-entry.dto';
import type { UpdateClientDto } from './dto/update-client.dto';
import { buildNewEntry, legacyClientKey } from './entry-creation';
import { EntriesRepository } from './entries.repository';
import { buildJobDisplayLabel } from './job-display-label';
import { safeErrorCode } from '../logging/safe-error-code';
import type {
  ClientDetail,
  EntryExecutionCompletionPayload,
  EntryExecutionRunningPayload,
  ClientMatchReason,
  ClientMatchResult,
  ClientSummary,
  StoredEntry,
  UpdateSalesStatusDto,
} from './entries.types';

@Injectable()
export class EntriesService implements OnModuleInit {
  private readonly logger = new Logger(EntriesService.name);
  private entries: StoredEntry[] = [];
  private readonly pendingCreationWrites = new Map<string, Promise<void>>();
  private clients = new Map<string, ClientSummary>();

  constructor(
    @Inject(EntriesRepository)
    private readonly repository: Pick<
      EntriesRepository,
      'loadEntries' | 'saveEntries'
    >,
    @Optional()
    private readonly chats?: CommunicationsChatsService,
  ) {}

  async onModuleInit(): Promise<void> {
    const stored = await this.repository.loadEntries();
    this.entries = stored.map((entry) => this.withSalesLifecycle(entry));
    if (
      stored.some(
        (entry, index) =>
          entry.salesStatus !== this.entries[index].salesStatus ||
          entry.salesStatusChangedAt !==
            this.entries[index].salesStatusChangedAt ||
          entry.acceptedAt !== this.entries[index].acceptedAt ||
          entry.clientNameSnapshot !== this.entries[index].clientNameSnapshot ||
          entry.displayLabel !== this.entries[index].displayLabel ||
          (entry as StoredEntry & { everAccepted?: boolean }).everAccepted !==
            undefined,
      )
    ) {
      await this.repository.saveEntries(this.entries);
    }
    this.rebuildClientSummaries();
  }

  async createEntry(
    payload: CreateEntryDto,
    requestId?: string,
  ): Promise<StoredEntry> {
    if (
      requestId !== undefined &&
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
        requestId,
      )
    ) {
      throw new BadRequestException('Invalid idempotency key.');
    }
    const existing =
      requestId && this.entries.find((entry) => entry.id === requestId);
    if (existing) {
      const { form, hedges, calendar, variant, execution, followUpNote } =
        existing;
      const comparable = {
        form,
        hedges,
        calendar,
        variant,
        execution,
        followUpNote,
      };
      const requested = {
        form: payload.form,
        hedges: payload.hedges,
        calendar: payload.calendar,
        variant: payload.variant,
        execution: payload.execution,
        followUpNote: payload.followUpNote,
      };
      if (!isDeepStrictEqual(comparable, requested)) {
        throw new ConflictException(
          'The idempotency key is already associated with a different entry.',
        );
      }
      await this.pendingCreationWrites.get(existing.id);
      return existing;
    }
    const created = buildNewEntry(payload, requestId);
    this.entries.push(created);
    try {
      const write = this.repository.saveEntries(this.entries);
      if (requestId) this.pendingCreationWrites.set(requestId, write);
      await write;
    } catch (error) {
      this.entries = this.entries.filter((entry) => entry !== created);
      throw error;
    } finally {
      if (requestId) this.pendingCreationWrites.delete(requestId);
    }
    this.upsertClientSummary(created);
    await this.syncClientContactFromEntry(created, 'entries-create');
    return created;
  }

  listEntries(salesStatus?: string): StoredEntry[] {
    if (salesStatus === undefined) {
      return [...this.entries];
    }
    if (!SALES_STATUSES.includes(salesStatus as SalesStatus)) {
      throw new BadRequestException(`Invalid salesStatus: ${salesStatus}`);
    }
    return this.entries.filter((entry) => entry.salesStatus === salesStatus);
  }

  listClients(): ClientSummary[] {
    return Array.from(this.clients.values()).sort((a, b) => {
      const aPast = a.lastJobDate ?? '';
      const bPast = b.lastJobDate ?? '';
      if (aPast && bPast) {
        return bPast.localeCompare(aPast);
      }
      if (aPast) {
        return -1;
      }
      if (bPast) {
        return 1;
      }
      const aUpcoming = a.nextJobDate ?? '';
      const bUpcoming = b.nextJobDate ?? '';
      if (aUpcoming && bUpcoming) {
        return aUpcoming.localeCompare(bUpcoming);
      }
      if (aUpcoming) {
        return -1;
      }
      if (bUpcoming) {
        return 1;
      }
      return 0;
    });
  }

  findClientMatch(form: EntryFormDto): ClientMatchResult | null {
    const email = this.normalizeEmail(form.email);
    if (email) {
      const byEmail = this.findClient((client) => {
        const clientEmail = this.normalizeEmail(client.email);
        return Boolean(clientEmail && clientEmail === email);
      });
      if (byEmail) {
        return this.buildMatchResult(byEmail, 'email', byEmail.email ?? email);
      }
    }

    const phone = this.normalizePhone(form.phone);
    const address = this.normalizeAddress(form.address);
    const nameKey = this.normalizeName(form.firstName, form.lastName);

    if (phone && address) {
      const byPhoneAddress = this.findClient((client) => {
        return (
          this.normalizePhone(client.phone) === phone &&
          this.normalizeAddress(client.address) === address
        );
      });
      if (byPhoneAddress) {
        return this.buildMatchResult(
          byPhoneAddress,
          'phone-address',
          this.describePhoneAddress(byPhoneAddress),
        );
      }
    }

    if (phone && nameKey) {
      const byPhoneName = this.findClient((client) => {
        return (
          this.normalizePhone(client.phone) === phone &&
          this.normalizeName(client.firstName, client.lastName) === nameKey
        );
      });
      if (byPhoneName) {
        return this.buildMatchResult(
          byPhoneName,
          'phone-name',
          this.describePhoneName(byPhoneName),
        );
      }
    }

    if (nameKey && address) {
      const byNameAddress = this.findClient((client) => {
        return (
          this.normalizeName(client.firstName, client.lastName) === nameKey &&
          this.normalizeAddress(client.address) === address
        );
      });
      if (byNameAddress) {
        return this.buildMatchResult(
          byNameAddress,
          'name-address',
          this.describeNameAddress(byNameAddress),
        );
      }
    }

    return null;
  }

  getClientDetails(clientId: string): ClientDetail {
    const summary = this.clients.get(clientId);
    if (!summary) {
      throw new NotFoundException(`Client ${clientId} not found`);
    }

    const history = this.entries
      .filter((entry) => legacyClientKey(entry.form) === clientId)
      .map((entry) =>
        toClientHistoryEntry(entry, this.resolveSalesStatus(entry)),
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    return { ...summary, history };
  }

  async updateEntry(
    entryId: string,
    payload: CreateEntryDto,
  ): Promise<StoredEntry> {
    const index = this.entries.findIndex((entry) => entry.id === entryId);
    if (index === -1) {
      throw new NotFoundException(`Entry ${entryId} not found`);
    }
    const preserved = this.entries[index];
    if (preserved.execution?.status === 'running') {
      throw new ConflictException(
        `In-progress job ${entryId} cannot be edited until its run ends`,
      );
    }
    const updated: StoredEntry = {
      ...payload,
      id: preserved.id,
      createdAt: preserved.createdAt,
      execution: payload.execution ?? preserved.execution,
      clientNameSnapshot:
        preserved.clientNameSnapshot ?? resolveClientName(payload.form),
      displayLabel: buildJobDisplayLabel(
        preserved.clientNameSnapshot ?? resolveClientName(payload.form),
        payload.form.jobType,
      ),
      salesStatus: this.resolveSalesStatus(preserved),
      salesStatusChangedAt: preserved.salesStatusChangedAt,
      acceptedAt:
        this.resolveSalesStatus(preserved) === 'accepted'
          ? (preserved.acceptedAt ?? null)
          : null,
      followUpNote: payload.followUpNote ?? preserved.followUpNote,
    };
    this.entries[index] = updated;
    await this.repository.saveEntries(this.entries);
    this.rebuildClientSummaries();
    await this.syncClientContactFromEntry(updated, 'entries-update');
    return updated;
  }

  async updateSalesStatus(
    entryId: string,
    update: UpdateSalesStatusDto,
  ): Promise<StoredEntry> {
    const index = this.entries.findIndex((entry) => entry.id === entryId);
    if (index === -1) {
      throw new NotFoundException(`Entry ${entryId} not found`);
    }
    const targetStatus = update?.salesStatus;
    if (!SALES_STATUSES.includes(targetStatus)) {
      throw new BadRequestException(`Invalid salesStatus: ${targetStatus}`);
    }
    const current = this.entries[index];
    if (
      current.execution?.status === 'running' &&
      (targetStatus !== this.resolveSalesStatus(current) ||
        update.calendar !== undefined)
    ) {
      throw new ConflictException(
        'In-progress jobs cannot change status or schedule until the run ends.',
      );
    }
    if (
      current.execution?.status === 'completed' &&
      this.resolveSalesStatus(current) !== targetStatus
    ) {
      throw new BadRequestException(
        'Completed jobs cannot change status. Create a new job instead.',
      );
    }
    if (
      this.resolveSalesStatus(current) === targetStatus &&
      update.calendar === undefined &&
      update.followUpNote === undefined
    ) {
      return current;
    }
    if (
      targetStatus === 'open' &&
      this.resolveSalesStatus(current) !== 'open'
    ) {
      if (current.execution?.status === 'completed') {
        throw new BadRequestException(
          'Completed jobs cannot be reopened. Create a new job instead.',
        );
      }
      const scheduledStart = current.calendar?.start
        ? new Date(current.calendar.start).getTime()
        : null;
      if (scheduledStart !== null && scheduledStart <= Date.now()) {
        throw new BadRequestException(
          'Past scheduled jobs cannot be reopened. Create a new job instead.',
        );
      }
    }
    const changedAt = new Date().toISOString();
    const nextCalendar =
      targetStatus === 'accepted'
        ? update.calendar === undefined
          ? current.calendar
          : (update.calendar ?? undefined)
        : undefined;
    const updated: StoredEntry = {
      ...current,
      salesStatus: targetStatus,
      salesStatusChangedAt:
        this.resolveSalesStatus(current) === targetStatus
          ? current.salesStatusChangedAt
          : changedAt,
      acceptedAt:
        targetStatus === 'accepted' ? (current.acceptedAt ?? changedAt) : null,
      calendar: nextCalendar,
      followUpNote:
        targetStatus === 'accepted'
          ? (update.followUpNote?.trim() ?? current.followUpNote)
          : undefined,
    };
    this.entries[index] = updated;
    await this.repository.saveEntries(this.entries);
    this.rebuildClientSummaries();
    return updated;
  }

  async applyExecutionRunning(
    entryId: string,
    payload: EntryExecutionRunningPayload,
  ): Promise<StoredEntry> {
    const index = this.entries.findIndex((entry) => entry.id === entryId);
    if (index === -1) {
      throw new NotFoundException(`Entry ${entryId} not found`);
    }

    const current = this.entries[index];
    if (current.execution?.status === 'completed') {
      throw new ConflictException(
        `Completed entry ${entryId} cannot be restarted`,
      );
    }

    const nowIso = new Date().toISOString();
    const crew = payload.crew.map((member) => ({ ...member }));
    const updated: StoredEntry = {
      ...current,
      execution: {
        status: 'running',
        startedAt: payload.startedAt,
        endedAt: null,
        completionNote: null,
        completedByRole: null,
        totalHours: crew.reduce((sum, member) => sum + member.hoursWorked, 0),
        crew,
        updatedAt: nowIso,
      },
    };
    const updatedEntries = [...this.entries];
    updatedEntries[index] = updated;
    await this.repository.saveEntries(updatedEntries);
    this.entries = updatedEntries;
    this.rebuildClientSummaries();
    return updated;
  }

  async applyExecutionCompletion(
    entryId: string,
    payload: EntryExecutionCompletionPayload,
  ): Promise<StoredEntry> {
    const index = this.entries.findIndex((entry) => entry.id === entryId);
    if (index === -1) {
      throw new NotFoundException(`Entry ${entryId} not found`);
    }

    const current = this.entries[index];
    const nextExecution = {
      status: 'completed' as const,
      startedAt: payload.startedAt,
      endedAt: payload.endedAt,
      completionNote: payload.completionNote,
      completedByRole: payload.completedByRole,
      totalHours: payload.crew.reduce(
        (sum, member) => sum + member.hoursWorked,
        0,
      ),
      crew: payload.crew.map((member) => ({
        employeeId: member.employeeId,
        fullName: member.fullName,
        hoursWorked: member.hoursWorked,
      })),
      updatedAt: payload.endedAt,
    };

    const updated: StoredEntry = {
      ...current,
      execution: nextExecution,
    };
    const updatedEntries = [...this.entries];
    updatedEntries[index] = updated;
    await this.repository.saveEntries(updatedEntries);
    this.entries = updatedEntries;
    this.rebuildClientSummaries();
    return updated;
  }

  async deleteEntry(entryId: string): Promise<void> {
    const current = this.entries.find((entry) => entry.id === entryId);
    if (!current) {
      throw new NotFoundException(`Entry ${entryId} not found`);
    }
    if (current.execution?.status === 'running') {
      throw new ConflictException(
        `In-progress job ${entryId} cannot be deleted until its run ends`,
      );
    }
    const updatedEntries = this.entries.filter((entry) => entry.id !== entryId);
    await this.repository.saveEntries(updatedEntries);
    this.entries = updatedEntries;
    this.rebuildClientSummaries();
  }

  async updateClient(
    clientId: string,
    updates: UpdateClientDto,
  ): Promise<ClientSummary> {
    const trimmedUpdates = this.normalizeClientUpdates(updates);
    if (!Object.keys(trimmedUpdates).length) {
      return this.getClientDetails(clientId);
    }
    let matchedEntry: StoredEntry | null = null;
    this.entries = this.entries.map((entry) => {
      if (legacyClientKey(entry.form) !== clientId) {
        return entry;
      }
      matchedEntry = entry;
      return {
        ...entry,
        form: {
          ...entry.form,
          ...trimmedUpdates,
        },
      };
    });
    if (!matchedEntry) {
      throw new NotFoundException(`Client ${clientId} not found`);
    }
    const resolvedEntry: StoredEntry = matchedEntry;
    await this.repository.saveEntries(this.entries);
    this.rebuildClientSummaries();
    const newKey = legacyClientKey({
      ...resolvedEntry.form,
      ...trimmedUpdates,
    });
    const summary = this.clients.get(newKey);
    if (!summary) {
      throw new NotFoundException(`Client ${newKey} not found after update`);
    }
    await this.syncClientContactFromSummary(summary, 'client-update');
    return summary;
  }

  async deleteClient(clientId: string): Promise<void> {
    if (
      this.entries.some(
        (entry) =>
          legacyClientKey(entry.form) === clientId &&
          entry.execution?.status === 'running',
      )
    ) {
      throw new ConflictException(
        'A client with an in-progress job cannot be deleted until its run ends.',
      );
    }
    const updatedEntries = this.entries.filter(
      (entry) => legacyClientKey(entry.form) !== clientId,
    );
    if (this.entries.length === updatedEntries.length) {
      throw new NotFoundException(`Client ${clientId} not found`);
    }
    await this.repository.saveEntries(updatedEntries);
    this.entries = updatedEntries;
    this.rebuildClientSummaries();
  }

  private rebuildClientSummaries(): void {
    this.clients = new Map<string, ClientSummary>();
    for (const entry of this.entries) {
      this.upsertClientSummary(entry);
    }
  }

  private findClient(
    predicate: (client: ClientSummary) => boolean,
  ): ClientSummary | undefined {
    for (const client of this.clients.values()) {
      if (predicate(client)) {
        return client;
      }
    }
    return undefined;
  }

  private upsertClientSummary(entry: StoredEntry): void {
    const key = legacyClientKey(entry.form);
    const existing = this.clients.get(key);
    const fullName = `${entry.form.firstName} ${entry.form.lastName}`.trim();
    const jobTimestamp = resolveJobTimestamp(entry);
    const now = new Date().toISOString();
    const isPast = jobTimestamp <= now;
    const salesStatus = this.resolveSalesStatus(entry);
    const isAccepted = salesStatus === 'accepted';
    if (existing) {
      const updated: ClientSummary = {
        ...existing,
        firstName: entry.form.firstName,
        lastName: entry.form.lastName,
        fullName,
        address: entry.form.address,
        phone: entry.form.phone,
        email: entry.form.email,
        jobsCount: existing.jobsCount + 1,
        openOpportunityCount:
          (existing.openOpportunityCount ?? 0) +
          (salesStatus === 'open' ? 1 : 0),
        toScheduleCount:
          (existing.toScheduleCount ?? 0) +
          (isAccepted &&
          !entry.calendar &&
          entry.execution?.status !== 'completed'
            ? 1
            : 0),
        acceptedOpportunityCount:
          (existing.acceptedOpportunityCount ?? 0) + (isAccepted ? 1 : 0),
        lastJobDate: existing.lastJobDate,
        nextJobDate: existing.nextJobDate ?? null,
        lastCalendarEventId:
          entry.calendar?.eventId ?? existing.lastCalendarEventId,
      };
      if (isPast) {
        updated.lastJobDate = this.pickLater(updated.lastJobDate, jobTimestamp);
      } else {
        updated.nextJobDate = this.pickSooner(
          updated.nextJobDate,
          jobTimestamp,
        );
      }
      updated.relationshipStatus = resolveRelationshipStatus(
        updated.acceptedOpportunityCount ?? 0,
        updated.openOpportunityCount ?? 0,
      );
      this.clients.set(key, updated);
      return;
    }
    const summary: ClientSummary = {
      clientId: key,
      firstName: entry.form.firstName,
      lastName: entry.form.lastName,
      fullName,
      address: entry.form.address,
      phone: entry.form.phone,
      email: entry.form.email,
      jobsCount: 1,
      relationshipStatus: resolveRelationshipStatus(
        isAccepted ? 1 : 0,
        salesStatus === 'open' ? 1 : 0,
      ),
      openOpportunityCount: salesStatus === 'open' ? 1 : 0,
      toScheduleCount:
        isAccepted && !entry.calendar && entry.execution?.status !== 'completed'
          ? 1
          : 0,
      acceptedOpportunityCount: isAccepted ? 1 : 0,
      lastJobDate: isPast ? jobTimestamp : null,
      nextJobDate: isPast ? null : jobTimestamp,
      lastCalendarEventId: entry.calendar?.eventId,
    };
    this.clients.set(key, summary);
  }

  private resolveSalesStatus(entry: StoredEntry): SalesStatus {
    return entry.salesStatus && SALES_STATUSES.includes(entry.salesStatus)
      ? entry.salesStatus
      : entry.variant === 'customer'
        ? 'accepted'
        : 'open';
  }

  private withSalesLifecycle(entry: StoredEntry): StoredEntry {
    const salesStatus = this.resolveSalesStatus(entry);
    const currentEntry = { ...entry } as StoredEntry & {
      everAccepted?: boolean;
    };
    delete currentEntry.everAccepted;
    const clientNameSnapshot =
      entry.clientNameSnapshot?.trim() || resolveClientName(entry.form);
    return {
      ...currentEntry,
      clientNameSnapshot,
      displayLabel: buildJobDisplayLabel(
        clientNameSnapshot,
        entry.form.jobType,
      ),
      salesStatus,
      salesStatusChangedAt: entry.salesStatusChangedAt ?? entry.createdAt,
      acceptedAt:
        salesStatus === 'accepted' ? (entry.acceptedAt ?? null) : null,
    };
  }

  private pickLater(current: string | null, candidate: string): string {
    if (!current) {
      return candidate;
    }
    return current > candidate ? current : candidate;
  }

  private pickSooner(
    current: string | null | undefined,
    candidate: string,
  ): string {
    if (!current) {
      return candidate;
    }
    return current < candidate ? current : candidate;
  }

  private normalizeClientUpdates(updates: UpdateClientDto): UpdateClientDto {
    const normalized: UpdateClientDto = {};
    if (typeof updates.firstName === 'string') {
      normalized.firstName = updates.firstName.trim();
    }
    if (typeof updates.lastName === 'string') {
      normalized.lastName = updates.lastName.trim();
    }
    if (typeof updates.address === 'string') {
      normalized.address = updates.address.trim();
    }
    if (typeof updates.phone === 'string') {
      normalized.phone = updates.phone.trim();
    }
    if (typeof updates.email === 'string') {
      normalized.email = updates.email.trim();
    }
    return Object.fromEntries(
      Object.entries(normalized).filter(
        ([, value]) => value !== undefined && value !== '',
      ),
    );
  }

  private async syncClientContactFromEntry(
    entry: StoredEntry,
    source: string,
  ): Promise<void> {
    if (!this.chats) {
      return;
    }
    try {
      await this.chats.syncClientContact({
        clientId: legacyClientKey(entry.form),
        firstName: entry.form.firstName,
        lastName: entry.form.lastName,
        fullName: `${entry.form.firstName} ${entry.form.lastName}`.trim(),
        phone: entry.form.phone,
        email: entry.form.email,
        source,
      });
    } catch (error) {
      this.logger.warn(`Client/chat sync skipped (${safeErrorCode(error)}).`);
    }
  }

  private async syncClientContactFromSummary(
    client: ClientSummary,
    source: string,
  ): Promise<void> {
    if (!this.chats) {
      return;
    }
    try {
      await this.chats.syncClientContact({
        clientId: client.clientId,
        firstName: client.firstName,
        lastName: client.lastName,
        fullName: client.fullName,
        phone: client.phone,
        email: client.email,
        source,
      });
    } catch (error) {
      this.logger.warn(`Client/chat sync skipped (${safeErrorCode(error)}).`);
    }
  }

  private normalizeEmail(value?: string): string | null {
    const trimmed = value?.trim().toLowerCase();
    return trimmed && trimmed.length > 0 ? trimmed : null;
  }

  private normalizePhone(value?: string): string | null {
    const digits = value?.replace(/\D/g, '');
    return digits && digits.length > 0 ? digits : null;
  }

  private normalizeAddress(value?: string): string | null {
    const trimmed = value?.trim().toLowerCase();
    return trimmed && trimmed.length > 0 ? trimmed : null;
  }

  private normalizeName(firstName?: string, lastName?: string): string | null {
    const first = firstName?.trim() ?? '';
    const last = lastName?.trim() ?? '';
    const full = `${first} ${last}`.trim().toLowerCase();
    return full.length > 0 ? full : null;
  }

  private buildMatchResult(
    client: ClientSummary,
    matchedBy: ClientMatchReason,
    descriptor: string,
  ): ClientMatchResult {
    return {
      client,
      matchedBy,
      descriptor,
    };
  }

  private describePhoneAddress(client: ClientSummary): string {
    const phone = client.phone ?? '';
    const address = client.address ?? '';
    if (phone && address) {
      return `${phone} • ${address}`;
    }
    return phone || address || client.fullName;
  }

  private describePhoneName(client: ClientSummary): string {
    if (client.phone && client.fullName) {
      return `${client.phone} • ${client.fullName}`;
    }
    return client.phone ?? client.fullName;
  }

  private describeNameAddress(client: ClientSummary): string {
    if (client.fullName && client.address) {
      return `${client.fullName} @ ${client.address}`;
    }
    return client.fullName || client.address || client.clientId;
  }
}
