import { calculateContractBalance } from './contract-balance';

describe('calculateContractBalance', () => {
  const deposit = { id: 'deposit', kind: 'payment', cents: 25_000 } as const;
  const refund = {
    id: 'refund',
    kind: 'refund',
    paymentId: deposit.id,
    cents: 5_000,
  } as const;

  it('shows the balance after a deposit and a partial refund', () => {
    expect(calculateContractBalance(100_000, [deposit, refund])).toEqual({
      status: 'active',
      agreedCents: 100_000,
      receivedCents: 20_000,
      outstandingCents: 80_000,
      creditDueCents: 0,
    });
  });

  it('counts identical retries once and rejects a changed retry', () => {
    expect(
      calculateContractBalance(100_000, [deposit, refund, deposit, refund])
        .receivedCents,
    ).toBe(20_000);
    expect(() =>
      calculateContractBalance(100_000, [deposit, { ...deposit, cents: 200 }]),
    ).toThrow('different details');
    expect(() =>
      calculateContractBalance(100_000, [
        deposit,
        refund,
        { ...refund, paymentId: 'other' },
      ]),
    ).toThrow('different details');
  });

  it('rejects a refund against a missing payment or beyond its remaining amount', () => {
    expect(() => calculateContractBalance(100_000, [refund])).toThrow(
      'remaining amount',
    );
    expect(() =>
      calculateContractBalance(100_000, [
        deposit,
        refund,
        { ...refund, id: 'refund-2', cents: 20_001 },
      ]),
    ).toThrow('remaining amount');
  });

  it('shows unapplied cash as credit after a price reduction', () => {
    expect(
      calculateContractBalance(100_000, [
        deposit,
        { id: 'change', kind: 'amend', cents: 20_000 },
      ]),
    ).toMatchObject({
      outstandingCents: 0,
      creditDueCents: 5_000,
    });
  });

  it('keeps the advance as credit on cancellation until the customer is refunded', () => {
    const cancel = { id: 'cancel', kind: 'cancel' } as const;
    expect(
      calculateContractBalance(100_000, [deposit, cancel, refund]),
    ).toEqual({
      status: 'canceled',
      agreedCents: 0,
      receivedCents: 20_000,
      outstandingCents: 0,
      creditDueCents: 20_000,
    });
    expect(() => calculateContractBalance(100_000, [cancel, deposit])).toThrow(
      'outstanding balance',
    );
  });

  it.each([-1, 0.25, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1])(
    'rejects invalid cents %s',
    (cents) => {
      expect(() => calculateContractBalance(cents, [])).toThrow(RangeError);
      expect(() =>
        calculateContractBalance(100_000, [{ ...deposit, cents }]),
      ).toThrow(RangeError);
    },
  );

  it('accepts full payment down to the cent and rejects overpayment', () => {
    expect(
      calculateContractBalance(103, [{ ...deposit, cents: 103 }])
        .outstandingCents,
    ).toBe(0);
    expect(() =>
      calculateContractBalance(103, [{ ...deposit, cents: 104 }]),
    ).toThrow('outstanding balance');
  });
});
