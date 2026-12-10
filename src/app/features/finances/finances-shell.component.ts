import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { environment } from '../../../environments/environment.js';
import { AddressLookupService } from '@shared/domain/address/address-lookup.service.js';
import type { AddressUsageSnapshot } from '@shared/domain/address/address-lookup.service.js';
import { BackChipComponent } from '@shared/ui/back-chip/back-chip.component.js';
import { BrandBannerComponent } from '@shared/ui/brand-banner/brand-banner.component.js';
import {
  buildAddressUsageMetricViews,
  estimateAddressUsageCost,
} from './address-usage-estimate.js';

type LoadState = 'loading' | 'ready' | 'error';
const COUNT_FORMAT = new Intl.NumberFormat('en-CA');
const USD_FORMAT = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

@Component({
  standalone: true,
  selector: 'app-finances-shell',
  imports: [BackChipComponent, BrandBannerComponent, RouterLink],
  templateUrl: './finances-shell.component.html',
  styleUrl: './finances-shell.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FinancesShellComponent implements OnInit {
  private readonly addressLookup = inject(AddressLookupService);
  protected readonly showFinanceDemos = !environment.production;
  private requestInFlight = false;

  readonly usage = signal<AddressUsageSnapshot | null>(null);
  readonly loadState = signal<LoadState>('loading');
  readonly refreshing = signal(false);
  readonly errorMessage = signal<string | null>(null);
  readonly metrics = computed(() => {
    const usage = this.usage();
    return usage
      ? buildAddressUsageMetricViews(usage).map((metric) => ({
          ...metric,
          usedLabel: COUNT_FORMAT.format(metric.used),
          capLabel: COUNT_FORMAT.format(metric.cap),
          percentLabel: COUNT_FORMAT.format(Math.round(metric.percent)),
        }))
      : [];
  });
  readonly costEstimate = computed(() => {
    const usage = this.usage();
    if (!usage) {
      return null;
    }
    const estimate = estimateAddressUsageCost(usage);
    return {
      lowLabel: USD_FORMAT.format(estimate.lowUsd),
      highLabel: USD_FORMAT.format(estimate.highUsd),
    };
  });
  readonly monthLabel = computed(() => {
    const monthKey = this.usage()?.monthKey;
    if (!monthKey || !/^\d{4}-\d{2}$/.test(monthKey)) {
      return null;
    }
    const date = new Date(`${monthKey}-01T00:00:00.000Z`);
    return new Intl.DateTimeFormat('en-CA', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(date);
  });
  readonly overallStatus = computed(() => {
    const usage = this.usage();
    if (!usage) {
      return null;
    }
    if (usage.thresholds.hardStopReached) {
      return {
        className: 'finance-status--paused',
        title: 'Address lookup paused',
        message: 'A monthly request cap has been reached. Manual address entry is still available.',
      };
    }
    if (usage.thresholds.warn90Reached) {
      return {
        className: 'finance-status--critical',
        title: 'Close to a monthly cap',
        message: 'Address lookup will pause automatically if either cap is reached.',
      };
    }
    if (usage.thresholds.warn75Reached) {
      return {
        className: 'finance-status--warning',
        title: 'Usage is approaching a monthly cap',
        message: 'Address lookup will pause automatically if either cap is reached.',
      };
    }
    return {
      className: 'finance-status--healthy',
      title: 'Usage is within monthly caps',
      message: 'Address lookup pauses automatically at either cap.',
    };
  });

  ngOnInit(): void {
    void this.refreshUsage();
  }

  async refreshUsage(): Promise<void> {
    if (this.requestInFlight) {
      return;
    }

    this.requestInFlight = true;
    const hasSnapshot = this.usage() !== null;
    this.refreshing.set(hasSnapshot);
    this.errorMessage.set(null);
    if (!hasSnapshot) {
      this.loadState.set('loading');
    }

    try {
      this.usage.set(await this.addressLookup.getUsage());
      this.loadState.set('ready');
    } catch {
      if (hasSnapshot) {
        this.errorMessage.set('Could not refresh usage. Showing the last saved snapshot.');
      } else {
        this.loadState.set('error');
      }
    } finally {
      this.refreshing.set(false);
      this.requestInFlight = false;
    }
  }
}
