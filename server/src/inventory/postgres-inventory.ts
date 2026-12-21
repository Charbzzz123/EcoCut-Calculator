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

export interface CategoryInput {
  name: string;
  archived: boolean;
}
export interface ItemInput {
  tag: string;
  name: string;
  categoryId: string;
  tracking: 'individual' | 'quantity';
  status: 'active' | 'out-of-service' | 'retired' | 'sold';
  manufacturedOn: string | null;
  acquiredOn: string | null;
  employeeId: string | null;
  serial: string | null;
  location: string | null;
  model: string | null;
  warrantyUntil: string | null;
  notes: string | null;
}
type Command =
  | {
      type: 'category';
      id: string;
      expectedRevision: number | null;
      data: CategoryInput;
      reason: string | null;
    }
  | {
      type: 'item';
      id: string;
      expectedRevision: number | null;
      data: ItemInput;
      reason: string | null;
    };
const categoryProjection = 'id,name,archived,revision';
const itemProjection = `id,tag,name,category_id AS "categoryId",tracking,status,
  manufactured_on::text AS "manufacturedOn",acquired_on::text AS "acquiredOn",employee_id AS "employeeId",
  serial,location,model,warranty_until::text AS "warrantyUntil",notes,revision`;
async function actor(c: PoolClient) {
  const r = await c.query<{ id: string }>(
    "SELECT user_id AS id FROM crm_access.identities WHERE issuer=current_setting('crm.identity_issuer',true) AND subject=current_setting('crm.identity_subject',true)",
  );
  if (!r.rows[0]) throw new NotFoundException();
  return r.rows[0].id;
}
export function listCategories(pool: Pool, scope: CompanyScope) {
  return withOwnerCompanyTransaction(
    pool,
    scope,
    'read',
    async (c) =>
      (
        await c.query<{
          id: string;
          name: string;
          archived: boolean;
          revision: number;
        }>(
          `SELECT ${categoryProjection} FROM crm_inventory.categories WHERE company_id=$1 ORDER BY name,id`,
          [scope.companyId],
        )
      ).rows,
  );
}
export function listItems(
  pool: Pool,
  scope: CompanyScope,
  after: string | null,
  search: string,
  status: string | null,
  unassigned: boolean,
) {
  return withOwnerCompanyTransaction(pool, scope, 'read', async (c) => {
    const rows = (
      await c.query<{ id: string } & Record<string, unknown>>(
        `SELECT ${itemProjection} FROM crm_inventory.items WHERE company_id=$1 AND ($2::uuid IS NULL OR id>$2)
       AND ($3='' OR name ILIKE '%' || $3 || '%' OR tag ILIKE '%' || $3 || '%')
       AND ($4::text IS NULL OR status=$4) AND (NOT $5::boolean OR employee_id IS NULL)
       ORDER BY id LIMIT 101`,
        [scope.companyId, after, search, status, unassigned],
      )
    ).rows;
    return {
      records: rows.slice(0, 100),
      nextCursor: rows.length > 100 ? rows[99].id : null,
    };
  });
}
export function itemHistory(pool: Pool, scope: CompanyScope, id: string) {
  return withOwnerCompanyTransaction(pool, scope, 'read', async (c) => {
    if (
      !(
        await c.query(
          'SELECT 1 FROM crm_inventory.items WHERE company_id=$1 AND id=$2',
          [scope.companyId, id],
        )
      ).rowCount
    )
      throw new NotFoundException();
    return (
      await c.query<{
        revision: number;
        snapshot: unknown;
        reason: string | null;
        recordedAt: Date;
      }>(
        `SELECT revision,snapshot,reason,recorded_at AS "recordedAt" FROM crm_inventory.events
       WHERE company_id=$1 AND entity_kind='item' AND entity_id=$2 ORDER BY revision`,
        [scope.companyId, id],
      )
    ).rows;
  });
}
export function changeInventory(
  pool: Pool,
  scope: CompanyScope,
  requestId: string,
  command: Command,
) {
  return withOwnerCompanyTransaction(pool, scope, 'write', (c) =>
    changeInventoryInTransaction(c, scope, requestId, command),
  );
}
export async function changeInventoryInTransaction(
  c: PoolClient,
  scope: CompanyScope,
  requestId: string,
  command: Command,
) {
  const serialized = JSON.stringify(command);
  const prior = (
    await c.query<{ same: boolean; snapshot: Record<string, unknown> }>(
      'SELECT command=$3::jsonb AS same,snapshot FROM crm_inventory.events WHERE company_id=$1 AND request_id=$2',
      [scope.companyId, requestId, serialized],
    )
  ).rows[0];
  if (prior) {
    if (!prior.same)
      throw new ConflictException(
        'This request already has different details.',
      );
    return prior.snapshot;
  }
  const table = command.type === 'category' ? 'categories' : 'items';
  const projection =
    command.type === 'category' ? categoryProjection : itemProjection;
  const current = (
    await c.query<Record<string, unknown>>(
      `SELECT ${projection} FROM crm_inventory.${table} WHERE company_id=$1 AND id=$2`,
      [scope.companyId, command.id],
    )
  ).rows[0];
  if (command.expectedRevision === null ? !!current : !current)
    throw command.expectedRevision === null
      ? new ConflictException('This record already exists.')
      : new NotFoundException();
  if (current && current['revision'] !== command.expectedRevision)
    throw new ConflictException('This record changed. Reload before editing.');
  const user = await actor(c);
  if (command.type === 'category') {
    const duplicate = await c.query(
      'SELECT 1 FROM crm_inventory.categories WHERE company_id=$1 AND lower(btrim(name))=lower(btrim($2)) AND id<>$3',
      [scope.companyId, command.data.name, command.id],
    );
    if (duplicate.rowCount)
      throw new ConflictException('This category name is already used.');
    if (current)
      await c.query(
        'UPDATE crm_inventory.categories SET name=$3,archived=$4,revision=revision+1,actor_id=$5 WHERE company_id=$1 AND id=$2',
        [
          scope.companyId,
          command.id,
          command.data.name,
          command.data.archived,
          user,
        ],
      );
    else
      await c.query(
        'INSERT INTO crm_inventory.categories(company_id,id,name,archived,actor_id) VALUES($1,$2,$3,$4,$5)',
        [
          scope.companyId,
          command.id,
          command.data.name,
          command.data.archived,
          user,
        ],
      );
  } else {
    const d = command.data;
    if (
      current &&
      d.status !== 'sold' &&
      current['status'] !== d.status &&
      (
        await c.query(
          `SELECT 1 FROM crm_inventory.asset_sales s WHERE s.company_id=$1 AND s.item_id=$2
          AND NOT EXISTS(SELECT FROM crm_inventory.sale_cancellations x WHERE (x.company_id,x.sale_id)=(s.company_id,s.id))`,
          [scope.companyId, command.id],
        )
      ).rowCount
    )
      throw new ConflictException(
        'Cancel the equipment sale before changing its status.',
      );

    const category = (
      await c.query<{ archived: boolean }>(
        'SELECT archived FROM crm_inventory.categories WHERE company_id=$1 AND id=$2',
        [scope.companyId, d.categoryId],
      )
    ).rows[0];
    if (
      !category ||
      (category.archived && current?.['categoryId'] !== d.categoryId)
    )
      throw new BadRequestException(
        'Choose an active category in this company.',
      );
    if (d.employeeId) {
      const employee = (
        await c.query<{ status: string }>(
          'SELECT status FROM crm_crew.roster WHERE company_id=$1 AND id=$2',
          [scope.companyId, d.employeeId],
        )
      ).rows[0];
      if (
        !employee ||
        (employee.status !== 'active' &&
          current?.['employeeId'] !== d.employeeId)
      )
        throw new BadRequestException(
          'Choose an active employee in this company.',
        );
    }
    if (current && current['status'] !== d.status && !command.reason)
      throw new BadRequestException('Enter a reason for the status change.');
    if (
      (
        await c.query(
          'SELECT 1 FROM crm_inventory.items WHERE company_id=$1 AND upper(btrim(tag))=upper(btrim($2)) AND id<>$3',
          [scope.companyId, d.tag, command.id],
        )
      ).rowCount
    )
      throw new ConflictException('This asset tag is already used.');
    const values = [
      scope.companyId,
      command.id,
      d.tag,
      d.name,
      d.categoryId,
      d.tracking,
      d.status,
      d.manufacturedOn,
      d.acquiredOn,
      d.employeeId,
      d.serial,
      d.location,
      d.model,
      d.warrantyUntil,
      d.notes,
      user,
    ];
    if (current)
      await c.query(
        `UPDATE crm_inventory.items SET tag=$3,name=$4,category_id=$5,tracking=$6,status=$7,
        manufactured_on=$8,acquired_on=$9,employee_id=$10,serial=$11,location=$12,model=$13,warranty_until=$14,
        notes=$15,actor_id=$16,revision=revision+1 WHERE company_id=$1 AND id=$2`,
        values,
      );
    else
      await c.query(
        `INSERT INTO crm_inventory.items(company_id,id,tag,name,category_id,tracking,status,manufactured_on,
        acquired_on,employee_id,serial,location,model,warranty_until,notes,actor_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
        values,
      );
  }
  const snapshot = (
    await c.query<Record<string, unknown>>(
      `SELECT ${projection} FROM crm_inventory.${table} WHERE company_id=$1 AND id=$2`,
      [scope.companyId, command.id],
    )
  ).rows[0];
  await c.query(
    `INSERT INTO crm_inventory.events(company_id,request_id,command,entity_id,entity_kind,revision,snapshot,reason,actor_id)
      VALUES($1,$2,$3::jsonb,$4,$5,$6,$7::jsonb,$8,$9)`,
    [
      scope.companyId,
      requestId,
      serialized,
      command.id,
      command.type,
      snapshot['revision'],
      JSON.stringify(snapshot),
      command.reason,
      user,
    ],
  );
  return snapshot;
}
