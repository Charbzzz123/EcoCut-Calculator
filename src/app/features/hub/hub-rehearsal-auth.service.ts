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
    const saved = sessionStorage.getItem('hub-fixture-signed-in');
    if (saved) {
      this.account = saved;
      this.accountName.set(saved);
      this.state.set('signed-in');
    } else this.state.set('signed-out');
    return Promise.resolve();
  }
  async signIn(): Promise<void> {
    this.account = sessionStorage.getItem('hub-fixture-account') ?? 'manager';
    sessionStorage.setItem('hub-fixture-signed-in', this.account);
    this.accountName.set(this.account);
    this.state.set('signed-in');
    return Promise.resolve();
  }
  async signOut(): Promise<void> {
    this.account = '';
    sessionStorage.removeItem('hub-fixture-signed-in');
    this.accountName.set('');
    this.state.set('signed-out');
    return Promise.resolve();
  }
  async accessToken(): Promise<string> {
    if (!this.account) throw new Error('Sign-in required.');
    return Promise.resolve('fixture-' + this.account);
  }
}
