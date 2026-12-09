#!/usr/bin/env node
/**
 * Local test server for the web admin export: serves mobile/dist/ on http://localhost:8090 the way
 * mobile/vercel.json does (files as-is; /admin/* page routes fall back to /admin/index.html).
 *
 *   npm run export:web-admin   → builds dist/admin/
 *   npm run serve:web-admin    → http://localhost:8090/admin   (WEB_ADMIN_PORT=… to change the port)
 *
 * It lives in scripts/, not in dist/, because export:web-admin empties dist/ on every run.
 * The admin calls the API set by EXPO_PUBLIC_API_URL at export time (mobile/.env).
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..', 'dist');
const port = Number(process.env.WEB_ADMIN_PORT) || 8090;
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
    res.writeHead(200, { 'Content-Type': types[path.extname(file).toLowerCase()] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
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
