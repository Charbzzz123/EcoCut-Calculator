import { environment as defaults } from './environment.development';
import type { Environment } from './environment.types';

// Disposable browser rehearsal only. Authentication is supplied by the local test runner.
export const environment: Environment = {
  ...defaults,
  postgresRehearsal: true,
  entra: { ...defaults.entra, enabled: false },
};
