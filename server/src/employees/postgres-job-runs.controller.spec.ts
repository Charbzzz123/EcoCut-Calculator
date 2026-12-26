import { PostgresJobRunsController } from './postgres-job-runs.controller';
import { PostgresJobRunsService } from './postgres-job-runs.service';
import { EntraTokenVerifier } from '../auth/entra-token-verifier';

describe('PostgresJobRunsController', () => {
  const identity = {
    issuer: 'https://test.ciamlogin.com/test/v2.0',
    subject: 'synthetic-owner',
  };
  const verifyAuthorization = jest.fn();
  const start = jest.fn();
  const finish = jest.fn();
  const controller = new PostgresJobRunsController(
    { verifyAuthorization } as unknown as EntraTokenVerifier,
    { start, finish } as unknown as PostgresJobRunsService,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    verifyAuthorization.mockResolvedValue(identity);
  });

  it('passes only verified identity and the requested company/job to start', async () => {
    await controller.start(
      'Bearer signed-token',
      '20c12ec8-5991-47bb-8a04-475732e21cb5',
      'history-1',
    );

    expect(verifyAuthorization).toHaveBeenCalledWith('Bearer signed-token');
    expect(start).toHaveBeenCalledWith(
      identity,
      '20c12ec8-5991-47bb-8a04-475732e21cb5',
      'history-1',
    );
  });

  it('does not access job data when token verification fails', async () => {
    verifyAuthorization.mockRejectedValueOnce(new Error('invalid token'));

    await expect(
      controller.start(
        'Bearer invalid-token',
        '20c12ec8-5991-47bb-8a04-475732e21cb5',
        'history-1',
      ),
    ).rejects.toThrow('invalid token');
    expect(start).not.toHaveBeenCalled();
  });

  it('rejects duplicate crew references and blank early exit reasons', async () => {
    await expect(
      controller.finish('Bearer signed-token', 'company', 'h', {
        activeIds: ['h', 'h'],
      }),
    ).rejects.toThrow('Review the active crew');
    await expect(
      controller.clockOut('Bearer signed-token', 'company', 'h', '  ', [
        'h',
        'other',
      ]),
    ).rejects.toThrow('Enter a reason');
    expect(finish).not.toHaveBeenCalled();
  });

  it('passes the completion note through the verified finish path', async () => {
    await controller.finish(
      'Bearer signed-token',
      '20c12ec8-5991-47bb-8a04-475732e21cb5',
      'history-1',
      { completionNote: 'Gate locked', activeIds: ['history-1'] },
    );

    expect(finish).toHaveBeenCalledWith(
      identity,
      '20c12ec8-5991-47bb-8a04-475732e21cb5',
      'history-1',
      'Gate locked',
      ['history-1'],
    );
  });
});
