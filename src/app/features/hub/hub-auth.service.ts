import { Injectable, signal } from '@angular/core';
import { AccountInfo, PublicClientApplication } from '@azure/msal-browser';

interface HubIdentityConfig {
  enabled: boolean;
  clientId: string;
  authority: string;
  knownAuthority: string;
  apiScope: string;
}

@Injectable({ providedIn: 'root' })
export class HubAuthService {
  readonly state = signal<'loading' | 'signed-out' | 'signed-in' | 'unconfigured' | 'error'>(
    'loading',
  );
  readonly accountName = signal('');
  private client?: PublicClientApplication;
  private config?: HubIdentityConfig;
  private account?: AccountInfo;
  private initialization?: Promise<void>;
  private generation = 0;

  initialize(): Promise<void> {
    return (this.initialization ??= this.prepare());
  }

  private async prepare(): Promise<void> {
    try {
      const response = await fetch('/ecogrand-identity.json', { cache: 'no-store' });
      if (!response.ok) throw new Error('Identity configuration unavailable');
      const config = (await response.json()) as HubIdentityConfig;
      if (!config.enabled) {
        this.state.set('unconfigured');
        return;
      }
      const authority = new URL(config.authority);
      if (
        !config.clientId ||
        !config.apiScope ||
        authority.protocol !== 'https:' ||
        authority.username ||
        authority.password ||
        authority.port ||
        !authority.hostname.endsWith('.ciamlogin.com') ||
        authority.hostname.toLowerCase() !== config.knownAuthority.toLowerCase()
      ) {
        throw new Error('Invalid identity configuration');
      }
      this.config = config;
      this.client = new PublicClientApplication({
        auth: {
          clientId: config.clientId,
          authority: config.authority,
          knownAuthorities: [config.knownAuthority],
          redirectUri: location.origin + '/hub/callback',
          postLogoutRedirectUri: location.origin + '/hub',
        },
        cache: { cacheLocation: 'sessionStorage' },
      });
      await this.client.initialize();
      const result = await this.client.handleRedirectPromise();
      const accounts = this.client.getAllAccounts();
      this.account =
        result?.account ??
        this.client.getActiveAccount() ??
        (accounts.length === 1 ? accounts[0] : undefined);
      if (this.account) {
        this.client.setActiveAccount(this.account);
        this.accountName.set(this.account.username);
        this.state.set('signed-in');
      } else this.state.set('signed-out');
    } catch {
      this.state.set('error');
    }
  }

  async signIn(): Promise<void> {
    if (!this.client || !this.config) {
      this.state.set('error');
      return;
    }
    try {
      await this.client.loginRedirect({ scopes: [this.config.apiScope], prompt: 'select_account' });
    } catch {
      this.state.set('error');
    }
  }

  async signOut(): Promise<void> {
    const account = this.account;
    this.generation++;
    this.account = undefined;
    this.accountName.set('');
    this.state.set('signed-out');
    try {
      await this.client?.logoutRedirect({
        account,
        postLogoutRedirectUri: location.origin + '/hub',
      });
    } catch {
      this.state.set('error');
    }
  }

  async accessToken(): Promise<string> {
    const generation = this.generation;
    if (!this.client || !this.account || !this.config || this.state() !== 'signed-in')
      throw new Error('Sign-in required.');
    const result = await this.client.acquireTokenSilent({
      account: this.account,
      scopes: [this.config.apiScope],
    });
    if (generation !== this.generation || this.state() !== 'signed-in')
      throw new Error('Session ended.');
    return result.accessToken;
  }
}
