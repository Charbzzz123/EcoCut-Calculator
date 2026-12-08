import { assertApiRuntimeCanStart } from './api-runtime-gate';

describe('API runtime readiness gate', () => {
  it.each(['development', 'test', undefined])(
    'allows the %s environment for local and test work',
    (environment) => {
      expect(() => assertApiRuntimeCanStart(environment)).not.toThrow();
    },
  );

  it('blocks production until API identity and company scope are implemented', () => {
    expect(() => assertApiRuntimeCanStart('production')).toThrow(
      /identity, company authorization, and isolation are complete/i,
    );
  });
});
