import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  calculateContractBalance,
  type ContractChange,
} from '../../../../../server/src/finance/contract-balance.js';

export type Activity = Exclude<ContractChange, { kind: 'writeoff' }> & { on: string; note: string };
interface Contract {
  agreedCents: number;
  history: Activity[];
}
export interface SampleJob {
  id: string;
  company: 'ecocut' | 'ecoair';
  client: string;
  job: string;
  quoteCents: number;
  acceptedOn: string;
  contract?: Contract;
}

@Injectable({ providedIn: 'root' })
export class ContractsPreviewStore {
  private readonly http = inject(HttpClient);
  private readonly records = signal<SampleJob[] | null>(null);
  private readonly state = signal<'idle' | 'loading' | 'ready' | 'error'>('idle');
  readonly status = this.state.asReadonly();
  readonly entries = computed(() =>
    (this.records() ?? []).map((job) => ({
      ...job,
      balance: job.contract
        ? calculateContractBalance(job.contract.agreedCents, job.contract.history)
        : null,
    })),
  );

  async load(): Promise<void> {
    if (this.state() === 'loading' || this.state() === 'ready') return;
    this.state.set('loading');
    try {
      const jobs = await firstValueFrom(this.http.get<SampleJob[]>('/demo/contracts.json'));
      for (const job of jobs) {
        if (job.contract) calculateContractBalance(job.contract.agreedCents, job.contract.history);
      }
      this.records.set(jobs);
      this.state.set('ready');
    } catch {
      this.state.set('error');
    }
  }

  create(id: string, agreedCents: number): void {
    this.update(id, (contract) => {
      if (contract) throw new Error('This job already has a contract.');
      calculateContractBalance(agreedCents, []);
      return { agreedCents, history: [] };
    });
  }

  record(id: string, activity: Activity): void {
    this.update(id, (contract) => {
      if (!contract) throw new Error('Create the contract first.');
      const history = [...contract.history, activity];
      calculateContractBalance(contract.agreedCents, history);
      return { ...contract, history };
    });
  }

  private update(id: string, change: (contract?: Contract) => Contract): void {
    const jobs = this.records();
    const job = jobs?.find((item) => item.id === id);
    if (!jobs || !job) throw new Error('That sample job is unavailable.');
    const contract = change(job.contract);
    this.records.set(jobs.map((item) => (item === job ? { ...item, contract } : item)));
  }
}
