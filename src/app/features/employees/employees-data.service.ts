import { DOCUMENT } from '@angular/common';
import { rehearsalCompany, rehearsalPages } from '../../shared/postgres-rehearsal';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import type {
  EmployeeClockActionPayload,
  EmployeeLoggedJobOption,
  EmployeeHoursMutationPayload,
  EmployeeHoursRecord,
  EmployeeJobHistoryRecord,
  EmployeeOperatorRole,
  EmployeeProfileMutationPayload,
  EmployeeRosterRecord,
  EmployeeScheduledHistoryReassignPayload,
  EmployeeScheduledHistoryUpdatePayload,
  EmployeeRunMemberClockOutPayload,
  EmployeeRunEndPayload,
  EmployeeAssignmentRunLifecycleResult,
  EmployeeStartNextJobAssignmentPayload,
  EmployeeStartNextJobAssignmentResult,
  EmployeeStartNextJobReadiness,
} from './employees.types.js';

@Injectable({ providedIn: 'root' })
export class EmployeesDataService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = environment.postgresRehearsal
    ? environment.apiBaseUrl + '/employees/postgres/companies/' + rehearsalCompany(inject(DOCUMENT))
    : environment.apiBaseUrl + '/employees';

  private list<T>(collection: string): Promise<T[]> {
    const url = this.baseUrl + '/' + collection;
    return environment.postgresRehearsal
      ? rehearsalPages<T>(this.http, url)
      : firstValueFrom(this.http.get<T[]>(url));
  }

  async listEmployees(): Promise<EmployeeRosterRecord[]> {
    return this.list('roster');
  }

  async listHoursEntries(): Promise<EmployeeHoursRecord[]> {
    return this.list('hours');
  }

  async listJobHistoryEntries(): Promise<EmployeeJobHistoryRecord[]> {
    return this.list('history');
  }

  async listStartNextJobReadiness(): Promise<EmployeeStartNextJobReadiness[]> {
    return firstValueFrom(
      this.http.get<EmployeeStartNextJobReadiness[]>(`${this.baseUrl}/readiness`),
    );
  }

  async listLoggedJobOptions(): Promise<EmployeeLoggedJobOption[]> {
    return firstValueFrom(this.http.get<EmployeeLoggedJobOption[]>(`${this.baseUrl}/job-options`));
  }

  async createStartNextJobAssignment(
    payload: EmployeeStartNextJobAssignmentPayload,
    actorRole: EmployeeOperatorRole,
  ): Promise<EmployeeStartNextJobAssignmentResult> {
    return firstValueFrom(
      this.http.post<EmployeeStartNextJobAssignmentResult>(
        `${this.baseUrl}/assignments/start-next-job`,
        payload,
        {
          headers: this.operatorHeaders(actorRole),
        },
      ),
    );
  }

  async completeJobHistoryEntry(
    entryId: string,
    actorRole: EmployeeOperatorRole,
  ): Promise<EmployeeJobHistoryRecord> {
    return firstValueFrom(
      this.http.post<EmployeeJobHistoryRecord>(
        `${this.baseUrl}/history/${entryId}/complete`,
        null,
        {
          headers: this.operatorHeaders(actorRole),
        },
      ),
    );
  }

  async updateScheduledHistoryEntry(
    entryId: string,
    payload: EmployeeScheduledHistoryUpdatePayload,
    actorRole: EmployeeOperatorRole,
  ): Promise<EmployeeJobHistoryRecord> {
    return firstValueFrom(
      this.http.patch<EmployeeJobHistoryRecord>(
        `${this.baseUrl}/history/${entryId}/schedule`,
        payload,
        {
          headers: this.operatorHeaders(actorRole),
        },
      ),
    );
  }

  async cancelScheduledHistoryEntry(
    entryId: string,
    actorRole: EmployeeOperatorRole,
  ): Promise<EmployeeJobHistoryRecord> {
    return firstValueFrom(
      this.http.post<EmployeeJobHistoryRecord>(`${this.baseUrl}/history/${entryId}/cancel`, null, {
        headers: this.operatorHeaders(actorRole),
      }),
    );
  }

  async removeJobHistoryEntry(entryId: string, actorRole: EmployeeOperatorRole): Promise<void> {
    await firstValueFrom(
      this.http.delete<void>(`${this.baseUrl}/history/${entryId}`, {
        headers: this.operatorHeaders(actorRole),
      }),
    );
  }

  async reassignScheduledHistoryEntry(
    entryId: string,
    payload: EmployeeScheduledHistoryReassignPayload,
    actorRole: EmployeeOperatorRole,
  ): Promise<EmployeeJobHistoryRecord> {
    return firstValueFrom(
      this.http.post<EmployeeJobHistoryRecord>(
        `${this.baseUrl}/history/${entryId}/reassign`,
        payload,
        {
          headers: this.operatorHeaders(actorRole),
        },
      ),
    );
  }

  async startAssignmentRun(
    entryId: string,
    actorRole: EmployeeOperatorRole,
  ): Promise<EmployeeAssignmentRunLifecycleResult> {
    return firstValueFrom(
      this.http.post<EmployeeAssignmentRunLifecycleResult>(
        `${this.baseUrl}/history/${entryId}/start`,
        null,
        {
          headers: this.operatorHeaders(actorRole),
        },
      ),
    );
  }

  async endAssignmentRun(
    entryId: string,
    payload: EmployeeRunEndPayload,
    actorRole: EmployeeOperatorRole,
  ): Promise<EmployeeAssignmentRunLifecycleResult> {
    return firstValueFrom(
      this.http.post<EmployeeAssignmentRunLifecycleResult>(
        `${this.baseUrl}/history/${entryId}/end`,
        payload,
        {
          headers: this.operatorHeaders(actorRole),
        },
      ),
    );
  }

  async clockOutAssignmentMember(
    entryId: string,
    payload: EmployeeRunMemberClockOutPayload,
    actorRole: EmployeeOperatorRole,
  ): Promise<EmployeeAssignmentRunLifecycleResult> {
    return firstValueFrom(
      this.http.post<EmployeeAssignmentRunLifecycleResult>(
        `${this.baseUrl}/history/${entryId}/clock-out`,
        payload,
        {
          headers: this.operatorHeaders(actorRole),
        },
      ),
    );
  }

  async createEmployeeProfile(
    payload: EmployeeProfileMutationPayload,
    actorRole: EmployeeOperatorRole,
  ): Promise<EmployeeRosterRecord> {
    return firstValueFrom(
      this.http.post<EmployeeRosterRecord>(`${this.baseUrl}/roster`, payload, {
        headers: this.operatorHeaders(actorRole),
      }),
    );
  }

  async updateEmployeeProfile(
    employeeId: string,
    payload: EmployeeProfileMutationPayload,
    actorRole: EmployeeOperatorRole,
  ): Promise<EmployeeRosterRecord> {
    return firstValueFrom(
      this.http.patch<EmployeeRosterRecord>(`${this.baseUrl}/roster/${employeeId}`, payload, {
        headers: this.operatorHeaders(actorRole),
      }),
    );
  }

  async archiveEmployee(
    employeeId: string,
    actorRole: EmployeeOperatorRole,
  ): Promise<EmployeeRosterRecord> {
    return firstValueFrom(
      this.http.post<EmployeeRosterRecord>(`${this.baseUrl}/roster/${employeeId}/archive`, null, {
        headers: this.operatorHeaders(actorRole),
      }),
    );
  }

  async restoreEmployee(
    employeeId: string,
    actorRole: EmployeeOperatorRole,
  ): Promise<EmployeeRosterRecord> {
    return firstValueFrom(
      this.http.post<EmployeeRosterRecord>(`${this.baseUrl}/roster/${employeeId}/restore`, null, {
        headers: this.operatorHeaders(actorRole),
      }),
    );
  }

  async createHoursEntry(
    payload: EmployeeHoursMutationPayload,
    actorRole: EmployeeOperatorRole,
  ): Promise<EmployeeHoursRecord> {
    return firstValueFrom(
      this.http.post<EmployeeHoursRecord>(`${this.baseUrl}/hours`, payload, {
        headers: this.operatorHeaders(actorRole),
      }),
    );
  }

  async recordClockAction(
    payload: EmployeeClockActionPayload,
    actorRole: EmployeeOperatorRole,
  ): Promise<EmployeeHoursRecord> {
    return firstValueFrom(
      this.http.post<EmployeeHoursRecord>(`${this.baseUrl}/hours/clock`, payload, {
        headers: this.operatorHeaders(actorRole),
      }),
    );
  }

  async updateHoursEntry(
    entryId: string,
    payload: Omit<EmployeeHoursMutationPayload, 'employeeId'>,
    actorRole: EmployeeOperatorRole,
  ): Promise<EmployeeHoursRecord> {
    return firstValueFrom(
      this.http.patch<EmployeeHoursRecord>(`${this.baseUrl}/hours/${entryId}`, payload, {
        headers: this.operatorHeaders(actorRole),
      }),
    );
  }

  async removeHoursEntry(entryId: string, actorRole: EmployeeOperatorRole): Promise<void> {
    await firstValueFrom(
      this.http.delete<void>(`${this.baseUrl}/hours/${entryId}`, {
        headers: this.operatorHeaders(actorRole),
      }),
    );
  }

  private operatorHeaders(role: EmployeeOperatorRole): HttpHeaders {
    return new HttpHeaders({
      'x-operator-role': role,
    });
  }
}
