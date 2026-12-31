import { HttpErrorResponse } from '@angular/common/http';
import { effect, inject, Injectable, signal } from '@angular/core';
import { shareReplay, tap } from 'rxjs';
import { HubApiService } from './hub-api.service';
import { HubAuthService } from './hub-auth.service';

interface Command {
  readonly form: Record<string, string>;
  readonly key: string;
  readonly clientId?: string;
}
type LeadSave =
  | { status: 'pending'; command: Command }
  | { status: 'uncertain'; command: Command }
  | { status: 'saved'; jobId: string }
  | { status: 'rejected'; reason?: 'ambiguous-client-match' };

@Injectable({ providedIn: 'root' })
export class WorkspaceLeadSaves {
  private readonly api = inject(HubApiService);
  private readonly auth = inject(HubAuthService);
  private readonly states = signal(new Map<string, LeadSave>());

  constructor() {
    effect(() => {
      if (this.auth.state() !== 'signed-in') this.states.set(new Map());
    });
  }

  current(company: string) {
    return this.states().get(company);
  }

  dismiss(company: string) {
    const status = this.current(company)?.status;
    if (status === 'saved' || status === 'rejected') this.set(company);
  }

  start(company: string, form: Record<string, string>, clientId?: string) {
    const status = this.current(company)?.status;
    if (status === 'pending' || status === 'uncertain') return;
    return this.send(company, { form: { ...form }, key: crypto.randomUUID(), clientId });
  }

  retry(company: string) {
    const current = this.current(company);
    if (current?.status === 'uncertain') return this.send(company, current.command);
    return undefined;
  }

  private send(company: string, command: Command) {
    const wasUncertain = this.current(company)?.status === 'uncertain';
    const pending = { status: 'pending', command } as const;
    this.set(company, pending);
    const complete = (state: LeadSave) => {
      if (this.auth.state() === 'signed-in' && this.current(company) === pending)
        this.set(company, state);
    };
    return this.api.createLead(company, command.form, command.key, command.clientId).pipe(
      tap({
        next: (saved) => complete({ status: 'saved', jobId: saved.id }),
        error: (error: unknown) => {
          const rejected =
            !wasUncertain &&
            error instanceof HttpErrorResponse &&
            error.status >= 400 &&
            error.status < 500 &&
            error.status !== 408;
          complete(
            rejected
              ? {
                  status: 'rejected',
                  reason:
                    error.error?.code === 'ambiguous-client-match'
                      ? 'ambiguous-client-match'
                      : undefined,
                }
              : { status: 'uncertain', command },
          );
        },
      }),
      // Deliver the result to the original workspace if still open. The
      // submitted request stays with its company even if that view unsubscribes.
      shareReplay({ bufferSize: 1, refCount: false }),
    );
  }

  private set(company: string, state?: LeadSave) {
    this.states.update((current) => {
      const next = new Map(current);
      if (state) next.set(company, state);
      else next.delete(company);
      return next;
    });
  }
}
