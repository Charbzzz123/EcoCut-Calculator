const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const output = path.join(root, 'dist', 'staging-candidate');
const hash = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function inventory(directory, prefix = '') {
  return fs
    .readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => {
      const relative = prefix ? prefix + '/' + entry.name : entry.name;
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) return inventory(file, relative);
      if (!entry.isFile()) throw new Error('Unexpected artifact entry: ' + relative);
      return [{ path: relative, sha256: hash(file) }];
    })
    .sort((a, b) => a.path.localeCompare(b.path, 'en'));
}
function verify(directory) {
  const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'manifest.json'), 'utf8'));
  const files = inventory(directory).filter((file) => file.path !== 'manifest.json');
  if (JSON.stringify(files) !== JSON.stringify(manifest.files))
    throw new Error('Artifact checksum mismatch');
  return manifest;
}
function packageCandidate() {
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  if (
    execFileSync('git', ['status', '--porcelain', '--untracked-files=normal'], {
      cwd: root,
      encoding: 'utf8',
    }).trim()
  )
    throw new Error('Build candidates require a clean tracked checkout.');
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const run = (args, cwd) =>
    execFileSync(npm, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
  run(['run', 'build', '--', '--configuration', 'production'], root);
  run(['run', 'build'], path.join(root, 'server'));
  if (
    execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim() !== commit ||
    execFileSync('git', ['status', '--porcelain', '--untracked-files=normal'], {
      cwd: root,
      encoding: 'utf8',
    }).trim()
  )
    throw new Error('Checkout changed during build.');
  // A unique directory preserves previous candidates and avoids deleting owner files.
  fs.mkdirSync(path.dirname(output), { recursive: true });
  const candidate = fs.mkdtempSync(output + '-');
  fs.copyFileSync(
    path.join(root, 'scripts', 'staging-front-door.cjs'),
    path.join(candidate, 'front-door.cjs'),
  );
  fs.cpSync(path.join(root, 'dist', 'ecocut-calculator', 'browser'), path.join(candidate, 'web'), {
    recursive: true,
  });
  fs.cpSync(path.join(root, 'server', 'dist'), path.join(candidate, 'api', 'dist'), {
    recursive: true,
  });
  for (const file of ['package.json', 'package-lock.json'])
    fs.copyFileSync(path.join(root, 'server', file), path.join(candidate, 'api', file));
  const manifest = { commit, files: inventory(candidate) };
  fs.writeFileSync(path.join(candidate, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  verify(candidate);
  process.stdout.write('Candidate verified at ' + candidate + '\n');
}
if (require.main === module) {
  if (process.argv[2] === '--verify') verify(path.resolve(process.argv[3] || output));
  else packageCandidate();
}
module.exports = { inventory, verify };
