import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { MsalService } from '@azure/msal-angular';
import { defer, firstValueFrom, type Observable, switchMap } from 'rxjs';
import type {
  ChatConversationListResult,
  ChatConversationSummary,
  ChatMessageListResult,
} from '@shared/domain/communications/chats-api.service.js';
import type { ClientSummary } from '@shared/domain/entry/entry-repository.service.js';
import { environment } from '../../../environments/environment';

// Fields displayed in the preview. The download retains the full API response.
export interface CompanyReconciliation {
  companyId: string;
  addresses: { accounts: number; counterRows: number; importedAccounts: number; importedCounterRows: number };
  entries: {
    importRecorded: boolean;
    clients: number;
    opportunities: number;
    bookedJobs: number;
    acceptedQuoteCents: string;
    acceptedQuotesNeedingReview: number;
  };
  crew: { importRecorded: boolean; roster: number; assignments: number; totalHours: string };
  communications: {
    importRecorded: boolean;
    conversations: number;
    importedSuppressions: number;
    runtimeSuppressions: number;
    heldDispatches: number;
  };
}

export interface HeldDispatchPage {
  items: { campaignId: string }[];
  total: number;
  limit: number;
  offset: number;
}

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

type UnlinkedChatPage = Omit<ChatConversationListResult, 'items'> & {
  items: Pick<
    ChatConversationSummary,
    'conversationId' | 'displayName' | 'participantPhone' | 'lastMessageAt' | 'unreadCount'
  >[];
};

@Injectable({ providedIn: 'root' })
export class AuthProofService {
  private readonly http = inject(HttpClient);
  private readonly msal = environment.postgresRehearsal ? null : inject(MsalService);

  verifyCurrentSession(): Promise<AuthProofResult> {
    return firstValueFrom(this.authorizedGet<AuthProofResult>('/auth/proof'));
  }

  getCompanyReconciliation(companyId: string) {
    return this.authorizedGet<CompanyReconciliation>(
      `/storage/postgres/companies/${encodeURIComponent(companyId)}/reconciliation`,
    );
  }

  listHeldDispatches(companyId: string, limit: number, offset: number) {
    return this.authorizedGet<HeldDispatchPage>(
      `/communications/postgres/companies/${encodeURIComponent(companyId)}/held-dispatches`,
      new HttpParams({ fromObject: { limit, offset } }),
    );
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

  listChatConversations(
    companyId: string,
    options: { query: string; limit: number; offset?: number; unlinked?: boolean },
  ) {
    const params = new HttpParams({
      fromObject: {
        query: options.query,
        limit: options.limit,
        offset: options.offset ?? 0,
      },
    });
    const path = `/communications/postgres/companies/${encodeURIComponent(companyId)}/chats/conversations`;
    if (options.unlinked) {
      return firstValueFrom(this.authorizedGet<UnlinkedChatPage>(`${path}/unlinked`, params)).then(
        (page): ChatConversationListResult => ({
          ...page,
          items: page.items.map(
            ({ conversationId, displayName, participantPhone, lastMessageAt, unreadCount }) => ({
              conversationId,
              displayName,
              participantPhone,
              lastMessageAt,
              unreadCount,
              linkedClientId: null,
              lastMessagePreview: null,
              lastMessageDirection: 'unknown',
            }),
          ),
        }),
      );
    }
    return firstValueFrom(this.authorizedGet<ChatConversationListResult>(path, params));
  }

  listChatMessages(companyId: string, conversationId: string, limit: number) {
    return firstValueFrom(
      this.authorizedGet<ChatMessageListResult>(
        `/communications/postgres/companies/${encodeURIComponent(companyId)}/chats/conversations/${encodeURIComponent(conversationId)}/messages`,
        new HttpParams().set('limit', limit),
      ),
    );
  }

  getChatClientSummary(companyId: string, clientId: string): Promise<ClientSummary> {
    return firstValueFrom(
      this.authorizedGet<ClientSummary>(
        `/clients/postgres/companies/${encodeURIComponent(companyId)}/${encodeURIComponent(clientId)}/summary`,
      ),
    );
  }

  searchChatClients(companyId: string, query: string) {
    return firstValueFrom(
      this.authorizedGet<{ records: ClientSummary[]; nextCursor: string | null }>(
        `/clients/postgres/companies/${encodeURIComponent(companyId)}`,
        new HttpParams({ fromObject: { q: query, limit: 20 } }),
      ),
    );
  }

  linkChatClient(companyId: string, conversationId: string, clientId: string): Promise<void> {
    const path = `/communications/postgres/companies/${encodeURIComponent(companyId)}/chats/conversations/${encodeURIComponent(conversationId)}/client-link`;
    return firstValueFrom(
      this.authorizedRequest((headers) =>
        this.http.put<void>(`${environment.apiBaseUrl}${path}`, { clientId }, { headers }),
      ),
    );
  }

  getChatClientLink(companyId: string, conversationId: string) {
    return firstValueFrom(
      this.authorizedGet<{
        clientId: string | null;
        source: 'runtime' | 'imported' | null;
        revision: string | null;
      }>(
        `/communications/postgres/companies/${encodeURIComponent(companyId)}/chats/conversations/${encodeURIComponent(conversationId)}/client-link`,
      ),
    );
  }

  unlinkChatClient(companyId: string, conversationId: string, revision: string): Promise<void> {
    const path = `/communications/postgres/companies/${encodeURIComponent(companyId)}/chats/conversations/${encodeURIComponent(conversationId)}/client-link`;
    return firstValueFrom(
      this.authorizedRequest((headers) =>
        this.http.delete<void>(`${environment.apiBaseUrl}${path}`, {
          headers: headers.set('If-Match', `"${revision}"`),
        }),
      ),
    );
  }

  markChatRead(companyId: string, conversationId: string, messageId: string): Promise<void> {
    const path = `/communications/postgres/companies/${encodeURIComponent(companyId)}/chats/conversations/${encodeURIComponent(conversationId)}/read`;
    return firstValueFrom(
      this.authorizedRequest((headers) =>
        this.http.put<void>(`${environment.apiBaseUrl}${path}`, { messageId }, { headers }),
      ),
    );
  }

  private authorizedGet<T>(path: string, params?: HttpParams) {
    return this.authorizedRequest((headers) =>
      this.http.get<T>(`${environment.apiBaseUrl}${path}`, { params, headers }),
    );
  }

  private authorizedRequest<T>(request: (headers: HttpHeaders) => Observable<T>) {
    // Playwright supplies the signed identity only on allowlisted loopback requests.
    const msal = this.msal;
    if (!msal) return request(new HttpHeaders());
    return defer(async () => {
      const config = environment.entra;
      await msal.instance.initialize();
      const account = msal.instance.getActiveAccount();
      if (!config.enabled || !account) throw new Error('Sign in is required.');
      return firstValueFrom(msal.acquireTokenSilent({ account, scopes: [config.apiScope] }));
    }).pipe(
      switchMap(({ accessToken }) =>
        request(new HttpHeaders({ Authorization: `Bearer ${accessToken}` })),
      ),
    );
  }
}
