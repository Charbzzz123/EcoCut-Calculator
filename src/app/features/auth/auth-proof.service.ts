import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { MsalService } from '@azure/msal-angular';
import { defer, firstValueFrom, switchMap } from 'rxjs';
import { environment } from '../../../environments/environment';

export interface AuthProofResult {
  verified: true;
}

export interface LocalBooking {
  entryId: string;
  start: string;
  end: string;
  revision: string;
}

interface LocalBookingPage {
  records: LocalBooking[];
  nextCursor: string | null;
}

@Injectable({ providedIn: 'root' })
export class AuthProofService {
  private readonly http = inject(HttpClient);
  private readonly msal = inject(MsalService);

  verifyCurrentSession(): Promise<AuthProofResult> {
    return firstValueFrom(this.authorizedGet<AuthProofResult>('/auth/proof'));
  }

  listLocalBookings(
    companyId: string,
    range: { timeMin: string; timeMax: string },
    after: string | null,
  ) {
    let params = new HttpParams({ fromObject: { ...range, limit: '20' } });
    if (after) params = params.set('after', after);
    return this.authorizedGet<LocalBookingPage>(
      `/calendar/postgres/companies/${encodeURIComponent(companyId)}/local-bookings`,
      params,
    );
  }

  private authorizedGet<T>(path: string, params?: HttpParams) {
    return defer(() => {
      const config = environment.entra;
      const account = this.msal.instance.getActiveAccount();
      if (!config.enabled || !account) throw new Error('Sign in is required.');
      return this.msal.acquireTokenSilent({ account, scopes: [config.apiScope] });
    }).pipe(
      switchMap(({ accessToken }) =>
        this.http.get<T>(`${environment.apiBaseUrl}${path}`, {
          params,
          headers: new HttpHeaders({ Authorization: `Bearer ${accessToken}` }),
        }),
      ),
    );
  }
}
