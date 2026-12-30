import { effect, inject, Injectable, signal } from '@angular/core';
import { shareReplay, tap } from 'rxjs';
import { type BookingState, HubApiService } from './hub-api.service';
import { HubAuthService } from './hub-auth.service';

interface BookingSave {
  companyId: string;
  jobId: string;
  label: string;
  status: 'pending' | 'saved' | 'uncertain';
}

@Injectable({ providedIn: 'root' })
export class WorkspaceBookingSaves {
  private readonly api = inject(HubApiService);
  private readonly auth = inject(HubAuthService);
  private readonly saves = signal<BookingSave[]>([]);

  constructor() {
    effect(() => {
      if (this.auth.state() !== 'signed-in') this.saves.set([]);
    });
  }

  current(companyId: string) {
    return this.saves().filter((save) => save.companyId === companyId);
  }

  acknowledge(companyId: string, jobId: string) {
    this.saves.update((saves) =>
      saves.filter(
        (save) => save.companyId !== companyId || save.jobId !== jobId || save.status === 'pending',
      ),
    );
  }

  submit(
    companyId: string,
    jobId: string,
    label: string,
    state: BookingState,
    start: string,
    end: string,
  ) {
    if (this.current(companyId).some((save) => save.jobId === jobId)) return;
    const pending: BookingSave = { companyId, jobId, label, status: 'pending' };
    this.saves.update((saves) => [...saves, pending]);
    const finish = (status: BookingSave['status']) => {
      if (this.auth.state() === 'signed-in')
        this.saves.update((saves) =>
          saves.map((save) => (save === pending ? { ...pending, status } : save)),
        );
    };
    return this.api.saveBooking(companyId, jobId, state, start, end).pipe(
      tap({
        next: () => finish('saved'),
        error: () => finish('uncertain'),
      }),
      // The submitted write stays with its original company after navigation.
      shareReplay({ bufferSize: 1, refCount: false }),
    );
  }
}
