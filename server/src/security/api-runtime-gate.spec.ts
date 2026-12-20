import { assertApiRuntimeCanStart } from './api-runtime-gate';

describe('API runtime readiness gate', () => {
  const configured = {
    ENTRA_API_AUDIENCE: 'api://test',
    ENTRA_OPENID_CONFIGURATION_URL:
      'https://example.ciamlogin.com/test/.well-known/openid-configuration',
    ECOGRAND_DATABASE_URL: 'postgres://runtime@db.example/crm',
  };
  it.each(['development', 'test', undefined])(
    'allows %s local work',
    (environment) => {
      expect(() => assertApiRuntimeCanStart(environment, {})).not.toThrow();
    },
  );
  it('requires production identity and database configuration', () => {
    expect(() => assertApiRuntimeCanStart('production', {})).toThrow('Entra');
    expect(() =>
      assertApiRuntimeCanStart('production', {
        ...configured,
        ECOGRAND_DATABASE_URL: '',
      }),
    ).toThrow('configuration');
    expect(() =>
      assertApiRuntimeCanStart('production', configured),
    ).not.toThrow();
  });
  it('rejects unknown runtime modes', () => {
    expect(() => assertApiRuntimeCanStart('staging', configured)).toThrow(
      'Unsupported',
    );
  });
  it('rejects synthetic settings in production', () => {
    expect(() =>
      assertApiRuntimeCanStart('production', {
        ...configured,
        ECOGRAND_SYNTHETIC_CHAT_SIGNING_KEY: 'fixture',
      }),
    ).toThrow('Synthetic');
  });
});
