import { HttpErrorResponse } from '@angular/common/http';
import { Component, inject, ChangeDetectionStrategy } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { catchError, map, of, startWith, Subject, switchMap } from 'rxjs';
import { AuthProofService, type HeldDispatchPage } from '../auth/auth-proof.service.js';

const pageSize = 30;
const maxOffset = 5000;

type InventoryState =
  | { kind: 'loading' }
  | { kind: 'ready'; page: HeldDispatchPage }
  | { kind: 'error'; offset: number; message: string };

function loadError(error: unknown): string {
  if (error instanceof HttpErrorResponse && error.status === 403) {
    return 'An active owner membership is required for this company.';
  }
  return 'Could not load held campaigns. Check your test sign-in and local PostgreSQL setup.';
}

@Component({
  standalone: true,
  imports: [RouterLink],
  template: `
    <main>
      <h1>Held Broadcast campaigns</h1>
      <p>Compare these campaign IDs with the import report for this company.</p>
      @let current = state();
      @switch (current.kind) {
        @case ('loading') {
          <p role="status">Loading held campaigns…</p>
        }
        @case ('error') {
          <p role="alert" class="workspace-state--error">{{ current.message }}</p>
          <nav aria-label="Recovery options">
            <button type="button" (click)="load(current.offset)">Retry</button>
            <a routerLink="/auth/test">Test sign-in</a>
          </nav>
        }
        @case ('ready') {
          @let page = current.page;
          <p role="status">Total held campaigns: {{ page.total }}</p>
          @if (page.items.length) {
            <ul aria-label="Campaign IDs">
              @for (item of page.items; track item.campaignId) {
                <li>{{ item.campaignId }}</li>
              }
            </ul>
          } @else {
            <p>{{ page.total ? 'No campaigns on this page.' : 'No campaigns are held.' }}</p>
          }
          @if (page.offset || page.offset + page.limit < page.total) {
            <nav aria-label="Campaign pages">
              <button
                type="button"
                [disabled]="page.offset === 0"
                (click)="load(page.offset - page.limit)"
              >
                Previous page
              </button>
              <button
                type="button"
                [disabled]="
                  page.offset + page.limit >= page.total || page.offset + page.limit > maxOffset
                "
                (click)="load(page.offset + page.limit)"
              >
                Next page
              </button>
            </nav>
            @if (page.offset + page.limit < page.total && page.offset + page.limit > maxOffset) {
              <p>
                The inventory has reached its browsing limit. The total includes all held campaigns.
              </p>
            }
          }
        }
      }
    </main>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: `
    main {
      width: min(100% - 2rem, 48rem);
      margin: 2rem auto;
    }
    li {
      overflow-wrap: anywhere;
      margin-block: 0.4rem;
    }
    nav {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.75rem;
    }
  `,
})
export class PostgresHeldBroadcastComponent {
  private readonly auth = inject(AuthProofService);
  private readonly offsets = new Subject<number>();
  protected readonly maxOffset = maxOffset;
  protected readonly state = toSignal(
    inject(ActivatedRoute).paramMap.pipe(
      map((params) => params.get('companyId') ?? ''),
      switchMap((companyId) =>
        this.offsets.pipe(
          startWith(0),
          switchMap((offset) =>
            this.auth.listHeldDispatches(companyId, pageSize, offset).pipe(
              map((page): InventoryState => ({ kind: 'ready', page })),
              catchError((error: unknown) =>
                of<InventoryState>({ kind: 'error', offset, message: loadError(error) }),
              ),
              startWith<InventoryState>({ kind: 'loading' }),
            ),
          ),
        ),
      ),
    ),
    { requireSync: true },
  );

  protected load(offset: number): void {
    this.offsets.next(offset);
  }
}
