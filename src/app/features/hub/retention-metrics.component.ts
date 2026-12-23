import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { HubApiService } from './hub-api.service';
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
  imports: [FormsModule, RouterLink],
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
  protected readonly data = signal<Metrics | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  private generation = 0;
  private readonly year = new Date().getUTCFullYear();
  protected filter = {
    priorFrom: this.year - 1 + '-01-01',
    priorTo: this.year - 1 + '-12-31',
    from: this.year + '-01-01',
    to: this.year + '-12-31',
    service: '',
  };
  constructor() {
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroy)).subscribe((params) => {
      this.generation++;
      this.company.set(params.get('companyId') || '');
      this.data.set(null);
      void this.load();
    });
  }
  protected async load() {
    const gen = ++this.generation;
    this.busy.set(true);
    this.error.set('');
    this.data.set(null);
    try {
      await this.auth.initialize();
      const companies = await firstValueFrom(this.api.companies());
      if (!companies.companies.some((c) => c.id === this.company() && c.role === 'owner'))
        throw new Error();
      if (gen !== this.generation) return;
      const q = new URLSearchParams({
        priorFrom: this.filter.priorFrom,
        priorTo: this.filter.priorTo,
        from: this.filter.from,
        to: this.filter.to,
      });
      if (this.filter.service.trim()) q.set('service', this.filter.service.trim());
      const result = await firstValueFrom(
        this.api.get<Metrics>(
          '/dashboard/postgres/companies/' +
            encodeURIComponent(this.company()) +
            '/retention/metrics?' +
            q,
        ),
      );
      if (gen === this.generation) this.data.set(result);
    } catch {
      if (gen === this.generation)
        this.error.set(
          'Report could not be loaded. Check access and choose non-overlapping dates.',
        );
    } finally {
      if (gen === this.generation) this.busy.set(false);
    }
  }
  protected percent(rate: number | null) {
    return rate === null ? 'No prior customers' : (rate * 100).toFixed(1) + '%';
  }
}
