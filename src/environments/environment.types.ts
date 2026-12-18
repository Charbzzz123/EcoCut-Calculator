export interface Environment {
  production: boolean;
  postgresRehearsal?: boolean;
  apiBaseUrl: string;
  enforceVerifiedAddress: boolean;
  entra: {
    enabled: boolean;
    clientId: string;
    authority: string;
    knownAuthority: string;
    apiScope: string;
  };
}
