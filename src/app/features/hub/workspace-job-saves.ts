import { effect, inject, Injectable, signal } from '@angular/core';
import { type Observable, shareReplay, tap } from 'rxjs';
import { HubAuthService } from './hub-auth.service';

interface JobSave {
  companyId: string;
  jobId: string;
  label: string;
  kind: 'booking' | 'start' | 'clock-out' | 'end';
  status: 'pending' | 'saved' | 'uncertain';
}

@Injectable({ providedIn: 'root' })
export class WorkspaceJobSaves {
  private readonly auth = inject(HubAuthService);
  private readonly saves = signal<JobSave[]>([]);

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

  submit<T>(details: Omit<JobSave, 'status'>, request: Observable<T>) {
    if (this.current(details.companyId).some((save) => save.jobId === details.jobId)) return;
    const pending: JobSave = { ...details, status: 'pending' };
    this.saves.update((saves) => [...saves, pending]);
    const finish = (status: JobSave['status']) => {
      if (this.auth.state() === 'signed-in')
        this.saves.update((saves) =>
          saves.map((save) => (save === pending ? { ...pending, status } : save)),
        );
    };
    return request.pipe(
      tap({
        next: () => finish('saved'),
        error: () => finish('uncertain'),
      }),
      // The submitted write stays with its original company after navigation.
      shareReplay({ bufferSize: 1, refCount: false }),
    );
  }
}
