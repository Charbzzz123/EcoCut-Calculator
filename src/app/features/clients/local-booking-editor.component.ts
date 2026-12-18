import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  EventEmitter,
  Input,
  OnInit,
  Output,
  ViewChild,
  inject,
  signal,
} from '@angular/core';
import { ReactiveFormsModule, FormControl, FormGroup, Validators } from '@angular/forms';
import { EntryRepositoryService } from '@shared/domain/entry/entry-repository.service.js';
import type { ClientHistoryEntry } from '@shared/domain/entry/entry-repository.service.js';

function localInput(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

@Component({
  selector: 'app-local-booking-editor',
  standalone: true,
  imports: [ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,

  template: `
    <dialog #bookingDialog (cancel)="$event.preventDefault(); escape()" aria-labelledby="booking-title"
        class="booking-dialog"
      >
        <h2 id="booking-title">
          {{ history.calendar ? 'Reschedule booking' : 'Schedule booking' }}
        </h2>
        <p>{{ history.jobType }} · Times are in your local timezone.</p>
        @if (error()) {
          <p role="alert">{{ error() }}</p>
        }
        <form [formGroup]="form" (ngSubmit)="save()">
          <label
            >Booking start
            <input #startInput type="datetime-local" formControlName="start" required
          /></label>
          <label>Booking end <input type="datetime-local" formControlName="end" required /></label>
          <button type="submit" [disabled]="busy() || !loaded()">Save booking</button>
          <button type="button" [disabled]="busy()" (click)="closed.emit()">
            Cancel booking edit
          </button>
          @if (failed()) {
            <button type="button" [disabled]="busy()" (click)="reload()">Reload booking</button>
          }
        </form>
    </dialog>
  `,
  styles: [
    `
      dialog::backdrop { background: #000a; }
      .booking-dialog {
        background: #11241c;
        color: #f4fff7;
        color-scheme: dark;
        border: 1px solid #385344;
        max-width: calc(100vw - 2rem);
        max-height: 90dvh;
        overflow: auto;
        border-radius: 1rem;
        padding: 1.5rem;
        width: min(100%, 28rem);
        box-sizing: border-box;
      }
      form,
      label {
        display: grid;
        gap: 0.65rem;
      }
      form {
        gap: 1rem;
      }
      input,
      button {
        font: inherit;
        min-width: 0;
        border-radius: .5rem;
        border: 1px solid #648775;
        padding: 0.6rem;
      }
      button[type=submit] { background: #89e2ae; color: #08251a; font-weight: 700; }
      button:disabled { opacity: .65; }
      [role='alert'] {
        color: #ffb9b9;
      }
    `,
  ],
})
export class LocalBookingEditorComponent implements OnInit, AfterViewInit {
  @ViewChild('bookingDialog') private dialog!: ElementRef<HTMLDialogElement>;
  @ViewChild('startInput') private startInput!: ElementRef<HTMLInputElement>;
  @Input({ required: true }) history!: ClientHistoryEntry;
  @Output() closed = new EventEmitter<void>();
  @Output() saved = new EventEmitter<void>();
  private readonly repository = inject(EntryRepositoryService);
  private revision = '';
  protected readonly busy = signal(false);
  protected readonly loaded = signal(false);
  protected readonly failed = signal(false);
  protected readonly error = signal('');
  protected readonly form = new FormGroup({
    start: new FormControl('', { nonNullable: true, validators: Validators.required }),
    end: new FormControl('', { nonNullable: true, validators: Validators.required }),
  });

  ngOnInit(): void {
    void this.reload();
  }
  ngAfterViewInit(): void {
    this.dialog.nativeElement.showModal();
    this.startInput.nativeElement.focus();
  }
  protected escape(): void {
    if (!this.busy()) this.closed.emit();
  }

  protected async reload(): Promise<void> {
    this.busy.set(true);
    this.loaded.set(false);
    this.error.set('');
    this.failed.set(false);
    try {
      const result = await this.repository.readLocalBooking(this.history.entryId);
      this.revision = result.revision;
      this.form.setValue({
        start: result.calendar ? localInput(result.calendar.start) : '',
        end: result.calendar ? localInput(result.calendar.end) : '',
      });
      this.loaded.set(true);
    } catch {
      this.error.set('Could not load this booking. Reload and try again.');
      this.failed.set(true);
    } finally {
      this.busy.set(false);
    }
  }

  protected async save(): Promise<void> {
    if (this.busy() || !this.loaded()) return;
    const { start, end } = this.form.getRawValue();
    const startDate = new Date(start);
    const endDate = new Date(end);
    if (
      !Number.isFinite(startDate.getTime()) ||
      !Number.isFinite(endDate.getTime()) ||
      localInput(start) !== start || localInput(end) !== end || startDate.getTime() <= Date.now() || endDate <= startDate
    ) {
      this.error.set('Enter a valid future start and an end after the start.');
      return;
    }
    this.busy.set(true);
    this.error.set('');
    try {
      await this.repository.saveLocalBooking(
        this.history.entryId,
        {
          start: startDate.toISOString(),
          end: endDate.toISOString(),
        },
        this.revision,
      );
      this.saved.emit();
    } catch (error) {
      const status = (error as { status?: number })?.status;
      this.error.set(
        status === 409 || status === 412
          ? 'This booking changed elsewhere. Reload the booking before saving.'
          : 'Could not save this booking. Reload and try again.',
      );
      this.failed.set(true);
      this.loaded.set(false);
    } finally {
      this.busy.set(false);
    }
  }
}
