import { Injectable, WritableSignal, inject, signal, type Signal } from '@angular/core';
import { Router } from '@angular/router';
import { HomeDataService } from './home-data.service.js';
import type { EntryModalPayload } from '@shared/domain/entry/entry-modal.models.js';
import type {
  HeroMetric,
  QuickAction,
  QuickActionCommand,
  WeeklyHourSummary,
} from './home.models.js';

@Injectable()
export class HomeFacade {
  private readonly data = inject(HomeDataService);
  private readonly router = inject(Router);

  private readonly heroMetricsSignal = this.createHeroMetricsSignal();
  private readonly quickActionsSignal = this.createQuickActionsSignal();
  private readonly weeklyHoursSignal = this.createWeeklyHoursSignal();

  readonly heroMetrics: Signal<HeroMetric[]> = this.heroMetricsSignal.asReadonly();
  readonly quickActions: Signal<QuickAction[]> = this.quickActionsSignal.asReadonly();
  readonly weeklyHours: Signal<WeeklyHourSummary[]> = this.weeklyHoursSignal.asReadonly();

  startNextJob(): void {
    this.navigateWhenReady('/jobs/start');
  }

  openManageEmployees(): void {
    this.navigateWhenReady('/employees/manage');
  }

  openClients(): void {
    this.navigateWhenReady('/clients');
  }

  openFinances(): void {
    this.navigateWhenReady('/finances');
  }

  openClientBroadcast(): void {
    this.navigateWhenReady('/communications/broadcast');
  }

  openChats(): void {
    this.navigateWhenReady('/communications/chats');
  }

  async captureEntry(payload: EntryModalPayload): Promise<void> {
    try {
      await this.data.saveEntry(payload);
    } catch (error) {
      console.warn('Failed to persist entry payload', error);
      throw error;
    }
  }

  handleQuickAction(command: QuickActionCommand): void {
    switch (command) {
      case 'start-next-job':
        this.startNextJob();
        break;
      case 'manage-employees':
        this.openManageEmployees();
        break;
      case 'view-clients':
        this.openClients();
        break;
      case 'view-finances':
        this.openFinances();
        break;
      case 'broadcast-clients':
        this.openClientBroadcast();
        break;
      case 'open-chats':
        this.openChats();
        break;
      default:
        console.warn('Unhandled quick action', command);
    }
  }

  private createHeroMetricsSignal(): WritableSignal<HeroMetric[]> {
    return signal<HeroMetric[]>(this.data.getHeroMetrics());
  }

  private createQuickActionsSignal(): WritableSignal<QuickAction[]> {
    return signal<QuickAction[]>(this.data.getQuickActions());
  }

  private createWeeklyHoursSignal(): WritableSignal<WeeklyHourSummary[]> {
    return signal<WeeklyHourSummary[]>(this.data.getWeeklyHourSummaries());
  }

  private navigateWhenReady(url: string): void {
    void this.router.navigateByUrl(url).catch(() => {
      console.info(`Navigation target "${url}" is not ready yet.`);
    });
  }
}
