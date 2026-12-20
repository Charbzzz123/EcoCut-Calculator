import { Injectable, signal } from '@angular/core';

// Browser-test replacement only. Production builds use hub-auth.service.ts.
@Injectable({ providedIn: 'root' })
export class HubAuthService {
  readonly state = signal<'loading' | 'signed-out' | 'signed-in' | 'unconfigured' | 'error'>(
    'loading',
  );
  readonly accountName = signal('');
  private account = '';
  async initialize(): Promise<void> {
    if (this.state() !== 'loading') return;
    this.state.set('signed-out');
    return Promise.resolve();
  }
  async signIn(): Promise<void> {
    this.account = sessionStorage.getItem('hub-fixture-account') ?? 'manager';
    this.accountName.set(this.account);
    this.state.set('signed-in');
    return Promise.resolve();
  }
  async signOut(): Promise<void> {
    this.account = '';
    this.accountName.set('');
    this.state.set('signed-out');
    return Promise.resolve();
  }
  async accessToken(): Promise<string> {
    if (!this.account) throw new Error('Sign-in required.');
    return Promise.resolve('fixture-' + this.account);
  }
}
