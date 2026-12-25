import { presentRun } from './crew-run';

describe('run review', () => {
  const early = {
    status: 'completed',
    active: false,
    start: '2026-07-01T23:00Z',
    end: '2026-07-02T00:30Z',
    hours: 1.5,
  };
  it('distinguishes combined hours from elapsed minutes across midnight', () => {
    const run = presentRun({ members: [early, { ...early, hours: 2, end: '2026-07-02T01:00Z' }] });
    expect(run.hours).toBe(3.5);
    expect(run.elapsedLabel).toBe('120 min elapsed');
  });
  it('shows only reconciled closed shifts and leaves elapsed time open while anyone works', () => {
    const run = presentRun({
      members: [
        early,
        { ...early, hours: null },
        { ...early, active: true, status: 'scheduled', hours: 3, end: null },
      ],
    });
    expect(run.active.length).toBe(1);
    expect(run.hours).toBe(1.5);
    expect(run.elapsedLabel).toBe('');
  });
  it('shows a sub-minute test run separately from rounded recorded time', () => {
    const run = presentRun({ members: [{ ...early, end: '2026-07-01T23:00:20Z', hours: 0.25 }] });
    expect(run.elapsedLabel).toBe('Under 1 min elapsed');
    expect(run.hours).toBe(0.25);
  });
});
