import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { WorkspaceBrandComponent } from './workspace-brand.component';
import { type HubCompany, HubApiService } from './hub-api.service';
import { HubAuthService } from './hub-auth.service';

interface Metrics {
  periods: {
    priorFrom: string;
    priorTo: string;
    from: string;
    to: string;
    service: string | null;
    timeZone: string;
  };
  counts: {
    prior: number;
    current: number;
    returning: number;
    selected: number;
    attempted: number;
    reached: number;
    interested: number;
    callbackBooked: number;
    independentBooked: number;
  };
  returningRate: number | null;
}
@Component({
  selector: 'app-retention-metrics',
  standalone: true,
  imports: [WorkspaceBrandComponent, FormsModule, RouterLink],
  templateUrl: './retention-metrics.component.html',
  styleUrl: './retention.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RetentionMetricsComponent {
  private readonly api = inject(HubApiService);
  private readonly auth = inject(HubAuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly destroy = inject(DestroyRef);
  protected readonly company = signal('');
  protected readonly identity = signal<HubCompany | null>(null);
  protected readonly data = signal<Metrics | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly denied = signal(false);
  private generation = 0;
  private readonly year = new Date().getUTCFullYear();
  protected filter = this.defaultFilter();
  private defaultFilter() {
    return {
      priorFrom: this.year - 1 + '-01-01',
      priorTo: this.year - 1 + '-12-31',
      from: this.year + '-01-01',
      to: this.year + '-12-31',
      service: '',
    };
  }
  constructor() {
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroy)).subscribe((params) => {
      this.generation++;
      this.company.set(params.get('companyId') || '');
      this.identity.set(null);
      this.filter = this.defaultFilter();
      this.data.set(null);
      void this.load();
    });
  }
  protected async load() {
    const gen = ++this.generation;
    const filter = { ...this.filter };
    this.busy.set(true);
    this.error.set('');
    this.denied.set(false);
    this.data.set(null);
    try {
      await this.auth.initialize();
      const companies = await firstValueFrom(this.api.companies());
      if (gen !== this.generation) return;
      const active = companies.companies.find((c) => c.id === this.company() && c.role === 'owner');
      if (!active) {
        this.denyAccess();
        return;
      }
      this.identity.set(active);
      const q = new URLSearchParams({
        priorFrom: filter.priorFrom,
        priorTo: filter.priorTo,
        from: filter.from,
        to: filter.to,
      });
      if (filter.service.trim()) q.set('service', filter.service.trim());
      const result = await firstValueFrom(
        this.api.get<Metrics>(
          '/dashboard/postgres/companies/' +
            encodeURIComponent(this.company()) +
            '/retention/metrics?' +
            q,
        ),
      );
      if (gen === this.generation) this.data.set(result);
    } catch (error) {
      if (gen === this.generation) {
        if (error instanceof HttpErrorResponse && error.status === 403) this.denyAccess();
        else {
          this.error.set(
            error instanceof HttpErrorResponse && error.status === 400
              ? 'Choose non-overlapping periods in chronological order.'
              : 'The report could not be loaded. Try again.',
          );
        }
      }
    } finally {
      if (gen === this.generation) this.busy.set(false);
    }
  }
  private denyAccess() {
    this.identity.set(null);
    this.denied.set(true);
    this.error.set('You do not have access to this workspace.');
  }
  protected percent(rate: number | null) {
    return rate === null ? 'No prior customers' : (rate * 100).toFixed(1) + '%';
  }
}
