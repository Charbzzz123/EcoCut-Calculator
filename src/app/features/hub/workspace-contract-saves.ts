import { HttpErrorResponse } from '@angular/common/http';
import { effect, inject, Injectable, signal } from '@angular/core';
import { shareReplay, tap } from 'rxjs';
import { HubApiService } from './hub-api.service';
import { HubAuthService } from './hub-auth.service';

export interface ContractChangeCommand {
  id: string;
  kind: string;
  cents: number | null;
  targetId: string | null;
  accountId: string | null;
  method: string | null;
  effectiveOn: string;
  note: string | null;
}

interface ContractSave {
  status: 'pending' | 'uncertain' | 'saved';
  command: ContractChangeCommand;
}

@Injectable({ providedIn: 'root' })
export class WorkspaceContractSaves {
  private readonly api = inject(HubApiService);
  private readonly auth = inject(HubAuthService);
  private readonly states = signal(new Map<string, ContractSave>());

  constructor() {
    effect(() => {
      if (this.auth.state() !== 'signed-in') this.states.set(new Map());
    });
  }

  current(company: string, contractId: string) {
    return this.states().get(this.key(company, contractId));
  }

  acknowledge(company: string, contractId: string, changeId: string) {
    const current = this.current(company, contractId);
    if (current?.command.id === changeId && current.status !== 'pending')
      this.set(this.key(company, contractId));
  }

  submit<T>(company: string, contractId: string, command: ContractChangeCommand) {
    const key = this.key(company, contractId);
    const current = this.states().get(key);
    if (current && (current.status !== 'uncertain' || current.command !== command)) return;

    const pending = { status: 'pending', command } as const;
    this.set(key, pending);
    const complete = (state?: ContractSave) => {
      if (this.auth.state() === 'signed-in' && this.states().get(key) === pending)
        this.set(key, state);
    };
    const endpoint =
      '/finance/postgres/companies/' +
      encodeURIComponent(company) +
      '/contracts/' +
      encodeURIComponent(contractId) +
      '/changes';
    return this.api.post<T>(endpoint, command).pipe(
      tap({
        next: () => complete({ status: 'saved', command }),
        error: (error: unknown) => {
          const rejected =
            !current &&
            error instanceof HttpErrorResponse &&
            error.status >= 400 &&
            error.status < 500 &&
            error.status !== 408;
          complete(rejected ? undefined : { status: 'uncertain', command });
        },
      }),
      // Keep a submitted request alive if the operator leaves this contract.
      shareReplay({ bufferSize: 1, refCount: false }),
    );
  }

  private key(company: string, contractId: string) {
    return JSON.stringify([company, contractId]);
  }

  private set(key: string, state?: ContractSave) {
    this.states.update((current) => {
      const next = new Map(current);
      if (state) next.set(key, state);
      else next.delete(key);
      return next;
    });
  }
}
