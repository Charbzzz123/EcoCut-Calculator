const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createFrontDoor } = require('./staging-front-door.cjs');

test('serves workspace links and proxies API requests without caching', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'front-door-test-'));
  fs.writeFileSync(path.join(root, 'index.html'), 'workspace');
  fs.writeFileSync(path.join(root, 'app.js'), 'script');
  const api = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public' });
    res.end(JSON.stringify({ path: req.url, authorization: req.headers.authorization }));
  });
  const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const close = (server) => new Promise((resolve) => server.close(resolve));
  await listen(api);
  const front = createFrontDoor({ webRoot: root, apiPort: api.address().port });
  try {
    await listen(front);
    const origin = 'http://127.0.0.1:' + front.address().port;
    const route = await fetch(origin + '/hub/workspace/company/finance');
    assert.equal(await route.text(), 'workspace');
    const asset = await fetch(origin + '/app.js');
    assert.match(asset.headers.get('content-type'), /javascript/);
    const response = await fetch(origin + '/api/jobs?limit=2', {
      headers: { Authorization: 'Bearer synthetic' },
    });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), {
      path: '/jobs?limit=2',
      authorization: 'Bearer synthetic',
    });
    assert.equal((await fetch(origin + '/missing.js')).status, 404);
    assert.equal((await fetch(origin + '/hub', { method: 'POST' })).status, 405);
    const traversal = await new Promise((resolve) => {
      http.get(origin, { path: '/%2e%2e/private' }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
    });
    assert.equal(traversal, 400);
  } finally {
    await close(front);
    await close(api);
    fs.rmSync(root, { recursive: true, force: true });
  }
});
