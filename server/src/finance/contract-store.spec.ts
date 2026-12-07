import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SyntheticContractStore } from './contract-store';

describe('SyntheticContractStore', () => {
  const contract = {
    id: 'contract-1',
    jobId: 'job-1',
    acceptedOn: '2026-02-01',
    originalAgreedCents: 100_000,
  };
  const deposit = {
    id: 'deposit',
    kind: 'payment',
    cents: 25_000,
    effectiveOn: '2026-02-02',
  } as const;
  let directory: string;
  let databasePath: string;
  let database: Database.Database;
  let store: SyntheticContractStore;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'ecocut-finance-'));
    databasePath = join(directory, 'finance.db');
    database = new Database(databasePath);
    store = new SyntheticContractStore(database);
    database.exec(`
      INSERT INTO finance_fixture_jobs VALUES
        ('ecocut', 'job-1', 1), ('ecocut', 'job-2', 0),
        ('ecoair', 'job-1', 1), ('ecoair', 'air-only', 1)
    `);
  });

  afterEach(() => {
    database.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it('requires an accepted job in the same company and enforces one contract per job', () => {
    expect(() =>
      store.create('ecocut', { ...contract, jobId: 'air-only' }),
    ).toThrow('accepted job');
    expect(() =>
      store.create('ecocut', { ...contract, jobId: 'job-2' }),
    ).toThrow('accepted job');
    expect(store.create('ecocut', contract)).toEqual(
      store.create('ecocut', contract),
    );
    expect(() =>
      store.create('ecocut', { ...contract, originalAgreedCents: 10 }),
    ).toThrow('different details');
    expect(() =>
      store.create('ecocut', { ...contract, id: 'duplicate' }),
    ).toThrow('already has a contract');
  });

  it('keeps reads, writes, and refund references company scoped for matching IDs', () => {
    store.create('ecocut', contract);
    store.post('ecocut', contract.id, deposit);
    expect(store.get('ecoair', contract.id)).toBeUndefined();
    expect(() => store.post('ecoair', contract.id, deposit)).toThrow(
      'Contract not found',
    );
    store.create('ecoair', contract);
    expect(() =>
      store.post('ecoair', contract.id, {
        id: 'refund',
        kind: 'refund',
        paymentId: deposit.id,
        cents: 10,
        effectiveOn: deposit.effectiveOn,
      }),
    ).toThrow('remaining amount');
    expect(store.get('ecoair', contract.id)?.history).toHaveLength(0);
    expect(store.get('ecocut', contract.id)?.balance.receivedCents).toBe(
      25_000,
    );
  });

  it('keeps dated history through reopen and rejects changed retries', () => {
    store.create('ecocut', contract);
    const first = store.post('ecocut', contract.id, deposit);
    database.close();
    database = new Database(databasePath);
    store = new SyntheticContractStore(database);
    expect(store.post('ecocut', contract.id, deposit)).toEqual(first);
    expect(() =>
      store.post('ecocut', contract.id, {
        ...deposit,
        effectiveOn: '2026-02-03',
      }),
    ).toThrow('different details');
    expect(() =>
      store.post('ecocut', contract.id, {
        ...deposit,
        effectiveOn: '2026-02-30',
      }),
    ).toThrow('valid date');
    expect(store.get('ecocut', contract.id)?.history).toHaveLength(1);
  });

  it('preserves refunds and payments when recording their corrections', () => {
    store.create('ecocut', contract);
    store.post('ecocut', contract.id, deposit);
    store.post('ecocut', contract.id, {
      id: 'refund',
      kind: 'refund',
      paymentId: deposit.id,
      cents: 5_000,
      effectiveOn: deposit.effectiveOn,
    });
    const reverse = {
      kind: 'reverse',
      effectiveOn: '2026-02-03',
      note: 'Entry error',
    } as const;
    expect(() =>
      store.post('ecocut', contract.id, {
        ...reverse,
        id: 'undo-payment',
        targetId: deposit.id,
      }),
    ).toThrow('linked refunds');
    store.post('ecocut', contract.id, {
      ...reverse,
      id: 'undo-refund',
      targetId: 'refund',
    });
    expect(() =>
      store.post('ecocut', contract.id, {
        ...reverse,
        id: 'again',
        targetId: 'refund',
      }),
    ).toThrow('reversed');
    const revised = store.post('ecocut', contract.id, {
      ...reverse,
      id: 'undo-payment',
      targetId: deposit.id,
    });
    expect(revised.balance.receivedCents).toBe(0);
    expect(revised.history.map(({ kind }) => kind)).toEqual([
      'payment',
      'refund',
      'reverse',
      'reverse',
    ]);
  });

  it('serializes competing writes and checks the balance again after a retry', () => {
    store.create('ecocut', contract);
    const other = new Database(databasePath, { timeout: 0 });
    try {
      const second = new SyntheticContractStore(other);
      const competing = { ...deposit, id: 'second', cents: 80_000 };
      database
        .transaction(() => {
          store.post('ecocut', contract.id, deposit);
          expect(() => second.post('ecocut', contract.id, competing)).toThrow(
            /locked/,
          );
        })
        .immediate();
      expect(() => second.post('ecocut', contract.id, competing)).toThrow(
        'outstanding balance',
      );
      expect(second.get('ecocut', contract.id)?.history).toHaveLength(1);
    } finally {
      other.close();
    }
  });
});
