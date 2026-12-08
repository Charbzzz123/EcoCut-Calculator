const {
  EntriesImportError,
  readEntriesSnapshot,
  timestamp,
} = require('./entries-snapshot.cjs');

const id = (value) => typeof value === 'string' && value.trim().length > 0;
const amount = (value) => Number.isFinite(value) && value >= 0;
const optionalDate = (value) => value == null || timestamp(value);
const linkedId = (value) => value == null || id(value);

function rowsById(rows, label) {
  if (!Array.isArray(rows))
    throw new EntriesImportError('Missing ' + label + ' array.');
  const index = new Map();
  for (const row of rows) {
    if (!id(row?.id) || index.has(row.id)) {
      throw new EntriesImportError('Missing or duplicate ID in ' + label + '.');
    }
    index.set(row.id, row);
  }
  return index;
}

function mapCrew(crew, jobs) {
  const empty = { roster: [], history: [], hours: [], assignments: [] };
  if (crew === null) return empty;

  const roster = rowsById(crew.roster, 'roster');
  const history = rowsById(crew.history, 'history');
  const hours = rowsById(crew.hours, 'hours');
  const jobIds = new Set(jobs.map((job) => job.opportunity_id));
  const assignments = new Map();

  function common(row, stop) {
    const { employeeId, jobEntryId, assignmentId } = row;
    if (!roster.has(employeeId)) stop('Missing employee');
    if (jobEntryId != null && !jobIds.has(jobEntryId)) stop('Missing job');
    if (!linkedId(assignmentId)) stop('Invalid assignment ID');
    const jobId = jobEntryId ?? null;
    if (assignmentId != null) {
      const prior = assignments.get(assignmentId);
      if (prior && prior.job_id !== jobId)
        stop('Assignment refers to different jobs');
      assignments.set(assignmentId, { id: assignmentId, job_id: jobId });
    }
    return {
      id: row.id,
      employee_id: employeeId,
      job_id: jobId,
      assignment_id: assignmentId ?? null,
      legacy_record: row,
    };
  }

  function project(index, label, transform) {
    return [...index.values()].map((row, position) =>
      transform(row, (reason) => {
        throw new EntriesImportError(
          reason + ' at ' + label + ' row ' + (position + 1) + '.',
        );
      }),
    );
  }

  function checkLink(row, target, stop) {
    if (
      !target ||
      target.employeeId !== row.employeeId ||
      (target.jobEntryId ?? null) !== (row.jobEntryId ?? null) ||
      (target.assignmentId ?? null) !== (row.assignmentId ?? null)
    ) {
      stop('Invalid history and hours link');
    }
  }

  const result = {
    roster: project(roster, 'roster', (row, stop) => {
      if (
        typeof row.fullName !== 'string' ||
        !row.fullName.trim() ||
        !amount(row.hourlyRate) ||
        !['active', 'inactive'].includes(row.status) ||
        !optionalDate(row.lastActivityAt)
      )
        stop('Invalid employee profile');
      return {
        id: row.id,
        hourly_rate: row.hourlyRate,
        status: row.status,
        legacy_record: row,
      };
    }),
    history: project(history, 'history', (row, stop) => {
      const { scheduledStart, scheduledEnd, runStartedAt, runEndedAt } = row;
      if (
        !timestamp(scheduledStart) ||
        !timestamp(scheduledEnd) ||
        Date.parse(scheduledEnd) <= Date.parse(scheduledStart) ||
        !optionalDate(runStartedAt) ||
        !optionalDate(runEndedAt) ||
        (runStartedAt != null &&
          runEndedAt != null &&
          Date.parse(runEndedAt) < Date.parse(runStartedAt)) ||
        !amount(row.hoursWorked) ||
        !['scheduled', 'completed', 'cancelled'].includes(row.status)
      ) {
        stop('Invalid job history');
      }
      const continuity = row.continuitySourceHistoryEntryId ?? null;
      if (
        continuity !== null &&
        (!history.has(continuity) || continuity === row.id)
      )
        stop('Invalid continuity link');
      if (row.linkedHoursEntryId != null) {
        const target = hours.get(row.linkedHoursEntryId);
        checkLink(row, target, stop);
        if (target.historyEntryId != null && target.historyEntryId !== row.id)
          stop('Conflicting hours link');
      }
      return {
        ...common(row, stop),
        continuity_id: continuity,
        linked_hours_id: row.linkedHoursEntryId ?? null,
        hours_worked: row.hoursWorked,
        status: row.status,
      };
    }),
    hours: project(hours, 'hours', (row, stop) => {
      const source = row.source ?? 'manual';
      if (
        !amount(row.hours) ||
        !['manual', 'clock', 'assignment'].includes(source) ||
        typeof row.workDate !== 'string' ||
        row.workDate.length !== 10 ||
        !timestamp(row.workDate + 'T00:00:00Z') ||
        !timestamp(row.updatedAt) ||
        !optionalDate(row.clockInAt) ||
        !optionalDate(row.clockOutAt) ||
        (row.clockInAt != null &&
          row.clockOutAt != null &&
          Date.parse(row.clockOutAt) < Date.parse(row.clockInAt))
      ) {
        stop('Invalid hours record');
      }
      if (row.historyEntryId != null) {
        const target = history.get(row.historyEntryId);
        checkLink(row, target, stop);
        if (
          target.linkedHoursEntryId != null &&
          target.linkedHoursEntryId !== row.id
        )
          stop('Conflicting history link');
      }
      return {
        ...common(row, stop),
        history_id: row.historyEntryId ?? null,
        hours: row.hours,
        work_date: row.workDate,
        source,
      };
    }),
  };
  return { ...result, assignments: [...assignments.values()] };
}

function readCrewSnapshot(path) {
  const { snapshotHash, crew } = readEntriesSnapshot(path, mapCrew);
  return { snapshotHash, ...crew };
}

module.exports = { readCrewSnapshot };
