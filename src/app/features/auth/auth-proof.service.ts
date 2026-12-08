import { HttpClient, HttpHeaders } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { MsalService } from '@azure/msal-angular';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';

export interface AuthProofResult {
  verified: true;
}

@Injectable({ providedIn: 'root' })
export class AuthProofService {
  private readonly http = inject(HttpClient);
  private readonly msal = inject(MsalService);

  async verifyCurrentSession(): Promise<AuthProofResult> {
    const config = environment.entra;
    const account = this.msal.instance.getActiveAccount();
    if (!config.enabled || !account) throw new Error('Sign in is required.');

    const { accessToken } = await firstValueFrom(
      this.msal.acquireTokenSilent({
        account,
        scopes: [config.apiScope],
      }),
    );
    return firstValueFrom(
      this.http.get<AuthProofResult>(`${environment.apiBaseUrl}/auth/proof`, {
        headers: new HttpHeaders({ Authorization: `Bearer ${accessToken}` }),
      }),
    );
  }
}
