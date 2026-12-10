import { ConflictException } from '@nestjs/common';
import type { Pool } from 'pg';
import {
  type CompanyScope,
  withOwnerCompanyTransaction,
} from '../postgres/company-transaction';
import { resolveClientName } from './client-history';
import type { parseOpportunityDetails } from './dto/parse-opportunity-creation';
import { buildJobDisplayLabel } from './job-display-label';
import { findPostgresEntry, toEntry } from './postgres-entries';

export function updatePostgresOpportunityDetails(
  pool: Pool,
  scope: CompanyScope,
  entryId: string,
  details: ReturnType<typeof parseOpportunityDetails>,
) {
  return withOwnerCompanyTransaction(pool, scope, 'write', async (client) => {
    const entry = await findPostgresEntry(client, scope.companyId, entryId);
    if (entry.execution?.status === 'running') {
      throw new ConflictException('Jobs with an active run cannot be edited.');
    }
    const snapshot = entry.legacy_entry;
    const updated = {
      ...snapshot,
      form: { ...snapshot.form, ...details.form },
      hedges: details.hedges,
      followUpNote:
        details.followUpNote === undefined
          ? snapshot.followUpNote
          : details.followUpNote || undefined,
      displayLabel: buildJobDisplayLabel(
        snapshot.clientNameSnapshot ?? resolveClientName(snapshot.form),
        details.form.jobType,
      ),
    };
    const result = await client.query(
      `UPDATE crm_entries.opportunities SET legacy_entry = $3
       WHERE company_id = $1 AND id = $2 AND legacy_entry = $4`,
      [scope.companyId, entryId, updated, snapshot],
    );
    if (result.rowCount !== 1) {
      throw new ConflictException(
        'The opportunity changed. Refresh and retry.',
      );
    }
    return toEntry({ ...entry, legacy_entry: updated });
  });
}
