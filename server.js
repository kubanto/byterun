import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStore } from './lib/store.js';

const PORT = Number(process.env.PORT || 8080);
const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

export function createServer(store) {
  const send = (res, code, body, type = 'application/json; charset=utf-8') => {
    res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  };

  const readBody = (req, limit = 2048) =>
    new Promise((resolve, reject) => {
      let size = 0;
      let tooBig = false;
      const chunks = [];
      req.on('data', (c) => {
        if (tooBig) return; // keep draining so the 413 reply can be delivered
        size += c.length;
        if (size > limit) {
          tooBig = true;
          chunks.length = 0;
        } else {
          chunks.push(c);
        }
      });
      req.on('end', () =>
        tooBig
          ? reject(Object.assign(new Error('payload too large'), { status: 413 }))
          : resolve(Buffer.concat(chunks).toString('utf8')),
      );
      req.on('error', reject);
    });

  async function api(req, res, pathname) {
    // Liveness never depends on the database, so a database restore does not restart the app.
    if (pathname === '/api/live') return send(res, 200, { ok: true });

    if (pathname === '/api/health') {
      try {
        await store.ping();
        return send(res, 200, { ok: true, store: store.kind });
      } catch (e) {
        return send(res, 503, { ok: false, store: store.kind, error: e.message });
      }
    }

    if (pathname === '/api/scores' && req.method === 'GET') {
      return send(res, 200, await store.top(10));
    }

    if (pathname === '/api/stats' && req.method === 'GET') {
      return send(res, 200, await store.stats());
    }

    if (pathname === '/api/scores' && req.method === 'POST') {
      let data;
      try {
        data = JSON.parse(await readBody(req));
      } catch (e) {
        return send(res, e.status || 400, { error: e.status ? e.message : 'invalid JSON' });
      }
      const name = String(data?.name ?? '').replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, 16);
      const score = Number(data?.score);
      const level = Number(data?.level);
      if (!name || !Number.isInteger(score) || score < 0 || score > 10_000_000 || !Number.isInteger(level) || level < 1 || level > 99) {
        return send(res, 400, { error: 'invalid name, score or level' });
      }
      // Scores come from the browser and are not verified: fine for a lab, not for a real leaderboard.
      await store.add({ name, score, level, at: Date.now() });
      return send(res, 201, { ok: true });
    }

    return send(res, 404, { error: 'not found' });
  }

  async function serveStatic(res, pathname) {
    const rel = pathname === '/' ? 'index.html' : pathname === '/favicon.ico' ? 'favicon.png' : decodeURIComponent(pathname).replace(/^\/+/, '');
    const file = path.resolve(PUBLIC_DIR, rel);
    if (file !== PUBLIC_DIR && !file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 403, 'forbidden', 'text/plain');
    try {
      const buf = await readFile(file);
      return send(res, 200, buf, MIME[path.extname(file)] || 'application/octet-stream');
    } catch {
      return send(res, 404, 'not found', 'text/plain');
    }
  }

  return http.createServer(async (req, res) => {
    try {
      const { pathname } = new URL(req.url, 'http://localhost');
      if (pathname.startsWith('/api/')) return await api(req, res, pathname);
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'method not allowed', 'text/plain');
      return await serveStatic(res, pathname);
    } catch (e) {
      console.log('[server] error:', e.message);
      if (!res.headersSent) send(res, 500, { error: 'internal error' });
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const store = createStore(process.env);
  store.start();
  createServer(store).listen(PORT, () => console.log(`[server] Byterun on :${PORT}, store: ${store.kind}`));
  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => process.exit(0));
}
