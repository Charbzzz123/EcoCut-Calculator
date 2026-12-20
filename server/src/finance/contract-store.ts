import type Database from 'better-sqlite3';
import { applySqliteMigrations } from '../storage/sqlite-migrations';
import {
  calculateContractBalance,
  type ContractChange,
} from './contract-balance';

interface NewContract {
  id: string;
  jobId: string;
  originalAgreedCents: number;
  acceptedOn: string;
}

type SyntheticChange = Exclude<ContractChange, { kind: 'writeoff' }>;
type DatedChange = SyntheticChange & { effectiveOn: string; note?: string };
interface ChangeRow {
  id: string;
  kind: SyntheticChange['kind'];
  cents: number | null;
  targetId: string | null;
  effectiveOn: string;
  recordedAt: string;
  note: string | null;
}

function checkDate(date: string): void {
  const parsed = new Date(date + 'T00:00:00.000Z');
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    date.startsWith('0000') ||
    !Number.isFinite(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== date
  ) {
    throw new Error('Enter a valid date.');
  }
}

function toChange(row: ChangeRow): ContractChange {
  switch (row.kind) {
    case 'payment':
    case 'amend':
      return { id: row.id, kind: row.kind, cents: row.cents! };
    case 'refund':
      return {
        id: row.id,
        kind: row.kind,
        cents: row.cents!,
        paymentId: row.targetId!,
      };
    case 'reverse':
      return { id: row.id, kind: row.kind, targetId: row.targetId! };
    case 'cancel':
      return { id: row.id, kind: row.kind };
  }
}

/** Storage for the isolated Finance prototype. The caller supplies company scope. */
export class SyntheticContractStore {
  constructor(private readonly database: Database.Database) {
    database.pragma('foreign_keys = ON');
    applySqliteMigrations(database, 'synthetic-finance', [
      {
        version: 1,
        up: (connection) =>
          connection.exec(`
            CREATE TABLE finance_fixture_jobs (
              company_id TEXT NOT NULL,
              id TEXT NOT NULL,
              accepted INTEGER NOT NULL CHECK (accepted IN (0, 1)),
              PRIMARY KEY (company_id, id)
            ) STRICT;

            CREATE TABLE finance_contracts (
              company_id TEXT NOT NULL,
              id TEXT NOT NULL,
              job_id TEXT NOT NULL,
              original_agreed_cents INTEGER NOT NULL CHECK (original_agreed_cents >= 0),
              accepted_on TEXT NOT NULL,
              PRIMARY KEY (company_id, id),
              UNIQUE (company_id, job_id),
              FOREIGN KEY (company_id, job_id) REFERENCES finance_fixture_jobs(company_id, id)
            ) STRICT;

            CREATE TABLE finance_contract_changes (
              posting_order INTEGER PRIMARY KEY,
              company_id TEXT NOT NULL,
              contract_id TEXT NOT NULL,
              id TEXT NOT NULL,
              kind TEXT NOT NULL,
              cents INTEGER,
              target_id TEXT,
              effective_on TEXT NOT NULL,
              recorded_at TEXT NOT NULL,
              note TEXT,
              CHECK (
                (kind = 'payment' AND cents IS NOT NULL AND cents > 0 AND target_id IS NULL) OR
                (kind = 'amend' AND cents IS NOT NULL AND cents >= 0 AND target_id IS NULL) OR
                (kind = 'refund' AND cents IS NOT NULL AND cents > 0 AND target_id IS NOT NULL) OR
                (kind = 'reverse' AND cents IS NULL AND target_id IS NOT NULL) OR
                (kind = 'cancel' AND cents IS NULL AND target_id IS NULL)
              ),
              UNIQUE (company_id, contract_id, id),
              FOREIGN KEY (company_id, contract_id) REFERENCES finance_contracts(company_id, id),
              FOREIGN KEY (company_id, contract_id, target_id)
                REFERENCES finance_contract_changes(company_id, contract_id, id)
            ) STRICT;
            CREATE INDEX finance_changes_posting_order
              ON finance_contract_changes(company_id, contract_id, posting_order);
          `),
      },
    ]);
  }

  create(companyId: string, contract: NewContract) {
    checkDate(contract.acceptedOn);
    calculateContractBalance(contract.originalAgreedCents, []);
    if (!contract.id.trim()) throw new Error('A contract ID is required.');
    return this.database
      .transaction(() => {
        const existing = this.findContract(companyId, contract.id);
        if (existing) {
          if (
            existing.jobId !== contract.jobId ||
            existing.acceptedOn !== contract.acceptedOn ||
            existing.originalAgreedCents !== contract.originalAgreedCents
          )
            throw new Error('This contract ID already has different details.');
          return this.requireContract(companyId, contract.id);
        }
        const job = this.database
          .prepare(
            'SELECT accepted FROM finance_fixture_jobs WHERE company_id = ? AND id = ?',
          )
          .get(companyId, contract.jobId) as { accepted: number } | undefined;
        if (job?.accepted !== 1)
          throw new Error('Choose an accepted job in this company.');
        const linked = this.database
          .prepare(
            'SELECT 1 FROM finance_contracts WHERE company_id = ? AND job_id = ?',
          )
          .get(companyId, contract.jobId);
        if (linked) throw new Error('This job already has a contract.');
        this.database
          .prepare(
            `
        INSERT INTO finance_contracts (company_id, id, job_id, original_agreed_cents, accepted_on)
        VALUES (?, ?, ?, ?, ?)
      `,
          )
          .run(
            companyId,
            contract.id,
            contract.jobId,
            contract.originalAgreedCents,
            contract.acceptedOn,
          );
        return this.requireContract(companyId, contract.id);
      })
      .immediate();
  }

  get(companyId: string, contractId: string) {
    return this.database.transaction(() => {
      const contract = this.findContract(companyId, contractId);
      return contract ? this.withHistory(companyId, contract) : undefined;
    })();
  }

  post(companyId: string, contractId: string, change: DatedChange) {
    checkDate(change.effectiveOn);
    const note = change.note?.trim() || null;
    if (
      (change.kind === 'reverse' ||
        change.kind === 'amend' ||
        change.kind === 'cancel') &&
      !note
    ) {
      throw new Error('Enter a reason for this change.');
    }
    return this.database
      .transaction(() => {
        const current = this.requireContract(companyId, contractId);
        const cents = 'cents' in change ? change.cents : null;
        const targetId =
          change.kind === 'refund'
            ? change.paymentId
            : change.kind === 'reverse'
              ? change.targetId
              : null;
        const prior = current.history.find((row) => row.id === change.id);
        if (prior) {
          if (
            prior.kind !== change.kind ||
            prior.cents !== cents ||
            prior.targetId !== targetId ||
            prior.effectiveOn !== change.effectiveOn ||
            prior.note !== note
          ) {
            throw new Error('This change ID already has different details.');
          }
          return current;
        }
        calculateContractBalance(current.originalAgreedCents, [
          ...current.history.map(toChange),
          change,
        ]);
        this.database
          .prepare(
            `
        INSERT INTO finance_contract_changes
          (company_id, contract_id, id, kind, cents, target_id, effective_on, recorded_at, note)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
          )
          .run(
            companyId,
            contractId,
            change.id,
            change.kind,
            cents,
            targetId,
            change.effectiveOn,
            new Date().toISOString(),
            note,
          );
        return this.requireContract(companyId, contractId);
      })
      .immediate();
  }

  private findContract(
    companyId: string,
    contractId: string,
  ): NewContract | undefined {
    return this.database
      .prepare(
        `
      SELECT id, job_id AS jobId, original_agreed_cents AS originalAgreedCents, accepted_on AS acceptedOn
      FROM finance_contracts WHERE company_id = ? AND id = ?
    `,
      )
      .get(companyId, contractId) as NewContract | undefined;
  }

  private requireContract(companyId: string, contractId: string) {
    const contract = this.findContract(companyId, contractId);
    if (!contract) throw new Error('Contract not found.');
    return this.withHistory(companyId, contract);
  }

  private withHistory(companyId: string, contract: NewContract) {
    const history = this.database
      .prepare(
        `
      SELECT id, kind, cents, target_id AS targetId, effective_on AS effectiveOn,
        recorded_at AS recordedAt, note
      FROM finance_contract_changes WHERE company_id = ? AND contract_id = ?
      ORDER BY posting_order
    `,
      )
      .all(companyId, contract.id) as ChangeRow[];
    return {
      ...contract,
      history,
      balance: calculateContractBalance(
        contract.originalAgreedCents,
        history.map(toChange),
      ),
    };
  }
}
