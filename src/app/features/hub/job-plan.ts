export interface Slot {
  start: string;
  end: string;
  eventId?: string;
}
export type JobRow = Record<string, unknown>;
export interface Readiness {
  employeeId: string;
  fullName: string;
  status: string;
  readinessState: string;
  upcomingWindows: {
    startAt: string;
    endAt: string;
    siteLabel: string;
    address?: string;
  }[];
}

const minute = 60000;
const day = 1440 * minute;

export class CompanyClock {
  private readonly parts: Intl.DateTimeFormat;
  private readonly display: Intl.DateTimeFormat;
  constructor(readonly zone: string) {
    this.parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    this.display = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  }
  input(ms: number) {
    const p = Object.fromEntries(this.parts.formatToParts(ms).map((x) => [x.type, x.value]));
    return p['year'] + '-' + p['month'] + '-' + p['day'] + 'T' + p['hour'] + ':' + p['minute'];
  }
  date(ms: number) {
    return this.input(ms).slice(0, 10);
  }
  range(slot: Slot) {
    return this.display.formatRange(new Date(slot.start), new Date(slot.end));
  }
  // Match offsets on both sides of a clock change. Gaps have no match, folds have two.
  parse(value: string) {
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) return NaN;
    const wall = Date.parse(value + 'Z');
    if (!Number.isFinite(wall)) return NaN;
    const candidates = new Set<number>();
    for (const probe of [wall - day, wall, wall + day]) {
      const candidate = wall + probe - Date.parse(this.input(probe) + 'Z');
      if (this.input(candidate) === value) candidates.add(candidate);
    }
    return candidates.size === 1 ? [...candidates][0] : NaN;
  }
  phase(slot: Slot, now: number) {
    if (Date.parse(slot.end) <= now) return 'Missed';
    if (Date.parse(slot.start) <= now) return 'Due now';
    return this.date(Date.parse(slot.start)) === this.date(now) ? 'Later today' : 'Upcoming';
  }
}

export function slotOf(row: JobRow) {
  const s = row['calendar'] as Slot | undefined;
  return s && Date.parse(s.start) < Date.parse(s.end) ? s : null;
}

export function queue(
  records: JobRow[],
  clock: CompanyClock,
  now: number,
  search: string,
  date: string,
  missed: boolean,
) {
  const query = search.trim().toLowerCase();
  return records
    .filter((row) => {
      const slot = slotOf(row);
      const form = row['form'] as Record<string, string> | undefined;
      const status =
        (row['execution'] as { status?: string } | undefined)?.status ?? row['executionStatus'];
      return (
        !!slot &&
        row['salesStatus'] === 'accepted' &&
        status !== 'running' &&
        status !== 'completed' &&
        Date.parse(slot.end) <= now === missed &&
        (!date || clock.date(Date.parse(slot.start)) === date) &&
        (!query ||
          [
            row['displayLabel'],
            form?.['firstName'],
            form?.['lastName'],
            form?.['address'],
            form?.['jobType'],
          ]
            .join(' ')
            .toLowerCase()
            .includes(query))
      );
    })
    .sort(
      (a, b) =>
        (missed ? -1 : 1) * (Date.parse(slotOf(a)!.start) - Date.parse(slotOf(b)!.start)) ||
        String(a['id']).localeCompare(String(b['id'])),
    );
}

export function suggestToday(
  clock: CompanyClock,
  now: number,
  jobId: string,
  slot: Slot,
  records: JobRow[],
) {
  const duration = Date.parse(slot.end) - Date.parse(slot.start);
  if (!(duration > 0)) return null;
  const windows = records
    .filter((r) => r['id'] !== jobId)
    .map(slotOf)
    .filter((s) => s !== null)
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  let start = Math.ceil((now + 5 * minute) / (5 * minute)) * 5 * minute;
  for (const window of windows) {
    if (Date.parse(window.start) >= start + duration) break;
    start = Math.max(start, Math.ceil(Date.parse(window.end) / minute) * minute);
  }
  const end = start + duration;
  if (clock.date(start) !== clock.date(now) || clock.date(end - 1) !== clock.date(now)) return null;
  if (clock.parse(clock.input(start)) !== start || clock.parse(clock.input(end)) !== end)
    return null;
  return { start: clock.input(start), end: clock.input(end) };
}

export function crewChoices(rows: Readiness[], slot: Slot, now: number, clock: CompanyClock) {
  const finish = now + Date.parse(slot.end) - Date.parse(slot.start);
  return rows
    .filter((r) => r.status === 'active')
    .map((r) => {
      const conflict = r.upcomingWindows.find(
        (w) => Date.parse(w.startAt) < finish && Date.parse(w.endAt) > now,
      );
      const reason = conflict
        ? 'Overlaps ' +
          [conflict.siteLabel, conflict.address].filter(Boolean).join(' · ') +
          ' · ' +
          clock.range({ start: conflict.startAt, end: conflict.endAt })
        : r.readinessState === 'scheduled'
          ? 'Already working or scheduled'
          : '';
      return { id: r.employeeId, name: r.fullName, reason };
    })
    .sort((a, b) => Number(!!a.reason) - Number(!!b.reason) || a.name.localeCompare(b.name));
}
