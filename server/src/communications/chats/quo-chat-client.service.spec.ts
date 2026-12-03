import { QuoChatClientService } from './quo-chat-client.service';

const ORIGINAL_ENV = { ...process.env };

const createGuardrailsMock = () => ({
  beginRequest: jest.fn().mockResolvedValue('2026-12'),
  recordResponse: jest.fn(),
  getUsageSummary: jest.fn(() => ({
    month: '2026-12',
    requests: 1,
    successes: 1,
    failures: 0,
    rateLimited: 0,
    monthlyLimit: null,
    percentUsed: null,
    warningLevel: 'unconfigured' as const,
    autoPauseEnabled: false,
    paused: false,
    configurationError: null,
  })),
  getProviderLimitPerSecond: jest.fn(() => 10),
  getApplicationLimitPerSecond: jest.fn(() => 5),
});

describe('QuoChatClientService', () => {
  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    delete process.env.QUO_API_BASE_URL;
    delete process.env.QUO_API_KEY;
    delete process.env.QUO_FROM_NUMBER;
    delete process.env.QUO_FROM_NUMBER_ID;
    delete process.env.QUO_USER_ID;
    delete process.env.QUO_API_MONTHLY_REQUEST_LIMIT;
    delete process.env.QUO_API_AUTO_PAUSE_AT_LIMIT;
    jest.restoreAllMocks();
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
  });

  it('reports not configured when mandatory env vars are missing', () => {
    const service = new QuoChatClientService(createGuardrailsMock() as never);
    expect(service.isConfigured()).toBe(false);
    expect(service.getFromNumber()).toBeNull();
  });

  it('lists phone numbers with quo auth headers when configured', async () => {
    process.env.QUO_API_BASE_URL = 'https://api.quo.com/v1';
    process.env.QUO_API_KEY = 'quo-key';
    process.env.QUO_FROM_NUMBER = '+14388007177';
    process.env.QUO_FROM_NUMBER_ID = 'PN123';
    process.env.QUO_USER_ID = 'USR123';

    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({ data: [{ id: 'PN123', number: '+14388007177' }] }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        },
      ),
    );

    const guardrails = createGuardrailsMock();
    const service = new QuoChatClientService(guardrails as never);
    await expect(service.listPhoneNumbers(1)).resolves.toEqual({
      data: [{ id: 'PN123', number: '+14388007177' }],
    });
    const requestCall = fetchMock.mock.calls[0];
    expect(requestCall?.[0]).toBe(
      'https://api.quo.com/v1/phone-numbers?maxResults=1',
    );
    const requestInit = requestCall?.[1];
    expect(requestInit?.method).toBe('GET');
    const requestHeaders = requestInit?.headers as Record<string, string>;
    expect(requestHeaders.Authorization).toBe('quo-key');
    expect(requestHeaders['Content-Type']).toBe('application/json');
    expect(guardrails.beginRequest).toHaveBeenCalledTimes(1);
    expect(guardrails.recordResponse).toHaveBeenCalledWith('2026-12', 200);
  });

  it('lists messages through the provider messages endpoint', async () => {
    process.env.QUO_API_BASE_URL = 'https://api.quo.com/v1';
    process.env.QUO_API_KEY = 'quo-key';
    process.env.QUO_FROM_NUMBER = '+14388007177';
    process.env.QUO_FROM_NUMBER_ID = 'PN123';
    process.env.QUO_USER_ID = 'USR123';

    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const service = new QuoChatClientService(createGuardrailsMock() as never);
    await service.listMessages(
      {
        id: 'CN123',
        phoneNumberId: 'PN123',
        participants: ['+15145550000'],
      },
      'cursor-1',
      25,
    );

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      'https://api.quo.com/v1/messages?phoneNumberId=PN123&participants=%2B15145550000&pageToken=cursor-1&maxResults=25',
    );
  });

  it('caps contact list defaults to the Quo provider maximum', async () => {
    process.env.QUO_API_BASE_URL = 'https://api.quo.com/v1';
    process.env.QUO_API_KEY = 'quo-key';
    process.env.QUO_FROM_NUMBER = '+14388007177';
    process.env.QUO_FROM_NUMBER_ID = 'PN123';
    process.env.QUO_USER_ID = 'USR123';

    const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const service = new QuoChatClientService(createGuardrailsMock() as never);
    await service.listContacts();

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      'https://api.quo.com/v1/contacts?maxResults=50',
    );
  });

  it('throws a typed quo request error on non-retryable responses', async () => {
    process.env.QUO_API_BASE_URL = 'https://api.quo.com/v1';
    process.env.QUO_API_KEY = 'quo-key';
    process.env.QUO_FROM_NUMBER = '+14388007177';
    process.env.QUO_FROM_NUMBER_ID = 'PN123';
    process.env.QUO_USER_ID = 'USR123';

    const privateText = 'private customer response body';
    jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(new Response(privateText, { status: 403 }));

    const service = new QuoChatClientService(createGuardrailsMock() as never);
    await expect(service.listPhoneNumbers(1)).rejects.toMatchObject({
      status: 403,
      message: 'Quo API request failed (403).',
    });
  });

  it('retries a rate-limited provider request and counts both attempts', async () => {
    process.env.QUO_API_BASE_URL = 'https://api.quo.com/v1';
    process.env.QUO_API_KEY = 'quo-key';
    process.env.QUO_FROM_NUMBER = '+14388007177';
    process.env.QUO_FROM_NUMBER_ID = 'PN123';
    process.env.QUO_USER_ID = 'USR123';

    const fetchMock = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(new Response('rate limited', { status: 429 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ data: [{ id: 'PN123', number: '+14388007177' }] }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      );
    const guardrails = createGuardrailsMock();
    const service = new QuoChatClientService(guardrails as never);

    await expect(service.listPhoneNumbers(1)).resolves.toMatchObject({
      data: [{ id: 'PN123', number: '+14388007177' }],
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(guardrails.beginRequest).toHaveBeenCalledTimes(2);
    expect(guardrails.recordResponse).toHaveBeenNthCalledWith(
      1,
      '2026-12',
      429,
    );
    expect(guardrails.recordResponse).toHaveBeenNthCalledWith(
      2,
      '2026-12',
      200,
    );
  });
});
