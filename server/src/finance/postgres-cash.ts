import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import {
  withOwnerCompanyTransaction,
  type CompanyScope,
} from '../postgres/company-transaction';
import { postFinanceChangeInTransaction } from './postgres-contracts';

interface Tender {
  id: string;
  accountId: string;
  cents: number;
  method: string;
}
interface CashCommand {
  id: string;
  kind: 'transfer' | 'funding' | 'withdrawal' | 'count' | 'split' | 'reversal';
  targetId: string | null;
  effectiveOn: string;
  note: string | null;
  fromAccount: string | null;
  toAccount: string | null;
  cents: number | null;
  accountId: string | null;
  contractId: string | null;
  tenders: Tender[];
}
async function actor(c: PoolClient) {
  const r = await c.query<{ user_id: string }>(
    "SELECT user_id FROM crm_access.identities WHERE issuer=current_setting('crm.identity_issuer',true) AND subject=current_setting('crm.identity_subject',true)",
  );
  return r.rows[0].user_id;
}
import { assertCashOpen } from './cash-period';
async function account(
  c: PoolClient,
  company: string,
  id: string | null,
  day: string,
) {
  const r = await c.query<{
    kind: string;
    opening_cents: string;
    opening_on: string;
  }>(
    'SELECT kind,opening_cents::text,opening_on::text FROM crm_finance.accounts WHERE company_id=$1 AND id=$2 AND opening_on <= $3',
    [company, id, day],
  );
  if (!r.rows[0])
    throw new BadRequestException('Account unavailable on this date.');
  return r.rows[0];
}
async function balance(
  c: PoolClient,
  company: string,
  id: string,
  day: string,
) {
  const a = await account(c, company, id, day);
  const r = await c.query<{ sum: string }>(
    'SELECT coalesce(sum(cents),0)::text AS sum FROM crm_finance.cash_ledger WHERE company_id=$1 AND account_id=$2 AND effective_on <= $3',
    [company, id, day],
  );
  return BigInt(a.opening_cents) + BigInt(r.rows[0].sum);
}
export function cashAccounts(pool: Pool, scope: CompanyScope, day: string) {
  return withOwnerCompanyTransaction(pool, scope, 'read', async (c) => {
    const accounts = await c.query<{
      id: string;
      name: string;
      kind: string;
      opening_on: string;
      opening_cents: string;
      balance: string;
    }>(
      `SELECT a.id,a.name,a.kind,a.opening_on::text,a.opening_cents::text,
      (a.opening_cents+coalesce((SELECT sum(l.cents) FROM crm_finance.cash_ledger l
       WHERE l.company_id=a.company_id AND l.account_id=a.id AND l.effective_on <= $2),0))::text AS balance
      FROM crm_finance.accounts a WHERE a.company_id=$1 AND a.opening_on <= $2 ORDER BY a.name,a.id`,
      [scope.companyId, day],
    );
    const rows = accounts.rows.map((a) => ({
      id: a.id,
      name: a.name,
      kind: a.kind,
      openingOn: a.opening_on,
      openingCents: a.opening_cents,
      balanceCents: a.balance,
    }));
    const counts = (
      await c.query(
        'SELECT id,account_id AS "accountId",counted_on::text AS "countedOn",expected_cents::text AS "expectedCents",counted_cents::text AS "countedCents",note FROM crm_finance.cash_counts WHERE company_id=$1 AND counted_on <= $2 ORDER BY counted_on DESC',
        [scope.companyId, day],
      )
    ).rows;
    const movements = (
      await c.query(
        'SELECT id,kind,target_id AS "targetId",from_account AS "fromAccount",to_account AS "toAccount",cents::text,effective_on::text AS "effectiveOn",note FROM crm_finance.cash_movements WHERE company_id=$1 AND effective_on <= $2 ORDER BY effective_on DESC,recorded_at DESC',
        [scope.companyId, day],
      )
    ).rows;
    const activity = (
      await c.query(
        `SELECT l.id,l.source,l.method,l.cents::text,l.contract_id AS "contractId",l.job_id AS "jobId",
    a.name AS "accountName" FROM crm_finance.cash_ledger l JOIN crm_finance.accounts a
    ON (a.company_id,a.id)=(l.company_id,l.account_id) WHERE l.company_id=$1 AND l.effective_on=$2 ORDER BY l.id LIMIT 201`,
        [scope.companyId, day],
      )
    ).rows;
    const totals = (
      await c.query<{ receipts: string; spending: string; proceeds: string }>(
        `SELECT
   coalesce(sum(cents) FILTER(WHERE contract_id IS NOT NULL),0)::text AS receipts,
   (-coalesce(sum(cents) FILTER(WHERE source IN ('supplier payment','supplier reversal')),0))::text AS spending,
   coalesce(sum(cents) FILTER(WHERE source IN ('equipment sale receipt','equipment sale reversal')),0)::text AS proceeds
   FROM crm_finance.cash_ledger WHERE company_id=$1 AND effective_on=$2`,
        [scope.companyId, day],
      )
    ).rows[0];
    return {
      accounts: rows,
      counts,
      movements,
      activity: activity.slice(0, 200),
      truncated: activity.length > 200,
      totals,
    };
  });
}
export async function cashCommand(
  pool: Pool,
  scope: CompanyScope,
  cmd: CashCommand,
) {
  return withOwnerCompanyTransaction(pool, scope, 'write', async (c) => {
    const company = scope.companyId;
    const prior = await c.query<{ same: boolean; result: unknown }>(
      'SELECT command=$3::jsonb AS same,result FROM crm_finance.cash_commands WHERE company_id=$1 AND id=$2',
      [company, cmd.id, JSON.stringify(cmd)],
    );
    if (prior.rows[0]) {
      if (!prior.rows[0].same)
        throw new ConflictException('Retry key has different details.');
      return prior.rows[0].result;
    }
    const user = await actor(c),
      day = cmd.effectiveOn;
    if (cmd.kind === 'split') {
      const ids = new Set(cmd.tenders.map((t) => t.id));
      if (ids.size !== cmd.tenders.length || ids.has(cmd.id))
        throw new BadRequestException('Tender IDs must be distinct.');
      for (const t of cmd.tenders) {
        await account(c, company, t.accountId, day);
        await assertCashOpen(c, company, t.accountId, day);
        await postFinanceChangeInTransaction(c, scope, cmd.contractId!, {
          id: t.id,
          kind: 'payment',
          cents: t.cents,
          accountId: t.accountId,
          targetId: null,
          effectiveOn: day,
          note: cmd.note,
          method: t.method,
        });
      }
    } else if (cmd.kind === 'count') {
      const a = await account(c, company, cmd.accountId, day);
      if (a.kind !== 'cash')
        throw new BadRequestException('Count physical cash accounts only.');
      await assertCashOpen(c, company, cmd.accountId, day);
      const expected = await balance(c, company, cmd.accountId!, day),
        diff = BigInt(cmd.cents!) - expected;
      if (diff !== 0n && !cmd.note)
        throw new BadRequestException('Explain the cash variance.');
      if (diff > 9007199254740991n || diff < -9007199254740991n)
        throw new BadRequestException('Variance is too large.');
      if (diff !== 0n)
        await c.query(
          `INSERT INTO crm_finance.cash_movements(company_id,id,kind,from_account,to_account,cents,effective_on,note,actor_id)
    VALUES($1,$2,'variance',$3,$4,$5,$6,$7,$8)`,
          [
            company,
            cmd.id,
            diff < 0n ? cmd.accountId : null,
            diff > 0n ? cmd.accountId : null,
            String(diff < 0n ? -diff : diff),
            day,
            cmd.note,
            user,
          ],
        );
      await c.query(
        'INSERT INTO crm_finance.cash_counts(company_id,id,account_id,counted_on,expected_cents,counted_cents,movement_id,note,actor_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [
          company,
          cmd.id,
          cmd.accountId,
          day,
          String(expected),
          cmd.cents,
          diff === 0n ? null : cmd.id,
          cmd.note,
          user,
        ],
      );
    } else if (cmd.kind === 'reversal') {
      const original = await c.query<{
        kind: string;
        from_account: string | null;
        to_account: string | null;
        cents: string;
        effective_on: string;
      }>(
        'SELECT kind,from_account,to_account,cents,effective_on::text FROM crm_finance.cash_movements WHERE company_id=$1 AND id=$2',
        [company, cmd.targetId],
      );
      const t = original.rows[0];
      if (!t || t.kind === 'reversal')
        throw new BadRequestException('Choose an original movement.');
      if (day < t.effective_on)
        throw new BadRequestException('Reversal precedes the movement.');
      if (
        (
          await c.query(
            'SELECT 1 FROM crm_finance.cash_movements WHERE company_id=$1 AND target_id=$2',
            [company, cmd.targetId],
          )
        ).rowCount
      )
        throw new ConflictException('Movement already reversed.');
      await assertCashOpen(c, company, t.to_account, day);
      await assertCashOpen(c, company, t.from_account, day);
      await c.query(
        `INSERT INTO crm_finance.cash_movements(company_id,id,kind,target_id,from_account,to_account,cents,effective_on,note,actor_id)
        VALUES($1,$2,'reversal',$3,$4,$5,$6,$7,$8,$9)`,
        [
          company,
          cmd.id,
          cmd.targetId,
          t.to_account,
          t.from_account,
          t.cents,
          day,
          cmd.note,
          user,
        ],
      );
    } else {
      if (cmd.fromAccount) {
        await account(c, company, cmd.fromAccount, day);
        await assertCashOpen(c, company, cmd.fromAccount, day);
      }
      if (cmd.toAccount) {
        await account(c, company, cmd.toAccount, day);
        await assertCashOpen(c, company, cmd.toAccount, day);
      }
      await c.query(
        'INSERT INTO crm_finance.cash_movements(company_id,id,kind,from_account,to_account,cents,effective_on,note,actor_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
        [
          company,
          cmd.id,
          cmd.kind,
          cmd.fromAccount,
          cmd.toAccount,
          cmd.cents,
          day,
          cmd.note,
          user,
        ],
      );
    }
    const result = { id: cmd.id };
    await c.query(
      'INSERT INTO crm_finance.cash_commands(company_id,id,command,result,actor_id) VALUES($1,$2,$3,$4,$5)',
      [company, cmd.id, JSON.stringify(cmd), JSON.stringify(result), user],
    );
    return result;
  });
}
