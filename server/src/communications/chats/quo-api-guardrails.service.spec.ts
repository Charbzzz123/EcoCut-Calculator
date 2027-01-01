import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CommunicationsChatsRepository } from './communications-chats.repository';
import { QuoApiGuardrailsService } from './quo-api-guardrails.service';

const ORIGINAL_ENV = { ...process.env };

describe('QuoApiGuardrailsService', () => {
  let tempDir: string;
  let repository: CommunicationsChatsRepository;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'ecocut-quo-usage-'));
    process.env.COMMUNICATIONS_DB_PATH = join(tempDir, 'communications.db');
    delete process.env.QUO_API_MONTHLY_REQUEST_LIMIT;
    delete process.env.QUO_API_AUTO_PAUSE_AT_LIMIT;
    repository = new CommunicationsChatsRepository();
  });

  afterEach(() => {
    repository.onModuleDestroy();
    rmSync(tempDir, { recursive: true, force: true });
    if (ORIGINAL_ENV.COMMUNICATIONS_DB_PATH) {
      process.env.COMMUNICATIONS_DB_PATH = ORIGINAL_ENV.COMMUNICATIONS_DB_PATH;
    } else {
      delete process.env.COMMUNICATIONS_DB_PATH;
    }
    if (ORIGINAL_ENV.QUO_API_MONTHLY_REQUEST_LIMIT) {
      process.env.QUO_API_MONTHLY_REQUEST_LIMIT =
        ORIGINAL_ENV.QUO_API_MONTHLY_REQUEST_LIMIT;
    } else {
      delete process.env.QUO_API_MONTHLY_REQUEST_LIMIT;
    }
    if (ORIGINAL_ENV.QUO_API_AUTO_PAUSE_AT_LIMIT) {
      process.env.QUO_API_AUTO_PAUSE_AT_LIMIT =
        ORIGINAL_ENV.QUO_API_AUTO_PAUSE_AT_LIMIT;
    } else {
      delete process.env.QUO_API_AUTO_PAUSE_AT_LIMIT;
    }
  });

  it('shows monthly usage and warns at 75 and 90 percent', () => {
    process.env.QUO_API_MONTHLY_REQUEST_LIMIT = '100';
    const guardrails = new QuoApiGuardrailsService(repository);

    for (let index = 0; index < 75; index += 1) {
      repository.reserveQuoApiRequest('2026-12', 100);
    }
    expect(
      guardrails.getUsageSummary(new Date('2026-12-01T00:00:00.000Z')),
    ).toMatchObject({
      month: '2026-12',
      requests: 75,
      percentUsed: 75,
      warningLevel: 'approaching',
      paused: false,
    });

    for (let index = 75; index < 90; index += 1) {
      repository.reserveQuoApiRequest('2026-12', 100);
    }
    expect(
      guardrails.getUsageSummary(new Date('2026-12-01T00:00:00.000Z')),
    ).toMatchObject({
      requests: 90,
      percentUsed: 90,
      warningLevel: 'near-limit',
    });
  });

  it('pauses before making a request at the configured monthly cap', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-01T00:00:00.000Z') });
    try {
      process.env.QUO_API_MONTHLY_REQUEST_LIMIT = '2';
      process.env.QUO_API_AUTO_PAUSE_AT_LIMIT = 'true';
      const guardrails = new QuoApiGuardrailsService(repository);
      repository.reserveQuoApiRequest('2026-12', 2);
      repository.reserveQuoApiRequest('2026-12', 2);

      expect(guardrails.getUsageSummary()).toMatchObject({
        requests: 2,
        percentUsed: 100,
        warningLevel: 'limit-reached',
        autoPauseEnabled: true,
        paused: true,
      });
      await expect(guardrails.beginRequest()).rejects.toMatchObject({
        status: 503,
      });
      expect(repository.getQuoApiUsage('2026-12').requests).toBe(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('counts requests without pausing when no monthly cap is configured', async () => {
    const guardrails = new QuoApiGuardrailsService(repository);
    const month = await guardrails.beginRequest();
    guardrails.recordResponse(month, 200);

    expect(guardrails.getUsageSummary()).toMatchObject({
      requests: 1,
      successes: 1,
      monthlyLimit: null,
      warningLevel: 'unconfigured',
      autoPauseEnabled: false,
      paused: false,
    });
  });

  it('paces consecutive provider requests to five per second', async () => {
    jest.useFakeTimers();
    try {
      const guardrails = new QuoApiGuardrailsService(repository);
      await guardrails.beginRequest();

      let secondRequestStarted = false;
      const secondRequest = guardrails.beginRequest().then(() => {
        secondRequestStarted = true;
      });
      await jest.advanceTimersByTimeAsync(199);
      expect(secondRequestStarted).toBe(false);

      await jest.advanceTimersByTimeAsync(1);
      await secondRequest;
      expect(secondRequestStarted).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });

  it('blocks calls when the monthly cap configuration is invalid', async () => {
    process.env.QUO_API_MONTHLY_REQUEST_LIMIT = 'not-a-number';
    const guardrails = new QuoApiGuardrailsService(repository);

    expect(guardrails.getUsageSummary().warningLevel).toBe(
      'configuration-error',
    );
    await expect(guardrails.beginRequest()).rejects.toMatchObject({
      status: 503,
    });
    expect(
      repository.getQuoApiUsage(new Date().toISOString().slice(0, 7)).requests,
    ).toBe(0);
  });
});
