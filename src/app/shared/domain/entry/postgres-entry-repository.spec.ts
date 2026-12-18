import { DOCUMENT } from '@angular/common';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { environment } from '../../../../environments/environment';
import { createEmptyHedgeConfigs, type EntryModalPayload } from './entry-modal.models.js';
import { PostgresEntryRepository } from './postgres-entry-repository.js';

describe('PostgresEntryRepository', () => {
  const company = '11111111-1111-4111-8111-111111111111';
  const entries = `${environment.apiBaseUrl}/entries/postgres/companies/${company}`;
  const clients = `${environment.apiBaseUrl}/clients/postgres/companies/${company}`;
  let companyValue: string;
  let repo: PostgresEntryRepository;
  let http: HttpTestingController;

  beforeEach(() => {
    companyValue = company;
    TestBed.configureTestingModule({
      imports: [HttpClientTestingModule],
      providers: [
        {
          provide: DOCUMENT,
          useValue: { querySelector: () => ({ getAttribute: () => companyValue }) },
        },
      ],
    });
    repo = TestBed.inject(PostgresEntryRepository);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('fails closed without a company UUID', async () => {
    companyValue = '../other';
    await expect(repo.listClients()).rejects.toThrow('valid PostgreSQL company');
    http.expectNone(() => true);
  });

  it('creates an unscheduled warm lead with an idempotency key', async () => {
    const payload: EntryModalPayload = {
      variant: 'warm-lead',
      form: {
        firstName: 'Jamie',
        lastName: 'Lee',
        address: '1 Test St',
        phone: '5551234567',
        jobType: 'Trim',
        jobValue: '500',
      },
      hedges: createEmptyHedgeConfigs(),
    };
    const promise = repo.create(payload, '11111111-1111-4111-8111-111111111111');
    const request = http.expectOne(entries);
    expect(request.request.method).toBe('POST');
    expect(request.request.headers.get('Idempotency-Key')).toBe(company);
    expect(request.request.body).toEqual({ ...payload, followUpNote: undefined });
    request.flush({ ...payload, id: 'entry' });
    await expect(promise).resolves.toMatchObject({ id: 'entry' });
  });

  it('follows client cursors and unwraps match responses', async () => {
    const list = repo.listClients();
    http.expectOne(clients).flush({ records: [{ clientId: 'a' }], nextCursor: 'a' });
    const next = await Promise.resolve().then(() => http.expectOne(`${clients}?after=a`));
    next.flush({ records: [{ clientId: 'b' }], nextCursor: null });
    await expect(list).resolves.toHaveLength(2);
    const match = repo.findClientMatch({
      firstName: 'A',
      lastName: 'B',
      address: '',
      phone: '',
      jobType: 'Trim',
      jobValue: '1',
    });
    http.expectOne(`${clients}/match`).flush({ match: null });
    await expect(match).resolves.toBeNull();
  });

  it('uses PUT for a new booking and PATCH for a reschedule', async () => {
    const calendar = { start: '2030-01-01T10:00:00Z', end: '2030-01-01T11:00:00Z' };
    const url = `${entries}/entry/calendar`;
    for (const existing of [null, calendar]) {
      const save = repo.saveLocalBooking('entry', calendar, '4');
      http.expectOne(url).flush({ calendar: existing, revision: '4' });
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      const request = http.expectOne(url);
      expect(request.request.method).toBe(existing ? 'PATCH' : 'PUT');
      expect(request.request.body).toEqual({ ...calendar, expectedRevision: '4' });
      request.flush({});
      await save;
    }
  });

  it('rejects stale revisions before writing', async () => {
    const save = repo.saveLocalBooking('entry', { start: '', end: '' }, '4');
    http.expectOne(`${entries}/entry/calendar`).flush({ calendar: null, revision: '5' });
    await expect(save).rejects.toMatchObject({ status: 409 });
    http.expectNone(() => true);
  });
});
