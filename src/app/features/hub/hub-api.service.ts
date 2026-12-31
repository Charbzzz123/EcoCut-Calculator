import { HttpClient, HttpHeaders } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { defer, from, map, switchMap } from 'rxjs';
import { environment } from '../../../environments/environment';
import { HubAuthService } from './hub-auth.service';
import type { Readiness } from './job-plan';

export interface HubCompany {
  id: string;
  slug: string;
  name: string;
  role: 'owner' | 'employee' | null;
  pending: boolean;
}
export interface HubList {
  canManage: boolean;
  companies: HubCompany[];
}
export interface HubRequest {
  id: string;
  companyId: string;
  companyName: string;
  userId: string;
  subject: string;
}
export interface HubMember {
  companyId: string;
  companyName: string;
  userId: string;
  role: string;
  subject: string;
}
export interface HubAdministration {
  requests: HubRequest[];
  members: HubMember[];
}
export interface ClientDetail {
  firstName: string;
  lastName: string;
  fullName: string;
  address: string;
  phone: string;
  email?: string;
  history: {
    entryId: string;
    displayLabel: string;
    salesStatus?: string;
    jobValue: string;
    location?: string;
    execution?: { status: string };
  }[];
  nextCursor: string | null;
}
export interface BookingState {
  revision: string;
  calendar: { start: string; end: string; eventId?: string } | null;
}
export interface WorkspacePage {
  records: Record<string, unknown>[];
  nextCursor: string | null;
  total?: number;
}

@Injectable({ providedIn: 'root' })
export class HubApiService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(HubAuthService);

  get<T>(path: string) {
    return defer(() => from(this.auth.accessToken())).pipe(
      switchMap((token) =>
        this.http.get<T>(environment.apiBaseUrl + path, {
          headers: new HttpHeaders({ Authorization: 'Bearer ' + token }),
        }),
      ),
    );
  }
  post<T>(path: string, body: unknown = {}, key?: string) {
    return defer(() => from(this.auth.accessToken())).pipe(
      switchMap((token) =>
        this.http.post<T>(environment.apiBaseUrl + path, body, {
          headers: new HttpHeaders({
            Authorization: 'Bearer ' + token,
            ...(key ? { 'Idempotency-Key': key } : {}),
          }),
        }),
      ),
    );
  }
  patch<T>(path: string, body: unknown) {
    return defer(() => from(this.auth.accessToken())).pipe(
      switchMap((token) =>
        this.http.patch<T>(environment.apiBaseUrl + path, body, {
          headers: new HttpHeaders({ Authorization: 'Bearer ' + token }),
        }),
      ),
    );
  }
  companies() {
    return this.get<HubList>('/hub/companies');
  }
  administration() {
    return this.get<HubAdministration>('/hub/administration');
  }
  request(companyId: string) {
    return this.post('/hub/companies/' + encodeURIComponent(companyId) + '/request');
  }
  review(id: string, approve: boolean) {
    return this.post('/hub/requests/' + encodeURIComponent(id) + '/review', { approve });
  }
  revoke(company: string, user: string) {
    return this.post(
      '/hub/companies/' +
        encodeURIComponent(company) +
        '/members/' +
        encodeURIComponent(user) +
        '/revoke',
    );
  }
  workspace(
    company: string,
    section: 'clients' | 'jobs' | 'crew' | 'runs',
    cursor?: string,
    filters: Record<string, string> = {},
  ) {
    const id = encodeURIComponent(company);
    const path =
      section === 'clients'
        ? '/clients/postgres/companies/' + id
        : section === 'jobs'
          ? '/entries/postgres/companies/' + id
          : '/employees/postgres/companies/' + id + (section === 'runs' ? '/history' : '/roster');
    const query = new URLSearchParams(section === 'clients' || section === 'jobs' ? filters : {});
    if (cursor) query.set('after', cursor);
    return this.get<WorkspacePage>(path + (query.size ? '?' + query.toString() : ''));
  }
  runs(company: string, job: string, cursor?: string) {
    const query = new URLSearchParams({ view: 'runs' });
    if (job) query.set('job', job);
    if (cursor) query.set('after', cursor);
    return this.get<WorkspacePage & { timeZone: string }>(
      '/employees/postgres/companies/' +
        encodeURIComponent(company) +
        '/history?' +
        query.toString(),
    );
  }
  runTotals(company: string, job: string) {
    return this.get<{ hours: number; open: number; unverified: number }>(
      '/employees/postgres/companies/' +
        encodeURIComponent(company) +
        '/history?view=totals&job=' +
        encodeURIComponent(job),
    );
  }
  job(company: string, id: string) {
    return this.get<Record<string, unknown>>(
      '/entries/postgres/companies/' +
        encodeURIComponent(company) +
        '/' +
        encodeURIComponent(id) +
        '?includeBookingRevision=1',
    ).pipe(map((record): WorkspacePage => ({ records: [record], nextCursor: null })));
  }
  dispatch(company: string, clockOnly = false) {
    return this.get<WorkspacePage & { timeZone: string; now: string }>(
      '/entries/postgres/companies/' +
        encodeURIComponent(company) +
        '?dispatch=' +
        (clockOnly ? 'clock' : '1'),
    );
  }
  readiness(company: string) {
    return this.get<Readiness[]>(
      '/employees/postgres/companies/' + encodeURIComponent(company) + '/readiness',
    );
  }
  createLead(company: string, form: Record<string, string>, key: string, clientId?: string) {
    return this.post<{ id: string }>(
      '/entries/postgres/companies/' + encodeURIComponent(company),
      { variant: 'warm-lead', form, hedges: {}, clientId },
      key,
    );
  }
  client(company: string, id: string, after?: string) {
    return this.get<ClientDetail>(
      '/clients/postgres/companies/' +
        encodeURIComponent(company) +
        '/' +
        encodeURIComponent(id) +
        (after ? '?after=' + encodeURIComponent(after) : ''),
    );
  }
  booking(company: string, entry: string) {
    return this.get<BookingState>(
      '/entries/postgres/companies/' +
        encodeURIComponent(company) +
        '/' +
        encodeURIComponent(entry) +
        '/calendar',
    );
  }
  saveBooking(company: string, entry: string, state: BookingState, start: string, end: string) {
    const path =
      '/entries/postgres/companies/' +
      encodeURIComponent(company) +
      '/' +
      encodeURIComponent(entry) +
      '/calendar';
    return defer(() => from(this.auth.accessToken())).pipe(
      switchMap((token) =>
        this.http.request(state.calendar ? 'PATCH' : 'PUT', environment.apiBaseUrl + path, {
          headers: new HttpHeaders({ Authorization: 'Bearer ' + token }),
          body: {
            expectedRevision: state.revision,
            start,
            end,
            reviewedStart: state.calendar?.start,
          },
        }),
      ),
    );
  }
  startRun(
    company: string,
    payload: {
      jobLabel: string;
      address: string;
      scheduledStart: string;
      scheduledEnd: string;
      employeeIds: string[];
      jobEntryId: string;
      expectedBookingRevision: string;
      confirmEarlyStart: boolean;
      startImmediately: true;
    },
  ) {
    return this.post(
      '/employees/postgres/companies/' +
        encodeURIComponent(company) +
        '/assignments/start-next-job',
      payload,
    );
  }
  finishRun(
    company: string,
    id: string,
    action: 'end' | 'clock-out',
    note: string,
    activeIds: string[],
  ) {
    return this.post(
      '/employees/postgres/companies/' +
        encodeURIComponent(company) +
        '/history/' +
        encodeURIComponent(id) +
        '/' +
        action,
      action === 'end' ? { completionNote: note, activeIds } : { reason: note, activeIds },
    );
  }
  addCrew(
    company: string,
    profile: {
      firstName: string;
      lastName: string;
      phone: string;
      role: string;
      hourlyRate: number;
    },
  ) {
    return this.post(
      '/employees/postgres/companies/' + encodeURIComponent(company) + '/roster',
      profile,
    );
  }
  changeOpportunityOutcome(company: string, entry: string, target: 'open' | 'not-proceeding') {
    return this.patch(
      '/entries/postgres/companies/' +
        encodeURIComponent(company) +
        '/' +
        encodeURIComponent(entry) +
        '/sales-status',
      { salesStatus: target, expectedSalesStatus: target === 'open' ? 'not-proceeding' : 'open' },
    );
  }
  accept(company: string, entry: string) {
    return this.post(
      '/entries/postgres/companies/' +
        encodeURIComponent(company) +
        '/' +
        encodeURIComponent(entry) +
        '/accept',
    );
  }
}
