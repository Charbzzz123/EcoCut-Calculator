import { buildJobDisplayLabel } from './job-display-label';

describe('buildJobDisplayLabel', () => {
  it('combines a client name and job type once in the canonical order', () => {
    expect(buildJobDisplayLabel(' Alex North ', ' Hedge Trimming ')).toBe(
      'Alex North - Hedge Trimming',
    );
  });

  it('falls back to the available part without extra punctuation', () => {
    expect(buildJobDisplayLabel('Alex North', '')).toBe('Alex North');
    expect(buildJobDisplayLabel('', 'Hedge Trimming')).toBe('Hedge Trimming');
    expect(buildJobDisplayLabel(null, null)).toBe('Client job');
  });
});
