import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import type { ClientSummary } from '@shared/domain/entry/entry-repository.service.js';
import { AuthProofService } from '../auth/auth-proof.service.js';

@Component({
  selector: 'app-postgres-chat-client-link',
  standalone: true,
  imports: [ReactiveFormsModule],
  templateUrl: './postgres-chat-client-link.component.html',
  styleUrl: './postgres-chat-client-link.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PostgresChatClientLinkComponent {
  private readonly auth = inject(AuthProofService);
  private readonly destroyRef = inject(DestroyRef);
  readonly companyId = input.required<string>();
  readonly conversationId = input.required<string>();
  readonly linked = output<void>();

  protected readonly query = new FormControl('', { nonNullable: true });
  protected readonly results = signal<ClientSummary[] | null>(null);
  protected readonly hasMore = signal(false);
  protected readonly selectedClient = signal<ClientSummary | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  protected async search(): Promise<void> {
    const query = this.query.value.trim();
    if (!query || this.busy()) return;
    this.selectedClient.set(null);
    this.results.set(null);
    this.error.set(null);
    this.busy.set(true);
    try {
      const page = await this.auth.searchChatClients(this.companyId(), query);
      if (this.destroyRef.destroyed) return;
      this.results.set(page.records);
      this.hasMore.set(page.nextCursor !== null);
    } catch {
      if (!this.destroyRef.destroyed)
        this.error.set('Unable to search company clients. Try again.');
    } finally {
      this.busy.set(false);
    }
  }

  protected async link(): Promise<void> {
    const client = this.selectedClient();
    if (!client || this.busy()) return;
    this.error.set(null);
    this.busy.set(true);
    try {
      await this.auth.linkChatClient(this.companyId(), this.conversationId(), client.clientId);
      if (!this.destroyRef.destroyed) this.linked.emit();
    } catch (error) {
      if (!this.destroyRef.destroyed) {
        this.error.set(
          error instanceof HttpErrorResponse && error.status === 409
            ? 'This contact or client already has a link. Refresh the inbox to see the current state.'
            : 'Unable to link this client. Try again.',
        );
      }
    } finally {
      this.busy.set(false);
    }
  }
}
