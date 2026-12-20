export type ContractChange =
  | { id: string; kind: 'payment'; cents: number }
  | { id: string; kind: 'amend'; cents: number }
  | { id: string; kind: 'writeoff'; cents: number }
  | { id: string; kind: 'refund'; paymentId: string; cents: number }
  | { id: string; kind: 'reverse'; targetId: string }
  | { id: string; kind: 'cancel' };

export interface ContractBalance {
  status: 'active' | 'canceled';
  agreedCents: number;
  receivedCents: number;
  outstandingCents: number;
  creditDueCents: number;
  writtenOffCents?: number;
}

function checkCents(cents: number, minimum: number): void {
  if (!Number.isSafeInteger(cents) || cents < minimum) {
    throw new RangeError('Use a valid amount in whole cents.');
  }
}

function sameChange(first: ContractChange, second: ContractChange): boolean {
  return (
    first.kind === second.kind &&
    ('cents' in first
      ? 'cents' in second && first.cents === second.cents
      : true) &&
    (first.kind !== 'refund' ||
      (second.kind === 'refund' && first.paymentId === second.paymentId)) &&
    (first.kind !== 'reverse' ||
      (second.kind === 'reverse' && first.targetId === second.targetId))
  );
}

/** Replay changes in posting order. Storage must serialize writes per contract. */
export function calculateContractBalance(
  originalAgreedCents: number,
  changes: readonly ContractChange[],
): ContractBalance {
  checkCents(originalAgreedCents, 0);
  let agreedCents = originalAgreedCents;
  let receivedCents = 0;
  let canceled = false;
  let writtenOffCents = 0;
  const applied = new Map<string, ContractChange>();
  const refundable = new Map<string, number>();
  const reversed = new Set<string>();

  for (const change of changes) {
    if (!change.id.trim()) throw new Error('A change ID is required.');
    const prior = applied.get(change.id);
    if (prior) {
      if (!sameChange(prior, change)) {
        throw new Error('This change ID already has different details.');
      }
      continue;
    }

    switch (change.kind) {
      case 'payment':
        checkCents(change.cents, 1);
        if (
          canceled ||
          change.cents > agreedCents - receivedCents - writtenOffCents
        ) {
          throw new Error('The payment exceeds the outstanding balance.');
        }
        receivedCents += change.cents;
        refundable.set(change.id, change.cents);
        break;
      case 'refund': {
        checkCents(change.cents, 1);
        const available = refundable.get(change.paymentId) ?? 0;
        if (change.cents > available) {
          throw new Error(
            'The refund exceeds the remaining amount on the payment.',
          );
        }
        refundable.set(change.paymentId, available - change.cents);
        receivedCents -= change.cents;
        break;
      }
      case 'reverse': {
        const target = applied.get(change.targetId);
        if (
          reversed.has(change.targetId) ||
          (target?.kind !== 'payment' &&
            target?.kind !== 'refund' &&
            target?.kind !== 'writeoff')
        ) {
          throw new Error(
            'Choose a payment, refund or write-off that has not been reversed.',
          );
        }
        if (target.kind === 'payment') {
          if (refundable.get(target.id) !== target.cents) {
            throw new Error(
              'Reverse the linked refunds before reversing this payment.',
            );
          }
          refundable.delete(target.id);
          receivedCents -= target.cents;
        } else if (target.kind === 'writeoff') {
          if (canceled)
            throw new Error('A canceled contract cannot reverse a write-off.');
          writtenOffCents -= target.cents;
        } else {
          const restoredCents = receivedCents + target.cents;
          checkCents(restoredCents, 0);
          if (writtenOffCents && restoredCents + writtenOffCents > agreedCents)
            throw new Error(
              'Reverse the write-off before reversing this refund.',
            );
          refundable.set(
            target.paymentId,
            (refundable.get(target.paymentId) ?? 0) + target.cents,
          );
          receivedCents = restoredCents;
        }
        reversed.add(change.targetId);
        break;
      }
      case 'writeoff':
        checkCents(change.cents, 1);
        if (
          canceled ||
          change.cents >
            Math.max(0, agreedCents - receivedCents - writtenOffCents)
        )
          throw new Error('The write-off exceeds the outstanding balance.');
        writtenOffCents += change.cents;
        break;
      case 'amend':
        checkCents(change.cents, 0);
        if (canceled) throw new Error('A canceled contract cannot be amended.');
        if (writtenOffCents && change.cents < receivedCents + writtenOffCents)
          throw new Error(
            'Reverse write-offs before reducing the agreed amount below them.',
          );
        agreedCents = change.cents;
        break;
      case 'cancel':
        if (canceled) throw new Error('The contract is already canceled.');
        canceled = true;
        writtenOffCents = 0;
        agreedCents = 0;
        break;
    }
    applied.set(change.id, change);
  }

  return {
    status: canceled ? 'canceled' : 'active',
    agreedCents,
    receivedCents,
    outstandingCents: Math.max(
      0,
      agreedCents - receivedCents - writtenOffCents,
    ),
    creditDueCents: Math.max(0, receivedCents - agreedCents),
    ...(writtenOffCents ? { writtenOffCents } : {}),
  };
}
