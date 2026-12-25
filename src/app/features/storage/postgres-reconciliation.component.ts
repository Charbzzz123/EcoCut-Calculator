import { DOCUMENT } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject, ChangeDetectionStrategy } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { catchError, distinctUntilChanged, map, of, startWith, Subject, switchMap } from 'rxjs';
import { AuthProofService, type CompanyReconciliation } from '../auth/auth-proof.service.js';

type ReportState =
  | { kind: 'loading' }
  | { kind: 'ready'; report: CompanyReconciliation }
  | { kind: 'error'; message: string };

@Component({
  standalone: true,
  imports: [RouterLink],
  templateUrl: './postgres-reconciliation.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: `
    main {
      width: min(100% - 2rem, 64rem);
      margin: 2rem auto;
    }
    .stores {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(min(100%, 24rem), 1fr));
      gap: 1rem 2rem;
    }
    dl div {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 0.25rem 1rem;
      padding-block: 0.25rem;
    }
    dd {
      margin: 0;
      overflow-wrap: anywhere;
    }
    code {
      overflow-wrap: anywhere;
    }
    nav {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.75rem;
    }
  `,
})
export class PostgresReconciliationComponent {
  private readonly auth = inject(AuthProofService);
  private readonly document = inject(DOCUMENT);
  protected readonly reload = new Subject<void>();
  protected readonly state = toSignal(
    inject(ActivatedRoute).paramMap.pipe(
      map((params) => params.get('companyId') ?? ''),
      distinctUntilChanged(),
      switchMap((companyId) =>
        this.reload.pipe(
          startWith(undefined),
          switchMap(() =>
            this.auth.getCompanyReconciliation(companyId).pipe(
              map((report): ReportState => ({ kind: 'ready', report })),
              catchError((error: unknown) =>
                of<ReportState>({
                  kind: 'error',
                  message:
                    error instanceof HttpErrorResponse && error.status === 403
                      ? 'An active owner membership is required for this company.'
                      : 'Could not load the report. Check your test sign-in and local PostgreSQL setup.',
                }),
              ),
              startWith<ReportState>({ kind: 'loading' }),
            ),
          ),
        ),
      ),
    ),
    { requireSync: true },
  );

  protected download(report: CompanyReconciliation): void {
    const json = new Blob([JSON.stringify(report, null, 2) + '\n'], { type: 'application/json' });
    const url = URL.createObjectURL(json);
    const link = this.document.createElement('a');
    link.href = url;
    link.download = `reconciliation-${report.companyId}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
