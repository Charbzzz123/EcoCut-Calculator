import { WorkspaceBrandComponent } from './workspace-brand.component';
import type { HubCompany } from './hub-api.service';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  catchError,
  combineLatest,
  EMPTY,
  firstValueFrom,
  from,
  startWith,
  Subject,
  switchMap,
} from 'rxjs';
import { FormsModule } from '@angular/forms';
import { HubApiService } from './hub-api.service';
import { HubAuthService } from './hub-auth.service';

interface Dashboard {
  open: number;
  schedule: number;
  lowStock: number;
  retention: {
    settings: { revision: number; months: number | null; timeZone: string };
    due: { today: number; overdue: number };
    inactivity: { inactive: number; missing: number } | null;
  };
}
type ReviewKind = 'inactive' | 'missing' | 'today' | 'overdue';
interface ReviewPage {
  records: { id: string; name: string; lastOn: string | null }[];
  nextCursor: string | null;
}
@Component({
  selector: 'app-company-dashboard',
  standalone: true,
  imports: [WorkspaceBrandComponent, RouterLink, FormsModule],
  templateUrl: './company-dashboard.component.html',
  styleUrl: './company-dashboard.component.scss',

  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CompanyDashboardComponent {
  protected readonly identity = signal<HubCompany | null>(null);
  private readonly api = inject(HubApiService);
  private readonly auth = inject(HubAuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly destroy = inject(DestroyRef);
  protected readonly company = signal('');
  protected readonly data = signal<Dashboard | null>(null);
  protected readonly error = signal('');
  protected readonly reviewError = signal('');
  protected readonly review = signal<ReviewPage | null>(null);
  protected readonly kind = signal<ReviewKind>('inactive');
  protected readonly working = signal(false);
  protected draft = { enabled: true, months: 12, timeZone: 'UTC' };
  private pending: { fingerprint: string; id: string } | null = null;
  private readonly reload = new Subject<void>();
  constructor() {
    combineLatest([this.route.paramMap, this.reload.pipe(startWith(undefined))])
      .pipe(
        switchMap(([params]) => {
          const id = params.get('companyId') || '';
          this.identity.set(null);
          this.company.set(id);
          this.data.set(null);
          this.error.set('');
          this.review.set(null);
          this.reviewError.set('');
          this.pending = null;
          return from(this.auth.initialize()).pipe(
            switchMap(() => this.api.companies()),
            switchMap((list) => {
              const company = list.companies.find((c) => c.id === id && c.role === 'owner');
              if (!company) {
                this.error.set('You do not have access to this workspace.');
                return EMPTY;
              }
              this.identity.set(company);
              return this.api.get<Dashboard>(
                '/dashboard/postgres/companies/' + encodeURIComponent(id),
              );
            }),
            catchError(() => {
              this.error.set('Dashboard could not be loaded.');
              return EMPTY;
            }),
          );
        }),
        takeUntilDestroyed(this.destroy),
      )
      .subscribe((data) => {
        this.data.set(data);
        const s = data.retention.settings;
        this.draft = { enabled: s.months !== null, months: s.months ?? 12, timeZone: s.timeZone };
      });
  }
  protected retry() {
    this.reload.next();
  }
  protected async showReview(kind: ReviewKind, more = false) {
    if (this.working()) return;
    const company = this.company();
    const after = more ? this.review()?.nextCursor : null;
    if (more && !after) return;
    this.working.set(true);
    this.reviewError.set('');
    if (!more) {
      this.kind.set(kind);
      this.review.set(null);
    }
    try {
      const query = new URLSearchParams({ kind });
      if (after) query.set('after', after);
      const page = await firstValueFrom(
        this.api.get<ReviewPage>(
          '/dashboard/postgres/companies/' + encodeURIComponent(company) + '/retention?' + query,
        ),
      );
      if (company === this.company())
        this.review.set({
          records: more ? [...(this.review()?.records ?? []), ...page.records] : page.records,
          nextCursor: page.nextCursor,
        });
    } catch {
      if (company === this.company()) this.reviewError.set('Review list could not be loaded.');
    } finally {
      this.working.set(false);
    }
  }
  protected async saveSettings() {
    const settings = this.data()?.retention.settings;
    if (!settings || this.working()) return;
    if (
      (this.draft.enabled &&
        (!Number.isInteger(this.draft.months) ||
          this.draft.months < 1 ||
          this.draft.months > 120)) ||
      !this.draft.timeZone.trim()
    ) {
      this.reviewError.set('Enter a valid month threshold and time zone.');
      return;
    }
    const company = this.company();
    const body = {
      revision: settings.revision,
      months: this.draft.enabled ? this.draft.months : null,
      timeZone: this.draft.timeZone.trim(),
    };
    const fingerprint = JSON.stringify([company, body]);
    if (this.pending?.fingerprint !== fingerprint)
      this.pending = { fingerprint, id: crypto.randomUUID() };
    this.working.set(true);
    this.reviewError.set('');
    try {
      await firstValueFrom(
        this.api.post(
          '/dashboard/postgres/companies/' + encodeURIComponent(company) + '/retention/settings',
          {
            ...body,
            requestId: this.pending.id,
          },
        ),
      );
      if (company === this.company()) {
        this.pending = null;
        this.retry();
      }
    } catch {
      if (company === this.company())
        this.reviewError.set(
          'Settings could not be saved. Check the time zone and refresh if settings changed.',
        );
    } finally {
      this.working.set(false);
    }
  }
}
