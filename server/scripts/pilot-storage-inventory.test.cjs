const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { inventory, target } = require('./pilot-storage-inventory.cjs');
test('pilot route inventory covers the current controllers', () => {
  assert.equal(
    readFileSync(target, 'utf8').replaceAll('\r\n', '\n'),
    inventory(),
  );
});
