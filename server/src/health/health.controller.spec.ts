import { ServiceUnavailableException } from '@nestjs/common';
import type { Pool } from 'pg';
import { HealthController } from './health.controller';

describe('HealthController', () => {
  it('reports liveness without contacting the database', () => {
    expect(new HealthController(null).live()).toEqual({ status: 'ok' });
  });

  it('checks the database for readiness', async () => {
    const query = jest.fn().mockResolvedValue({});
    const controller = new HealthController({ query } as unknown as Pool);
    await expect(controller.ready()).resolves.toEqual({ status: 'ready' });
    expect(query).toHaveBeenCalledWith({
      text: 'SELECT 1',
      query_timeout: 2000,
    });
  });

  it('hides connection errors when unavailable', async () => {
    const query = jest
      .fn()
      .mockRejectedValue(new Error('private connection details'));
    await expect(
      new HealthController({ query } as unknown as Pool).ready(),
    ).rejects.toThrow(ServiceUnavailableException);
    await expect(new HealthController(null).ready()).rejects.toThrow(
      ServiceUnavailableException,
    );
  });
});
