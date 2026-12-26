import { jobLabelSql } from '../entries/postgres-job-label';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { Pool } from 'pg';
import {
  withOwnerCompanyTransaction,
  type CompanyScope,
} from '../postgres/company-transaction';

export interface StockCommand {
  id: string;
  kind:
    | 'setup'
    | 'opening'
    | 'receipt'
    | 'use'
    | 'return'
    | 'adjustment'
    | 'reversal';
  unit: string | null;
  minimum: number | null;
  delta: number | null;
  effectiveOn: string | null;
  reason: string | null;
  jobId: string | null;
  repairId: string | null;
  expenseId: string | null;
  targetId: string | null;
}
export function stockRegister(pool: Pool, scope: CompanyScope) {
  return withOwnerCompanyTransaction(pool, scope, 'read', async (c) => {
    const items = (
      await c.query(
        `SELECT i.id,i.tag,i.name,i.status,u.unit,u.minimum::text,
      coalesce(sum(m.delta),0)::text AS balance FROM crm_inventory.items i
      LEFT JOIN crm_inventory.stock_units u ON (u.company_id,u.item_id)=(i.company_id,i.id)
      LEFT JOIN crm_inventory.stock_movements m ON (m.company_id,m.item_id)=(i.company_id,i.id)
      WHERE i.company_id=$1 AND i.tracking='quantity' GROUP BY i.company_id,i.id,u.unit,u.minimum ORDER BY i.name,i.id`,
        [scope.companyId],
      )
    ).rows;
    const movements = (
      await c.query(
        `SELECT id,item_id AS "itemId",kind,delta::text,effective_on::text AS "effectiveOn",
      reason,job_id AS "jobId",repair_id AS "repairId",expense_id AS "expenseId",target_id AS "targetId"
      FROM crm_inventory.stock_movements WHERE company_id=$1 ORDER BY effective_on,recorded_at,id`,
        [scope.companyId],
      )
    ).rows;
    const jobs = (
      await c.query(
        `SELECT o.id, ${jobLabelSql} AS label
        FROM crm_entries.jobs j
        JOIN crm_entries.opportunities o ON (o.company_id,o.id)=(j.company_id,j.opportunity_id)
        WHERE j.company_id=$1 ORDER BY label,o.id`,
        [scope.companyId],
      )
    ).rows;
    const repairs = (
      await c.query(
        `SELECT w.id,i.name,w.description FROM crm_inventory.asset_work w
      JOIN crm_inventory.items i ON (i.company_id,i.id)=(w.company_id,w.item_id)
      WHERE w.company_id=$1 AND w.kind='repair' AND NOT EXISTS
      (SELECT FROM crm_inventory.work_reversals r WHERE (r.company_id,r.work_id)=(w.company_id,w.id)) ORDER BY w.worked_on DESC`,
        [scope.companyId],
      )
    ).rows;
    const expenses = (
      await c.query(
        `SELECT b.id,b.description FROM crm_finance.bills b WHERE b.company_id=$1 AND b.asset_id IS NULL
      AND NOT EXISTS(SELECT FROM crm_inventory.asset_cost_links a WHERE (a.company_id,a.expense_id)=(b.company_id,b.id))
      AND NOT EXISTS(SELECT FROM crm_inventory.stock_movements m WHERE (m.company_id,m.expense_id)=(b.company_id,b.id) AND NOT EXISTS(SELECT FROM crm_inventory.stock_movements r WHERE r.company_id=m.company_id AND r.kind='reversal' AND r.target_id=m.id))
      ORDER BY b.description`,
        [scope.companyId],
      )
    ).rows;
    return { items, movements, jobs, repairs, expenses };
  });
}
export function stockCommand(
  pool: Pool,
  scope: CompanyScope,
  itemId: string,
  cmd: StockCommand,
) {
  return withOwnerCompanyTransaction(pool, scope, 'write', async (c) => {
    const company = scope.companyId;
    const payload = JSON.stringify({ itemId, ...cmd });
    const prior = (
      await c.query<{
        same: boolean;
        result: { id: string; itemId: string; kind: string };
      }>(
        'SELECT command=$3::jsonb AS same,result FROM crm_inventory.stock_commands WHERE company_id=$1 AND id=$2',
        [company, cmd.id, payload],
      )
    ).rows[0];
    if (prior) {
      if (!prior.same)
        throw new ConflictException('Retry key has different details.');
      return prior.result;
    }
    const actor = (
      await c.query<{ id: string }>(
        `SELECT user_id AS id FROM crm_access.identities WHERE issuer=current_setting('crm.identity_issuer',true) AND subject=current_setting('crm.identity_subject',true)`,
      )
    ).rows[0].id;
    const item = (
      await c.query<{ tracking: string; status: string }>(
        'SELECT tracking,status FROM crm_inventory.items WHERE company_id=$1 AND id=$2',
        [company, itemId],
      )
    ).rows[0];
    if (!item) throw new NotFoundException('Item not found.');
    if (item.tracking !== 'quantity')
      throw new ConflictException('Choose a quantity item.');
    const unit = (
      await c.query<{ unit: string }>(
        'SELECT * FROM crm_inventory.stock_units WHERE company_id=$1 AND item_id=$2',
        [company, itemId],
      )
    ).rows[0];
    if (cmd.kind === 'setup') {
      if (unit) throw new ConflictException('Stock is already configured.');
      await c.query(
        'INSERT INTO crm_inventory.stock_units(company_id,item_id,unit,minimum,actor_id) VALUES($1,$2,$3,$4,$5)',
        [company, itemId, cmd.unit, cmd.minimum, actor],
      );
    } else {
      if (!unit) throw new ConflictException('Configure the stock unit first.');
      const rows = (
        await c.query<{
          id: string;
          kind: string;
          delta: string;
          effective_on: string;
          target_id: string | null;
          job_id: string | null;
          repair_id: string | null;
        }>(
          `SELECT id,kind,delta::text,effective_on::text,target_id,job_id,repair_id FROM crm_inventory.stock_movements WHERE company_id=$1 AND item_id=$2 ORDER BY effective_on,recorded_at,id`,
          [company, itemId],
        )
      ).rows;
      const balance = rows.reduce((n, r) => n + Number(r.delta), 0);
      let delta = cmd.delta ?? 0,
        job = cmd.jobId,
        repair = cmd.repairId;
      if (rows.length && cmd.effectiveOn! < rows[rows.length - 1].effective_on)
        throw new ConflictException(
          'Use a date on or after the latest movement.',
        );
      if (cmd.kind === 'opening' && rows.length)
        throw new ConflictException('Opening must be the first movement.');
      if (cmd.kind !== 'opening' && !rows.length)
        throw new ConflictException('Record opening stock first.');
      if (cmd.kind === 'use' && item.status !== 'active')
        throw new ConflictException('Item is not active.');
      if (cmd.kind === 'return' || cmd.kind === 'reversal') {
        const target = rows.find((r) => r.id === cmd.targetId);
        if (
          !target ||
          target.kind === 'reversal' ||
          rows.some((r) => r.kind === 'reversal' && r.target_id === target.id)
        )
          throw new ConflictException('Movement is unavailable.');
        if (cmd.kind === 'return') {
          if (target.kind !== 'use')
            throw new ConflictException('Return must reference a use.');
          const returned = rows
            .filter(
              (r) =>
                r.kind === 'return' &&
                r.target_id === target.id &&
                !rows.some(
                  (v) => v.kind === 'reversal' && v.target_id === r.id,
                ),
            )
            .reduce((n, r) => n + Number(r.delta), 0);
          if (delta > -Number(target.delta) - returned)
            throw new ConflictException('Return exceeds remaining use.');
          job = target.job_id;
          repair = target.repair_id;
        } else {
          if (
            rows.some(
              (r) =>
                r.kind === 'return' &&
                r.target_id === target.id &&
                !rows.some(
                  (v) => v.kind === 'reversal' && v.target_id === r.id,
                ),
            )
          )
            throw new ConflictException('Reverse linked returns first.');
          delta = -Number(target.delta);
        }
      }
      if (balance + delta < 0)
        throw new ConflictException('Insufficient stock.');
      if (cmd.jobId && cmd.repairId)
        throw new BadRequestException('Choose a job or repair.');
      if (
        cmd.jobId &&
        !(
          await c.query(
            'SELECT 1 FROM crm_entries.jobs WHERE company_id=$1 AND opportunity_id=$2',
            [company, cmd.jobId],
          )
        ).rowCount
      )
        throw new NotFoundException('Job not found.');
      if (
        cmd.repairId &&
        !(
          await c.query(
            `SELECT 1 FROM crm_inventory.asset_work w WHERE company_id=$1 AND id=$2 AND kind='repair' AND NOT EXISTS(SELECT FROM crm_inventory.work_reversals r WHERE (r.company_id,r.work_id)=(w.company_id,w.id))`,
            [company, cmd.repairId],
          )
        ).rowCount
      )
        throw new NotFoundException('Repair not found.');
      if (
        cmd.expenseId &&
        !(
          await c.query(
            `SELECT 1 FROM crm_finance.bills b WHERE company_id=$1 AND id=$2 AND asset_id IS NULL AND NOT EXISTS(SELECT FROM crm_inventory.asset_cost_links a WHERE (a.company_id,a.expense_id)=(b.company_id,b.id)) AND NOT EXISTS(SELECT FROM crm_inventory.stock_movements m WHERE (m.company_id,m.expense_id)=(b.company_id,b.id) AND NOT EXISTS(SELECT FROM crm_inventory.stock_movements r WHERE r.company_id=m.company_id AND r.kind='reversal' AND r.target_id=m.id))`,
            [company, cmd.expenseId],
          )
        ).rowCount
      )
        throw new ConflictException(
          'Expense is unavailable or already linked.',
        );
      await c.query(
        `INSERT INTO crm_inventory.stock_movements(company_id,id,item_id,kind,delta,effective_on,reason,job_id,repair_id,expense_id,target_id,actor_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [
          company,
          cmd.id,
          itemId,
          cmd.kind,
          delta,
          cmd.effectiveOn,
          cmd.reason,
          job,
          repair,
          cmd.expenseId,
          cmd.targetId,
          actor,
        ],
      );
    }
    const result = { id: cmd.id, itemId, kind: cmd.kind };
    await c.query(
      'INSERT INTO crm_inventory.stock_commands(company_id,id,command,result,actor_id) VALUES($1,$2,$3,$4,$5)',
      [company, cmd.id, payload, JSON.stringify(result), actor],
    );
    return result;
  });
}
