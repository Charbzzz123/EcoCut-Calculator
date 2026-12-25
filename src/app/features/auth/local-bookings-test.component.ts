import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import type { Subscription } from 'rxjs';
import { AuthProofService, type LocalBooking } from './auth-proof.service';

const dayMs = 86_400_000;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function utcDay(value: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return NaN;
  const time = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(value) ? time : NaN;
}

@Component({
  selector: 'app-local-bookings-test',
  imports: [DatePipe, ReactiveFormsModule],
  templateUrl: './local-bookings-test.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './local-bookings-test.component.scss',
})
export class LocalBookingsTestComponent {
  private readonly api = inject(AuthProofService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly today = Date.now();
  private request?: Subscription;

  protected readonly form = inject(FormBuilder).nonNullable.group({
    companyId: '',
    from: new Date(this.today).toISOString().slice(0, 10),
    through: new Date(this.today + 6 * dayMs).toISOString().slice(0, 10),
  });
  protected readonly records = signal<LocalBooking[]>([]);
  protected readonly nextCursor = signal<string | null>(null);
  protected readonly loading = signal(false);
  protected readonly loaded = signal(false);
  protected readonly error = signal('');

  constructor() {
    this.form.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => this.clearResults());
  }

  protected load(after: string | null = null): void {
    if (this.loading()) return;
    if (!after) this.clearResults();
    this.error.set('');
    const { companyId, from, through } = this.form.getRawValue();
    const start = utcDay(from);
    const end = utcDay(through) + dayMs;
    const id = companyId.trim();
    if (!uuid.test(id)) {
      this.error.set('Enter a valid test company ID.');
      return;
    }
    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      end <= start ||
      end - start > 62 * dayMs ||
      through === '9999-12-31'
    ) {
      this.error.set('Choose an increasing range of 1 to 62 UTC dates.');
      return;
    }
    this.loading.set(true);
    this.request = this.api
      .listLocalBookings(
        id,
        {
          timeMin: new Date(start).toISOString(),
          timeMax: new Date(end).toISOString(),
        },
        after,
      )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ records, nextCursor }) => {
          this.records.update((previous) => [...previous, ...records]);
          this.nextCursor.set(nextCursor);
          this.loading.set(false);
          this.loaded.set(true);
        },
        error: (failure: unknown) => {
          this.loading.set(false);
          if (failure instanceof HttpErrorResponse && [401, 403].includes(failure.status)) {
            this.clearResults();
            this.error.set(
              failure.status === 401
                ? 'Your session expired. Sign out and sign in again.'
                : 'Your test account does not have owner access to this company.',
            );
            return;
          }
          this.error.set('Bookings could not be loaded. Check the test API and try again.');
        },
      });
  }

  private clearResults(): void {
    this.request?.unsubscribe();
    this.loading.set(false);
    this.loaded.set(false);
    this.records.set([]);
    this.nextCursor.set(null);
    this.error.set('');
  }
}
