import {
  Injectable,
  BadRequestException,
  ConflictException,
  Logger,
  NotFoundException,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { CommunicationsChatsService } from '../communications/chats/communications-chats.service';
import { SALES_STATUSES } from './dto/create-entry.dto';
import type {
  CreateEntryDto,
  EntryFormDto,
  HedgeConfigDto,
  RabattageConfigDto,
  SalesStatus,
  TrimConfigDto,
} from './dto/create-entry.dto';
import type { UpdateClientDto } from './dto/update-client.dto';
import { EntriesRepository } from './entries.repository';
import { buildJobDisplayLabel } from './job-display-label';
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

const HEDGE_IDS = [
  'hedge-1',
  'hedge-2',
  'hedge-3',
  'hedge-4',
  'hedge-5',
  'hedge-6',
  'hedge-7',
  'hedge-8',
] as const;

const HEDGE_LABELS: Record<string, string> = {
  'hedge-1': 'Front Left',
  'hedge-2': 'Left',
  'hedge-3': 'Back',
  'hedge-4': 'Right',
  'hedge-5': 'Right House',
  'hedge-6': 'Left House',
  'hedge-7': 'Front Right',
  'hedge-8': 'Parking',
};

type HedgeId = (typeof HEDGE_IDS)[number];
type HedgeConfigMap = Record<string, HedgeConfigDto>;

@Injectable()
export class EntriesService implements OnModuleInit {
  private readonly logger = new Logger(EntriesService.name);
  private entries: StoredEntry[] = [];
  private clients = new Map<string, ClientSummary>();

  constructor(
    private readonly repository: EntriesRepository,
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

  async createEntry(payload: CreateEntryDto): Promise<StoredEntry> {
    const createdAt = new Date().toISOString();
    const clientNameSnapshot = this.resolveClientName(payload.form);
    const salesStatus: SalesStatus =
      payload.variant === 'customer' ? 'accepted' : 'open';
    const created: StoredEntry = {
      ...payload,
      id: randomUUID(),
      createdAt,
      clientNameSnapshot,
      displayLabel: buildJobDisplayLabel(
        clientNameSnapshot,
        payload.form.jobType,
      ),
      salesStatus,
      salesStatusChangedAt: createdAt,
      acceptedAt: salesStatus === 'accepted' ? createdAt : null,
    };
    this.entries.push(created);
    this.upsertClientSummary(created);
    await this.repository.saveEntries(this.entries);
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
      .filter((entry) => this.computeClientKey(entry) === clientId)
      .map((entry) => ({
        entryId: entry.id,
        createdAt: this.resolveJobTimestamp(entry),
        clientNameSnapshot: entry.clientNameSnapshot,
        displayLabel:
          entry.displayLabel ??
          buildJobDisplayLabel(
            entry.clientNameSnapshot ?? this.resolveClientName(entry.form),
            entry.form.jobType,
          ),
        variant: entry.variant,
        salesStatus: this.resolveSalesStatus(entry),
        salesStatusChangedAt: entry.salesStatusChangedAt,
        followUpNote: entry.followUpNote,
        jobValue: entry.form.jobValue,
        jobType: entry.form.jobType,
        location: entry.form.address,
        contactPhone: entry.form.phone,
        contactEmail: entry.form.email,
        desiredBudget: entry.form.desiredBudget,
        additionalDetails: entry.form.additionalDetails,
        calendar: entry.calendar,
        execution: entry.execution,
        hedges: entry.hedges,
        hedgePlan: this.describeHedgePlan(entry.hedges),
        form: { ...entry.form },
      }))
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
        preserved.clientNameSnapshot ?? this.resolveClientName(payload.form),
      displayLabel: buildJobDisplayLabel(
        preserved.clientNameSnapshot ?? this.resolveClientName(payload.form),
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
      if (this.computeClientKey(entry) !== clientId) {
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
    const newKey = this.computeClientKey({
      ...resolvedEntry,
      form: { ...resolvedEntry.form, ...trimmedUpdates },
    });
    const summary = this.clients.get(newKey);
    if (!summary) {
      throw new NotFoundException(`Client ${newKey} not found after update`);
    }
    await this.syncClientContactFromSummary(summary, 'client-update');
    return summary;
  }

  async deleteClient(clientId: string): Promise<void> {
    const before = this.entries.length;
    this.entries = this.entries.filter(
      (entry) => this.computeClientKey(entry) !== clientId,
    );
    if (this.entries.length === before) {
      throw new NotFoundException(`Client ${clientId} not found`);
    }
    await this.repository.saveEntries(this.entries);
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
    const key = this.computeClientKey(entry);
    const existing = this.clients.get(key);
    const fullName = `${entry.form.firstName} ${entry.form.lastName}`.trim();
    const jobTimestamp = this.resolveJobTimestamp(entry);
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
      updated.relationshipStatus = this.resolveRelationshipStatus(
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
      relationshipStatus: this.resolveRelationshipStatus(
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

  private resolveRelationshipStatus(
    acceptedOpportunityCount: number,
    openOpportunityCount: number,
  ): ClientSummary['relationshipStatus'] {
    if (acceptedOpportunityCount > 0) {
      return 'customer';
    }
    return openOpportunityCount > 0 ? 'lead' : 'inactive';
  }

  private resolveJobTimestamp(entry: StoredEntry): string {
    return entry.calendar?.start ?? entry.createdAt;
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
      entry.clientNameSnapshot?.trim() || this.resolveClientName(entry.form);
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

  private resolveClientName(form: EntryFormDto): string | null {
    return `${form.firstName} ${form.lastName}`.trim() || null;
  }

  private computeClientKey(entry: StoredEntry): string {
    const { email, phone, firstName, lastName, address } = entry.form;
    if (email?.trim()) {
      return email.trim().toLowerCase();
    }
    const phoneDigits = phone?.replace(/\D/g, '');
    if (phoneDigits) {
      const addressKey = address?.trim().toLowerCase();
      const nameKey = `${firstName}::${lastName}`.toLowerCase();
      const discriminator =
        addressKey && addressKey.length > 0 ? addressKey : nameKey;
      return `${phoneDigits}::${discriminator}`;
    }
    return `${firstName}::${lastName}::${address}`.toLowerCase();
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
    ) as UpdateClientDto;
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
        clientId: this.computeClientKey(entry),
        firstName: entry.form.firstName,
        lastName: entry.form.lastName,
        fullName: `${entry.form.firstName} ${entry.form.lastName}`.trim(),
        phone: entry.form.phone,
        email: entry.form.email,
        source,
      });
    } catch (error) {
      this.logger.warn(
        `Client/chat sync skipped for entry ${entry.id}: ${this.describeError(
          error,
        )}`,
      );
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
      this.logger.warn(
        `Client/chat sync skipped for client ${client.clientId}: ${this.describeError(
          error,
        )}`,
      );
    }
  }

  private describeError(error: unknown): string {
    return error instanceof Error ? error.message : 'Unknown error';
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

  private describeHedgePlan(hedges: HedgeConfigMap): string[] {
    const handled = new Set<string>();
    const lines: string[] = [];
    const pair = (a: HedgeId, b: HedgeId) => {
      const first = hedges[a];
      const second = hedges[b];
      if (
        first &&
        second &&
        first.state !== 'none' &&
        first.state === second.state
      ) {
        handled.add(a);
        handled.add(b);
        if (first.state === 'trim') {
          lines.push(
            `Front Trim ${this.describeMergedTrim(first.trim, second.trim)}`,
          );
        } else if (first.state === 'rabattage') {
          lines.push(
            `Front Rabattage ${this.describeMergedRabattage(first.rabattage, second.rabattage)}`,
          );
        }
      }
    };
    pair('hedge-1', 'hedge-7');

    const orderedKeys: string[] = [
      ...HEDGE_IDS,
      ...Object.keys(hedges).filter(
        (key) => !HEDGE_IDS.includes(key as HedgeId),
      ),
    ];
    for (const key of orderedKeys) {
      if (handled.has(key)) {
        continue;
      }
      const config = hedges[key];
      if (!config || config.state === 'none') {
        continue;
      }
      const label = HEDGE_LABELS[key] ?? key;
      if (config.state === 'trim') {
        lines.push(`${label} Trim ${this.describeTrim(config.trim)}`);
      } else if (config.state === 'rabattage') {
        lines.push(
          `${label} Rabattage ${this.describeRabattage(config.rabattage)}`,
        );
      } else {
        lines.push(`${label} (${config.state as string})`);
      }
    }
    return lines;
  }

  private describeTrim(config?: TrimConfigDto): string {
    if (!config) {
      return '(custom)';
    }
    if (config.mode === 'preset') {
      switch (config.preset) {
        case 'normal':
          return 'N';
        case 'total':
          return 'T';
        default:
          return '(custom)';
      }
    }
    const tags: string[] = [];
    if (config.inside) {
      tags.push('i');
    }
    if (config.top) {
      tags.push('t');
    }
    if (config.outside) {
      tags.push('o');
    }
    return tags.length ? `(${tags.join(',')})` : '(custom)';
  }

  private describeMergedTrim(a?: TrimConfigDto, b?: TrimConfigDto): string {
    const first = this.describeTrim(a);
    const second = this.describeTrim(b);
    if (!second || first === second) {
      return first;
    }
    if (first.startsWith('(') && second.startsWith('(')) {
      const combined = new Set<string>();
      const allowed = new Set(['i', 't', 'o']);
      first
        .slice(1, -1)
        .split(',')
        .map((tag) => tag.trim())
        .filter((tag) => allowed.has(tag))
        .forEach((tag) => combined.add(tag));
      second
        .slice(1, -1)
        .split(',')
        .map((tag) => tag.trim())
        .filter((tag) => allowed.has(tag))
        .forEach((tag) => combined.add(tag));
      if (combined.size > 0) {
        return `(${Array.from(combined).join(',')})`;
      }
    }
    return first;
  }

  private describeRabattage(config?: RabattageConfigDto): string {
    if (!config) {
      return 'T';
    }
    if (config.option === 'partial') {
      const text = config.partialAmountText?.trim();
      return text ? `P: ${text}` : 'P';
    }
    if (config.option === 'total_no_roots') {
      return 'TnoRoots';
    }
    return 'T';
  }

  private describeMergedRabattage(
    a?: RabattageConfigDto,
    b?: RabattageConfigDto,
  ): string {
    const first = this.describeRabattage(a);
    const second = this.describeRabattage(b);
    if (!second || first === second) {
      return first;
    }
    return first;
  }
}
