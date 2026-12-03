import nodemailer from 'nodemailer';
import { HostingerEmailProvider } from './hostinger-email.provider';

const SMTP_ENV_KEYS = [
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_SECURE',
  'SMTP_USERNAME',
  'SMTP_PASSWORD',
  'SMTP_FROM',
] as const;

describe('HostingerEmailProvider', () => {
  const originalEnv = new Map(
    SMTP_ENV_KEYS.map((key) => [key, process.env[key]]),
  );

  beforeEach(() => {
    jest.restoreAllMocks();
    process.env.SMTP_HOST = 'smtp.example.test';
    process.env.SMTP_PORT = '465';
    process.env.SMTP_SECURE = 'true';
    process.env.SMTP_USERNAME = 'account@example.test';
    process.env.SMTP_PASSWORD = 'test-password';
    process.env.SMTP_FROM = 'EcoCut <no-reply@example.test>';
  });

  afterEach(() => {
    jest.restoreAllMocks();
    for (const key of SMTP_ENV_KEYS) {
      const value = originalEnv.get(key);
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  it('sends with the configured SMTP transport and returns the message id', async () => {
    const sendMail = jest.fn().mockResolvedValue({ messageId: 'message-1' });
    const createTransport = jest
      .spyOn(nodemailer, 'createTransport')
      .mockReturnValue({ sendMail } as never);
    const provider = new HostingerEmailProvider();

    const result = await provider.send({
      to: 'customer@example.test',
      subject: 'Schedule update',
      body: 'Your job is scheduled.',
    });

    expect(createTransport).toHaveBeenCalledWith({
      host: 'smtp.example.test',
      port: 465,
      secure: true,
      auth: {
        user: 'account@example.test',
        pass: 'test-password',
      },
    });
    expect(sendMail).toHaveBeenCalledWith({
      from: 'EcoCut <no-reply@example.test>',
      to: 'customer@example.test',
      subject: 'Schedule update',
      text: 'Your job is scheduled.',
    });
    expect(result).toBe('message-1');
  });
});
