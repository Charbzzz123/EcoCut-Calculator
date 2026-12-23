const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { inventory, verify } = require('./staging-candidate.cjs');

test('candidate verification detects changed and added files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecogrand-candidate-test-'));
  try {
    fs.writeFileSync(path.join(dir, 'index.html'), 'synthetic');
    fs.writeFileSync(
      path.join(dir, 'manifest.json'),
      JSON.stringify({ commit: 'test', files: inventory(dir) }),
    );
    assert.equal(verify(dir).commit, 'test');
    fs.writeFileSync(path.join(dir, 'index.html'), 'changed');
    assert.throws(() => verify(dir), /checksum mismatch/);
    fs.writeFileSync(path.join(dir, 'index.html'), 'synthetic');
    fs.writeFileSync(path.join(dir, 'extra.txt'), 'extra');
    assert.throws(() => verify(dir), /checksum mismatch/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
