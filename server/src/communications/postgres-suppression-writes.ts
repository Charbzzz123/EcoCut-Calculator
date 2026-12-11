import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Pool } from 'pg';
import {
  type CompanyScope,
  withOwnerCompanyTransaction,
} from '../postgres/company-transaction';
import type { SuppressionChannel } from './communications.types';

interface NewSuppression {
  channel: SuppressionChannel;
  value: string;
}

function textField(raw: unknown, maximum: number): string | undefined {
  if (raw === undefined) return undefined;
  if (
    typeof raw !== 'string' ||
    raw.length > maximum ||
    /[\p{Cc}\p{Surrogate}]/u.test(raw)
  ) {
    throw new BadRequestException('Invalid opt-out field.');
  }
  return raw.trim();
}

export function parseSuppressionWrite(body: unknown) {
  if (
    !body ||
    typeof body !== 'object' ||
    Array.isArray(body) ||
    Object.keys(body).some(
      (key) => !['channel', 'email', 'phone', 'reason'].includes(key),
    ) ||
    !('channel' in body) ||
    (body.channel !== 'email' &&
      body.channel !== 'sms' &&
      body.channel !== 'both')
  ) {
    throw new BadRequestException('Specify an opt-out channel and recipient.');
  }

  const email = textField('email' in body ? body.email : undefined, 254);
  const phone = textField('phone' in body ? body.phone : undefined, 64);
  const reason =
    textField('reason' in body ? body.reason : undefined, 256) || 'unsubscribe';
  const records: NewSuppression[] = [];

  if (body.channel !== 'sms') {
    const normalized = email?.toLowerCase();
    if (
      !normalized ||
      normalized.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)
    ) {
      throw new BadRequestException('Provide a valid email for email opt-out.');
    }
    records.push({ channel: 'email', value: normalized });
  } else if (email !== undefined) {
    throw new BadRequestException('Email is only valid for email opt-out.');
  }

  if (body.channel !== 'email') {
    const digits = phone?.replace(/\D/g, '');
    if (
      !phone ||
      !/^\+?[0-9 ().-]+$/.test(phone) ||
      !digits ||
      digits.length < 7 ||
      digits.length > 15
    ) {
      throw new BadRequestException(
        'Provide a valid phone number for SMS opt-out.',
      );
    }
    records.push({
      channel: 'sms',
      value:
        digits.length === 11 && digits.startsWith('1')
          ? digits.slice(1)
          : digits,
    });
  } else if (phone !== undefined) {
    throw new BadRequestException('Phone is only valid for SMS opt-out.');
  }

  return { records, reason };
}

// Older snapshots can contain formatted numbers. Match them to the same
// destination without rewriting the archived values.
export const importedSuppressionValue = `CASE imported.payload #>> '{record,channel}'
  WHEN 'email' THEN lower(btrim(imported.payload #>> '{record,value}'))
  WHEN 'sms' THEN regexp_replace(
    regexp_replace(imported.payload #>> '{record,value}', '[^0-9]', '', 'g'),
    '^1([0-9]{10})$', '\\1'
  )
END`;

export function recordPostgresSuppressions(
  pool: Pool,
  scope: CompanyScope,
  input: ReturnType<typeof parseSuppressionWrite>,
) {
  return withOwnerCompanyTransaction(pool, scope, 'write', async (db) => {
    const { rows } = await db.query(
      'SELECT 1 FROM crm_communications.sources WHERE company_id = $1',
      [scope.companyId],
    );
    if (!rows.length) {
      throw new ConflictException(
        'Import a Communications source before recording opt-outs.',
      );
    }
    for (const { channel, value } of input.records) {
      await db.query(
        `INSERT INTO crm_communications.runtime_suppressions (company_id, channel, value, reason)
         SELECT $1::uuid, $2::text, $3::text, $4::text
         WHERE NOT EXISTS (
           SELECT 1 FROM crm_communications.records AS imported
           WHERE imported.company_id = $1 AND imported.kind = 'suppression'
             AND imported.payload #>> '{record,channel}' = $2
             AND (${importedSuppressionValue}) = $3
         )
         ON CONFLICT (company_id, channel, value) DO NOTHING`,
        [scope.companyId, channel, value, input.reason],
      );
    }
  });
}
