export interface Shift {
  id: string;
  name: string;
  active: boolean;
  status: string;
  start: string | null;
  end: string | null;
  hours: number | null;
  note: string | null;
}
export interface CrewRun {
  displayLabel: string;
  address: string;
  jobId: string | null;
  members: Shift[];
}
export function presentRun(row: Record<string, unknown>) {
  const run = row as unknown as CrewRun;
  const active = run.members.filter((member) => member.active);
  const closed = run.members.filter((member) => member.status === 'completed');
  const hours = closed.reduce((total, member) => total + (member.hours ?? 0), 0);
  const first = Math.min(...closed.map((m) => Date.parse(m.start ?? '')));
  const last = Math.max(...closed.map((m) => Date.parse(m.end ?? '')));
  const elapsed =
    active.length || !Number.isFinite(last - first) || last < first
      ? null
      : Math.floor((last - first) / 60000);
  return {
    ...run,
    active,
    hours,
    elapsed,
    elapsedLabel:
      elapsed === null ? '' : elapsed < 1 ? 'Under 1 min elapsed' : elapsed + ' min elapsed',
  };
}
