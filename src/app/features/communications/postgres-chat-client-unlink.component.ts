import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  input,
  signal,
} from '@angular/core';
import { AuthProofService } from '../auth/auth-proof.service.js';
import { ChatsFacade } from './chats.facade.js';

@Component({
  selector: 'app-postgres-chat-client-unlink',
  standalone: true,
  templateUrl: './postgres-chat-client-unlink.component.html',
  styleUrl: './postgres-chat-client-unlink.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PostgresChatClientUnlinkComponent {
  private readonly auth = inject(AuthProofService);
  private readonly chats = inject(ChatsFacade);
  private readonly destroyRef = inject(DestroyRef);
  readonly companyId = input.required<string>();
  readonly conversationId = input.required<string>();
  readonly clientId = input.required<string>();
  readonly clientName = input.required<string>();

  protected readonly revision = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly notice = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);

  protected async review(): Promise<void> {
    if (this.busy()) return;
    this.notice.set(null);
    this.error.set(null);
    this.busy.set(true);
    try {
      const link = await this.auth.getChatClientLink(this.companyId(), this.conversationId());
      if (this.destroyRef.destroyed) return;
      if (link.clientId !== this.clientId()) {
        this.error.set('The client link changed. Refresh Chats to see the current client.');
      } else if (link.source === 'imported') {
        this.notice.set('Imported client links are protected during this rehearsal.');
      } else if (link.source === 'runtime' && link.revision) {
        this.revision.set(link.revision);
      } else {
        this.error.set('Could not verify the current client link. Refresh Chats and try again.');
      }
    } catch {
      if (!this.destroyRef.destroyed)
        this.error.set('Could not review this client link. Try again.');
    } finally {
      this.busy.set(false);
    }
  }

  protected async unlink(): Promise<void> {
    const revision = this.revision();
    if (!revision || this.busy()) return;
    this.revision.set(null);
    this.busy.set(true);
    try {
      await this.chats.unlinkPostgresClient(this.conversationId(), revision);
    } catch (error) {
      if (this.destroyRef.destroyed) return;
      this.error.set(
        error instanceof HttpErrorResponse && [409, 412].includes(error.status)
          ? 'The client link changed. Review the current link before trying again.'
          : 'Could not confirm removal. Review the current link before trying again.',
      );
    } finally {
      this.busy.set(false);
    }
  }
}
