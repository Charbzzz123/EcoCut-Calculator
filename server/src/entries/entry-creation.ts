import { randomUUID } from 'node:crypto';
import { resolveClientName } from './client-history';
import type {
  CreateEntryDto,
  EntryFormDto,
  SalesStatus,
} from './dto/create-entry.dto';
import type { StoredEntry } from './entries.types';
import { buildJobDisplayLabel } from './job-display-label';

type NewEntry = StoredEntry & {
  salesStatus: SalesStatus;
  salesStatusChangedAt: string;
  acceptedAt: string | null;
};

export function buildNewEntry(
  payload: CreateEntryDto,
  id: string = randomUUID(),
): NewEntry {
  const createdAt = new Date().toISOString();
  const clientNameSnapshot = resolveClientName(payload.form);
  const salesStatus: SalesStatus =
    payload.variant === 'customer' ? 'accepted' : 'open';
  return {
    ...payload,
    id,
    createdAt,
    clientNameSnapshot,
    displayLabel: buildJobDisplayLabel(
      clientNameSnapshot,
      payload.form.jobType,
    ),
    salesStatus,
    salesStatusChangedAt: createdAt,
    acceptedAt: salesStatus === 'accepted' ? createdAt : null,
  };
}

export function legacyClientKey(
  form: Pick<
    EntryFormDto,
    'firstName' | 'lastName' | 'address' | 'phone' | 'email'
  >,
): string {
  const { email, phone, firstName, lastName, address } = form;
  if (email?.trim()) {
    return email.trim().toLowerCase();
  }
  const phoneDigits = phone?.replace(/\D/g, '');
  if (phoneDigits) {
    const addressKey = address?.trim().toLowerCase();
    const nameKey = `${firstName}::${lastName}`.toLowerCase();
    const discriminator =
      addressKey && addressKey.length > 0 ? addressKey : nameKey;
    return `${phoneDigits}::${discriminator}`;
  }
  return `${firstName}::${lastName}::${address}`.toLowerCase();
}
