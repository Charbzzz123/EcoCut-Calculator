import { buildJobDisplayLabel } from '../entries/job-display-label';
import type { StoredEntry } from '../entries/entries.types';
import { isRunActive } from './crew-readiness';
import type {
  EmployeeJobHistoryRecord,
  EmployeeLoggedJobOption,
  EmployeeLoggedJobStatus,
} from './employees.types';

const toTimestamp = (value: string): number => {
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
};
const loggedJobStatusRank: Record<EmployeeLoggedJobStatus, number> = {
  scheduled: 0,
  late: 1,
  completed: 2,
};

export function listLoggedJobOptions(
  entries: readonly StoredEntry[],
  history: readonly EmployeeJobHistoryRecord[],
): EmployeeLoggedJobOption[] {
  return entries
    .filter(
      (entry) =>
        (entry.salesStatus ??
          (entry.variant === 'customer' ? 'accepted' : 'open')) ===
          'accepted' && Boolean(entry.calendar?.start && entry.calendar?.end),
    )
    .map((entry) => toLoggedJobOption(entry, history))
    .sort((left, right) => {
      const rankDiff =
        loggedJobStatusRank[left.status] - loggedJobStatusRank[right.status];
      if (rankDiff !== 0) {
        return rankDiff;
      }
      return right.scheduledStart.localeCompare(left.scheduledStart);
    });
}

export function toLoggedJobOption(
  entry: StoredEntry,
  history: readonly EmployeeJobHistoryRecord[],
): EmployeeLoggedJobOption {
  const scheduledStart = entry.calendar?.start ?? entry.createdAt;
  const scheduledEnd =
    entry.calendar?.end ?? deriveDefaultEndTimestamp(scheduledStart);
  const linkedHistory = history.filter(
    (historyEntry) => historyEntry.jobEntryId === entry.id,
  );
  const status = resolveLoggedJobStatus({
    scheduledStart,
    scheduledEnd,
    linkedHistory,
  });
  const clientName =
    `${entry.form.firstName} ${entry.form.lastName}`.trim() || 'Unknown client';
  const clientNameSnapshot = entry.clientNameSnapshot?.trim() || clientName;
  const siteLabel = resolveJobSiteLabel(entry);
  return {
    entryId: entry.id,
    clientName,
    clientNameSnapshot,
    displayLabel:
      entry.displayLabel ?? buildJobDisplayLabel(clientNameSnapshot, siteLabel),
    siteLabel,
    address: entry.form.address.trim(),
    scheduledStart,
    scheduledEnd,
    status,
    executionStatus: entry.execution?.status ?? 'scheduled',
  };
}

function resolveLoggedJobStatus(input: {
  scheduledStart: string;
  scheduledEnd: string;
  linkedHistory: readonly EmployeeJobHistoryRecord[];
}): EmployeeLoggedJobStatus {
  const nowTimestamp = Date.now();
  const hasActiveRun = input.linkedHistory.some((entry) => isRunActive(entry));
  if (hasActiveRun) {
    return 'scheduled';
  }
  const scheduledEntries = input.linkedHistory.filter(
    (entry) => entry.status === 'scheduled',
  );
  if (scheduledEntries.length) {
    const hasUpcomingOrActiveWindow = scheduledEntries.some((entry) => {
      const endTimestamp = toTimestamp(entry.scheduledEnd);
      return endTimestamp > nowTimestamp;
    });
    return hasUpcomingOrActiveWindow ? 'scheduled' : 'late';
  }

  const hasCompletedEntry = input.linkedHistory.some(
    (entry) => entry.status === 'completed',
  );
  const hasCancelledEntry = input.linkedHistory.some(
    (entry) => entry.status === 'cancelled',
  );
  if (hasCompletedEntry || hasCancelledEntry) {
    return 'completed';
  }

  const scheduledEndTimestamp = toTimestamp(input.scheduledEnd);
  const scheduledStartTimestamp = toTimestamp(input.scheduledStart);
  if (
    scheduledEndTimestamp > 0 &&
    scheduledStartTimestamp > 0 &&
    scheduledEndTimestamp < nowTimestamp
  ) {
    return 'late';
  }
  return 'scheduled';
}

function resolveJobSiteLabel(entry: StoredEntry): string {
  const jobType = entry.form.jobType?.trim();
  if (jobType) {
    return jobType;
  }
  const fallbackName = `${entry.form.firstName} ${entry.form.lastName}`.trim();
  return fallbackName ? `${fallbackName} job` : 'Client job';
}

function deriveDefaultEndTimestamp(startIso: string): string {
  const startTimestamp = toTimestamp(startIso);
  if (!startTimestamp) {
    return startIso;
  }
  return new Date(startTimestamp + 3_600_000).toISOString();
}
