const { execFileSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { mkdtempSync, rmSync, rmdirSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

async function withSyntheticPostgresRestore(control, source, bin, verify) {
  if (
    !['postgres:', 'postgresql:'].includes(source.protocol) ||
    source.hostname !== '127.0.0.1' ||
    !source.port ||
    source.search ||
    source.hash ||
    !/^\/ecogrand_test_comms_[a-f0-9]{12}$/.test(source.pathname)
  ) {
    throw new Error(
      'Restore rehearsal requires the local Communications fixture database.',
    );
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
