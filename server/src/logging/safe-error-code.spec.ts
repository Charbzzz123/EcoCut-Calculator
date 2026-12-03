import { safeErrorCode } from './safe-error-code';

describe('safeErrorCode', () => {
  it('returns a stable safe label instead of an error message', () => {
    const error = new Error('Alice Smith, 123 Main Street, alice@example.com');

    expect(safeErrorCode(error)).toBe('ERROR');
  });

  it('keeps allowlisted network and storage codes useful', () => {
    const error = Object.assign(new Error('request includes customer data'), {
      code: 'ETIMEDOUT',
    });

    expect(safeErrorCode(error)).toBe('ETIMEDOUT');
  });

  it('does not expose unknown names, codes, or non-error values', () => {
    const customError = Object.assign(new Error('private message'), {
      name: 'alice@example.com',
      code: 'secret-token',
    });

    expect(safeErrorCode(customError)).toBe('UNKNOWN');
    expect(safeErrorCode('123 Main Street')).toBe('UNKNOWN');
  });
});
