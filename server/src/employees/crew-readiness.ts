import type {
  EmployeeAvailabilityWindow,
  EmployeeJobHistoryRecord,
  EmployeeProfileRecord,
  EmployeeStartNextJobReadiness,
} from './employees.types';

const toTimestamp = (value: string): number => {
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
};
const sortByHistoryStartDesc = (
  left: EmployeeJobHistoryRecord,
  right: EmployeeJobHistoryRecord,
): number => right.scheduledStart.localeCompare(left.scheduledStart);
const sortByHistoryStartAsc = (
  left: EmployeeJobHistoryRecord,
  right: EmployeeJobHistoryRecord,
): number => left.scheduledStart.localeCompare(right.scheduledStart);

export function isRunActive(entry: EmployeeJobHistoryRecord): boolean {
  if (entry.status !== 'scheduled') {
    return false;
  }
  if (!entry.runStartedAt || entry.runEndedAt) {
    return false;
  }
  return toTimestamp(entry.runStartedAt) > 0;
}

export function computeReadiness(
  roster: EmployeeProfileRecord[],
  history: EmployeeJobHistoryRecord[],
): EmployeeStartNextJobReadiness[] {
  const now = new Date();
  const nowIso = now.toISOString();
  const nowTimestamp = now.getTime();
  return roster
    .map((employee) => {
      const employeeHistory = history.filter(
        (entry) => entry.employeeId === employee.id,
      );
      const completedEntries = employeeHistory
        .filter((entry) => entry.status === 'completed')
        .sort(sortByHistoryStartDesc);
      const scheduledEntries = employeeHistory
        .filter((entry) => entry.status === 'scheduled')
        .sort(sortByHistoryStartAsc);
      const activeRunEntries = scheduledEntries.filter((entry) =>
        isRunActive(entry),
      );
      const upcomingEntries = scheduledEntries.filter(
        (entry) =>
          isRunActive(entry) || toTimestamp(entry.scheduledEnd) > nowTimestamp,
      );
      const activeEntries = activeRunEntries.length
        ? activeRunEntries
        : upcomingEntries.filter(
            (entry) => toTimestamp(entry.scheduledStart) <= nowTimestamp,
          );
      const nextScheduledEntry = upcomingEntries[0];

      const readinessState =
        employee.status === 'inactive'
          ? 'inactive'
          : activeEntries.length
            ? 'scheduled'
            : 'available';
      const nextAvailableAt =
        employee.status === 'inactive'
          ? null
          : computeNextAvailableAt(upcomingEntries, activeEntries, nowIso);

      return {
        employeeId: employee.id,
        fullName: employee.fullName,
        status: employee.status,
        readinessState,
        scheduledJobsCount: upcomingEntries.length,
        completedJobsCount: completedEntries.length,
        scheduledHours: upcomingEntries.reduce(
          (sum, entry) => sum + entry.hoursWorked,
          0,
        ),
        completedHours: completedEntries.reduce(
          (sum, entry) => sum + entry.hoursWorked,
          0,
        ),
        nextScheduledStart: nextScheduledEntry?.scheduledStart ?? null,
        nextScheduledEnd: nextScheduledEntry?.scheduledEnd ?? null,
        nextAvailableAt,
        lastCompletedAt: completedEntries[0]?.scheduledEnd ?? null,
        lastCompletedSite: completedEntries[0]?.siteLabel ?? null,
        hasScheduleConflict: detectScheduleConflict(upcomingEntries),
        upcomingWindows: upcomingEntries.map((entry) =>
          toAvailabilityWindow(entry),
        ),
      } satisfies EmployeeStartNextJobReadiness;
    })
    .sort((left, right) => left.fullName.localeCompare(right.fullName));
}

function computeNextAvailableAt(
  upcomingEntries: EmployeeJobHistoryRecord[],
  activeEntries: EmployeeJobHistoryRecord[],
  nowIso: string,
): string {
  if (!upcomingEntries.length) {
    return nowIso;
  }
  if (!activeEntries.length) {
    return nowIso;
  }
  let availabilityTimestamp = Math.max(
    ...activeEntries.map((entry) => toTimestamp(entry.scheduledEnd)),
  );
  for (const entry of upcomingEntries) {
    const start = toTimestamp(entry.scheduledStart);
    if (start > availabilityTimestamp) {
      break;
    }
    availabilityTimestamp = Math.max(
      availabilityTimestamp,
      toTimestamp(entry.scheduledEnd),
    );
  }
  return new Date(availabilityTimestamp).toISOString();
}

function detectScheduleConflict(
  upcomingEntries: EmployeeJobHistoryRecord[],
): boolean {
  if (upcomingEntries.length <= 1) {
    return false;
  }
  for (let index = 1; index < upcomingEntries.length; index += 1) {
    const previous = upcomingEntries[index - 1];
    const current = upcomingEntries[index];
    if (!previous || !current) {
      continue;
    }
    if (
      toTimestamp(current.scheduledStart) < toTimestamp(previous.scheduledEnd)
    ) {
      return true;
    }
  }
  return false;
}

function toAvailabilityWindow(
  entry: EmployeeJobHistoryRecord,
): EmployeeAvailabilityWindow {
  return {
    jobId: entry.id,
    siteLabel: entry.siteLabel,
    address: entry.address,
    startAt: entry.scheduledStart,
    endAt: entry.scheduledEnd,
  };
}
