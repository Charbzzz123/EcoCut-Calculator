import { ConflictException } from '@nestjs/common';
import type { PoolClient } from 'pg';

export async function requireNoCrewWork(
  client: PoolClient,
  companyId: string,
  entryId: string,
): Promise<void> {
  const crew = await client.query(
    `SELECT 1 FROM crm_crew.history
     WHERE company_id = $1 AND job_id = $2 AND status IN ('scheduled', 'completed')
     LIMIT 1`,
    [companyId, entryId],
  );
  if (crew.rowCount) {
    throw new ConflictException(
      'This opportunity has scheduled or completed crew work.',
    );
  }
}
