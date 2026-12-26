#!/usr/bin/env node
/**
 * Local test server for the web admin export: serves mobile/dist/ on http://localhost:8090 the way
 * mobile/vercel.json does (files as-is; /admin/* page routes fall back to /admin/index.html).
 *
 *   npm run export:web-admin   → builds dist/admin/
 *   npm run serve:web-admin    → http://localhost:8090/admin   (WEB_ADMIN_PORT=… to change the port)
 *
 * It lives in scripts/, not in dist/, because export:web-admin empties dist/ on every run.
 * A production export with no separate API URL calls this same origin (/admin/api, /admin/uploads).
 * Those paths are proxied to the local API (WEB_ADMIN_API, default http://127.0.0.1:4001).
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..', 'dist');
const port = Number(process.env.WEB_ADMIN_PORT) || 8090;
// Same idea as mobile/vercel.json: /admin/api and /admin/uploads are the API, not the SPA.
// Locally that API is the dev server (override with WEB_ADMIN_API).
const apiTarget = process.env.WEB_ADMIN_API || 'http://127.0.0.1:4001';

function proxyToApi(req, res, upstreamPath) {
  let target;
  try {
    target = new URL(apiTarget);
  } catch {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('WEB_ADMIN_API is not a valid URL');
  }
  const lib = target.protocol === 'https:' ? require('https') : http;
  const headers = { ...req.headers, host: target.host };
  delete headers['accept-encoding'];
  const preq = lib.request(
    {
      hostname: target.hostname,
      port: target.port || (target.protocol === 'https:' ? 443 : 80),
      path: upstreamPath,
      method: req.method,
      headers,
    },
    (pres) => {
      res.writeHead(pres.statusCode || 502, pres.headers);
      pres.pipe(res);
    },
  );
  preq.on('error', (err) => {
    if (res.headersSent) return res.destroy(err);
    res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(`API proxy failed (${apiTarget}): ${err.message}`);
  });
  req.pipe(preq);
}
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.ttf': 'font/ttf', '.woff': 'font/woff', '.woff2': 'font/woff2', '.txt': 'text/plain', '.webp': 'image/webp',
  '.gif': 'image/gif',
};

if (!fs.existsSync(path.join(root, 'admin', 'index.html'))) {
  console.error('[serve:web-admin] dist/admin/index.html not found — run `npm run export:web-admin` first.');
  process.exit(1);
}

http
  .createServer((req, res) => {
    let p;
    try {
      p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    } catch {
      res.writeHead(400);
      return res.end('Bad request');
    }
    if (p === '/') {
      res.writeHead(302, { Location: '/admin' });
      return res.end();
    }
    const search = new URL(req.url, 'http://x').search || '';
    if (p === '/admin/api' || p.startsWith('/admin/api/')) {
      return proxyToApi(req, res, `${p.slice('/admin'.length)}${search}`);
    }
    if (p === '/admin/uploads' || p.startsWith('/admin/uploads/')) {
      return proxyToApi(req, res, `${p.slice('/admin'.length)}${search}`);
    }
    let file = path.join(root, p);
    if (file !== root && !file.startsWith(root + path.sep)) {
      res.writeHead(403);
      return res.end();
    }
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      const idx = path.join(file, 'index.html');
      file = fs.existsSync(idx)
        ? idx
        : p === '/admin' || p.startsWith('/admin/')
          ? path.join(root, 'admin', 'index.html')
          : null;
    }
    if (!file) {
      res.writeHead(404);
      return res.end('Not found');
    }
    res.writeHead(200, {
      'Content-Type': types[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Content-Security-Policy': "frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
    });
    const stream = fs.createReadStream(file);
    // A rebuild empties dist/ while this server is still running. A missing file must not crash the process.
    stream.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Admin is rebuilding. Refresh in a moment.');
      } else {
        res.destroy();
      }
    });
    stream.pipe(res);
  })
  .on('error', (err) => {
    console.error(
      err.code === 'EADDRINUSE'
        ? `[serve:web-admin] Port ${port} is already in use — is the admin already running?`
        : `[serve:web-admin] ${err.message}`,
    );
    process.exit(1);
  })
  .listen(port, () => console.log(`Web admin export on http://localhost:${port}/admin`));
