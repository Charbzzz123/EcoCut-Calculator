import type { Environment } from './environment.types';

export const environment: Environment = {
  production: false,
  apiBaseUrl: '/api',
  enforceVerifiedAddress: false,
  entra: {
    enabled: true,
    clientId: '5b6bdb79-10fd-41a1-9e34-6489c6349552',
    authority: 'https://ecograndcrmtest.ciamlogin.com/',
    knownAuthority: 'ecograndcrmtest.ciamlogin.com',
    apiScope: 'api://0ae8e714-123a-4a17-a10d-14592a6363e8/access_as_user',
  },
};
