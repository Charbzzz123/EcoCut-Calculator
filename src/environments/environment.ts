import type { Environment } from './environment.types';

export const environment: Environment = {
  production: true,
  apiBaseUrl: '/api',
  enforceVerifiedAddress: false,
  entra: {
    enabled: false,
    clientId: '',
    authority: '',
    knownAuthority: '',
    apiScope: '',
  },
};
