import { BadRequestException } from '@nestjs/common';
import {
  parseClientContactMatch,
  parseClientContactPatch,
} from './parse-client-contact';

describe('client contact input', () => {
  it('normalizes the phone and keeps an incomplete name from acting like no name', () => {
    expect(
      parseClientContactMatch({
        firstName: ' Alice ',
        phone: '(514) 555-0190',
      }),
    ).toEqual({
      name: null,
      hasName: true,
      phone: '5145550190',
      address: null,
      email: null,
    });
    expect(
      parseClientContactMatch({ firstName: ' Alice ', lastName: ' Smith ' })
        .name,
    ).toBe('Alice Smith');
    expect(parseClientContactMatch({ firstName: ' ' }).hasName).toBe(false);
  });

  it('rejects unsupported and invalid lookup fields', () => {
    for (const body of [
      { companyId: 'company' },
      { phone: 123 },
      { email: 'invalid' },
      ['name'],
    ]) {
      expect(() => parseClientContactMatch(body)).toThrow(BadRequestException);
    }
  });

  it('still rejects clearing a name when editing a profile', () => {
    expect(() => parseClientContactPatch({ firstName: ' ' })).toThrow(
      BadRequestException,
    );
    expect(parseClientContactPatch({ email: ' ' })).toEqual({ email: '' });
  });
});
