import type { EmployeeContinuityCategory } from '../employees.types';

export interface CreateStartNextJobAssignmentDto {
  jobLabel: string;
  address: string;
  scheduledStart: string;
  scheduledEnd: string;
  employeeIds: string[];
  /** Starts and clocks in the selected crew immediately after validation. */
  startImmediately?: boolean;
  /** Company hub dispatch must still match the booking shown to the owner. */
  expectedBookingRevision?: string;
  confirmEarlyStart?: boolean;
  jobEntryId?: string | null;
  reviewedBookingStart?: string;
  reviewedBookingEnd?: string;
  continuityCategory?: EmployeeContinuityCategory | null;
  continuityReason?: string | null;
}
