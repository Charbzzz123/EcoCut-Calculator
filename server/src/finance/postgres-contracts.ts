import { assertCashOpen } from './cash-period';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import {
  withOwnerCompanyTransaction,
  type CompanyScope,
} from '../postgres/company-transaction';
import {
  calculateContractBalance,
  type ContractChange,
} from './contract-balance';

type Kind = ContractChange['kind'];
export interface AccountRow {
  id: string;
  name: string;
  kind: string;
  openingCents: string;
  openingOn: string;
}
export interface JobRow {
  jobId: string;
  label: string;
  acceptedAt: Date | null;
  calendar: unknown;
  execution: unknown;
  contractId: string | null;
}
export interface CashRow {
  id: string;
  contractId: string | null;
  jobId: string | null;
  effectiveOn: string;
  accountId: string;
  accountName: string;
  cents: string;
  total: string;
  count: string;
}
export interface ChangeRow {
  id: string;
  kind: Kind;
  cents: string | null;
  targetId: string | null;
  accountId: string | null;
  effectiveOn: string;
  recordedAt: Date;
  note: string | null;
}
interface ContractRow {
  id: string;
  jobId: string;
  agreedCents: string;
  acceptedOn: string;
  dueOn: string | null;
}
export interface ChangeInput {
  method?: string | null;
  id: string;
  kind: Kind;
  cents: number | null;
  targetId: string | null;
  accountId: string | null;
  effectiveOn: string;
  note: string | null;
}
function replay(row: ChangeRow): ContractChange {
  switch (row.kind) {
    case 'payment':
    case 'amend':
    case 'writeoff':
      return { id: row.id, kind: row.kind, cents: Number(row.cents) };
    case 'refund':
      return {
        id: row.id,
        kind: row.kind,
        cents: Number(row.cents),
        paymentId: row.targetId!,
      };
    case 'reverse':
      return { id: row.id, kind: row.kind, targetId: row.targetId! };
    case 'cancel':
      return { id: row.id, kind: row.kind };
  }
}
async function actor(client: PoolClient) {
  const { rows } = await client.query<{ user_id: string }>(
    "SELECT user_id FROM crm_access.identities WHERE issuer=current_setting('crm.identity_issuer',true) AND subject=current_setting('crm.identity_subject',true)",
  );
  if (!rows[0]) throw new NotFoundException();
  return rows[0].user_id;
}
async function contract(client: PoolClient, company: string, id: string) {
  const result = await client.query<ContractRow>(
    'SELECT id,job_id AS "jobId",agreed_cents::text AS "agreedCents",accepted_on::text AS "acceptedOn",due_on::text AS "dueOn" FROM crm_finance.contracts WHERE company_id=$1 AND id=$2',
    [company, id],
  );
  const row = result.rows[0];
  if (!row) throw new NotFoundException('Contract not found.');
  const history = (
    await client.query<ChangeRow>(
      `SELECT id,kind,cents::text AS cents,target_id AS "targetId",account_id AS "accountId",
      effective_on::text AS "effectiveOn",recorded_at AS "recordedAt",note
      FROM crm_finance.changes WHERE company_id=$1 AND contract_id=$2 ORDER BY position`,
      [company, id],
    )
  ).rows;
  return {
    ...row,
    agreedCents: Number(row.agreedCents),
    history,
    balance: calculateContractBalance(
      Number(row.agreedCents),
      history.map(replay),
    ),
  };
}
export function financeAccounts(pool: Pool, scope: CompanyScope) {
  return withOwnerCompanyTransaction(
    pool,
    scope,
    'read',
    async (c) =>
      (
        await c.query<AccountRow>(
          `SELECT id,name,kind,opening_cents::text AS "openingCents",opening_on::text AS "openingOn"
      FROM crm_finance.accounts WHERE company_id=$1 ORDER BY name,id`,
          [scope.companyId],
        )
      ).rows,
  );
}
export function createFinanceAccount(
  pool: Pool,
  scope: CompanyScope,
  input: {
    id: string;
    name: string;
    kind: string;
    openingCents: number;
    openingOn: string;
  },
) {
  return withOwnerCompanyTransaction(pool, scope, 'write', async (c) => {
    const prior = (
      await c.query<{
        name: string;
        kind: string;
        cents: string;
        date: string;
      }>(
        'SELECT name,kind,opening_cents::text AS cents,opening_on::text AS date FROM crm_finance.accounts WHERE company_id=$1 AND id=$2',
        [scope.companyId, input.id],
      )
    ).rows[0];
    if (prior) {
      if (
        prior.name !== input.name ||
        prior.kind !== input.kind ||
        Number(prior.cents) !== input.openingCents ||
        prior.date !== input.openingOn
      )
        throw new ConflictException(
          'This account request already has different details.',
        );
      return { id: input.id };
    }
    await c.query(
      'INSERT INTO crm_finance.accounts(company_id,id,name,kind,opening_cents,opening_on,actor_id) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [
        scope.companyId,
        input.id,
        input.name,
        input.kind,
        input.openingCents,
        input.openingOn,
        await actor(c),
      ],
    );
    return { id: input.id };
  });
}
export function financeJobs(
  pool: Pool,
  scope: CompanyScope,
  after: string | null,
  search: string,
  outstandingOnly = false,
) {
  return withOwnerCompanyTransaction(pool, scope, 'read', async (c) => {
    const rows = (
      await c.query<JobRow>(
        `SELECT o.id AS "jobId", coalesce(nullif(o.legacy_entry->>'displayLabel',''),o.id) AS label,
      o.accepted_at AS "acceptedAt",j.calendar, j.execution, f.id AS "contractId"
      FROM crm_entries.opportunities o JOIN crm_entries.jobs j ON (j.company_id,j.opportunity_id)=(o.company_id,o.id)
      LEFT JOIN crm_finance.contracts f ON (f.company_id,f.job_id)=(o.company_id,o.id)
      WHERE o.company_id=$1 AND o.sales_status='accepted' AND ($2::text IS NULL OR o.id>$2)
      AND ($3='' OR coalesce(o.legacy_entry->>'displayLabel','') ILIKE '%' || $3 || '%')
      AND (NOT $4::boolean OR (f.id IS NOT NULL
        AND NOT EXISTS (SELECT FROM crm_finance.changes x WHERE (x.company_id,x.contract_id)=(f.company_id,f.id) AND x.kind='cancel')
        AND coalesce((SELECT x.cents FROM crm_finance.changes x WHERE (x.company_id,x.contract_id)=(f.company_id,f.id) AND x.kind='amend' ORDER BY x.position DESC LIMIT 1),f.agreed_cents) >
          coalesce((SELECT sum(CASE x.kind WHEN 'payment' THEN x.cents WHEN 'refund' THEN -x.cents WHEN 'writeoff' THEN x.cents
            WHEN 'reverse' THEN CASE target.kind WHEN 'payment' THEN -target.cents WHEN 'refund' THEN target.cents WHEN 'writeoff' THEN -target.cents ELSE 0 END ELSE 0 END)
            FROM crm_finance.changes x LEFT JOIN crm_finance.changes target ON (target.company_id,target.contract_id,target.id)=(x.company_id,x.contract_id,x.target_id)
            WHERE (x.company_id,x.contract_id)=(f.company_id,f.id)),0)))
      ORDER BY o.id LIMIT 101`,
        [scope.companyId, after, search, outstandingOnly],
      )
    ).rows;
    const records: (JobRow & { outstandingCents?: number })[] = [];
    for (const row of rows.slice(0, 100)) {
      records.push(
        outstandingOnly && row.contractId
          ? {
              ...row,
              outstandingCents: (
                await contract(c, scope.companyId, row.contractId)
              ).balance.outstandingCents,
            }
          : row,
      );
    }
    return {
      records,
      nextCursor: rows.length > 100 ? rows[99].jobId : null,
    };
  });
}
export function readFinanceContract(
  pool: Pool,
  scope: CompanyScope,
  id: string,
) {
  return withOwnerCompanyTransaction(pool, scope, 'read', (c) =>
    contract(c, scope.companyId, id),
  );
}
export function createFinanceContract(
  pool: Pool,
  scope: CompanyScope,
  input: {
    id: string;
    jobId: string;
    agreedCents: number;
    acceptedOn: string;
    dueOn: string | null;
  },
) {
  return withOwnerCompanyTransaction(pool, scope, 'write', async (c) => {
    const prior = (
      await c.query<ContractRow>(
        'SELECT id,job_id AS "jobId",agreed_cents::text AS "agreedCents",accepted_on::text AS "acceptedOn",due_on::text AS "dueOn" FROM crm_finance.contracts WHERE company_id=$1 AND id=$2',
        [scope.companyId, input.id],
      )
    ).rows[0];
    if (prior) {
      if (
        prior.jobId !== input.jobId ||
        Number(prior.agreedCents) !== input.agreedCents ||
        prior.acceptedOn !== input.acceptedOn ||
        prior.dueOn !== input.dueOn
      )
        throw new ConflictException(
          'This contract request already has different details.',
        );
      return contract(c, scope.companyId, input.id);
    }
    const job = (
      await c.query<{ sales_status: string }>(
        `SELECT o.sales_status FROM crm_entries.opportunities o
      JOIN crm_entries.jobs j ON (j.company_id,j.opportunity_id)=(o.company_id,o.id)
      WHERE o.company_id=$1 AND o.id=$2`,
        [scope.companyId, input.jobId],
      )
    ).rows[0];
    if (job?.sales_status !== 'accepted')
      throw new BadRequestException('Choose an accepted job in this company.');
    if (
      (
        await c.query(
          'SELECT 1 FROM crm_finance.contracts WHERE company_id=$1 AND job_id=$2',
          [scope.companyId, input.jobId],
        )
      ).rowCount
    )
      throw new ConflictException('This job already has a contract.');
    await c.query(
      'INSERT INTO crm_finance.contracts(company_id,id,job_id,agreed_cents,accepted_on,due_on,actor_id) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [
        scope.companyId,
        input.id,
        input.jobId,
        input.agreedCents,
        input.acceptedOn,
        input.dueOn,
        await actor(c),
      ],
    );
    return contract(c, scope.companyId, input.id);
  });
}
export function postFinanceChange(
  pool: Pool,
  scope: CompanyScope,
  id: string,
  input: ChangeInput,
) {
  return withOwnerCompanyTransaction(pool, scope, 'write', (c) =>
    postFinanceChangeInTransaction(c, scope, id, input),
  );
}
export async function postFinanceChangeInTransaction(
  c: PoolClient,
  scope: CompanyScope,
  id: string,
  input: ChangeInput,
) {
  const current = await contract(c, scope.companyId, id);
  const prior = current.history.find((h) => h.id === input.id);
  if (prior && (input.kind === 'payment' || input.kind === 'refund')) {
    const m = await c.query<{ method: string }>(
      'SELECT method FROM crm_finance.payment_tenders WHERE company_id=$1 AND change_id=$2',
      [scope.companyId, input.id],
    );
    if ((m.rows[0]?.method ?? null) !== (input.method ?? null))
      throw new ConflictException(
        'Payment method differs from the original request.',
      );
  }
  if (prior) {
    if (
      prior.kind !== input.kind ||
      (prior.cents === null ? null : Number(prior.cents)) !== input.cents ||
      prior.targetId !== input.targetId ||
      (input.kind !== 'reverse' && prior.accountId !== input.accountId) ||
      prior.effectiveOn !== input.effectiveOn ||
      prior.note !== input.note
    )
      throw new ConflictException(
        'This request already has different details.',
      );
    return current;
  }
  if (
    (
      await c.query(
        'SELECT 1 FROM crm_finance.changes WHERE company_id=$1 AND id=$2',
        [scope.companyId, input.id],
      )
    ).rowCount
  )
    throw new ConflictException('This request belongs to another contract.');
  let accountId = input.accountId;
  if (input.kind === 'reverse')
    accountId =
      current.history.find((h) => h.id === input.targetId)?.accountId ?? null;
  if (
    input.kind === 'payment' ||
    input.kind === 'refund' ||
    (input.kind === 'reverse' && accountId)
  ) {
    if (
      !accountId ||
      !(
        await c.query(
          'SELECT 1 FROM crm_finance.accounts WHERE company_id=$1 AND id=$2 AND opening_on <= $3',
          [scope.companyId, accountId, input.effectiveOn],
        )
      ).rowCount
    )
      throw new BadRequestException('Choose an account in this company.');
  }
  await assertCashOpen(c, scope.companyId, accountId, input.effectiveOn);
  const change = replay({
    ...input,
    cents: input.cents === null ? null : String(input.cents),
    accountId,
    recordedAt: new Date(),
  });
  try {
    calculateContractBalance(current.agreedCents, [
      ...current.history.map(replay),
      change,
    ]);
  } catch (error) {
    throw new ConflictException(
      error instanceof Error ? error.message : 'Invalid change.',
    );
  }
  await c.query(
    `INSERT INTO crm_finance.changes(company_id,contract_id,id,position,kind,cents,target_id,account_id,effective_on,note,actor_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [
      scope.companyId,
      id,
      input.id,
      current.history.length + 1,
      input.kind,
      input.cents,
      input.targetId,
      accountId,
      input.effectiveOn,
      input.note,
      await actor(c),
    ],
  );
  if (input.method)
    await c.query(
      'INSERT INTO crm_finance.payment_tenders(company_id,change_id,method,actor_id) VALUES($1,$2,$3,$4)',
      [scope.companyId, input.id, input.method, await actor(c)],
    );
  return contract(c, scope.companyId, id);
}

export function financeJob(pool: Pool, scope: CompanyScope, jobId: string) {
  return withOwnerCompanyTransaction(pool, scope, 'read', async (c) => {
    const row = (
      await c.query<JobRow>(
        `SELECT o.id AS "jobId", coalesce(nullif(o.legacy_entry->>'displayLabel',''),o.id) AS label,
      o.accepted_at AS "acceptedAt",j.calendar,j.execution,f.id AS "contractId"
      FROM crm_entries.opportunities o JOIN crm_entries.jobs j ON (j.company_id,j.opportunity_id)=(o.company_id,o.id)
      LEFT JOIN crm_finance.contracts f ON (f.company_id,f.job_id)=(o.company_id,o.id)
      WHERE o.company_id=$1 AND o.id=$2 AND o.sales_status='accepted'`,
        [scope.companyId, jobId],
      )
    ).rows[0];
    if (!row) throw new NotFoundException('Accepted job not found.');
    return row;
  });
}

export function financeCashActivity(
  pool: Pool,
  scope: CompanyScope,
  from: string,
  to: string,
  offset: number,
) {
  return withOwnerCompanyTransaction(pool, scope, 'read', async (c) => {
    const rows = (
      await c.query<CashRow>(
        `SELECT l.id,l.contract_id AS "contractId",l.job_id AS "jobId",l.effective_on::text AS "effectiveOn",
 l.account_id AS "accountId",a.name AS "accountName",l.cents::text,l.source,l.method,
 (sum(l.cents) OVER())::text AS total,count(*) OVER()::text AS count
 FROM crm_finance.cash_ledger l JOIN crm_finance.accounts a ON (a.company_id,a.id)=(l.company_id,l.account_id)
 WHERE l.company_id=$1 AND l.effective_on BETWEEN $2::date AND $3::date ORDER BY l.effective_on,l.id LIMIT 101 OFFSET $4`,
        [scope.companyId, from, to, offset],
      )
    ).rows;
    return {
      records: rows.slice(0, 100),
      totalCents: rows[0]?.total ?? '0',
      nextOffset: rows.length > 100 ? offset + 100 : null,
    };
  });
}
