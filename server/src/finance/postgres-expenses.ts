import { assertCashOpen } from './cash-period';
import {
  ConflictException,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import {
  withOwnerCompanyTransaction,
  type CompanyScope,
} from '../postgres/company-transaction';

async function actor(c: PoolClient) {
  const r = await c.query<{ user_id: string }>(
    "SELECT user_id FROM crm_access.identities WHERE issuer=current_setting('crm.identity_issuer',true) AND subject=current_setting('crm.identity_subject',true)",
  );
  return r.rows[0].user_id;
}
interface Command {
  id: string;
  kind: 'category' | 'bill' | 'payment' | 'reversal';
  data: Record<string, string | number | null>;
}
export async function expenseCommand(
  pool: Pool,
  scope: CompanyScope,
  cmd: Command,
) {
  try {
    return await withOwnerCompanyTransaction(
      pool,
      scope,
      'write',
      async (c) => {
        const company = scope.companyId;
        const prior = await c.query<{ same: boolean; result: unknown }>(
          'SELECT command=$3::jsonb AS same,result FROM crm_finance.expense_commands WHERE company_id=$1 AND id=$2',
          [company, cmd.id, JSON.stringify(cmd)],
        );
        if (prior.rows[0]) {
          if (!prior.rows[0].same)
            throw new ConflictException('Retry key has different details.');
          return prior.rows[0].result;
        }
        const user = await actor(c);
        const d = cmd.data;
        if (cmd.kind === 'category') {
          await c.query(
            'INSERT INTO crm_finance.expense_categories(company_id,id,name,actor_id) VALUES($1,$2,$3,$4)',
            [company, cmd.id, d['name'], user],
          );
        } else if (cmd.kind === 'bill') {
          await c.query(
            `INSERT INTO crm_finance.bills(company_id,id,category_id,supplier,reference,description,due_on,cents,job_id,asset_id,provider,invoice,estimate_cents,actor_id)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
            [
              company,
              cmd.id,
              d['categoryId'],
              d['supplier'],
              d['reference'],
              d['description'],
              d['dueOn'],
              d['cents'],
              d['jobId'],
              d['assetId'],
              d['provider'],
              d['invoice'],
              d['estimateCents'],
              user,
            ],
          );
          if (d['accountId']) {
            await account(c, company, d['accountId'], d['effectiveOn']);
            await c.query(
              `INSERT INTO crm_finance.bill_settlements(company_id,id,bill_id,kind,cents,account_id,effective_on,actor_id,method)
            VALUES($1,$2,$2,'payment',$3,$4,$5,$6,$7)`,
              [
                company,
                cmd.id,
                d['cents'],
                d['accountId'],
                d['effectiveOn'],
                user,
                d['method'] ?? null,
              ],
            );
          }
        } else {
          const bill = await c.query<{ id: string; cents: string }>(
            'SELECT id,cents FROM crm_finance.bills WHERE company_id=$1 AND id=$2',
            [company, d['billId']],
          );
          if (!bill.rows[0]) throw new NotFoundException('Bill not found.');
          let accountId = d['accountId'],
            amount = d['cents'];
          if (cmd.kind === 'reversal') {
            const target = await c.query<{
              account_id: string;
              cents: string;
              effective_on: string;
            }>(
              "SELECT account_id,cents,effective_on::text FROM crm_finance.bill_settlements WHERE company_id=$1 AND bill_id=$2 AND id=$3 AND kind='payment'",
              [company, d['billId'], d['targetId']],
            );
            if (!target.rows[0])
              throw new NotFoundException('Payment not found.');
            const t = target.rows[0];
            const reversed = await c.query(
              'SELECT 1 FROM crm_finance.bill_settlements WHERE company_id=$1 AND target_id=$2',
              [company, d['targetId']],
            );
            if (reversed.rowCount)
              throw new ConflictException('Payment already reversed.');
            if (String(d['effectiveOn']) < t.effective_on)
              throw new BadRequestException('Reversal precedes payment.');
            accountId = t.account_id;
            amount = t.cents;
          } else {
            const paid = await c.query<{ net: string }>(
              "SELECT coalesce(sum(CASE kind WHEN 'payment' THEN cents ELSE -cents END),0)::text AS net FROM crm_finance.bill_settlements WHERE company_id=$1 AND bill_id=$2",
              [company, d['billId']],
            );
            if (
              BigInt(String(amount)) >
              BigInt(String(bill.rows[0].cents)) - BigInt(paid.rows[0].net)
            )
              throw new ConflictException('Payment exceeds remaining balance.');
            await account(c, company, accountId, d['effectiveOn']);
          }
          await assertCashOpen(
            c,
            company,
            String(accountId),
            String(d['effectiveOn']),
          );
          await c.query(
            `INSERT INTO crm_finance.bill_settlements(company_id,id,bill_id,kind,cents,account_id,target_id,effective_on,note,actor_id,method)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
            [
              company,
              cmd.id,
              d['billId'],
              cmd.kind,
              amount,
              accountId,
              d['targetId'],
              d['effectiveOn'],
              d['note'],
              user,
              d['method'] ?? null,
            ],
          );
        }
        const result = { id: cmd.id };
        await c.query(
          'INSERT INTO crm_finance.expense_commands(company_id,id,command,result,actor_id) VALUES($1,$2,$3,$4,$5)',
          [company, cmd.id, JSON.stringify(cmd), JSON.stringify(result), user],
        );
        return result;
      },
    );
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === '23505')
      throw new ConflictException(
        'Category, supplier reference or invoice already exists.',
      );
    if (code === '23503')
      throw new BadRequestException(
        'A linked record is unavailable in this company.',
      );
    throw e;
  }
}
async function account(
  c: PoolClient,
  company: string,
  id: unknown,
  effective: unknown,
) {
  await assertCashOpen(c, company, String(id), String(effective));
  const r = await c.query(
    'SELECT 1 FROM crm_finance.accounts WHERE company_id=$1 AND id=$2 AND opening_on <= $3::date',
    [company, id, effective],
  );
  if (!r.rowCount)
    throw new BadRequestException('Account unavailable on payment date.');
}
export function expenseRegister(pool: Pool, scope: CompanyScope) {
  return withOwnerCompanyTransaction(pool, scope, 'read', async (c) => {
    const categories = (
      await c.query(
        'SELECT id,name FROM crm_finance.expense_categories WHERE company_id=$1 ORDER BY name,id',
        [scope.companyId],
      )
    ).rows;
    const bills = (
      await c.query(
        `SELECT b.id,b.category_id AS "categoryId",b.supplier,b.reference,b.description,b.due_on::text AS "dueOn",
      b.cents::text,b.job_id AS "jobId",b.asset_id AS "assetId",b.provider,b.invoice,b.estimate_cents::text AS "estimateCents",
      coalesce(s.paid,0)::text AS "paidCents",(b.cents-coalesce(s.paid,0))::text AS "remainingCents",
      coalesce(s.history,'[]'::jsonb) AS history
      FROM crm_finance.bills b LEFT JOIN LATERAL (
        SELECT sum(CASE kind WHEN 'payment' THEN cents ELSE -cents END) AS paid,
          jsonb_agg(jsonb_build_object('id',id,'kind',kind,'cents',cents::text,'accountId',account_id,'targetId',target_id,'effectiveOn',effective_on::text,'note',note,'method',method) ORDER BY recorded_at,id) AS history
        FROM crm_finance.bill_settlements WHERE company_id=b.company_id AND bill_id=b.id
      ) s ON true WHERE b.company_id=$1 ORDER BY b.due_on,b.id`,
        [scope.companyId],
      )
    ).rows;
    return { categories, bills };
  });
}
