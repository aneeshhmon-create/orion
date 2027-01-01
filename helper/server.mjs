// Orion's subtitle helper: runs on your own computer and fetches subtitles from YouTube over your home
// connection, for when YouTube blocks the Worker's. It runs the same route files as the Worker, and answers
// only those two routes, only with the right token. It listens on this computer only; a Cloudflare Tunnel
// connects it to the Worker. Setup: see "Subtitles from your own computer" in the README.
import http from 'node:http';
import { json, safeEqual } from '../lib/util.js';
import { onRequestGet as subs } from '../functions/api/subs.js';
import { onRequestGet as captions } from '../functions/api/captions.js';

const ROUTES = { '/api/subs': subs, '/api/captions': captions };

async function answer(req, token) {
  const got = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!(await safeEqual(got, token))) return json({ error: 'unauthorized' }, 401);
  if (req.method !== 'GET') return json({ error: 'Method not allowed.' }, 405);
  const url = new URL(req.url, 'http://helper');
  const route = Object.hasOwn(ROUTES, url.pathname) ? ROUTES[url.pathname] : null;
  if (!route) return json({ error: 'Not found.' }, 404);
  return route({ request: new Request(url), env: {} });   // no SUBS_HELPER_URL here, so it goes straight to YouTube
}

export function createHelper(token) {
  if (!token) throw new Error('SUBS_HELPER_TOKEN is not set.');
  return http.createServer(async (req, res) => {
    const t = Date.now();
    let out;
    try { out = await answer(req, token); } catch (e) { out = json({ error: 'Helper error: ' + (e?.message || e) }, 500); }
    const body = await out.text();
    res.writeHead(out.status, {
      'content-type': out.headers.get('content-type') || 'application/json',
      'cache-control': out.headers.get('cache-control') || 'no-store',
    });
    res.end(body);
    console.log(`${out.status} ${req.method} ${String(req.url).split('?')[0]} ${Date.now() - t}ms`);   // no video ids in the log; `orion-subs` counts these lines
  });
}

if (import.meta.main) {
  const port = Number(process.env.SUBS_HELPER_PORT) || 7843;
  createHelper(process.env.SUBS_HELPER_TOKEN).listen(port, '127.0.0.1', () => console.log(`subtitle helper on http://127.0.0.1:${port}`));
}
