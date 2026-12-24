import { Component, OnInit, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { MsalService } from '@azure/msal-angular';
import { InteractionRequiredAuthError } from '@azure/msal-browser';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AuthProofService } from './auth-proof.service';
import { LocalBookingsTestComponent } from './local-bookings-test.component';

type AuthTestState = 'checking' | 'signed-out' | 'verifying' | 'verified' | 'signing-out' | 'error';

@Component({
  selector: 'app-auth-test',
  standalone: true,
  imports: [LocalBookingsTestComponent],
  templateUrl: './auth-test.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './auth-test.component.scss',
})
export class AuthTestComponent implements OnInit {
  private readonly msal = inject(MsalService);
  private readonly proof = inject(AuthProofService);
  protected readonly state = signal<AuthTestState>('checking');
  protected readonly accountName = signal('');
  protected readonly errorMessage = signal('');

  async ngOnInit(): Promise<void> {
    try {
      await this.msal.instance.initialize();
      const result = await firstValueFrom(this.msal.handleRedirectObservable());
      const account =
        result?.account ??
        this.msal.instance.getActiveAccount() ??
        this.msal.instance.getAllAccounts()[0] ??
        null;
      this.msal.instance.setActiveAccount(account);
      if (!account) {
        this.state.set('signed-out');
        return;
      }

      this.accountName.set(account.username);
      await this.verify();
    } catch {
      this.showError('Sign-in could not be initialized. Please reload and try again.');
    }
  }

  signIn(): void {
    const config = environment.entra;
    if (!config.enabled) {
      this.showError('Sign-in is not configured for this build.');
      return;
    }
    this.state.set('checking');
    this.errorMessage.set('');
    this.msal
      .loginRedirect({
        scopes: ['openid', 'profile', config.apiScope],
      })
      .subscribe({
        error: () => this.showError('Sign-in could not start. Please try again.'),
      });
  }

  signOut(): void {
    this.state.set('signing-out');
    this.msal
      .logoutRedirect({
        account: this.msal.instance.getActiveAccount(),
        postLogoutRedirectUri: `${window.location.origin}/auth/test`,
      })
      .subscribe({
        error: () =>
          this.showError('Sign-out could not finish. Please close this tab and try again.'),
      });
  }

  private async verify(): Promise<void> {
    this.state.set('verifying');
    this.errorMessage.set('');
    try {
      await this.proof.verifyCurrentSession();
      this.state.set('verified');
    } catch (error) {
      if (error instanceof InteractionRequiredAuthError) {
        this.state.set('signed-out');
        return;
      }
      this.showError(
        'The API did not verify this sign-in. Check the local API configuration and try again.',
      );
    }
  }

  private showError(message: string): void {
    this.errorMessage.set(message);
    this.state.set('error');
  }
}
