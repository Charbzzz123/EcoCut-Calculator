import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { EmployeesService } from './employees.service';
import type { EmployeesSnapshot } from './employees.types';
import type { EntriesService } from '../entries/entries.service';
import type { StoredEntry } from '../entries/entries.types';

class FakeEmployeesRepository {
  failNextSaves = 0;
  snapshot: EmployeesSnapshot = {
    roster: [
      {
        id: 'emp-owner',
        firstName: 'Alex',
        lastName: 'Nassif',
        fullName: 'Alex Nassif',
        phone: '(438) 111-1111',
        email: 'alex@ecocutqc.com',
        role: 'Crew lead',
        hourlyRate: 32,
        notes: '',
        status: 'active',
        lastActivityAt: null,
      },
      {
        id: 'emp-inactive',
        firstName: 'Nora',
        lastName: 'Bitar',
        fullName: 'Nora Bitar',
        phone: '(438) 222-2222',
        email: null,
        role: 'Support',
        hourlyRate: 24,
        notes: '',
        status: 'inactive',
        lastActivityAt: null,
      },
    ],
    hours: [
      {
        id: 'hours-1',
        employeeId: 'emp-owner',
        workDate: '2026-03-20',
        siteLabel: 'Westmount',
        hours: 8,
        source: 'manual',
        clockInAt: null,
        clockOutAt: null,
        updatedByRole: 'owner',
        updatedAt: '2026-03-20T18:00:00Z',
      },
    ],
    history: [
      {
        id: 'job-completed',
        employeeId: 'emp-owner',
        siteLabel: 'Westmount',
        address: '1450 Pine Ave W',
        scheduledStart: '2026-03-19T13:00:00Z',
        scheduledEnd: '2026-03-19T17:00:00Z',
        hoursWorked: 8,
        status: 'completed',
        jobEntryId: 'entry-completed',
      },
      {
        id: 'job-future-1',
        employeeId: 'emp-owner',
        siteLabel: 'NDG-1',
        address: '2331 Sherbrooke St W',
        scheduledStart: '2099-03-24T12:00:00Z',
        scheduledEnd: '2099-03-24T15:00:00Z',
        hoursWorked: 3,
        status: 'scheduled',
      },
      {
        id: 'job-future-2',
        employeeId: 'emp-owner',
        siteLabel: 'NDG-2',
        address: '2340 Sherbrooke St W',
        scheduledStart: '2099-03-24T14:00:00Z',
        scheduledEnd: '2099-03-24T16:00:00Z',
        hoursWorked: 2,
        status: 'scheduled',
      },
    ],
  };

  loadSnapshot(): Promise<EmployeesSnapshot> {
    return Promise.resolve(
      JSON.parse(JSON.stringify(this.snapshot)) as EmployeesSnapshot,
    );
  }

  saveSnapshot(snapshot: EmployeesSnapshot): Promise<void> {
    if (this.failNextSaves > 0) {
      this.failNextSaves -= 1;
      return Promise.reject(new Error('Could not persist employee snapshot'));
    }
    this.snapshot = JSON.parse(JSON.stringify(snapshot)) as EmployeesSnapshot;
    return Promise.resolve();
  }
}

class FakeEntriesService {
  readonly entries: StoredEntry[] = [
    {
      id: 'entry-1',
      createdAt: '2026-03-20T10:00:00.000Z',
      variant: 'customer',
      form: {
        firstName: 'Alex',
        lastName: 'Nassif',
        address: '1450 Pine Ave W',
        phone: '(438) 111-1111',
        email: 'alex@ecocutqc.com',
        jobType: 'Westmount Cedar Hedge',
        jobValue: '420',
      },
      hedges: {},
      calendar: {
        start: '2026-03-20T13:00:00.000Z',
        end: '2026-03-20T17:00:00.000Z',
      },
    },
    {
      id: 'entry-completed',
      createdAt: '2026-03-19T10:00:00.000Z',
      variant: 'customer',
      form: {
        firstName: 'CJ',
        lastName: 'AbiNassif',
        address: '500 Park Ave',
        phone: '(438) 222-3333',
        email: 'cj@ecocutqc.com',
        jobType: 'Hedge Trimming',
        jobValue: '520',
      },
      hedges: {},
      calendar: {
        start: '2026-03-19T13:00:00.000Z',
        end: '2026-03-19T17:00:00.000Z',
      },
    },
  ];
  executionUpdates: {
    entryId: string;
    startedAt: string | null;
    endedAt: string;
    completionNote: string | null;
    completedByRole: 'owner' | 'manager';
    crew: {
      employeeId: string;
      fullName: string;
      hoursWorked: number;
    }[];
  }[] = [];
  executionStarts: {
    entryId: string;
    startedAt: string;
    crew: { employeeId: string; fullName: string; hoursWorked: number }[];
  }[] = [];
  failExecutionStart = false;
  failExecutionCompletion = false;

  listEntries(salesStatus?: string): StoredEntry[] {
    const filteredEntries = salesStatus
      ? this.entries.filter(
          (entry) =>
            (entry.salesStatus ??
              (entry.variant === 'customer' ? 'accepted' : 'open')) ===
            salesStatus,
        )
      : this.entries;
    return filteredEntries.map(
      (entry) => JSON.parse(JSON.stringify(entry)) as StoredEntry,
    );
  }

  applyExecutionRunning(
    entryId: string,
    payload: {
      startedAt: string;
      crew: { employeeId: string; fullName: string; hoursWorked: number }[];
    },
  ): Promise<StoredEntry> {
    if (this.failExecutionStart) {
      return Promise.reject(new Error('Could not sync running status'));
    }
    const index = this.entries.findIndex((entry) => entry.id === entryId);
    if (index < 0) {
      throw new NotFoundException(`Entry ${entryId} not found`);
    }
    const updated: StoredEntry = {
      ...this.entries[index],
      execution: {
        status: 'running',
        startedAt: payload.startedAt,
        endedAt: null,
        completionNote: null,
        completedByRole: null,
        totalHours: payload.crew.reduce(
          (sum, member) => sum + member.hoursWorked,
          0,
        ),
        crew: payload.crew,
        updatedAt: payload.startedAt,
      },
    };
    this.entries[index] = updated;
    this.executionStarts.push({ entryId, ...payload });
    return Promise.resolve(updated);
  }

  applyExecutionCompletion(
    entryId: string,
    payload: {
      startedAt: string | null;
      endedAt: string;
      completionNote: string | null;
      completedByRole: 'owner' | 'manager';
      crew: {
        employeeId: string;
        fullName: string;
        hoursWorked: number;
      }[];
    },
  ): Promise<StoredEntry> {
    if (this.failExecutionCompletion) {
      return Promise.reject(new Error('Could not sync completion status'));
    }
    const index = this.entries.findIndex((entry) => entry.id === entryId);
    if (index < 0) {
      throw new NotFoundException(`Entry ${entryId} not found`);
    }
    const updated: StoredEntry = {
      ...this.entries[index],
      execution: {
        status: 'completed',
        startedAt: payload.startedAt,
        endedAt: payload.endedAt,
        completionNote: payload.completionNote,
        completedByRole: payload.completedByRole,
        totalHours: payload.crew.reduce(
          (sum, member) => sum + member.hoursWorked,
          0,
        ),
        crew: payload.crew,
        updatedAt: payload.endedAt,
      },
    };
    this.entries[index] = updated;
    this.executionUpdates.push({ entryId, ...payload });
    return Promise.resolve(updated);
  }
}

describe('EmployeesService', () => {
  let service: EmployeesService;
  let repository: FakeEmployeesRepository;
  let entriesService: FakeEntriesService;

  beforeEach(async () => {
    repository = new FakeEmployeesRepository();
    entriesService = new FakeEntriesService();
    service = new EmployeesService(
      repository,
      entriesService as unknown as EntriesService,
    );
    await service.onModuleInit();
  });

  it('returns roster/hours/history/readiness snapshots', () => {
    expect(service.listRoster()).toHaveLength(2);
    expect(service.listHoursEntries()).toHaveLength(1);
    expect(service.listJobHistoryEntries()).toHaveLength(3);
    expect(repository.snapshot.history[0]).toMatchObject({
      clientNameSnapshot: 'CJ AbiNassif',
      displayLabel: 'CJ AbiNassif - Hedge Trimming',
    });

    const readiness = service.listStartNextJobReadiness();
    expect(readiness).toHaveLength(2);
    const active = readiness.find((entry) => entry.employeeId === 'emp-owner');
    expect(active?.hasScheduleConflict).toBe(true);
    expect(active?.scheduledJobsCount).toBe(2);
    expect(active?.readinessState).toBe('available');

    const inactive = readiness.find(
      (entry) => entry.employeeId === 'emp-inactive',
    );
    expect(inactive?.readinessState).toBe('inactive');
    expect(inactive?.nextAvailableAt).toBeNull();
  });

  it('returns lifecycle report totals with per-employee rollups', () => {
    const report = service.getLifecycleReport();

    expect(report.window).toEqual({ from: null, to: null });
    expect(report.totals).toEqual({
      completedOnTime: 1,
      completedLate: 0,
      scheduledLate: 0,
      continuity: 0,
      totalTracked: 3,
    });
    expect(report.perEmployee).toEqual([
      {
        employeeId: 'emp-owner',
        fullName: 'Alex Nassif',
        completedOnTime: 1,
        completedLate: 0,
        scheduledLate: 0,
        continuity: 0,
        totalTracked: 3,
      },
      {
        employeeId: 'emp-inactive',
        fullName: 'Nora Bitar',
        completedOnTime: 0,
        completedLate: 0,
        scheduledLate: 0,
        continuity: 0,
        totalTracked: 0,
      },
    ]);
    expect(report.generatedAt).toEqual(expect.any(String));
  });

  it('applies lifecycle report window/employee filters and validates bounds', () => {
    const filtered = service.getLifecycleReport({
      from: '2099-03-24T00:00:00.000Z',
      to: '2099-03-24T23:59:59.000Z',
      employeeIds: ['emp-owner'],
    });

    expect(filtered.window).toEqual({
      from: '2099-03-24T00:00:00.000Z',
      to: '2099-03-24T23:59:59.000Z',
    });
    expect(filtered.perEmployee).toEqual([
      {
        employeeId: 'emp-owner',
        fullName: 'Alex Nassif',
        completedOnTime: 0,
        completedLate: 0,
        scheduledLate: 0,
        continuity: 0,
        totalTracked: 2,
      },
    ]);
    expect(filtered.totals.totalTracked).toBe(2);

    expect(() =>
      service.getLifecycleReport({
        from: 'invalid-date',
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      service.getLifecycleReport({
        from: '2099-03-25T00:00:00.000Z',
        to: '2099-03-24T00:00:00.000Z',
      }),
    ).toThrow(BadRequestException);
  });

  it('returns logged job options from entries', () => {
    const options = service.listLoggedJobOptions();
    const lateOption = options.find((option) => option.entryId === 'entry-1');
    const completedOption = options.find(
      (option) => option.entryId === 'entry-completed',
    );
    expect(lateOption?.siteLabel).toBe('Westmount Cedar Hedge');
    expect(lateOption?.clientNameSnapshot).toBe('Alex Nassif');
    expect(lateOption?.displayLabel).toBe(
      'Alex Nassif - Westmount Cedar Hedge',
    );
    expect(lateOption?.address).toBe('1450 Pine Ave W');
    expect(lateOption?.status).toBe('late');
    expect(completedOption?.status).toBe('completed');
  });

  it('offers accepted dated jobs and keeps finished-job metadata for history labels', () => {
    entriesService.entries.push({
      id: 'entry-open',
      createdAt: '2026-03-20T10:00:00.000Z',
      variant: 'warm-lead',
      form: {
        firstName: 'Taylor',
        lastName: 'Lead',
        address: '1 New St',
        phone: '4385550100',
        jobType: 'Hedge trim',
        jobValue: '250',
      },
      hedges: {},
      calendar: {
        start: '2099-03-20T13:00:00.000Z',
        end: '2099-03-20T14:00:00.000Z',
      },
    });
    entriesService.entries.push({
      id: 'entry-no-date',
      createdAt: '2026-03-20T10:00:00.000Z',
      variant: 'customer',
      form: {
        firstName: 'Casey',
        lastName: 'Customer',
        address: '2 New St',
        phone: '4385550101',
        jobType: 'Hedge trim',
        jobValue: '250',
      },
      hedges: {},
    });
    entriesService.entries.push({
      id: 'entry-finished',
      createdAt: '2026-03-20T10:00:00.000Z',
      variant: 'customer',
      form: {
        firstName: 'Morgan',
        lastName: 'Finished',
        address: '3 New St',
        phone: '4385550102',
        jobType: 'Hedge trim',
        jobValue: '250',
      },
      hedges: {},
      calendar: {
        start: '2099-03-20T15:00:00.000Z',
        end: '2099-03-20T16:00:00.000Z',
      },
      execution: {
        status: 'completed',
        startedAt: '2099-03-20T15:00:00.000Z',
        endedAt: '2099-03-20T15:30:00.000Z',
        totalHours: 0.5,
        crew: [],
        updatedAt: '2099-03-20T15:30:00.000Z',
      },
    });

    const options = service.listLoggedJobOptions();
    expect(options.map((option) => option.entryId)).toEqual(
      expect.arrayContaining(['entry-1', 'entry-completed', 'entry-finished']),
    );
    expect(options.map((option) => option.entryId)).not.toContain('entry-open');
    expect(options.map((option) => option.entryId)).not.toContain(
      'entry-no-date',
    );
    expect(
      options.find((option) => option.entryId === 'entry-finished')
        ?.executionStatus,
    ).toBe('completed');
  });

  it('allows manager to create profile and hours', async () => {
    const created = await service.createEmployeeProfile(
      {
        firstName: 'Lina',
        lastName: 'Sarkis',
        phone: '(438) 555-9000',
        email: 'lina@ecocutqc.com',
        role: 'Crew',
        hourlyRate: 29,
      },
      'manager',
    );
    expect(created.id).toMatch(/^emp-[\da-f-]{36}$/);
    expect(service.listRoster().some((entry) => entry.id === created.id)).toBe(
      true,
    );

    const hours = await service.createHoursEntry(
      {
        employeeId: created.id,
        workDate: '2026-03-22',
        siteLabel: 'Outremont',
        hours: 7,
      },
      'manager',
    );
    expect(hours.updatedByRole).toBe('manager');
    expect(hours.source).toBe('manual');
    expect(
      service.listHoursEntries().some((entry) => entry.id === hours.id),
    ).toBe(true);
  });

  it('links manual hours to selected client jobs and mirrors them in history', async () => {
    const linked = await service.createHoursEntry(
      {
        employeeId: 'emp-owner',
        workDate: '2026-03-20',
        jobEntryId: 'entry-1',
        hours: 4,
      },
      'owner',
    );

    expect(linked.jobEntryId).toBe('entry-1');
    expect(linked.historyEntryId).toBeTruthy();

    const linkedHistory = service
      .listJobHistoryEntries()
      .find((entry) => entry.id === linked.historyEntryId);
    expect(linkedHistory?.linkedHoursEntryId).toBe(linked.id);
    expect(linkedHistory?.jobEntryId).toBe('entry-1');
    expect(linkedHistory?.status).toBe('completed');
    expect(linkedHistory?.hoursWorked).toBe(4);

    const updated = await service.updateHoursEntry(
      linked.id,
      {
        workDate: '2026-03-20',
        jobEntryId: 'entry-1',
        hours: 5.5,
      },
      'owner',
    );

    expect(updated.hours).toBe(5.5);
    const refreshedHistory = service
      .listJobHistoryEntries()
      .find((entry) => entry.id === linked.historyEntryId);
    expect(refreshedHistory?.hoursWorked).toBe(5.5);

    await service.removeHoursEntry(linked.id, 'owner');
    expect(
      service.listHoursEntries().some((entry) => entry.id === linked.id),
    ).toBe(false);
    expect(
      service
        .listJobHistoryEntries()
        .some((entry) => entry.linkedHoursEntryId === linked.id),
    ).toBe(false);
  });

  it('blocks manager from owner-only profile edits/archive', async () => {
    await expect(
      service.updateEmployeeProfile('emp-owner', { notes: 'x' }, 'manager'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.archiveEmployee('emp-owner', 'manager'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.restoreEmployee('emp-owner', 'manager'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('updates, archives, and restores profiles for owner', async () => {
    const updated = await service.updateEmployeeProfile(
      'emp-owner',
      { role: 'Ops lead' },
      'owner',
    );
    expect(updated.role).toBe('Ops lead');

    const archived = await service.archiveEmployee('emp-owner', 'owner');
    expect(archived.status).toBe('inactive');

    const restored = await service.restoreEmployee('emp-owner', 'owner');
    expect(restored.status).toBe('active');
  });

  it('prevents duplicate employee creation', async () => {
    await expect(
      service.createEmployeeProfile(
        {
          firstName: 'Alex',
          lastName: 'Nassif',
          phone: '(438) 111-1111',
          email: 'alex@ecocutqc.com',
          role: 'Crew lead',
          hourlyRate: 33,
        },
        'owner',
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('updates/removes hours entries and enforces entry lookup', async () => {
    const updated = await service.updateHoursEntry(
      'hours-1',
      { hours: 7.5, siteLabel: 'NDG' },
      'owner',
    );
    expect(updated.hours).toBe(7.5);
    expect(updated.siteLabel).toBe('NDG');

    await expect(
      service.updateHoursEntry('missing', { hours: 6 }, 'owner'),
    ).rejects.toBeInstanceOf(NotFoundException);

    await service.removeHoursEntry('hours-1', 'manager');
    expect(service.listHoursEntries()).toHaveLength(0);
  });

  it('records clock-in and clock-out sessions with audit metadata', async () => {
    const clockIn = await service.recordClockAction(
      {
        employeeId: 'emp-owner',
        action: 'clock_in',
        siteLabel: 'Morning shift',
      },
      'manager',
    );

    expect(clockIn.source).toBe('clock');
    expect(clockIn.siteLabel).toBe('Morning shift');
    expect(clockIn.clockInAt).toBeTruthy();
    expect(clockIn.clockOutAt).toBeNull();
    expect(clockIn.hours).toBe(0);

    await service.archiveEmployee('emp-owner', 'owner');
    const clockOut = await service.recordClockAction(
      {
        employeeId: 'emp-owner',
        action: 'clock_out',
      },
      'owner',
    );

    expect(clockOut.source).toBe('clock');
    expect(clockOut.id).toBe(clockIn.id);
    expect(clockOut.clockOutAt).toBeTruthy();
    expect(clockOut.hours).toBeGreaterThan(0);
    expect(clockOut.updatedByRole).toBe('owner');
  });

  it('validates clock action edge cases', async () => {
    await expect(
      service.recordClockAction(
        {
          employeeId: 'emp-owner',
          action: 'clock_out',
        },
        'manager',
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    await expect(
      service.recordClockAction(
        {
          employeeId: 'emp-inactive',
          action: 'clock_in',
        },
        'owner',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('persists start-next-job assignment into history and hours', async () => {
    const result = await service.createStartNextJobAssignment(
      {
        jobLabel: 'Morning route',
        address: '1450 Pine Ave W',
        scheduledStart: '2099-03-25T09:00:00.000Z',
        scheduledEnd: '2099-03-25T11:00:00.000Z',
        employeeIds: ['emp-owner'],
      },
      'manager',
    );

    expect(result.assignmentId).toContain('assign-');
    expect(result.createdHistory).toHaveLength(1);
    expect(result.createdHistory[0]?.status).toBe('scheduled');
    expect(result.createdHours).toHaveLength(1);
    expect(result.createdHours[0]?.source).toBe('assignment');
    expect(result.createdHours[0]?.updatedByRole).toBe('manager');

    const history = service.listJobHistoryEntries();
    const hours = service.listHoursEntries();
    expect(
      history.some((entry) => entry.id === result.createdHistory[0]?.id),
    ).toBe(true);
    expect(hours.some((entry) => entry.id === result.createdHours[0]?.id)).toBe(
      true,
    );
  });

  it('starts and ends an assignment run with auto clock-out updates', async () => {
    const created = await service.createStartNextJobAssignment(
      {
        jobLabel: 'Run route',
        address: '500 Main St',
        scheduledStart: '2099-03-27T09:00:00.000Z',
        scheduledEnd: '2099-03-27T11:00:00.000Z',
        employeeIds: ['emp-owner'],
      },
      'owner',
    );
    const entryId = created.createdHistory[0]?.id ?? '';
    const hoursId = created.createdHours[0]?.id ?? '';

    const started = await service.startAssignmentRun(entryId, 'manager');
    expect(started.assignmentId).toBe(created.assignmentId);
    expect(started.runStartedAt).toBeTruthy();
    expect(started.updatedHistory[0]?.status).toBe('scheduled');
    expect(started.updatedHistory[0]?.runStartedAt).toBeTruthy();
    expect(started.updatedHours[0]?.clockInAt).toBeTruthy();
    expect(started.updatedHours[0]?.clockOutAt).toBeNull();

    const ended = await service.endAssignmentRun(entryId, 'owner');
    expect(ended.assignmentId).toBe(created.assignmentId);
    expect(ended.runEndedAt).toBeTruthy();
    expect(ended.updatedHistory[0]?.status).toBe('completed');
    expect(ended.updatedHistory[0]?.runEndedAt).toBeTruthy();
    expect(ended.updatedHours[0]?.clockOutAt).toBeTruthy();
    expect(ended.updatedHours[0]?.hours).toBeGreaterThanOrEqual(0.25);

    const persistedHistory = service
      .listJobHistoryEntries()
      .find((entry) => entry.id === entryId);
    expect(persistedHistory?.status).toBe('completed');
    expect(persistedHistory?.runStartedAt).toBeTruthy();
    expect(persistedHistory?.runEndedAt).toBeTruthy();

    const persistedHours = service
      .listHoursEntries()
      .find((entry) => entry.id === hoursId);
    expect(persistedHours?.clockInAt).toBeTruthy();
    expect(persistedHours?.clockOutAt).toBeTruthy();
    expect(entriesService.executionStarts).toHaveLength(0);
    expect(entriesService.executionUpdates).toHaveLength(0);
  });

  it('syncs linked client job completion details when ending an assignment run', async () => {
    const created = await service.createStartNextJobAssignment(
      {
        jobLabel: 'Manual value ignored',
        address: 'Manual value ignored',
        scheduledStart: '2099-03-27T09:00:00.000Z',
        scheduledEnd: '2099-03-27T11:00:00.000Z',
        employeeIds: ['emp-owner'],
        jobEntryId: 'entry-1',
      },
      'owner',
    );
    const entryId = created.createdHistory[0]?.id ?? '';

    await service.startAssignmentRun(entryId, 'owner');
    expect(
      entriesService.entries.find((entry) => entry.id === 'entry-1')?.execution,
    ).toMatchObject({ status: 'running', endedAt: null });
    const ended = await service.endAssignmentRun(
      entryId,
      'manager',
      'Closed out with driveway cleanup.',
    );

    expect(ended.updatedHistory[0]?.runClockOutReason).toBe(
      'Closed out with driveway cleanup.',
    );
    expect(entriesService.executionStarts).toHaveLength(1);
    expect(entriesService.executionStarts[0]).toEqual(
      expect.objectContaining({
        entryId: 'entry-1',
        crew: [
          expect.objectContaining({
            employeeId: 'emp-owner',
            fullName: 'Alex Nassif',
            hoursWorked: 0,
          }),
        ],
      }),
    );
    expect(entriesService.executionUpdates).toHaveLength(1);
    expect(entriesService.executionUpdates[0]).toEqual(
      expect.objectContaining({
        entryId: 'entry-1',
        completionNote: 'Closed out with driveway cleanup.',
        completedByRole: 'manager',
      }),
    );
    expect(entriesService.executionUpdates[0]?.crew).toEqual([
      expect.objectContaining({
        employeeId: 'emp-owner',
        fullName: 'Alex Nassif',
      }),
    ]);
    expect(
      entriesService.entries.find((entry) => entry.id === 'entry-1')?.execution,
    ).toMatchObject({ status: 'completed' });
  });

  it('rolls back crew clock-in when linked job status cannot be saved', async () => {
    const created = await service.createStartNextJobAssignment(
      {
        jobLabel: 'Linked sync failure',
        address: '500 Main St',
        scheduledStart: '2099-03-27T09:00:00.000Z',
        scheduledEnd: '2099-03-27T11:00:00.000Z',
        employeeIds: ['emp-owner'],
        jobEntryId: 'entry-1',
      },
      'owner',
    );
    const entryId = created.createdHistory[0]?.id ?? '';
    entriesService.failExecutionStart = true;

    await expect(service.startAssignmentRun(entryId, 'owner')).rejects.toThrow(
      'Could not sync running status',
    );

    const history = service
      .listJobHistoryEntries()
      .find((entry) => entry.id === entryId);
    const hours = service
      .listHoursEntries()
      .find((entry) => entry.historyEntryId === entryId);
    expect(history).toMatchObject({ status: 'scheduled', runStartedAt: null });
    expect(hours).toMatchObject({ clockInAt: null, clockOutAt: null });
  });

  it('keeps an active crew run retryable when linked completion sync fails', async () => {
    const created = await service.createStartNextJobAssignment(
      {
        jobLabel: 'Linked completion failure',
        address: '500 Main St',
        scheduledStart: '2099-03-27T09:00:00.000Z',
        scheduledEnd: '2099-03-27T11:00:00.000Z',
        employeeIds: ['emp-owner'],
        jobEntryId: 'entry-1',
      },
      'owner',
    );
    const entryId = created.createdHistory[0]?.id ?? '';
    await service.startAssignmentRun(entryId, 'owner');
    entriesService.failExecutionCompletion = true;

    await expect(service.endAssignmentRun(entryId, 'owner')).rejects.toThrow(
      'Could not sync completion status',
    );

    const history = service
      .listJobHistoryEntries()
      .find((entry) => entry.id === entryId);
    expect(history?.status).toBe('scheduled');
    expect(history?.runStartedAt).toBeTruthy();
    expect(history?.runEndedAt).toBeNull();
    expect(
      entriesService.entries.find((entry) => entry.id === 'entry-1')?.execution,
    ).toMatchObject({ status: 'running', endedAt: null });
  });

  it('supports manual mid-run clock-out for one employee without ending other active crew', async () => {
    await service.createEmployeeProfile(
      {
        firstName: 'Lina',
        lastName: 'Sarkis',
        phone: '(438) 777-7777',
        email: 'lina@ecocutqc.com',
        role: 'Crew',
        hourlyRate: 28,
      },
      'owner',
    );
    const target = service
      .listRoster()
      .find((employee) => employee.fullName === 'Lina Sarkis');
    expect(target).toBeTruthy();

    const created = await service.createStartNextJobAssignment(
      {
        jobLabel: 'Dual crew route',
        address: '500 Main St',
        scheduledStart: '2099-03-27T09:00:00.000Z',
        scheduledEnd: '2099-03-27T11:00:00.000Z',
        employeeIds: ['emp-owner', target?.id ?? ''],
        jobEntryId: 'entry-1',
      },
      'owner',
    );
    const ownerEntry = created.createdHistory.find(
      (entry) => entry.employeeId === 'emp-owner',
    );
    const targetEntry = created.createdHistory.find(
      (entry) => entry.employeeId === target?.id,
    );
    expect(ownerEntry).toBeTruthy();
    expect(targetEntry).toBeTruthy();

    await service.startAssignmentRun(ownerEntry?.id ?? '', 'owner');
    expect(
      entriesService.entries.find((entry) => entry.id === 'entry-1')?.execution,
    ).toMatchObject({ status: 'running' });

    const clockedOut = await service.clockOutAssignmentMember(
      targetEntry?.id ?? '',
      { reason: 'Left early for appointment' },
      'manager',
    );
    expect(clockedOut.assignmentId).toBe(created.assignmentId);
    expect(clockedOut.runEndedAt).toBeNull();
    expect(clockedOut.updatedHistory).toHaveLength(1);
    expect(clockedOut.updatedHistory[0]?.status).toBe('completed');
    expect(clockedOut.updatedHistory[0]?.runClockOutReason).toBe(
      'Left early for appointment',
    );
    expect(clockedOut.updatedHours[0]?.clockOutAt).toBeTruthy();
    expect(clockedOut.updatedHours[0]?.correctionNote).toBe(
      'Left early for appointment',
    );

    const persistedTarget = service
      .listJobHistoryEntries()
      .find((entry) => entry.id === targetEntry?.id);
    expect(persistedTarget?.status).toBe('completed');
    expect(persistedTarget?.runEndedAt).toBeTruthy();

    const persistedOwner = service
      .listJobHistoryEntries()
      .find((entry) => entry.id === ownerEntry?.id);
    expect(persistedOwner?.status).toBe('scheduled');
    expect(persistedOwner?.runStartedAt).toBeTruthy();
    expect(persistedOwner?.runEndedAt).toBeNull();
    const runningExecution = entriesService.entries.find(
      (entry) => entry.id === 'entry-1',
    )?.execution;
    expect(runningExecution?.status).toBe('running');
    expect(runningExecution?.totalHours).toBeGreaterThan(0);

    await service.endAssignmentRun(ownerEntry?.id ?? '', 'owner');
    const completedExecution = entriesService.entries.find(
      (entry) => entry.id === 'entry-1',
    )?.execution;
    expect(completedExecution?.status).toBe('completed');
    expect(completedExecution?.endedAt).toBeTruthy();
  });

  it('rejects manual mid-run clock-out when entry is not active', async () => {
    await expect(
      service.clockOutAssignmentMember(
        'job-future-1',
        { reason: 'Left' },
        'owner',
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('blocks selecting employees already active on another run', async () => {
    const activeRun = await service.createStartNextJobAssignment(
      {
        jobLabel: 'Active route',
        address: '600 Main St',
        scheduledStart: '2099-03-27T12:00:00.000Z',
        scheduledEnd: '2099-03-27T14:00:00.000Z',
        employeeIds: ['emp-owner'],
      },
      'owner',
    );
    const activeEntryId = activeRun.createdHistory[0]?.id ?? '';
    await service.startAssignmentRun(activeEntryId, 'owner');

    await expect(
      service.createStartNextJobAssignment(
        {
          jobLabel: 'Second route',
          address: '700 Main St',
          scheduledStart: '2099-03-27T15:00:00.000Z',
          scheduledEnd: '2099-03-27T17:00:00.000Z',
          employeeIds: ['emp-owner'],
        },
        'owner',
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('links start-next-job assignments to a saved client job when jobEntryId is provided', async () => {
    const result = await service.createStartNextJobAssignment(
      {
        jobLabel: 'Manual label should be ignored',
        address: 'Manual address should be ignored',
        scheduledStart: '2099-03-25T09:00:00.000Z',
        scheduledEnd: '2099-03-25T11:00:00.000Z',
        employeeIds: ['emp-owner'],
        jobEntryId: 'entry-1',
      },
      'owner',
    );

    const createdHistory = result.createdHistory[0];
    const createdHours = result.createdHours[0];
    expect(createdHistory?.jobEntryId).toBe('entry-1');
    expect(createdHistory?.siteLabel).toBe('Westmount Cedar Hedge');
    expect(createdHistory?.clientNameSnapshot).toBe('Alex Nassif');
    expect(createdHistory?.displayLabel).toBe(
      'Alex Nassif - Westmount Cedar Hedge',
    );
    expect(createdHistory?.address).toBe('1450 Pine Ave W');
    expect(createdHistory?.scheduledStart).toBe('2026-03-20T13:00:00.000Z');
    expect(createdHistory?.scheduledEnd).toBe('2026-03-20T17:00:00.000Z');

    expect(createdHours?.jobEntryId).toBe('entry-1');
    expect(createdHours?.siteLabel).toBe('Westmount Cedar Hedge');
    expect(createdHours?.clientNameSnapshot).toBe('Alex Nassif');
    expect(createdHours?.displayLabel).toBe(
      'Alex Nassif - Westmount Cedar Hedge',
    );
    expect(createdHours?.workDate).toBe('2026-03-20');
  });

  it('starts an accepted calendar job atomically with the crew selected for today', async () => {
    const secondCrewMember = await service.createEmployeeProfile(
      {
        firstName: 'Sam',
        lastName: 'Dispatch',
        phone: '(438) 555-9001',
        role: 'Crew',
        hourlyRate: 25,
      },
      'owner',
    );
    const startedAt = new Date();
    const start = startedAt.toISOString();
    const end = new Date(startedAt.getTime() + 60 * 60 * 1000).toISOString();
    const result = await service.createStartNextJobAssignment(
      {
        jobLabel: 'Ignored linked label',
        address: 'Ignored linked address',
        scheduledStart: start,
        scheduledEnd: end,
        employeeIds: ['emp-owner', 'emp-owner', secondCrewMember.id],
        jobEntryId: 'entry-1',
        startImmediately: true,
      },
      'owner',
    );

    expect(result.runStartedAt).toBeTruthy();
    const history = result.createdHistory[0];
    expect(history?.jobEntryId).toBe('entry-1');
    expect(history?.runStartedAt).toBe(result.runStartedAt);
    expect(history?.scheduledStart).toBe(result.runStartedAt);
    expect(Date.parse(history?.scheduledStart ?? '')).toBeGreaterThanOrEqual(
      startedAt.getTime(),
    );
    expect(
      Date.parse(history?.scheduledEnd ?? '') -
        Date.parse(history?.scheduledStart ?? ''),
    ).toBe(4 * 60 * 60 * 1000);
    expect(result.createdHours[0]?.clockInAt).toBe(result.runStartedAt);
    expect(result.createdHistory).toHaveLength(2);
    expect(result.createdHistory.map((entry) => entry.runStartedAt)).toEqual([
      result.runStartedAt,
      result.runStartedAt,
    ]);
    expect(entriesService.executionStarts.at(-1)).toMatchObject({
      entryId: 'entry-1',
      startedAt: result.runStartedAt,
      crew: [{ employeeId: 'emp-owner' }, { employeeId: secondCrewMember.id }],
    });
    const historyCount = service.listJobHistoryEntries().length;
    await expect(
      service.createStartNextJobAssignment(
        {
          jobLabel: 'Ignored linked label',
          address: 'Ignored linked address',
          scheduledStart: new Date().toISOString(),
          scheduledEnd: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
          employeeIds: ['emp-owner'],
          jobEntryId: 'entry-1',
          startImmediately: true,
        },
        'owner',
      ),
    ).rejects.toThrow('This linked job is already in progress.');
    expect(service.listJobHistoryEntries()).toHaveLength(historyCount);
  });

  it.each(['09:00', '23:00'])(
    'reconciles two clocks, an early exit and finish retries starting at %s UTC',
    async (hour) => {
      const start = Date.parse('2026-07-07T' + hour + ':00Z');
      jest.useFakeTimers({ now: start });
      try {
        const robin = await service.createEmployeeProfile(
          {
            firstName: 'Robin',
            lastName: 'Example',
            phone: '(514) 555-0178',
            role: 'Crew',
            hourlyRate: 25,
          },
          'owner',
        );
        const result = await service.createStartNextJobAssignment(
          {
            jobLabel: 'Synthetic job',
            address: '10 Sample Lane',
            scheduledStart: new Date(start).toISOString(),
            scheduledEnd: new Date(start + 7200000).toISOString(),
            employeeIds: [robin.id, 'emp-owner'],
            jobEntryId: 'entry-1',
            startImmediately: true,
          },
          'owner',
        );
        const [first, last] = result.createdHistory;
        expect(result.createdHours).toHaveLength(2);
        const clocks = () =>
          service
            .listHoursEntries()
            .filter((h) => h.assignmentId === result.assignmentId);
        jest.setSystemTime(start + 5400000);
        await service.clockOutAssignmentMember(
          first.id,
          { reason: 'Synthetic early exit' },
          'owner',
        );
        expect(entriesService.entries[0].execution?.status).toBe('running');
        expect(clocks().find((h) => h.employeeId === robin.id)?.hours).toBe(
          1.5,
        );
        expect(clocks().filter((h) => !h.clockOutAt)).toHaveLength(1);
        jest.setSystemTime(start + 7200000);
        entriesService.failExecutionCompletion = true;
        await expect(
          service.endAssignmentRun(last.id, 'owner'),
        ).rejects.toThrow();
        expect(clocks().filter((h) => !h.clockOutAt)).toHaveLength(1);
        entriesService.failExecutionCompletion = false;
        await service.endAssignmentRun(last.id, 'owner');
        await expect(
          service.endAssignmentRun(last.id, 'owner'),
        ).rejects.toThrow(ConflictException);
        expect(clocks()).toHaveLength(2);
        expect(clocks().every((h) => h.clockOutAt)).toBe(true);
        expect(clocks().reduce((sum, h) => sum + h.hours, 0)).toBe(3.5);
        expect(entriesService.entries[0].execution).toMatchObject({
          status: 'completed',
          totalHours: 3.5,
          startedAt: new Date(start).toISOString(),
          endedAt: new Date(start + 7200000).toISOString(),
        });
        const restarted = new EmployeesService(
          repository,
          entriesService as unknown as EntriesService,
        );
        await restarted.onModuleInit();
        expect(
          restarted.getLifecycleReport({ employeeIds: [robin.id] }).totals
            .totalTracked,
        ).toBe(1);
        expect(
          restarted
            .listStartNextJobReadiness()
            .find((r) => r.employeeId === robin.id),
        ).toMatchObject({ completedHours: 1.5, readinessState: 'available' });
        for (const clock of clocks()) {
          expect(
            restarted
              .listJobHistoryEntries()
              .find((h) => h.id === clock.historyEntryId),
          ).toMatchObject({
            employeeId: clock.employeeId,
            linkedHoursEntryId: clock.id,
            hoursWorked: clock.hours,
            runStartedAt: clock.clockInAt,
            runEndedAt: clock.clockOutAt,
          });
        }
      } finally {
        jest.useRealTimers();
      }
    },
  );

  it('uses the server dispatch time for immediate manual jobs too', async () => {
    const requestedDurationMs = 90 * 60 * 1000;
    const requestedStart = new Date('2099-03-20T13:00:00.000Z');
    const result = await service.createStartNextJobAssignment(
      {
        jobLabel: 'Manual dispatch',
        address: '8 Manual St',
        scheduledStart: requestedStart.toISOString(),
        scheduledEnd: new Date(
          requestedStart.getTime() + requestedDurationMs,
        ).toISOString(),
        employeeIds: ['emp-owner'],
        startImmediately: true,
      },
      'owner',
    );

    expect(result.runStartedAt).toBeTruthy();
    expect(result.createdHistory[0]?.scheduledStart).toBe(result.runStartedAt);
    expect(
      Date.parse(result.createdHistory[0]?.scheduledStart ?? ''),
    ).toBeLessThan(requestedStart.getTime());
    expect(
      Date.parse(result.createdHistory[0]?.scheduledEnd ?? '') -
        Date.parse(result.createdHistory[0]?.scheduledStart ?? ''),
    ).toBe(requestedDurationMs);
    expect(result.createdHours[0]?.workDate).toBe(
      result.runStartedAt?.slice(0, 10),
    );
    expect(result.createdHours[0]?.clockInAt).toBe(result.runStartedAt);
  });

  it('rolls back an immediate manual job if employee persistence fails', async () => {
    const originalHistory = service.listJobHistoryEntries();
    const originalHours = service.listHoursEntries();
    repository.failNextSaves = 1;

    await expect(
      service.createStartNextJobAssignment(
        {
          jobLabel: 'Manual dispatch',
          address: '8 Manual St',
          scheduledStart: '2099-03-20T13:00:00.000Z',
          scheduledEnd: '2099-03-20T14:00:00.000Z',
          employeeIds: ['emp-owner'],
          startImmediately: true,
        },
        'owner',
      ),
    ).rejects.toThrow('Could not persist employee snapshot');

    expect(service.listJobHistoryEntries()).toEqual(originalHistory);
    expect(service.listHoursEntries()).toEqual(originalHours);
    expect(repository.snapshot.history).toEqual(originalHistory);
    expect(repository.snapshot.hours).toEqual(originalHours);
  });

  it('rolls back the crew assignment if linked job execution cannot be started', async () => {
    const originalHistoryCount = service.listJobHistoryEntries().length;
    const originalHoursCount = service.listHoursEntries().length;
    entriesService.failExecutionStart = true;

    await expect(
      service.createStartNextJobAssignment(
        {
          jobLabel: 'Ignored linked label',
          address: 'Ignored linked address',
          scheduledStart: new Date().toISOString(),
          scheduledEnd: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
          employeeIds: ['emp-owner'],
          jobEntryId: 'entry-1',
          startImmediately: true,
        },
        'owner',
      ),
    ).rejects.toThrow('Could not sync running status');

    expect(service.listJobHistoryEntries()).toHaveLength(originalHistoryCount);
    expect(service.listHoursEntries()).toHaveLength(originalHoursCount);
    expect(repository.snapshot.history).toHaveLength(originalHistoryCount);
    expect(
      entriesService.entries.find((entry) => entry.id === 'entry-1')?.execution,
    ).toBeUndefined();
  });

  it('rejects open and unscheduled linked jobs before creating crew history', async () => {
    entriesService.entries.push({
      id: 'entry-open',
      createdAt: '2026-03-20T10:00:00.000Z',
      variant: 'warm-lead',
      form: {
        firstName: 'Taylor',
        lastName: 'Lead',
        address: '1 New St',
        phone: '4385550100',
        jobType: 'Hedge trim',
        jobValue: '250',
      },
      hedges: {},
      calendar: {
        start: '2099-03-20T13:00:00.000Z',
        end: '2099-03-20T14:00:00.000Z',
      },
    });
    entriesService.entries.push({
      id: 'entry-no-date',
      createdAt: '2026-03-20T10:00:00.000Z',
      variant: 'customer',
      form: {
        firstName: 'Casey',
        lastName: 'Customer',
        address: '2 New St',
        phone: '4385550101',
        jobType: 'Hedge trim',
        jobValue: '250',
      },
      hedges: {},
    });
    const originalHistoryCount = service.listJobHistoryEntries().length;
    const basePayload = {
      jobLabel: 'Linked job',
      address: '1 New St',
      scheduledStart: '2099-03-20T13:00:00.000Z',
      scheduledEnd: '2099-03-20T14:00:00.000Z',
      employeeIds: ['emp-owner'],
    };

    await expect(
      service.createStartNextJobAssignment(
        { ...basePayload, jobEntryId: 'entry-open' },
        'owner',
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      service.createStartNextJobAssignment(
        { ...basePayload, jobEntryId: 'entry-no-date' },
        'owner',
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(service.listJobHistoryEntries()).toHaveLength(originalHistoryCount);
  });

  it('requires continuity metadata when creating assignments from completed linked jobs', async () => {
    await expect(
      service.createStartNextJobAssignment(
        {
          jobLabel: 'Completed job follow-up',
          address: '500 Park Ave',
          scheduledStart: '2099-03-26T09:00:00.000Z',
          scheduledEnd: '2099-03-26T11:00:00.000Z',
          employeeIds: ['emp-owner'],
          jobEntryId: 'entry-completed',
        },
        'owner',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('creates a continuity segment linked to the latest completed history record', async () => {
    const result = await service.createStartNextJobAssignment(
      {
        jobLabel: 'Completed job follow-up',
        address: '500 Park Ave',
        scheduledStart: '2099-03-26T09:00:00.000Z',
        scheduledEnd: '2099-03-26T11:00:00.000Z',
        employeeIds: ['emp-owner'],
        jobEntryId: 'entry-completed',
        continuityCategory: 'issue_return',
        continuityReason: 'Client reported a missed section.',
      },
      'owner',
    );

    const createdHistory = result.createdHistory[0];
    const createdHours = result.createdHours[0];
    expect(createdHistory?.jobEntryId).toBe('entry-completed');
    expect(createdHistory?.continuitySourceHistoryEntryId).toBe(
      'job-completed',
    );
    expect(createdHistory?.continuityCategory).toBe('issue_return');
    expect(createdHistory?.continuityReason).toBe(
      'Client reported a missed section.',
    );
    expect(createdHours?.correctionNote).toContain('Continuity (Issue return)');
  });

  it('rejects conflicting or invalid start-next-job assignment payloads', async () => {
    await expect(
      service.createStartNextJobAssignment(
        {
          jobLabel: '',
          address: '',
          scheduledStart: '',
          scheduledEnd: '',
          employeeIds: [],
        },
        'owner',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      service.createStartNextJobAssignment(
        {
          jobLabel: 'Overlap route',
          address: '2331 Sherbrooke',
          scheduledStart: '2099-03-24T14:30:00.000Z',
          scheduledEnd: '2099-03-24T15:30:00.000Z',
          employeeIds: ['emp-owner'],
        },
        'owner',
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    await expect(
      service.createStartNextJobAssignment(
        {
          jobLabel: 'Inactive route',
          address: '4100 Daniel-Johnson',
          scheduledStart: '2099-03-25T12:00:00.000Z',
          scheduledEnd: '2099-03-25T14:00:00.000Z',
          employeeIds: ['emp-inactive'],
        },
        'owner',
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    await expect(
      service.createStartNextJobAssignment(
        {
          jobLabel: 'Linked route',
          address: '4100 Daniel-Johnson',
          scheduledStart: '2099-03-25T12:00:00.000Z',
          scheduledEnd: '2099-03-25T14:00:00.000Z',
          employeeIds: ['emp-owner'],
          jobEntryId: 'missing-entry',
        },
        'owner',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('marks scheduled history entries as completed and refreshes readiness totals', async () => {
    const completed = await service.completeJobHistoryEntry(
      'job-future-1',
      'manager',
    );

    expect(completed.status).toBe('completed');
    const updatedHistory = service
      .listJobHistoryEntries()
      .find((entry) => entry.id === 'job-future-1');
    expect(updatedHistory?.status).toBe('completed');

    const readiness = service
      .listStartNextJobReadiness()
      .find((entry) => entry.employeeId === 'emp-owner');
    expect(readiness?.scheduledJobsCount).toBe(1);
    expect(readiness?.completedJobsCount).toBe(2);
  });

  it('rejects complete action for missing or already completed history entries', async () => {
    await expect(
      service.completeJobHistoryEntry('missing-entry', 'owner'),
    ).rejects.toBeInstanceOf(NotFoundException);

    await expect(
      service.completeJobHistoryEntry('job-completed', 'owner'),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('updates scheduled assignment history and linked hours entries', async () => {
    const created = await service.createStartNextJobAssignment(
      {
        jobLabel: 'Morning route',
        address: '1450 Pine Ave W',
        scheduledStart: '2099-03-25T09:00:00.000Z',
        scheduledEnd: '2099-03-25T11:00:00.000Z',
        employeeIds: ['emp-owner'],
      },
      'owner',
    );
    const entryId = created.createdHistory[0]?.id;
    expect(entryId).toBeTruthy();

    const updated = await service.updateScheduledHistoryEntry(
      entryId,
      {
        siteLabel: 'Morning route updated',
        address: '1452 Pine Ave W',
        scheduledStart: '2099-03-25T10:00:00.000Z',
        scheduledEnd: '2099-03-25T12:30:00.000Z',
      },
      'manager',
    );

    expect(updated.siteLabel).toBe('Morning route updated');
    expect(updated.address).toBe('1452 Pine Ave W');
    expect(updated.hoursWorked).toBe(2.5);

    const linkedHours = service
      .listHoursEntries()
      .find((entry) => entry.historyEntryId === entryId);
    expect(linkedHours?.siteLabel).toBe('Morning route updated');
    expect(linkedHours?.workDate).toBe('2099-03-25');
    expect(linkedHours?.hours).toBe(2.5);
    expect(linkedHours?.updatedByRole).toBe('manager');
  });

  it('updates completed history entries when patch is valid', async () => {
    const updated = await service.updateScheduledHistoryEntry(
      'job-completed',
      {
        siteLabel: 'Westmount revised',
        address: '1452 Pine Ave W',
        scheduledStart: '2026-03-19T12:00:00.000Z',
        scheduledEnd: '2026-03-19T16:30:00.000Z',
      },
      'owner',
    );

    expect(updated.status).toBe('completed');
    expect(updated.siteLabel).toBe('Westmount revised');
    expect(updated.address).toBe('1452 Pine Ave W');
    expect(updated.hoursWorked).toBe(4.5);
  });

  it('cancels scheduled assignment history and removes linked hours entries', async () => {
    const created = await service.createStartNextJobAssignment(
      {
        jobLabel: 'Evening route',
        address: '2200 Parc Ave',
        scheduledStart: '2099-03-26T09:00:00.000Z',
        scheduledEnd: '2099-03-26T10:00:00.000Z',
        employeeIds: ['emp-owner'],
      },
      'owner',
    );
    const entryId = created.createdHistory[0]?.id;
    const linkedHoursId = created.createdHours[0]?.id;

    const cancelled = await service.cancelScheduledHistoryEntry(
      entryId,
      'owner',
    );
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.linkedHoursEntryId).toBeNull();

    expect(
      service.listHoursEntries().some((entry) => entry.id === linkedHoursId),
    ).toBe(false);
  });

  it('rejects invalid history edit/cancel transitions', async () => {
    await expect(
      service.cancelScheduledHistoryEntry('job-completed', 'owner'),
    ).rejects.toBeInstanceOf(ConflictException);

    await expect(
      service.updateScheduledHistoryEntry(
        'missing-entry',
        {
          siteLabel: 'x',
          address: 'y',
          scheduledStart: '2099-03-25T09:00:00.000Z',
          scheduledEnd: '2099-03-25T10:00:00.000Z',
        },
        'owner',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);

    const created = await service.createStartNextJobAssignment(
      {
        jobLabel: 'Cancelled route',
        address: '111 Test St',
        scheduledStart: '2099-03-30T09:00:00.000Z',
        scheduledEnd: '2099-03-30T10:00:00.000Z',
        employeeIds: ['emp-owner'],
      },
      'owner',
    );
    const cancelledId = created.createdHistory[0]?.id ?? '';
    await service.cancelScheduledHistoryEntry(cancelledId, 'owner');

    await expect(
      service.updateScheduledHistoryEntry(
        cancelledId,
        {
          siteLabel: 'x',
          address: 'y',
          scheduledStart: '2099-03-30T10:00:00.000Z',
          scheduledEnd: '2099-03-30T11:00:00.000Z',
        },
        'owner',
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('reassigns scheduled entries and linked assignment hours to another active employee', async () => {
    await service.createEmployeeProfile(
      {
        firstName: 'Lina',
        lastName: 'Sarkis',
        phone: '(438) 777-7777',
        email: 'lina@ecocutqc.com',
        role: 'Crew',
        hourlyRate: 28,
      },
      'owner',
    );
    const target = service
      .listRoster()
      .find((employee) => employee.fullName === 'Lina Sarkis');
    expect(target).toBeTruthy();

    const created = await service.createStartNextJobAssignment(
      {
        jobLabel: 'North route',
        address: '500 Main St',
        scheduledStart: '2099-03-28T09:00:00.000Z',
        scheduledEnd: '2099-03-28T11:00:00.000Z',
        employeeIds: ['emp-owner'],
      },
      'owner',
    );
    const historyId = created.createdHistory[0]?.id;

    const reassigned = await service.reassignScheduledHistoryEntry(
      historyId,
      { employeeId: target?.id ?? '' },
      'manager',
    );

    expect(reassigned.employeeId).toBe(target?.id);
    const persistedHistory = service
      .listJobHistoryEntries()
      .find((entry) => entry.id === historyId);
    expect(persistedHistory?.employeeId).toBe(target?.id);

    const linkedHours = service
      .listHoursEntries()
      .find((entry) => entry.historyEntryId === historyId);
    expect(linkedHours?.employeeId).toBe(target?.id);
    expect(linkedHours?.updatedByRole).toBe('manager');
  });

  it('rejects reassignment to same/inactive/conflicting employees', async () => {
    const created = await service.createStartNextJobAssignment(
      {
        jobLabel: 'North route',
        address: '500 Main St',
        scheduledStart: '2099-03-28T09:00:00.000Z',
        scheduledEnd: '2099-03-28T11:00:00.000Z',
        employeeIds: ['emp-owner'],
      },
      'owner',
    );
    const historyId = created.createdHistory[0]?.id;

    await expect(
      service.reassignScheduledHistoryEntry(
        historyId,
        { employeeId: 'emp-owner' },
        'owner',
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    await expect(
      service.reassignScheduledHistoryEntry(
        historyId,
        { employeeId: 'emp-inactive' },
        'owner',
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    await service.createEmployeeProfile(
      {
        firstName: 'Ben',
        lastName: 'Crew',
        phone: '(438) 666-6666',
        email: 'ben@ecocutqc.com',
        role: 'Crew',
        hourlyRate: 26,
      },
      'owner',
    );
    const target = service
      .listRoster()
      .find((employee) => employee.fullName === 'Ben Crew');
    expect(target).toBeTruthy();

    await service.createStartNextJobAssignment(
      {
        jobLabel: 'Blocking route',
        address: '88 Block St',
        scheduledStart: '2099-03-28T10:00:00.000Z',
        scheduledEnd: '2099-03-28T12:00:00.000Z',
        employeeIds: [target?.id ?? ''],
      },
      'owner',
    );

    await expect(
      service.reassignScheduledHistoryEntry(
        historyId,
        { employeeId: target?.id ?? '' },
        'owner',
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
