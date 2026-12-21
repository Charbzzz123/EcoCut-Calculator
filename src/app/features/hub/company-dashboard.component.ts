import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { catchError, combineLatest, EMPTY, from, startWith, Subject, switchMap } from 'rxjs';
import { HubApiService } from './hub-api.service';
import { HubAuthService } from './hub-auth.service';

interface Dashboard {
  open: number;
  schedule: number;
  lowStock: number;
}
@Component({
  selector: 'app-company-dashboard',
  standalone: true,
  imports: [RouterLink],
  templateUrl: './company-dashboard.component.html',
  styleUrl: './company-hub.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CompanyDashboardComponent {
  private readonly api = inject(HubApiService);
  private readonly auth = inject(HubAuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly destroy = inject(DestroyRef);
  protected readonly company = signal('');
  protected readonly name = signal('');
  protected readonly data = signal<Dashboard | null>(null);
  protected readonly error = signal('');
  private readonly reload = new Subject<void>();
  constructor() {
    combineLatest([this.route.paramMap, this.reload.pipe(startWith(undefined))])
      .pipe(
        switchMap(([params]) => {
          const id = params.get('companyId') || '';
          this.company.set(id);
          this.name.set('');
          this.data.set(null);
          this.error.set('');
          return from(this.auth.initialize()).pipe(
            switchMap(() => this.api.companies()),
            switchMap((list) => {
              const company = list.companies.find((c) => c.id === id && c.role === 'owner');
              if (!company) {
                this.error.set('You do not have access to this workspace.');
                return EMPTY;
              }
              this.name.set(company.name);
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
      .subscribe((data) => this.data.set(data));
  }
  protected retry() {
    this.reload.next();
  }
}
