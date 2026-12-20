const { execFileSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const {
  mkdtempSync,
  rmSync,
  rmdirSync,
  readFileSync,
  writeFileSync,
} = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

async function withSyntheticPostgresRestore(control, source, bin, verify) {
  if (
    !['postgres:', 'postgresql:'].includes(source.protocol) ||
    source.hostname !== '127.0.0.1' ||
    !source.port ||
    source.search ||
    source.hash ||
    !/^\/ecogrand_test_(?:comms|restore)_(?:[a-f0-9]{12}|[a-f0-9]{24})$/.test(
      source.pathname,
    )
  ) {
    throw new Error(
      'Restore rehearsal requires the local Communications fixture database.',
    );
  }

  const container = process.env.ECOGRAND_PG_RESTORE_CONTAINER;
  if (container && !/^[a-f0-9]{12,64}$/.test(container)) {
    throw new Error('Invalid disposable PostgreSQL container.');
  }

  const restoredName =
    'ecogrand_test_restore_' + randomBytes(12).toString('hex');
  const restored = new URL(source);
  restored.pathname = '/' + restoredName;
  const directory = mkdtempSync(join(tmpdir(), 'ecogrand-pg-restore-'));
  const archive = join(directory, 'fixture.dump');
  const connection = [
    '--host',
    source.hostname,
    '--port',
    source.port,
    '--username',
    decodeURIComponent(source.username),
    '--no-password',
  ];
  const run = (program, args) => {
    if (container) {
      // CI uses the server's own client binaries inside its disposable container.
      const localConnection = [
        '--host',
        '127.0.0.1',
        '--port',
        '5432',
        '--username',
        decodeURIComponent(source.username),
        '--no-password',
      ];
      const filtered = [...args];
      const fileIndex = filtered.indexOf('--file');
      if (fileIndex >= 0) filtered.splice(fileIndex, 2);
      const restoring = program === 'pg_restore';
      const archiveArg = restoring ? filtered.pop() : undefined;
      const output = execFileSync(
        'docker',
        [
          'exec',
          '-i',
          '-e',
          'PGPASSWORD',
          container,
          program,
          ...localConnection,
          ...filtered,
        ],
        {
          env: {
            ...process.env,
            PGPASSWORD: decodeURIComponent(source.password),
            PGCONNECT_TIMEOUT: '5',
          },
          input: restoring ? readFileSync(archiveArg) : undefined,
          maxBuffer: 64 * 1024 * 1024,
          timeout: 60000,
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'pipe'],
        },
      );
      if (!restoring) writeFileSync(archive, output);
      return;
    }
    const executable =
      process.platform === 'win32' ? program + '.exe' : program;
    execFileSync(join(bin, executable), [...connection, ...args], {
      env: {
        ...process.env,
        PGPASSWORD: decodeURIComponent(source.password),
        PGCONNECT_TIMEOUT: '5',
      },
      stdio: ['ignore', 'ignore', 'pipe'],
      timeout: 60000,
      windowsHide: true,
    });
  };

  let created = false;
  try {
    run('pg_dump', [
      '--format=custom',
      '--file',
      archive,
      '--dbname',
      source.pathname.slice(1),
    ]);
    await control.query(
      'CREATE DATABASE ' + restoredName + ' TEMPLATE template0',
    );
    created = true;
    run('pg_restore', [
      '--single-transaction',
      '--exit-on-error',
      '--dbname',
      restoredName,
      archive,
    ]);
    return await verify(restored);
  } finally {
    try {
      if (created) await control.query('DROP DATABASE ' + restoredName);
    } finally {
      rmSync(archive, { force: true });
      rmdirSync(directory);
    }
  }
}

module.exports = { withSyntheticPostgresRestore };
