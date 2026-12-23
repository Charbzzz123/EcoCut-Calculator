const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};
const hop = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);
function cleanHeaders(headers) {
  const excluded = new Set([
    ...hop,
    ...String(headers.connection || '')
      .toLowerCase()
      .split(',')
      .map((s) => s.trim()),
  ]);
  return Object.fromEntries(
    Object.entries(headers).filter(([key]) => !excluded.has(key.toLowerCase())),
  );
}

function createFrontDoor({ webRoot, apiPort }) {
  const root = path.resolve(webRoot);
  if (!Number.isInteger(apiPort) || apiPort < 1 || apiPort > 65535)
    throw new Error('Invalid API port');
  return http.createServer((req, res) => {
    const fail = (status) => {
      if (!res.headersSent) res.writeHead(status, { 'Cache-Control': 'no-store' });
      res.end();
    };
    const raw = req.url || '/';
    const rawPath = raw.split('?')[0];
    let pathname;
    try {
      pathname = decodeURIComponent(rawPath);
    } catch {
      return fail(400);
    }
    if (
      !pathname.startsWith('/') ||
      pathname.startsWith('//') ||
      /[\\\0]/.test(pathname) ||
      pathname.split('/').some((part) => part === '..' || part === '.')
    )
      return fail(400);
    if (rawPath === '/api' || rawPath.startsWith('/api/')) {
      const target = raw.slice(4) || '/';
      const headers = cleanHeaders(req.headers);
      delete headers.host;
      delete headers['x-forwarded-for'];
      delete headers['x-forwarded-host'];
      delete headers['x-forwarded-proto'];
      const upstream = http.request(
        {
          hostname: '127.0.0.1',
          port: apiPort,
          path: target.startsWith('?') ? '/' + target : target,
          method: req.method,
          headers,
        },
        (response) => {
          const outgoing = cleanHeaders(response.headers);
          outgoing['cache-control'] = 'no-store';
          res.writeHead(response.statusCode || 502, outgoing);
          response.pipe(res);
        },
      );
      upstream.on('error', () => fail(502));
      res.on('close', () => upstream.destroy());
      req.pipe(upstream);
      return;
    }
    if (!['GET', 'HEAD'].includes(req.method)) return fail(405);
    const isRoute = pathname === '/' || pathname === '/hub' || pathname.startsWith('/hub/');
    const file = path.resolve(root, '.' + (isRoute ? '/index.html' : pathname));
    if (!file.startsWith(root + path.sep)) return fail(400);
    fs.stat(file, (error, stat) => {
      if (error || !stat.isFile()) return fail(404);
      res.writeHead(200, {
        'Content-Type': types[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Content-Length': stat.size,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      if (req.method === 'HEAD') return res.end();
      const stream = fs.createReadStream(file);
      stream.on('error', () => res.destroy());
      stream.pipe(res);
    });
  });
}
if (require.main === module) {
  if (!process.env.WEB_ROOT) throw new Error('WEB_ROOT is required');
  const port = Number(process.env.PORT || 8080);
  createFrontDoor({
    webRoot: process.env.WEB_ROOT,
    apiPort: Number(process.env.API_PORT || 3000),
  }).listen(port, '0.0.0.0');
}
module.exports = { createFrontDoor };
