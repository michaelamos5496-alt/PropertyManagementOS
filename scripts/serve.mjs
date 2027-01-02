#!/usr/bin/env node
/**
 * Zero-dependency static server for local development.
 *   node scripts/serve.mjs            → http://localhost:4310
 *   PORT=8080 node scripts/serve.mjs
 *
 * ES modules must be served over HTTP (not file://), hence this script.
 */

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { envScript, loadLocalEnv } from './build.mjs';
import inviteHandler from '../api/invite.js';
import accessHandler from '../api/access.js';
import portalHandler from '../api/portal.js';
import iconHandler from '../api/icon.js';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PORT = Number(process.env.PORT) || 4310;
const HOST = process.env.HOST || '127.0.0.1';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.md': 'text/plain; charset=utf-8',
};

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    let pathname = decodeURIComponent(url.pathname);
    // The developer's FIE Console: /admin is the app's page too.
    if (pathname === '/admin/') { res.writeHead(308, { Location: `/admin${url.search}` }).end(); return; }
    if (pathname === '/admin') pathname = '/index.html';
    if (pathname === '/portal') pathname = '/portal.html'; // the tenant portal (cleanUrls on Vercel)
    if (pathname.endsWith('/')) pathname += 'index.html';

    // /env.js: built from .env.local (if present), as Vercel builds it from
    // its environment variables. Without .env.local: demonstration data.
    if (pathname === '/env.js') {
      let body;
      try {
        const shell = Object.fromEntries(['FIE_ENVIRONMENT', 'FIE_DATA_SOURCE', 'SUPABASE_URL', 'SUPABASE_ANON_KEY'].filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
        body = envScript({ FIE_ENVIRONMENT: 'local', ...(await loadLocalEnv()), ...shell });
      } catch (e) {
        body = `console.error(${JSON.stringify('FIE local config: ' + e.message)});`;
      }
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' }).end(body);
      return;
    }

    // The server-side invite function (as Vercel runs api/invite.js). It
    // reads SUPABASE_SERVICE_ROLE_KEY from .env.local, never sent to a page.
    if (pathname === '/api/invite' || pathname === '/api/access' || pathname === '/api/portal' || pathname === '/api/icon') {
      Object.assign(process.env, { ...(await loadLocalEnv()), ...process.env });
      await ({ '/api/invite': inviteHandler, '/api/access': accessHandler, '/api/portal': portalHandler, '/api/icon': iconHandler })[pathname](req, res);
      return;
    }

    // Never serve dotfiles (.env.local holds keys), server code or tooling.
    if (/(^|\/)\./.test(pathname) || /^\/(api|scripts|database|tests|node_modules|backups|dist)(\/|$)/.test(pathname)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
      return;
    }

    // Resolve inside ROOT only (no path traversal).
    const filePath = normalize(join(ROOT, pathname));
    if (filePath !== ROOT && !filePath.startsWith(ROOT + sep)) {
      res.writeHead(403).end('Forbidden');
      return;
    }

    const info = await stat(filePath).catch(() => null);
    if (!info || !info.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
      return;
    }

    const body = await readFile(filePath);
    res.writeHead(200, {
      'Content-Type': TYPES[extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(body);
  } catch (error) {
    res.writeHead(500).end('Server error');
    console.error(error);
  }
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`\n  Port ${PORT} is already in use. Try: PORT=4311 npm start\n`);
    process.exit(1);
  }
  throw error;
});

server.listen(PORT, HOST, () => {
  console.log(`\n  EstateOS running at http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}\n`);
});
