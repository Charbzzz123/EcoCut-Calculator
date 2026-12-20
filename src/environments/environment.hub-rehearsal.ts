import type { Environment } from './environment.types';

// Used only by the isolated hub browser tests.
export const environment: Environment = {
  production: true,
  apiBaseUrl: '/api',
  enforceVerifiedAddress: false,
  entra: { enabled: false, clientId: '', authority: '', knownAuthority: '', apiScope: '' },
};
