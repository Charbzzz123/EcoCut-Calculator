import { ConflictException } from '@nestjs/common';
import type { PoolClient } from 'pg';
export async function assertCashOpen(
  c: PoolClient,
  company: string,
  account: string | null,
  day: string,
) {
  if (
    account &&
    (
      await c.query(
        'SELECT 1 FROM crm_finance.cash_counts WHERE company_id=$1 AND account_id=$2 AND counted_on >= $3',
        [company, account, day],
      )
    ).rowCount
  )
    throw new ConflictException(
      'This account has already been counted for that date.',
    );
}
