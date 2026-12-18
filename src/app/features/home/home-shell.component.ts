import { environment } from '../../../environments/environment';
import { CommonModule } from '@angular/common';
import {
  afterNextRender,
  Component,
  ElementRef,
  HostListener,
  inject,
  Injector,
  signal,
  ViewChild,
} from '@angular/core';
import { HeroMetricsComponent } from './components/hero-metrics/hero-metrics.component.js';
import { QuickActionsComponent } from './components/quick-actions/quick-actions.component.js';
import { EntryModalComponent } from '@shared/ui/entry-modal/entry-modal.component.js';
import { BrandBannerComponent } from '@shared/ui/brand-banner/brand-banner.component.js';
import type { EntryModalPayload } from '@shared/domain/entry/entry-modal.models.js';
import { ActivatedRoute } from '@angular/router';
import { HomeDataService } from './home-data.service.js';
import { HomeFacade } from './home.facade.js';

@Component({
  selector: 'app-home-shell',
  standalone: true,
  imports: [
    CommonModule,
    HeroMetricsComponent,
    QuickActionsComponent,
    EntryModalComponent,
    BrandBannerComponent,
  ],
  templateUrl: './home-shell.component.html',
  styleUrl: './home-shell.component.scss',
  providers: [HomeFacade],
})
export class HomeShellComponent {
  protected readonly localBookings = environment.postgresRehearsal;
  @ViewChild('addEntryDropdown', { static: true })
  private addEntryDropdown?: ElementRef<HTMLElement>;

  @ViewChild('addEntryButton', { static: true })
  private addEntryButton?: ElementRef<HTMLButtonElement>;

  private readonly injector = inject(Injector);
  private readonly data = inject(HomeDataService);
  private readonly route = inject(ActivatedRoute);
  protected readonly pendingEntry = signal<{
    payload: EntryModalPayload;
    requestId: string;
    prepared: boolean;
  } | null>(null);
  protected readonly saving = signal(false);
  protected readonly saveError = signal<string | null>(null);

  protected readonly facade = inject(HomeFacade);
  protected readonly heroMetrics = this.facade.heroMetrics;
  protected readonly quickActions = this.facade.quickActions;
  protected readonly weeklyHours = this.facade.weeklyHours;
  protected readonly addEntryMenuOpen = signal(false);
  protected readonly entryModalOpen = signal(false);
  protected readonly entryModalVariant = signal<'warm-lead' | 'customer'>('warm-lead');

  constructor() {
    if (this.route.snapshot.queryParamMap.get('addEntry') === '1') {
      this.startWarmLead();
    }
  }

  protected startWarmLead(): void {
    this.closeAddEntryMenu();
    this.entryModalVariant.set('warm-lead');
    this.entryModalOpen.set(true);
  }

  protected startCustomerClosed(): void {
    this.closeAddEntryMenu();
    this.entryModalVariant.set('customer');
    this.entryModalOpen.set(true);
  }

  protected onQuickAction(command: Parameters<HomeFacade['handleQuickAction']>[0]): void {
    this.facade.handleQuickAction(command);
  }

  protected toggleAddEntryMenu(): void {
    this.addEntryMenuOpen.update((isOpen) => !isOpen);
  }

  protected openAddEntryMenu(): void {
    this.addEntryMenuOpen.set(true);
  }

  protected closeAddEntryMenu(): void {
    this.addEntryMenuOpen.set(false);
  }

  protected handleDropdownFocusOut(event: FocusEvent): void {
    const container = event.currentTarget as HTMLElement | null;
    const nextTarget = event.relatedTarget as HTMLElement | null;

    if (!container || !nextTarget) {
      this.closeAddEntryMenu();
      return;
    }

    if (!container.contains(nextTarget)) {
      this.closeAddEntryMenu();
    }
  }

  protected closeEntryModal(): void {
    this.entryModalOpen.set(false);
    this.saveError.set(null);
    this.pendingEntry.set(null);
    afterNextRender(() => this.addEntryButton?.nativeElement.focus(), { injector: this.injector });
  }

  protected async handleEntrySaved(payload: EntryModalPayload): Promise<void> {
    if (this.saving() || this.pendingEntry()) return;

    this.pendingEntry.set({ payload, requestId: crypto.randomUUID(), prepared: false });
    await this.retryEntrySave();
  }

  protected async retryEntrySave(): Promise<void> {
    if (this.saving()) return;
    this.saving.set(true);
    this.saveError.set(null);
    try {
      await this.persistPendingEntry();
    } finally {
      this.saving.set(false);
    }
  }

  private async persistPendingEntry(): Promise<void> {
    let pending = this.pendingEntry();
    if (!pending) return;
    try {
      if (!pending.prepared) {
        const prepared = await this.data.prepareEntryForSave(pending.payload, pending.requestId);
        pending = { ...pending, payload: prepared, prepared: true };
        this.pendingEntry.set(pending);
      }
      await this.data.persistEntry(pending.payload, pending.requestId);
      this.closeEntryModal();
    } catch {
      if (!pending.prepared) {
        this.saveError.set(
          'The calendar booking could not be confirmed. Retry saving here to check the same booking.',
        );
        return;
      }
      this.saveError.set(
        pending.payload.calendar?.eventId
          ? 'The calendar booking exists, but the CRM entry could not be confirmed. Retry saving here to link the same booking.'
          : 'The CRM entry could not be confirmed. Retry saving here to finish.',
      );
    }
  }

  @HostListener('window:beforeunload', ['$event'])
  protected warnAboutPendingSave(event: BeforeUnloadEvent): void {
    if (this.saving() || this.pendingEntry()) event.preventDefault();
  }

  @HostListener('document:click', ['$event'])
  protected handleDocumentClick(event: MouseEvent): void {
    if (!this.addEntryMenuOpen()) {
      return;
    }

    const dropdownEl = this.addEntryDropdown?.nativeElement;
    if (dropdownEl && !dropdownEl.contains(event.target as Node)) {
      this.closeAddEntryMenu();
    }
  }
}
