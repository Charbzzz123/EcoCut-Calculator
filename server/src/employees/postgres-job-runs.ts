import { ConflictException, NotFoundException } from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import type { Pool, PoolClient } from 'pg';
import {
  withOwnerCompanyTransaction,
  type CompanyScope,
} from '../postgres/company-transaction';
import { EntriesService } from '../entries/entries.service';
import { companyZone } from '../entries/postgres-dispatch';
import type { StoredEntry } from '../entries/entries.types';
import { computeReadiness } from './crew-readiness';
import {
  buildLifecycleReport,
  type EmployeeLifecycleReportFilters,
} from './crew-lifecycle-report';
import type { CreateStartNextJobAssignmentDto } from './dto/create-start-next-job-assignment.dto';
import type { CreateEmployeeDto } from './dto/create-employee.dto';
import type { CreateClockActionDto } from './dto/create-clock-action.dto';
import type { CreateHoursEntryDto } from './dto/create-hours-entry.dto';
import type { ReassignScheduledHistoryDto } from './dto/reassign-scheduled-history.dto';
import type { UpdateScheduledHistoryDto } from './dto/update-scheduled-history.dto';
import type { UpdateEmployeeDto } from './dto/update-employee.dto';
import type { UpdateHoursEntryDto } from './dto/update-hours-entry.dto';
import {
  createRosterProfile,
  requireRosterEmployee,
  updateRosterProfile,
} from './employee-profile';
import { EmployeesService } from './employees.service';
import { listLoggedJobOptions } from './logged-job-options';
import type {
  EmployeeHoursRecord,
  EmployeeJobHistoryRecord,
  EmployeeProfileRecord,
  EmployeeRosterStatus,
  EmployeeStartNextJobAssignmentResult,
  EmployeesSnapshot,
} from './employees.types';

export type RosterChange =
  | { type: 'create'; profile: CreateEmployeeDto }
  | { type: 'edit'; employeeId: string; profile: UpdateEmployeeDto }
  | { type: 'status'; employeeId: string; status: EmployeeRosterStatus };

export function applyPostgresRosterChange(
  pool: Pool,
  scope: CompanyScope,
  change: RosterChange,
) {
  return withOwnerCompanyTransaction(pool, scope, 'write', async (client) => {
    const roster = await loadCrewCollection(client, scope.companyId, 'roster');
    if (change.type === 'create') {
      const profile = createRosterProfile(roster, change.profile);
      await client.query(
        `INSERT INTO crm_crew.roster (company_id, id, hourly_rate, status, legacy_record)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          scope.companyId,
          profile.id,
          profile.hourlyRate,
          profile.status,
          profile,
        ],
      );
      return profile;
    }

    const existing = requireRosterEmployee(roster, change.employeeId);
    const profile =
      change.type === 'edit'
        ? updateRosterProfile(roster, change.employeeId, change.profile)
        : { ...existing, status: change.status };
    if (!isDeepStrictEqual(existing, profile)) {
      const { rowCount } = await client.query(
        `UPDATE crm_crew.roster SET hourly_rate = $3, status = $4, legacy_record = $5
         WHERE company_id = $1 AND id = $2`,
        [
          scope.companyId,
          profile.id,
          profile.hourlyRate,
          profile.status,
          profile,
        ],
      );
      if (rowCount !== 1)
        throw new NotFoundException('Employee profile is unavailable.');
    }
    return profile;
  });
}

type JobRunAction =
  | { type: 'clock'; payload: CreateClockActionDto }
  | { type: 'log-hours'; payload: CreateHoursEntryDto }
  | { type: 'edit-hours'; hoursId: string; payload: UpdateHoursEntryDto }
  | { type: 'remove-hours'; hoursId: string }
  | { type: 'create'; payload: CreateStartNextJobAssignmentDto }
  | { type: 'start'; historyId: string }
  | {
      type: 'finish';
      historyId: string;
      completionNote?: string | null;
      activeIds?: string[];
    }
  | {
      type: 'clock-out';
      historyId: string;
      reason?: string;
      activeIds?: string[];
    }
  | { type: 'schedule'; historyId: string; patch: UpdateScheduledHistoryDto }
  | { type: 'cancel'; historyId: string }
  | { type: 'complete'; historyId: string }
  | {
      type: 'reassign';
      historyId: string;
      payload: ReassignScheduledHistoryDto;
    };

function runJobAction(employees: EmployeesService, action: JobRunAction) {
  switch (action.type) {
    case 'clock':
      return employees.recordClockAction(action.payload, 'owner');
    case 'log-hours':
      return employees.createHoursEntry(action.payload, 'owner');
    case 'edit-hours':
      return employees.updateHoursEntry(
        action.hoursId,
        action.payload,
        'owner',
      );
    case 'remove-hours':
      return employees.removeHoursEntry(action.hoursId, 'owner');
    case 'create':
      return employees.createStartNextJobAssignment(action.payload, 'owner');
    case 'start':
      return employees.startAssignmentRun(action.historyId, 'owner');
    case 'finish':
      return employees.endAssignmentRun(
        action.historyId,
        'owner',
        action.completionNote,
      );
    case 'clock-out':
      return employees.clockOutAssignmentMember(
        action.historyId,
        { reason: action.reason },
        'owner',
      );
    case 'schedule':
      return employees.updateScheduledHistoryEntry(
        action.historyId,
        action.patch,
        'owner',
      );
    case 'cancel':
      return employees.cancelScheduledHistoryEntry(action.historyId, 'owner');
    case 'complete':
      return employees.completeJobHistoryEntry(action.historyId, 'owner');
    case 'reassign':
      return employees.reassignScheduledHistoryEntry(
        action.historyId,
        action.payload,
        'owner',
      );
  }
}

export function readPostgresJobHistory(
  pool: Pool,
  scope: CompanyScope,
  historyId: string,
) {
  return withOwnerCompanyTransaction(pool, scope, 'read', async (client) => {
    const { rows } = await client.query<{ record: EmployeeJobHistoryRecord }>(
      `SELECT legacy_record AS record
       FROM crm_crew.history
       WHERE company_id = $1 AND id = $2`,
      [scope.companyId, historyId],
    );
    if (!rows[0]) throw new NotFoundException('Job history record not found.');
    return rows[0].record;
  });
}

interface CrewRecords {
  history: EmployeeJobHistoryRecord;
  roster: EmployeeProfileRecord;
  hours: EmployeeHoursRecord;
}

export type CrewCollection = keyof CrewRecords;

const crewTables = {
  history: 'crm_crew.history',
  roster: 'crm_crew.roster',
  hours: 'crm_crew.hours',
} satisfies Record<CrewCollection, string>;

export function listPostgresCrewRecords<Collection extends CrewCollection>(
  pool: Pool,
  scope: CompanyScope,
  collection: Collection,
  limit: number,
  after: string | null,
) {
  return withOwnerCompanyTransaction(pool, scope, 'read', async (client) => {
    const { rows } = await client.query<{
      id: string;
      record: CrewRecords[Collection];
    }>(
      `SELECT id, legacy_record AS record
       FROM ${crewTables[collection]}
       WHERE company_id = $1 AND ($2::text IS NULL OR id > $2)
       ORDER BY id
       LIMIT $3`,
      [scope.companyId, after, limit + 1],
    );
    const page = rows.slice(0, limit);
    return {
      records: page.map(({ record }) => record),
      nextCursor: rows.length > limit ? page[limit - 1].id : null,
    };
  });
}

export function applyPostgresJobRun(
  pool: Pool,
  scope: CompanyScope,
  action: JobRunAction,
) {
  const maintainingManualHours =
    action.type === 'edit-hours' || action.type === 'remove-hours';
  return withOwnerCompanyTransaction(pool, scope, 'write', async (client) => {
    // Booking edits share this company write lock. The separate development
    // board also supports manual dispatch without a booking revision.
    if (
      action.type === 'create' &&
      action.payload.expectedBookingRevision !== undefined
    ) {
      const { jobEntryId, expectedBookingRevision } = action.payload;
      const current = await client.query(
        `SELECT 1 FROM crm_entries.jobs
         WHERE company_id=$1 AND opportunity_id=$2 AND calendar IS NOT NULL
           AND calendar_revision=$3::bigint
           AND (calendar->>'end')::timestamptz > statement_timestamp()
           AND ((calendar->>'start')::timestamptz <= statement_timestamp()
             OR ($4::boolean AND timezone(${companyZone}, (calendar->>'start')::timestamptz)::date
                = timezone(${companyZone}, statement_timestamp())::date))`,
        [
          scope.companyId,
          jobEntryId,
          expectedBookingRevision,
          action.payload.confirmEarlyStart === true,
        ],
      );
      if (current.rowCount !== 1) {
        throw new ConflictException(
          'Review the booking date and time before starting.',
        );
      }
    }
    const loadedEntries = await loadEntries(client, scope.companyId);
    const loadedCrew = await loadCrew(client, scope.companyId);
    if (
      (action.type === 'finish' || action.type === 'clock-out') &&
      action.activeIds
    ) {
      const run = loadedCrew.history.find(
        (h) => h.id === action.historyId,
      )?.assignmentId;
      const live = loadedCrew.history
        .filter(
          (h) =>
            h.assignmentId === run &&
            h.status === 'scheduled' &&
            h.runStartedAt &&
            !h.runEndedAt,
        )
        .map((h) => h.id);
      if (
        !run ||
        !live.includes(action.historyId) ||
        !isDeepStrictEqual(live.sort(), [...action.activeIds].sort()) ||
        (action.type === 'clock-out' && live.length < 2)
      )
        throw new ConflictException('Crew changed. Review the current run.');
    }
    let entries = loadedEntries;
    let crew = loadedCrew;
    const entriesService = new EntriesService({
      loadEntries: () => Promise.resolve(loadedEntries),
      saveEntries: (next) => {
        entries = next;
        return Promise.resolve();
      },
    });
    await entriesService.onModuleInit();
    const employees = new EmployeesService(
      {
        loadSnapshot: () => Promise.resolve(loadedCrew),
        saveSnapshot: (next) => {
          crew = next;
          return Promise.resolve();
        },
      },
      entriesService,
    );
    await employees.onModuleInit();
    const originalEntries = entriesService.listEntries();
    const originalCrew = {
      roster: employees.listRoster(),
      hours: employees.listHoursEntries(),
      history: employees.listJobHistoryEntries(),
    };
    if (maintainingManualHours) {
      assertEditableManualHours(originalCrew, action.hoursId);
    }
    const result = await runJobAction(employees, action);
    if (result && 'createdHistory' in result) {
      await insertAssignment(client, scope.companyId, result);
    }
    const reassigning = action.type === 'reassign';
    if (reassigning) {
      await client.query(
        'SET CONSTRAINTS crm_crew.hours_company_id_history_id_employee_id_fkey DEFERRED',
      );
    }
    await saveChanges(
      client,
      scope.companyId,
      originalEntries,
      entries,
      originalCrew,
      crew,
      action,
    );
    if (action.type === 'cancel') {
      const remainingHours = new Set(crew.hours.map(({ id }) => id));
      const removedHours = originalCrew.hours
        .filter(({ id }) => !remainingHours.has(id))
        .map(({ id }) => id);
      if (removedHours.length > 0) {
        await client.query(
          `UPDATE crm_crew.history SET linked_hours_id = NULL
         WHERE company_id = $1 AND id = $2 AND linked_hours_id = ANY($3::text[])`,
          [scope.companyId, action.historyId, removedHours],
        );
        const { rowCount } = await client.query(
          'DELETE FROM crm_crew.hours WHERE company_id = $1 AND id = ANY($2::text[])',
          [scope.companyId, removedHours],
        );
        if (rowCount !== removedHours.length) {
          throw new Error('Pending assignment hours could not be removed.');
        }
      }
    }
    if (maintainingManualHours) {
      if (action.type === 'remove-hours') {
        const { rowCount } = await client.query(
          'DELETE FROM crm_crew.hours WHERE company_id = $1 AND id = $2',
          [scope.companyId, action.hoursId],
        );
        if (rowCount !== 1)
          throw new ConflictException('Manual hours could not be removed.');
      }
      const remainingHistory = new Set(crew.history.map(({ id }) => id));
      const removedHistory = originalCrew.history.filter(
        ({ id }) => !remainingHistory.has(id),
      );
      for (const row of removedHistory) {
        const { rowCount } = await client.query(
          'DELETE FROM crm_crew.history WHERE company_id = $1 AND id = $2 AND linked_hours_id = $3',
          [scope.companyId, row.id, action.hoursId],
        );
        if (rowCount !== 1)
          throw new ConflictException(
            'Linked hours history could not be removed.',
          );
      }
    }
    return result;
  }).catch((error: unknown) => {
    if (
      maintainingManualHours &&
      error &&
      typeof error === 'object' &&
      'code' in error &&
      error.code === '23503'
    ) {
      throw new ConflictException(
        'These hours are referenced by other job records.',
      );
    }
    throw error;
  });
}

function assertEditableManualHours(crew: EmployeesSnapshot, hoursId: string) {
  const hours = crew.hours.find(({ id }) => id === hoursId);
  if (!hours) throw new NotFoundException('Hours entry not found.');
  if (
    hours.source !== 'manual' ||
    hours.assignmentId ||
    hours.clockInAt != null ||
    hours.clockOutAt != null
  ) {
    throw new ConflictException(
      'Only manual hours without clock activity can be edited or removed here.',
    );
  }
  const linked = crew.history.filter(
    (row) =>
      row.id === hours.historyEntryId || row.linkedHoursEntryId === hoursId,
  );
  if (
    linked.length > 1 ||
    linked.some(
      (row) =>
        row.id !== hours.historyEntryId ||
        row.linkedHoursEntryId !== hoursId ||
        row.status !== 'completed' ||
        row.assignmentId ||
        row.runStartedAt != null,
    )
  ) {
    throw new ConflictException(
      'These hours are linked to other crew history.',
    );
  }
}

async function insertAssignment(
  client: PoolClient,
  companyId: string,
  assignment: EmployeeStartNextJobAssignmentResult,
) {
  await client.query(
    'INSERT INTO crm_crew.assignments (company_id, id, job_id) VALUES ($1, $2, $3)',
    [
      companyId,
      assignment.assignmentId,
      assignment.createdHistory[0]?.jobEntryId ?? null,
    ],
  );
}

async function insertCrewHistory(
  client: PoolClient,
  companyId: string,
  row: EmployeeJobHistoryRecord,
) {
  await client.query(
    `INSERT INTO crm_crew.history
       (company_id, id, employee_id, job_id, assignment_id, continuity_id,
        linked_hours_id, hours_worked, status, legacy_record)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      companyId,
      row.id,
      row.employeeId,
      row.jobEntryId,
      row.assignmentId,
      row.continuitySourceHistoryEntryId,
      row.linkedHoursEntryId,
      row.hoursWorked,
      row.status,
      row,
    ],
  );
}

async function insertCrewHours(
  client: PoolClient,
  companyId: string,
  row: EmployeeHoursRecord,
) {
  await client.query(
    `INSERT INTO crm_crew.hours
       (company_id, id, employee_id, job_id, assignment_id, history_id,
        hours, work_date, source, legacy_record)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      companyId,
      row.id,
      row.employeeId,
      row.jobEntryId,
      row.assignmentId,
      row.historyEntryId,
      row.hours,
      row.workDate,
      row.source,
      row,
    ],
  );
}

async function loadEntries(client: PoolClient, companyId: string) {
  const { rows } = await client.query<{ entry: StoredEntry }>(
    `SELECT o.legacy_entry || jsonb_build_object(
       'salesStatus', o.sales_status, 'execution', j.execution, 'calendar', j.calendar
     ) AS entry
     FROM crm_entries.opportunities o
     LEFT JOIN crm_entries.jobs j ON (j.company_id, j.opportunity_id) = (o.company_id, o.id)
     WHERE o.company_id = $1`,
    [companyId],
  );
  return rows.map(({ entry }) => entry);
}

export function readPostgresJobOptions(pool: Pool, scope: CompanyScope) {
  return withOwnerCompanyTransaction(pool, scope, 'read', async (client) => {
    const entries = await loadEntries(client, scope.companyId);
    const history = await loadCrewCollection(
      client,
      scope.companyId,
      'history',
    );
    return listLoggedJobOptions(entries, history);
  });
}

export function readPostgresCrewReadiness(pool: Pool, scope: CompanyScope) {
  return readRosterAndHistory(pool, scope, computeReadiness);
}

export function readPostgresLifecycleReport(
  pool: Pool,
  scope: CompanyScope,
  filters: EmployeeLifecycleReportFilters,
) {
  return readRosterAndHistory(pool, scope, (roster, history) =>
    buildLifecycleReport(roster, history, filters),
  );
}

function readRosterAndHistory<T>(
  pool: Pool,
  scope: CompanyScope,
  summarize: (
    roster: EmployeeProfileRecord[],
    history: EmployeeJobHistoryRecord[],
  ) => T,
) {
  return withOwnerCompanyTransaction(pool, scope, 'read', async (client) => {
    const roster = await loadCrewCollection(client, scope.companyId, 'roster');
    const history = await loadCrewCollection(
      client,
      scope.companyId,
      'history',
    );
    return summarize(roster, history);
  });
}

async function loadCrewCollection<Collection extends CrewCollection>(
  client: PoolClient,
  companyId: string,
  collection: Collection,
): Promise<CrewRecords[Collection][]> {
  const { rows } = await client.query<{
    legacy_record: CrewRecords[Collection];
  }>(
    `SELECT legacy_record FROM ${crewTables[collection]} WHERE company_id = $1 ORDER BY id`,
    [companyId],
  );
  return rows.map(({ legacy_record }) => legacy_record);
}

async function loadCrew(
  client: PoolClient,
  companyId: string,
): Promise<EmployeesSnapshot> {
  return {
    roster: await loadCrewCollection(client, companyId, 'roster'),
    hours: await loadCrewCollection(client, companyId, 'hours'),
    history: await loadCrewCollection(client, companyId, 'history'),
  };
}

function changed<T extends { id: string }>(before: T[], after: T[]): T[] {
  const prior = new Map(before.map((row) => [row.id, row]));
  return after.filter((row) => !isDeepStrictEqual(prior.get(row.id), row));
}

async function saveChanges(
  client: PoolClient,
  companyId: string,
  originalEntries: StoredEntry[],
  entries: StoredEntry[],
  originalCrew: EmployeesSnapshot,
  crew: EmployeesSnapshot,
  action: JobRunAction,
) {
  const reassigning = action.type === 'reassign';
  const editingHours = action.type === 'edit-hours';
  const historyFields = reassigning
    ? ', employee_id = $6'
    : editingHours
      ? ', job_id = $6'
      : '';
  const hoursFields = reassigning
    ? ', employee_id = $6'
    : editingHours
      ? ', job_id = $6, history_id = $7'
      : '';
  async function update(sql: string, id: string, values: unknown[]) {
    const { rowCount } = await client.query(sql, [companyId, id, ...values]);
    if (rowCount !== 1) throw new Error('Job run record is unavailable.');
  }

  for (const entry of changed(originalEntries, entries)) {
    await update(
      'UPDATE crm_entries.jobs SET execution = $3 WHERE company_id = $1 AND opportunity_id = $2',
      entry.id,
      [entry.execution],
    );
  }
  for (const row of changed(originalCrew.roster, crew.roster)) {
    await update(
      'UPDATE crm_crew.roster SET legacy_record = $3 WHERE company_id = $1 AND id = $2',
      row.id,
      [row],
    );
  }
  const existingHistory = new Set(originalCrew.history.map(({ id }) => id));
  for (const row of changed(originalCrew.history, crew.history)) {
    if (!existingHistory.has(row.id)) {
      await insertCrewHistory(client, companyId, row);
      continue;
    }
    await update(
      `UPDATE crm_crew.history SET legacy_record = $3, status = $4, hours_worked = $5${historyFields}
       WHERE company_id = $1 AND id = $2`,
      row.id,
      reassigning
        ? [row, row.status, row.hoursWorked, row.employeeId]
        : editingHours
          ? [row, row.status, row.hoursWorked, row.jobEntryId]
          : [row, row.status, row.hoursWorked],
    );
  }
  const existingHours = new Set(originalCrew.hours.map(({ id }) => id));
  for (const row of changed(originalCrew.hours, crew.hours)) {
    if (!existingHours.has(row.id)) {
      await insertCrewHours(client, companyId, row);
      continue;
    }
    await update(
      `UPDATE crm_crew.hours SET legacy_record = $3, hours = $4, work_date = $5${hoursFields}
       WHERE company_id = $1 AND id = $2`,
      row.id,
      reassigning
        ? [row, row.hours, row.workDate, row.employeeId]
        : editingHours
          ? [row, row.hours, row.workDate, row.jobEntryId, row.historyEntryId]
          : [row, row.hours, row.workDate],
    );
  }
}
