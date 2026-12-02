import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { resolveSqlitePath } from './sqlite-paths';

describe('resolveSqlitePath', () => {
  const originalEntriesPath = process.env.ENTRIES_DB_PATH;
  let workspace: string;
  let serverDataDirectory: string;
  let legacyWorkingDirectory: string;

  beforeEach(() => {
    workspace = mkdtempSync(join(tmpdir(), 'ecocut-sqlite-paths-'));
    serverDataDirectory = join(workspace, 'server', 'data');
    legacyWorkingDirectory = join(workspace, 'server');
    delete process.env.ENTRIES_DB_PATH;
  });

  afterEach(() => {
    if (originalEntriesPath === undefined) {
      delete process.env.ENTRIES_DB_PATH;
    } else {
      process.env.ENTRIES_DB_PATH = originalEntriesPath;
    }
    rmSync(workspace, { recursive: true, force: true });
  });

  it('uses one server-owned default from repository-root and server working directories', () => {
    const fromRepositoryRoot = resolveSqlitePath(
      'entries.db',
      'ENTRIES_DB_PATH',
      {
        workingDirectory: workspace,
        serverDataDirectory,
      },
    );
    const fromServerDirectory = resolveSqlitePath(
      'entries.db',
      'ENTRIES_DB_PATH',
      {
        workingDirectory: legacyWorkingDirectory,
        serverDataDirectory,
      },
    );

    expect(fromRepositoryRoot).toBe(join(serverDataDirectory, 'entries.db'));
    expect(fromServerDirectory).toBe(fromRepositoryRoot);
  });

  it('keeps configured relative paths relative to the server working directory', () => {
    process.env.ENTRIES_DB_PATH = './data/custom-entries.db';

    expect(
      resolveSqlitePath('entries.db', 'ENTRIES_DB_PATH', {
        workingDirectory: legacyWorkingDirectory,
        serverDataDirectory,
      }),
    ).toBe(resolve(legacyWorkingDirectory, 'data', 'custom-entries.db'));
  });

  it('continues using an existing legacy database until migration', () => {
    const legacyDatabase = join(
      legacyWorkingDirectory,
      'server',
      'data',
      'entries.db',
    );
    mkdirSync(join(legacyWorkingDirectory, 'server', 'data'), {
      recursive: true,
    });
    writeFileSync(legacyDatabase, 'legacy');

    expect(
      resolveSqlitePath('entries.db', 'ENTRIES_DB_PATH', {
        workingDirectory: legacyWorkingDirectory,
        serverDataDirectory,
      }),
    ).toBe(legacyDatabase);
  });

  it('prefers the canonical database after migration and keeps the legacy copy untouched', () => {
    const canonicalDatabase = join(serverDataDirectory, 'entries.db');
    const legacyDatabase = join(
      legacyWorkingDirectory,
      'server',
      'data',
      'entries.db',
    );
    mkdirSync(serverDataDirectory, { recursive: true });
    mkdirSync(join(legacyWorkingDirectory, 'server', 'data'), {
      recursive: true,
    });
    writeFileSync(canonicalDatabase, 'migrated');
    writeFileSync(legacyDatabase, 'legacy');

    expect(
      resolveSqlitePath('entries.db', 'ENTRIES_DB_PATH', {
        workingDirectory: legacyWorkingDirectory,
        serverDataDirectory,
      }),
    ).toBe(canonicalDatabase);
  });
});
