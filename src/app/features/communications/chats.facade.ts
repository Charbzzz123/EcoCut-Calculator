import { computed, DestroyRef, inject, Injectable, Injector, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { FormControl } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AuthProofService } from '../auth/auth-proof.service.js';
import type {
  ChatConversationSummary,
  ChatMessageView,
  ChatProviderHealth,
  SyncChatsResult,
} from '@shared/domain/communications/chats-api.service.js';
import { ChatsApiService } from '@shared/domain/communications/chats-api.service.js';
import type { ClientSummary } from '@shared/domain/entry/entry-repository.service.js';
import { EntryRepositoryService } from '@shared/domain/entry/entry-repository.service.js';

export type ChatsLoadState = 'idle' | 'loading' | 'ready' | 'error';
export type ChatSyncState = 'idle' | 'syncing' | 'synced' | 'failed';

const CONVERSATION_LIMIT = 40;
const MESSAGE_LIMIT = 80;

@Injectable()
export class ChatsFacade {
  private readonly api = inject(ChatsApiService);
  private readonly entries = inject(EntryRepositoryService);
  private readonly route = inject(ActivatedRoute);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  private postgresCompanyId: string | null = null;
  private threadRequest = 0;
  private inboxRequest = 0;
  private searchTimer: ReturnType<typeof setTimeout> | null = null;

  readonly searchControl = new FormControl('', { nonNullable: true });

  /* c8 ignore start - Angular signal field initializers report synthetic branches. */
  private readonly healthSignal = signal<ChatProviderHealth | null>(null);
  private readonly conversationsSignal = signal<ChatConversationSummary[]>([]);
  private readonly messagesSignal = signal<ChatMessageView[]>([]);
  private readonly selectedConversationIdSignal = signal<string | null>(null);
  private readonly conversationTotalSignal = signal(0);
  private readonly conversationsStateSignal = signal<ChatsLoadState>('idle');
  private readonly threadStateSignal = signal<ChatsLoadState>('idle');
  private readonly syncStateSignal = signal<ChatSyncState>('idle');
  private readonly selectedClientContextSignal = signal<ClientSummary | null>(null);
  private readonly clientContextUnavailableSignal = signal(false);
  private readonly loadingMoreConversationsSignal = signal(false);
  private readonly lastSyncResultSignal = signal<SyncChatsResult | null>(null);
  private readonly errorSignal = signal<string | null>(null);
  private readonly showUnlinkedSignal = signal(false);
  private readonly markingReadSignal = signal(false);
  private readonly readMarkerErrorSignal = signal<string | null>(null);
  /* c8 ignore stop */

  readonly health = this.healthSignal.asReadonly();
  readonly conversations = this.conversationsSignal.asReadonly();
  readonly messages = this.messagesSignal.asReadonly();
  readonly selectedConversationId = this.selectedConversationIdSignal.asReadonly();
  readonly conversationTotal = this.conversationTotalSignal.asReadonly();
  readonly conversationsState = this.conversationsStateSignal.asReadonly();
  readonly threadState = this.threadStateSignal.asReadonly();
  readonly syncState = this.syncStateSignal.asReadonly();
  readonly selectedClientContext = this.selectedClientContextSignal.asReadonly();
  readonly clientContextUnavailable = this.clientContextUnavailableSignal.asReadonly();
  readonly loadingMoreConversations = this.loadingMoreConversationsSignal.asReadonly();
  readonly lastSyncResult = this.lastSyncResultSignal.asReadonly();
  readonly error = this.errorSignal.asReadonly();
  readonly showUnlinked = this.showUnlinkedSignal.asReadonly();
  readonly markingRead = this.markingReadSignal.asReadonly();
  readonly readMarkerError = this.readMarkerErrorSignal.asReadonly();

  /* c8 ignore start - computed signal wrappers create synthetic branch metadata. */
  readonly selectedConversation = computed(() => {
    const selectedId = this.selectedConversationIdSignal();
    return (
      this.conversationsSignal().find(
        (conversation) => conversation.conversationId === selectedId,
      ) ?? null
    );
  });

  readonly hasActiveThread = computed(() => Boolean(this.selectedConversation()));
  readonly viewedReadTarget = computed(() => {
    if (this.threadStateSignal() !== 'ready') return null;
    const messages = this.messagesSignal();
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (message.createdAt && Number.isFinite(Date.parse(message.createdAt))) return message;
    }
    return null;
  });

  readonly unreadTotal = computed(() =>
    this.conversationsSignal().reduce((total, conversation) => total + conversation.unreadCount, 0),
  );

  readonly hasMoreConversations = computed(
    () => this.conversationsSignal().length < this.conversationTotalSignal(),
  );
  readonly syncSummary = computed(() => {
    const result = this.lastSyncResultSignal();
    if (!result) {
      return null;
    }

    const details = [
      `Synced ${result.mirrored.conversations} conversation(s)`,
      `${result.mirrored.messages} message(s)`,
    ];

    if (result.contacts.scanned > 0) {
      details.push(`scanned ${result.contacts.scanned} Quo contact(s)`);
    } else if (result.contactCache.reused) {
      details.push(`used ${result.contactCache.phoneNumbers} cached Quo phone(s)`);
    }

    if (result.hydrated.conversationNames > 0) {
      details.push(`updated ${result.hydrated.conversationNames} name(s)`);
    }

    if (
      result.truncated ||
      result.hasMorePages.contacts ||
      result.hasMorePages.conversations ||
      result.hasMorePages.messages
    ) {
      details.push('more Quo pages may be available');
    }

    return `${details.join(', ')}.`;
  });
  /* c8 ignore stop */

  async init(): Promise<void> {
    this.searchControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((query) => this.scheduleSearch(query));
    this.destroyRef.onDestroy(() => {
      if (this.searchTimer) clearTimeout(this.searchTimer);
    });
    await Promise.all([this.refreshHealth(), this.loadConversations()]);
    await this.openRequestedClientThread();
  }

  async initPostgres(companyId: string): Promise<void> {
    this.postgresCompanyId = companyId;
    await this.init();
  }

  async setUnlinkedQueue(showUnlinked: boolean): Promise<void> {
    if (this.postgresCompanyId === null || this.showUnlinkedSignal() === showUnlinked) return;
    this.showUnlinkedSignal.set(showUnlinked);
    this.clearThread();
    this.conversationsSignal.set([]);
    this.conversationTotalSignal.set(0);
    await this.loadConversations(this.searchControl.value);
  }

  async refresh(): Promise<void> {
    await Promise.all([this.refreshHealth(), this.loadConversations(this.searchControl.value)]);
  }

  async unlinkPostgresClient(conversationId: string, revision: string): Promise<void> {
    const companyId = this.postgresCompanyId;
    if (companyId === null) return;
    await this.injector.get(AuthProofService).unlinkChatClient(companyId, conversationId, revision);
    if (this.destroyRef.destroyed) return;
    this.conversationsSignal.update((conversations) =>
      conversations.map((conversation) =>
        conversation.conversationId === conversationId
          ? { ...conversation, linkedClientId: null }
          : conversation,
      ),
    );
    if (this.selectedConversationIdSignal() === conversationId) {
      this.selectedClientContextSignal.set(null);
    }
    await this.refresh();
    if (
      !this.destroyRef.destroyed &&
      this.selectedConversationIdSignal() === conversationId &&
      this.selectedConversation()?.linkedClientId
    ) {
      await this.selectConversation(conversationId);
    }
  }

  async syncChats(): Promise<void> {
    if (this.postgresCompanyId !== null || this.syncStateSignal() === 'syncing') {
      return;
    }

    this.syncStateSignal.set('syncing');
    this.lastSyncResultSignal.set(null);
    this.errorSignal.set(null);
    try {
      const result = await this.api.syncChats({ mode: 'backfill', maxConversations: 500 });
      this.lastSyncResultSignal.set(result);
      this.syncStateSignal.set('synced');
      await this.refresh();
    } catch (error) {
      this.syncStateSignal.set('failed');
      this.errorSignal.set(this.resolveSyncErrorMessage(error));
    }
  }

  async loadMoreConversations(): Promise<void> {
    if (
      this.conversationsStateSignal() === 'loading' ||
      this.loadingMoreConversationsSignal() ||
      !this.hasMoreConversations()
    ) {
      return;
    }

    const request = this.inboxRequest;
    this.loadingMoreConversationsSignal.set(true);
    this.errorSignal.set(null);
    const offset = this.conversationsSignal().length;
    const query = this.searchControl.value.trim();
    try {
      const result = await this.readInbox(query, offset);
      if (!this.isCurrentInbox(request)) return;
      this.conversationsSignal.update((items) => [...items, ...result.items]);
      this.conversationTotalSignal.set(result.total);
      this.conversationsStateSignal.set('ready');
    } catch {
      if (!this.isCurrentInbox(request)) return;
      this.conversationsStateSignal.set('ready');
      this.errorSignal.set('Unable to load more chat conversations right now.');
    } finally {
      if (this.isCurrentInbox(request)) this.loadingMoreConversationsSignal.set(false);
    }
  }

  async refreshHealth(): Promise<void> {
    if (this.postgresCompanyId !== null) return;
    try {
      this.healthSignal.set(await this.api.getHealth());
    } catch {
      this.healthSignal.set(null);
    }
  }

  async loadConversations(query = ''): Promise<void> {
    const request = ++this.inboxRequest;
    this.loadingMoreConversationsSignal.set(false);
    this.conversationsStateSignal.set('loading');
    this.errorSignal.set(null);
    try {
      const result = await this.readInbox(query.trim());
      if (!this.isCurrentInbox(request)) return;
      this.conversationsSignal.set(result.items);
      this.conversationTotalSignal.set(result.total);
      this.conversationsStateSignal.set('ready');

      const selectedId = this.selectedConversationIdSignal();
      if (
        selectedId &&
        !result.items.some((conversation) => conversation.conversationId === selectedId)
      ) {
        this.clearThread();
      }
    } catch {
      if (!this.isCurrentInbox(request)) return;
      this.conversationsStateSignal.set('error');
      this.errorSignal.set('Unable to load chat conversations right now.');
    }
  }

  private isCurrentInbox(request: number): boolean {
    return !this.destroyRef.destroyed && request === this.inboxRequest;
  }

  private readInbox(query: string, offset?: number) {
    const options = { limit: CONVERSATION_LIMIT, ...(offset === undefined ? {} : { offset }) };
    if (this.postgresCompanyId !== null) {
      return this.injector
        .get(AuthProofService)
        .listChatConversations(this.postgresCompanyId, {
          ...options,
          query,
          unlinked: this.showUnlinkedSignal(),
        });
    }
    return query
      ? this.api.searchConversations({ ...options, query })
      : this.api.listConversations(options);
  }

  async selectConversation(conversationId: string): Promise<void> {
    const request = ++this.threadRequest;
    this.selectedConversationIdSignal.set(conversationId);
    this.selectedClientContextSignal.set(null);
    this.clientContextUnavailableSignal.set(false);
    this.readMarkerErrorSignal.set(null);
    this.threadStateSignal.set('loading');
    this.errorSignal.set(null);
    const selectedConversation = this.conversationsSignal().find(
      (conversation) => conversation.conversationId === conversationId,
    );
    const clientContext = this.loadSelectedClientContext(
      selectedConversation?.linkedClientId ?? null,
      request,
    );
    if (this.postgresCompanyId === null) await clientContext;
    try {
      const result =
        this.postgresCompanyId === null
          ? await this.api.listMessages(conversationId, { limit: MESSAGE_LIMIT })
          : await this.injector
              .get(AuthProofService)
              .listChatMessages(this.postgresCompanyId, conversationId, MESSAGE_LIMIT);
      if (!this.isCurrentThread(request)) return;
      this.messagesSignal.set(this.sortMessagesAscending(result.items));
      this.threadStateSignal.set('ready');
      if (this.postgresCompanyId !== null) return;
      await this.api.markConversationRead(conversationId);
      this.conversationsSignal.update((conversations) =>
        conversations.map((conversation) =>
          conversation.conversationId === conversationId
            ? { ...conversation, unreadCount: 0 }
            : conversation,
        ),
      );
    } catch {
      if (!this.isCurrentThread(request)) return;
      this.threadStateSignal.set('error');
      this.errorSignal.set('Unable to load this conversation right now.');
    }
  }

  async markViewedMessagesRead(): Promise<void> {
    const companyId = this.postgresCompanyId;
    const conversationId = this.selectedConversationIdSignal();
    const message = this.viewedReadTarget();
    if (
      companyId === null ||
      !conversationId ||
      message?.conversationId !== conversationId ||
      this.markingReadSignal()
    ) {
      return;
    }

    this.markingReadSignal.set(true);
    this.readMarkerErrorSignal.set(null);
    try {
      await this.injector
        .get(AuthProofService)
        .markChatRead(companyId, conversationId, message.messageId);
      if (this.destroyRef.destroyed) return;
      const index = this.conversationsSignal().findIndex(
        (item) => item.conversationId === conversationId,
      );
      if (index < 0) return;
      const query = this.searchControl.value.trim();
      const offset = Math.floor(index / CONVERSATION_LIMIT) * CONVERSATION_LIMIT;
      const request = this.inboxRequest;
      const page = await this.readInbox(query, offset);
      if (!this.isCurrentInbox(request) || query !== this.searchControl.value.trim()) return;
      const current = page.items.find((item) => item.conversationId === conversationId);
      if (!current) {
        await this.loadConversations(query);
        return;
      }
      this.conversationsSignal.update((items) =>
        items.map((item) =>
          item.conversationId === conversationId
            ? { ...item, unreadCount: current.unreadCount }
            : item,
        ),
      );
    } catch {
      if (!this.destroyRef.destroyed && this.selectedConversationIdSignal() === conversationId) {
        this.readMarkerErrorSignal.set('Unable to confirm the read position. Try again.');
      }
    } finally {
      this.markingReadSignal.set(false);
    }
  }

  clearThread(): void {
    this.threadRequest += 1;
    this.clientContextUnavailableSignal.set(false);
    this.selectedConversationIdSignal.set(null);
    this.messagesSignal.set([]);
    this.selectedClientContextSignal.set(null);
    this.threadStateSignal.set('idle');
  }

  private scheduleSearch(query: string): void {
    if (this.searchTimer) {
      clearTimeout(this.searchTimer);
    }
    this.searchTimer = setTimeout(() => {
      void this.loadConversations(query);
    }, 300);
  }

  private sortMessagesAscending(messages: ChatMessageView[]): ChatMessageView[] {
    return [...messages].sort((left, right) => {
      const leftTime = left.createdAt ? Date.parse(left.createdAt) : 0;
      const rightTime = right.createdAt ? Date.parse(right.createdAt) : 0;
      return leftTime - rightTime;
    });
  }

  private resolveSyncErrorMessage(error: unknown): string {
    const fallback = 'Unable to sync Quo conversations right now.';
    if (!error || typeof error !== 'object' || !('error' in error)) {
      return fallback;
    }

    const payload = (error as { error?: { message?: unknown; details?: unknown } }).error;
    const details =
      typeof payload?.message === 'string'
        ? payload.message
        : typeof payload?.details === 'string'
          ? payload.details
          : null;

    return details ? `${fallback} ${details}` : fallback;
  }

  private async openRequestedClientThread(): Promise<void> {
    if (this.postgresCompanyId !== null) return;
    const clientId = this.route.snapshot.queryParamMap.get('clientId')?.trim();
    if (!clientId) {
      return;
    }

    try {
      let conversation = this.conversationsSignal().find(
        (item) => item.linkedClientId === clientId,
      );
      if (!conversation) {
        const result = await this.api.searchConversations({
          query: clientId,
          limit: CONVERSATION_LIMIT,
        });
        this.conversationsSignal.set(result.items);
        this.conversationTotalSignal.set(result.total);
        conversation = result.items.find((item) => item.linkedClientId === clientId);
      }

      if (conversation) {
        await this.selectConversation(conversation.conversationId);
      } else {
        this.errorSignal.set('No linked chat conversation exists for this client yet.');
      }
    } catch {
      this.errorSignal.set('Unable to open the linked client chat right now.');
    }
  }

  private isCurrentThread(request: number): boolean {
    return !this.destroyRef.destroyed && this.threadRequest === request;
  }

  private async loadSelectedClientContext(clientId: string | null, request: number): Promise<void> {
    if (!clientId) return;

    const companyId = this.postgresCompanyId;
    try {
      const client =
        companyId === null
          ? await this.entries.getClientDetail(clientId)
          : await this.injector.get(AuthProofService).getChatClientSummary(companyId, clientId);
      if (this.isCurrentThread(request)) this.selectedClientContextSignal.set(client);
    } catch {
      if (companyId !== null && this.isCurrentThread(request)) {
        this.clientContextUnavailableSignal.set(true);
      }
    }
  }
}
