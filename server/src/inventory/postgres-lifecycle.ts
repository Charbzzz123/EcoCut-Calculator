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
import { assertCashOpen } from '../finance/cash-period';
import { expenseCommandInTransaction } from '../finance/postgres-expenses';
import {
  changeInventoryInTransaction,
  type ItemInput,
} from './postgres-inventory';

export interface Item extends ItemInput {
  id: string;
  revision: number;
}
export interface LifecycleCommand {
  id: string;
  kind:
    | 'work'
    | 'complete-work'
    | 'reverse-work'
    | 'sale'
    | 'cancel-sale'
    | 'receipt'
    | 'reverse-receipt';
  data: Record<string, string | number | null>;
  expense?: {
    categoryId: string;
    supplier: string;
    description: string;
    dueOn: string;
    cents: number;
    reference: string | null;
    accountId: string | null;
    effectiveOn: string | null;
  };
}
async function actor(c: PoolClient) {
  const r = await c.query<{ id: string }>(
    "SELECT user_id AS id FROM crm_access.identities WHERE issuer=current_setting('crm.identity_issuer',true) AND subject=current_setting('crm.identity_subject',true)",
  );
  return r.rows[0].id;
}
async function item(c: PoolClient, company: string, id: string) {
  const r = await c.query<Item>(
    `SELECT id,tag,name,category_id AS "categoryId",tracking,status,
  manufactured_on::text AS "manufacturedOn",acquired_on::text AS "acquiredOn",employee_id AS "employeeId",
  serial,location,model,warranty_until::text AS "warrantyUntil",notes,revision
  FROM crm_inventory.items WHERE company_id=$1 AND id=$2`,
    [company, id],
  );
  if (!r.rows[0]) throw new NotFoundException('Equipment not found.');
  return r.rows[0];
}
async function status(
  c: PoolClient,
  scope: CompanyScope,
  id: string,
  request: string,
  next: ItemInput['status'],
  reason: string,
) {
  const current = await item(c, scope.companyId, id);
  await changeInventoryInTransaction(c, scope, request, {
    type: 'item',
    id,
    expectedRevision: current.revision,
    data: { ...current, status: next },
    reason,
  });
}
export function equipmentLifecycle(
  pool: Pool,
  scope: CompanyScope,
  id: string,
) {
  return withOwnerCompanyTransaction(pool, scope, 'read', async (c) => {
    const current = await item(c, scope.companyId, id);
    const work = (
      await c.query(
        `SELECT w.id,w.kind,w.worked_on::text AS "workedOn",coalesce(w.completed_on,done.completed_on)::text AS "completedOn",
   w.next_due::text AS "nextDue",w.downtime_start::text AS "downtimeStart",coalesce(w.downtime_end,CASE WHEN w.downtime_start IS NOT NULL THEN done.completed_on END)::text AS "downtimeEnd",
   w.description,w.expense_id AS "expenseId",b.cents::text,b.supplier,r.id AS "reversalId",r.reason,coalesce((SELECT sum(CASE z.kind WHEN 'payment' THEN z.cents ELSE -z.cents END) FROM crm_finance.bill_settlements z WHERE (z.company_id,z.bill_id)=(b.company_id,b.id)),0)::text AS "paidCents"
   FROM crm_inventory.asset_work w LEFT JOIN crm_inventory.work_completions done ON (done.company_id,done.work_id)=(w.company_id,w.id) LEFT JOIN crm_finance.bills b ON (b.company_id,b.id)=(w.company_id,w.expense_id)
   LEFT JOIN crm_inventory.work_reversals r ON (r.company_id,r.work_id)=(w.company_id,w.id)
   WHERE w.company_id=$1 AND w.item_id=$2 ORDER BY w.worked_on DESC,w.recorded_at DESC,w.id`,
        [scope.companyId, id],
      )
    ).rows;
    const sales = (
      await c.query(
        `SELECT s.id,s.sold_on::text AS "soldOn",s.cents::text,s.reference,
   x.id AS "cancelId",x.reason,coalesce((SELECT sum(CASE r.kind WHEN 'receipt' THEN r.cents ELSE -r.cents END)
   FROM crm_inventory.sale_receipts r WHERE (r.company_id,r.sale_id)=(s.company_id,s.id)),0)::text AS "receivedCents"
   FROM crm_inventory.asset_sales s LEFT JOIN crm_inventory.sale_cancellations x ON (x.company_id,x.sale_id)=(s.company_id,s.id)
   WHERE s.company_id=$1 AND s.item_id=$2 ORDER BY s.sold_on DESC,s.recorded_at DESC`,
        [scope.companyId, id],
      )
    ).rows;
    const receipts = (
      await c.query(
        `SELECT r.id,r.sale_id AS "saleId",r.kind,r.cents::text,r.account_id AS "accountId",
   r.target_id AS "targetId",r.effective_on::text AS "effectiveOn",r.method,r.note FROM crm_inventory.sale_receipts r
   JOIN crm_inventory.asset_sales s ON (s.company_id,s.id)=(r.company_id,r.sale_id)
   WHERE s.company_id=$1 AND s.item_id=$2 ORDER BY r.recorded_at,r.id`,
        [scope.companyId, id],
      )
    ).rows;
    return { item: current, work, sales, receipts };
  });
}
export function dueEquipment(pool: Pool, scope: CompanyScope, day: string) {
  return withOwnerCompanyTransaction(
    pool,
    scope,
    'read',
    async (c) =>
      (
        await c.query<{
          id: string;
          name: string;
          tag: string;
          status: string;
          nextDue: string;
        }>(
          `SELECT i.id,i.name,i.tag,i.status,
  w.next_due::text AS "nextDue" FROM crm_inventory.items i JOIN LATERAL (
   SELECT next_due FROM crm_inventory.asset_work a WHERE (a.company_id,a.item_id)=(i.company_id,i.id)
   AND a.kind IN ('repair','service') AND a.next_due IS NOT NULL AND NOT EXISTS(SELECT FROM crm_inventory.work_reversals r
    WHERE (r.company_id,r.work_id)=(a.company_id,a.id))
   ORDER BY worked_on DESC,recorded_at DESC,id DESC LIMIT 1
  ) w ON true WHERE i.company_id=$1 AND i.status IN ('active','out-of-service') AND w.next_due <= $2::date+7
  ORDER BY w.next_due,i.name`,
          [scope.companyId, day],
        )
      ).rows,
  );
}
export function lifecycleCommand(
  pool: Pool,
  scope: CompanyScope,
  itemId: string,
  cmd: LifecycleCommand,
) {
  return withOwnerCompanyTransaction(pool, scope, 'write', async (c) => {
    const company = scope.companyId,
      current = await item(c, company, itemId);
    const command = JSON.stringify({ itemId, ...cmd });
    const prior = await c.query<{ same: boolean; result: unknown }>(
      'SELECT command=$3::jsonb AS same,result FROM crm_inventory.asset_commands WHERE company_id=$1 AND id=$2',
      [company, cmd.id, command],
    );
    if (prior.rows[0]) {
      if (!prior.rows[0].same)
        throw new ConflictException('Retry key has different details.');
      return prior.rows[0].result;
    }
    const d = cmd.data,
      user = await actor(c);
    if (cmd.kind === 'work') {
      let expense = d['expenseId'];
      if (cmd.expense) {
        if (expense)
          throw new BadRequestException(
            'Choose an existing expense or create one.',
          );
        expense = cmd.id;
        const e = cmd.expense;
        await expenseCommandInTransaction(c, scope, {
          id: cmd.id,
          kind: 'bill',
          data: {
            ...e,
            assetId: null,
            jobId: null,
            provider: null,
            invoice: null,
            estimateCents: null,
          },
        });
      }
      if (expense) {
        if (
          (
            await c.query(
              `SELECT 1 FROM crm_inventory.stock_movements m WHERE company_id=$1 AND expense_id=$2 AND NOT EXISTS(SELECT FROM crm_inventory.stock_movements r WHERE r.company_id=m.company_id AND r.kind='reversal' AND r.target_id=m.id)`,
              [company, expense],
            )
          ).rowCount
        )
          throw new ConflictException('Expense already linked to stock.');
        const bill = await c.query<{ asset_id: string | null }>(
          'SELECT asset_id FROM crm_finance.bills WHERE company_id=$1 AND id=$2',
          [company, expense],
        );
        if (
          !bill.rows[0] ||
          (bill.rows[0].asset_id && bill.rows[0].asset_id !== itemId)
        )
          throw new BadRequestException(
            'Expense belongs to another asset or company.',
          );
        const link = await c.query(
          'SELECT 1 FROM crm_inventory.asset_cost_links WHERE company_id=$1 AND expense_id=$2 AND item_id=$3',
          [company, expense, itemId],
        );
        if (!link.rowCount)
          await c.query(
            'INSERT INTO crm_inventory.asset_cost_links(company_id,expense_id,item_id,actor_id) VALUES($1,$2,$3,$4)',
            [company, expense, itemId, user],
          );
        if (
          (
            await c.query(
              `SELECT 1 FROM crm_inventory.asset_work w WHERE company_id=$1 AND expense_id=$2
      AND NOT EXISTS(SELECT FROM crm_inventory.work_reversals r WHERE (r.company_id,r.work_id)=(w.company_id,w.id))`,
              [company, expense],
            )
          ).rowCount
        )
          throw new ConflictException('Expense already linked to active work.');
      }
      if (
        d['kind'] === 'purchase' &&
        (
          await c.query(
            `SELECT 1 FROM crm_inventory.asset_work w WHERE company_id=$1 AND item_id=$2 AND kind='purchase'
     AND NOT EXISTS(SELECT FROM crm_inventory.work_reversals r WHERE (r.company_id,r.work_id)=(w.company_id,w.id))`,
            [company, itemId],
          )
        ).rowCount
      )
        throw new ConflictException('Purchase already recorded.');
      await c.query(
        `INSERT INTO crm_inventory.asset_work(company_id,id,item_id,kind,worked_on,completed_on,next_due,downtime_start,downtime_end,description,expense_id,actor_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [
          company,
          cmd.id,
          itemId,
          d['kind'],
          d['workedOn'],
          d['completedOn'],
          d['nextDue'],
          d['downtimeStart'],
          d['downtimeEnd'],
          d['description'],
          expense,
          user,
        ],
      );
    } else if (cmd.kind === 'complete-work') {
      const w = await c.query<{
        kind: string;
        worked_on: string;
        completed_on: string | null;
        downtime_start: string | null;
      }>(
        `SELECT kind,worked_on::text,completed_on::text,downtime_start::text FROM crm_inventory.asset_work
    WHERE company_id=$1 AND item_id=$2 AND id=$3 AND NOT EXISTS(SELECT FROM crm_inventory.work_reversals r WHERE (r.company_id,r.work_id)=(asset_work.company_id,asset_work.id))`,
        [company, itemId, d['targetId']],
      );
      const row = w.rows[0];
      if (
        !row ||
        row.kind !== 'repair' ||
        row.completed_on ||
        String(d['completedOn']) < row.worked_on ||
        (row.downtime_start && String(d['completedOn']) < row.downtime_start)
      )
        throw new BadRequestException(
          'Choose an open repair and valid completion date.',
        );
      if (
        (
          await c.query(
            'SELECT 1 FROM crm_inventory.work_completions WHERE company_id=$1 AND work_id=$2',
            [company, d['targetId']],
          )
        ).rowCount
      )
        throw new ConflictException('Repair already completed.');
      await c.query(
        'INSERT INTO crm_inventory.work_completions(company_id,id,work_id,completed_on,actor_id) VALUES($1,$2,$3,$4,$5)',
        [company, cmd.id, d['targetId'], d['completedOn'], user],
      );
    } else if (cmd.kind === 'reverse-work') {
      const w = await c.query<{ worked_on: string }>(
        `SELECT greatest(worked_on,coalesce((SELECT completed_on FROM crm_inventory.work_completions d WHERE (d.company_id,d.work_id)=(asset_work.company_id,asset_work.id)),worked_on),coalesce(completed_on,worked_on))::text AS worked_on FROM crm_inventory.asset_work WHERE company_id=$1 AND item_id=$2 AND id=$3`,
        [company, itemId, d['targetId']],
      );
      if (!w.rows[0] || String(d['effectiveOn']) < w.rows[0].worked_on)
        throw new BadRequestException(
          'Choose work on or before the correction date.',
        );
      if (
        (
          await c.query(
            'SELECT 1 FROM crm_inventory.work_reversals WHERE company_id=$1 AND work_id=$2',
            [company, d['targetId']],
          )
        ).rowCount
      )
        throw new ConflictException('Work already reversed.');
      await c.query(
        'INSERT INTO crm_inventory.work_reversals(company_id,id,work_id,effective_on,reason,actor_id) VALUES($1,$2,$3,$4,$5,$6)',
        [company, cmd.id, d['targetId'], d['effectiveOn'], d['reason'], user],
      );
    } else if (cmd.kind === 'sale') {
      if (current.status === 'sold' || current.tracking !== 'individual')
        throw new ConflictException('Choose an unsold individual asset.');
      if (
        (
          await c.query(
            `SELECT 1 FROM crm_inventory.asset_sales s WHERE company_id=$1 AND item_id=$2
    AND NOT EXISTS(SELECT FROM crm_inventory.sale_cancellations x WHERE (x.company_id,x.sale_id)=(s.company_id,s.id))`,
            [company, itemId],
          )
        ).rowCount
      )
        throw new ConflictException('An active sale already exists.');
      await c.query(
        'INSERT INTO crm_inventory.asset_sales(company_id,id,item_id,sold_on,cents,reference,prior_status,actor_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
        [
          company,
          cmd.id,
          itemId,
          d['soldOn'],
          d['cents'],
          d['reference'],
          current.status,
          user,
        ],
      );
      await status(
        c,
        scope,
        itemId,
        cmd.id,
        'sold',
        'Sale ' + String(d['reference']),
      );
    } else {
      const sale = await c.query<{
        id: string;
        sold_on: string;
        prior_status: ItemInput['status'];
        cents: string;
      }>(
        `SELECT id,sold_on::text,prior_status,cents FROM crm_inventory.asset_sales
    WHERE company_id=$1 AND item_id=$2 AND id=$3`,
        [company, itemId, d['saleId']],
      );
      const s = sale.rows[0];
      if (!s) throw new NotFoundException('Sale not found.');
      if (
        (
          await c.query(
            'SELECT 1 FROM crm_inventory.sale_cancellations WHERE company_id=$1 AND sale_id=$2',
            [company, s.id],
          )
        ).rowCount
      )
        throw new ConflictException('Sale canceled.');
      const totals = await c.query<{ net: string; last: string | null }>(
        `SELECT coalesce(sum(CASE kind WHEN 'receipt' THEN cents ELSE -cents END),0)::text AS net,
    max(effective_on)::text AS last FROM crm_inventory.sale_receipts WHERE company_id=$1 AND sale_id=$2`,
        [company, s.id],
      );
      const net = BigInt(totals.rows[0].net),
        earliest = totals.rows[0].last || s.sold_on;
      if (String(d['effectiveOn']) < earliest)
        throw new BadRequestException('Date precedes sale history.');
      if (cmd.kind === 'cancel-sale') {
        if (net !== 0n || current.status !== 'sold')
          throw new ConflictException(
            'Reverse receipts and restore the sold status first.',
          );
        await c.query(
          'INSERT INTO crm_inventory.sale_cancellations(company_id,id,sale_id,effective_on,reason,actor_id) VALUES($1,$2,$3,$4,$5,$6)',
          [company, cmd.id, s.id, d['effectiveOn'], d['reason'], user],
        );
        await status(
          c,
          scope,
          itemId,
          cmd.id,
          s.prior_status,
          'Sale canceled: ' + String(d['reason']),
        );
      } else {
        let acct = d['accountId'],
          cents = d['cents'],
          method = d['method'];
        if (cmd.kind === 'reverse-receipt') {
          const target = await c.query<{
            account_id: string;
            cents: string;
            method: string | null;
          }>(
            `SELECT account_id,cents,method FROM crm_inventory.sale_receipts
      WHERE company_id=$1 AND sale_id=$2 AND id=$3 AND kind='receipt'`,
            [company, s.id, d['targetId']],
          );
          if (!target.rows[0])
            throw new NotFoundException('Receipt not found.');
          if (
            (
              await c.query(
                'SELECT 1 FROM crm_inventory.sale_receipts WHERE company_id=$1 AND target_id=$2',
                [company, d['targetId']],
              )
            ).rowCount
          )
            throw new ConflictException('Receipt already reversed.');
          acct = target.rows[0].account_id;
          cents = target.rows[0].cents;
          method = target.rows[0].method;
        } else if (BigInt(String(cents)) > BigInt(s.cents) - net)
          throw new ConflictException('Receipt exceeds sale balance.');
        await assertCashOpen(
          c,
          company,
          String(acct),
          String(d['effectiveOn']),
        );
        if (
          !(
            await c.query(
              'SELECT 1 FROM crm_finance.accounts WHERE company_id=$1 AND id=$2 AND opening_on <= $3',
              [company, acct, d['effectiveOn']],
            )
          ).rowCount
        )
          throw new BadRequestException('Account unavailable on this date.');
        await c.query(
          `INSERT INTO crm_inventory.sale_receipts(company_id,id,sale_id,kind,cents,account_id,target_id,effective_on,method,note,actor_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [
            company,
            cmd.id,
            s.id,
            cmd.kind === 'receipt' ? 'receipt' : 'reversal',
            cents,
            acct,
            d['targetId'],
            d['effectiveOn'],
            method,
            d['reason'],
            user,
          ],
        );
      }
    }
    const result = { id: cmd.id };
    await c.query(
      'INSERT INTO crm_inventory.asset_commands(company_id,id,command,result,actor_id) VALUES($1,$2,$3,$4,$5)',
      [company, cmd.id, command, JSON.stringify(result), user],
    );
    return result;
  }).catch((e: unknown) => {
    const code = (e as { code?: string }).code;
    if (code === '23505')
      throw new ConflictException(
        'This equipment record or expense reference already exists.',
      );
    if (code === '23503')
      throw new BadRequestException(
        'A linked record is unavailable in this company.',
      );
    throw e;
  });
}
