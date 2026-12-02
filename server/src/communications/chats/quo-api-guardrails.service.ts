import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { CommunicationsChatsRepository } from './communications-chats.repository';
import type { QuoApiUsageSummary } from './quo-chat.types';

const QUO_PROVIDER_REQUESTS_PER_SECOND = 10;
const APP_REQUESTS_PER_SECOND = 5;
const MIN_REQUEST_INTERVAL_MS = 1000 / APP_REQUESTS_PER_SECOND;
const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

interface MonthlyLimitConfig {
  limit: number | null;
  autoPauseAtLimit: boolean;
  error: string | null;
}

@Injectable()
export class QuoApiGuardrailsService {
  private readonly config = this.loadMonthlyLimitConfig();
  private nextRequestAt = 0;
  private requestQueue: Promise<void> = Promise.resolve();

  constructor(private readonly repository: CommunicationsChatsRepository) {}

  async beginRequest(): Promise<string> {
    const operation = this.requestQueue.then(async () => {
      if (this.config.error) {
        throw new ServiceUnavailableException(this.config.error);
      }

      const delay = this.nextRequestAt - Date.now();
      if (delay > 0) {
        await sleep(delay);
      }

      const requestedAt = new Date();
      const month = requestedAt.toISOString().slice(0, 7);
      const reservation = this.repository.reserveQuoApiRequest(
        month,
        this.config.limit,
        requestedAt.toISOString(),
      );
      if (!reservation.allowed && this.config.autoPauseAtLimit) {
        throw new ServiceUnavailableException(
          `Quo API calls are paused because the configured monthly request limit (${this.config.limit}) has been reached.`,
        );
      }

      this.nextRequestAt = Date.now() + MIN_REQUEST_INTERVAL_MS;
      return month;
    });

    this.requestQueue = operation.then(
      () => undefined,
      () => undefined,
    );
    return operation;
  }

  recordResponse(month: string, status: number | null): void {
    this.repository.recordQuoApiResponse(month, status);
  }

  getUsageSummary(now = new Date()): QuoApiUsageSummary {
    const month = now.toISOString().slice(0, 7);
    const usage = this.repository.getQuoApiUsage(month);
    const percentUsed =
      this.config.limit === null
        ? null
        : Math.round((usage.requests / this.config.limit) * 100);
    const limitReached =
      this.config.limit !== null && usage.requests >= this.config.limit;
    let warningLevel: QuoApiUsageSummary['warningLevel'];
    if (this.config.error) {
      warningLevel = 'configuration-error';
    } else if (this.config.limit === null) {
      warningLevel = 'unconfigured';
    } else if (limitReached) {
      warningLevel = 'limit-reached';
    } else if ((percentUsed ?? 0) >= 90) {
      warningLevel = 'near-limit';
    } else if ((percentUsed ?? 0) >= 75) {
      warningLevel = 'approaching';
    } else {
      warningLevel = 'normal';
    }

    return {
      month,
      requests: usage.requests,
      successes: usage.successes,
      failures: usage.failures,
      rateLimited: usage.rateLimited,
      monthlyLimit: this.config.limit,
      percentUsed,
      warningLevel,
      autoPauseEnabled: this.config.autoPauseAtLimit,
      paused: limitReached && this.config.autoPauseAtLimit,
      configurationError: this.config.error,
    };
  }

  getProviderLimitPerSecond(): number {
    return QUO_PROVIDER_REQUESTS_PER_SECOND;
  }

  getApplicationLimitPerSecond(): number {
    return APP_REQUESTS_PER_SECOND;
  }

  private loadMonthlyLimitConfig(): MonthlyLimitConfig {
    const rawLimit = process.env.QUO_API_MONTHLY_REQUEST_LIMIT?.trim();
    let limit: number | null = null;
    let error: string | null = null;

    if (rawLimit) {
      const parsed = Number(rawLimit);
      if (!Number.isSafeInteger(parsed) || parsed < 0) {
        error =
          'Quo API calls are paused because QUO_API_MONTHLY_REQUEST_LIMIT must be a whole number of zero or more.';
      } else if (parsed > 0) {
        limit = parsed;
      }
    }

    const autoPauseRequested =
      process.env.QUO_API_AUTO_PAUSE_AT_LIMIT?.trim().toLowerCase() === 'true';

    return {
      limit,
      autoPauseAtLimit: autoPauseRequested && limit !== null && !error,
      error,
    };
  }
}
