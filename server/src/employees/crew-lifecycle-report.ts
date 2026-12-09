import { BadRequestException } from '@nestjs/common';
import type {
  EmployeeJobHistoryRecord,
  EmployeeLifecycleReport,
  EmployeeLifecycleReportRow,
  EmployeeProfileRecord,
} from './employees.types';
import { computeHistoryLifecycleSummary } from './history-lifecycle.metrics';

export interface EmployeeLifecycleReportFilters {
  from?: string | null;
  to?: string | null;
  employeeIds?: string[];
}

const toTimestamp = (value: string): number => {
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
};

export function buildLifecycleReport(
  roster: readonly EmployeeProfileRecord[],
  history: readonly EmployeeJobHistoryRecord[],
  filters: EmployeeLifecycleReportFilters = {},
): EmployeeLifecycleReport {
  const window = normalizeLifecycleReportWindow(filters);
  const filteredEmployeeIds = new Set(
    (filters.employeeIds ?? [])
      .map((employeeId) => employeeId.trim())
      .filter(Boolean),
  );
  const rosterScope = roster.filter((employee) =>
    filteredEmployeeIds.size ? filteredEmployeeIds.has(employee.id) : true,
  );
  const rosterScopeIds = new Set(rosterScope.map((employee) => employee.id));
  const scopedHistory = filterHistoryByLifecycleWindow(
    history.filter((entry) => rosterScopeIds.has(entry.employeeId)),
    window,
  );

  const perEmployee: EmployeeLifecycleReportRow[] = rosterScope
    .map((employee) => {
      const employeeHistory = scopedHistory.filter(
        (entry) => entry.employeeId === employee.id,
      );
      const lifecycle = computeHistoryLifecycleSummary(employeeHistory);
      return {
        employeeId: employee.id,
        fullName: employee.fullName,
        completedOnTime: lifecycle.completedOnTime,
        completedLate: lifecycle.completedLate,
        scheduledLate: lifecycle.scheduledLate,
        continuity: lifecycle.continuity,
        totalTracked: employeeHistory.length,
      };
    })
    .sort((left, right) => left.fullName.localeCompare(right.fullName));

  const totals = perEmployee.reduce(
    (accumulator, row) => ({
      completedOnTime: accumulator.completedOnTime + row.completedOnTime,
      completedLate: accumulator.completedLate + row.completedLate,
      scheduledLate: accumulator.scheduledLate + row.scheduledLate,
      continuity: accumulator.continuity + row.continuity,
      totalTracked: accumulator.totalTracked + row.totalTracked,
    }),
    {
      completedOnTime: 0,
      completedLate: 0,
      scheduledLate: 0,
      continuity: 0,
      totalTracked: 0,
    },
  );

  return {
    generatedAt: new Date().toISOString(),
    window,
    totals,
    perEmployee,
  };
}

function normalizeLifecycleReportWindow(
  filters: EmployeeLifecycleReportFilters,
): { from: string | null; to: string | null } {
  const from = normalizeLifecycleWindowBoundary(filters.from, 'from');
  const to = normalizeLifecycleWindowBoundary(filters.to, 'to');
  if (from && to && toTimestamp(from) > toTimestamp(to)) {
    throw new BadRequestException(
      'Lifecycle report "from" must be before or equal to "to".',
    );
  }
  return { from, to };
}

function normalizeLifecycleWindowBoundary(
  value: string | null | undefined,
  label: 'from' | 'to',
): string | null {
  if (!value) {
    return null;
  }
  const normalized = toIsoDateTime(value);
  if (!normalized) {
    throw new BadRequestException(
      `Lifecycle report "${label}" must be a valid datetime.`,
    );
  }
  return normalized;
}

function filterHistoryByLifecycleWindow(
  history: readonly EmployeeJobHistoryRecord[],
  window: { from: string | null; to: string | null },
): EmployeeJobHistoryRecord[] {
  const fromTimestamp = window.from ? toTimestamp(window.from) : null;
  const toTimestampBoundary = window.to ? toTimestamp(window.to) : null;
  if (fromTimestamp === null && toTimestampBoundary === null) {
    return [...history];
  }
  return history.filter((entry) => {
    const entryTimestamp = resolveLifecycleEntryTimestamp(entry);
    if (!entryTimestamp) {
      return false;
    }
    if (fromTimestamp !== null && entryTimestamp < fromTimestamp) {
      return false;
    }
    if (toTimestampBoundary !== null && entryTimestamp > toTimestampBoundary) {
      return false;
    }
    return true;
  });
}

function resolveLifecycleEntryTimestamp(
  entry: EmployeeJobHistoryRecord,
): number {
  return toTimestamp(entry.scheduledStart) || toTimestamp(entry.scheduledEnd);
}

function toIsoDateTime(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    return '';
  }
  const parsed = Date.parse(trimmed);
  if (Number.isNaN(parsed)) {
    return '';
  }
  return new Date(parsed).toISOString();
}
