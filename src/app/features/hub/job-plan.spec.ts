import { CompanyClock, crewChoices, queue, suggestToday } from './job-plan';

describe('company dispatch', () => {
  const clock = new CompanyClock('America/Toronto');
  const now = Date.parse('2026-06-01T13:00Z');
  const iso = (offset: number) => new Date(now + offset * 60000).toISOString();
  const job = (id: string, start: number) => ({
    id,
    displayLabel: 'Casey Example',
    salesStatus: 'accepted',
    calendar: { start: iso(start), end: iso(start + 60) },
  });
  it('uses company midnight and rejects missing and ambiguous wall times', () => {
    expect(clock.date(Date.parse('2026-06-01T03:59Z'))).toBe('2026-05-31');
    expect(clock.parse('2026-03-08T02:30')).toBeNaN();
    expect(clock.parse('2026-11-01T01:30')).toBeNaN();
    expect(clock.parse(clock.input(now))).toBe(now);
    expect(clock.phase(job('later', 899).calendar, now)).toBe('Later today');
    expect(clock.phase(job('tomorrow', 900).calendar, now)).toBe('Upcoming');
  });
  it('ranks ties consistently and separates missed and ineligible records', () => {
    const rows = [
      job('b', 30),
      job('a', 30),
      job('now', -10),
      job('late', -60),
      job('far', 1440),
      { ...job('running', 0), executionStatus: 'running' },
      { ...job('closed', 0), execution: { status: 'completed' } },
      { ...job('lead', 1), salesStatus: 'open' },
      { salesStatus: 'accepted' },
    ];
    expect(queue(rows, clock, now, '', '', false).map((r) => r['id'])).toEqual([
      'now',
      'a',
      'b',
      'far',
    ]);
    expect(queue(rows, clock, now, 'CASEY', '2026-06-02', false)).toEqual([rows[4]]);
    expect(queue(rows, clock, now, '', '', true)).toEqual([rows[3]]);
  });
  it('suggests the first fitting interval and avoids spilling into tomorrow', () => {
    const slot = job('far', 1440).calendar;
    expect(
      suggestToday(clock, now, 'far', slot, [job('other', 30), job('busy', -10), job('far', 120)]),
    ).toEqual({ start: '2026-06-01T10:30', end: '2026-06-01T11:30' });
    expect(suggestToday(clock, now + 870 * 60000, 'far', slot, [])).toBeNull();
  });
  it('uses actual clock-in duration, allowing only adjacent windows', () => {
    const employee = (start: number) => ({
      employeeId: String(start),
      fullName: 'Test',
      status: 'active',
      readinessState: 'available',
      upcomingWindows: [{ startAt: iso(start), endAt: iso(start + 60), siteLabel: 'Site' }],
    });
    const choices = crewChoices(
      [employee(59), employee(60), { ...employee(90), status: 'inactive' }],
      job('early', 180).calendar,
      now,
      clock,
    );
    expect(choices.map((m) => m.id)).toEqual(['60', '59']);
    expect(choices[0].reason).toBe('');
    expect(choices[1].reason).toContain('Site');
  });
});
