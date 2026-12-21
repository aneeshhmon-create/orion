// Tests /api/search with a stubbed YouTube Data API (no network, no real key).
import assert from 'node:assert/strict';
import { onRequestGet as search } from '../functions/api/search.js';
import { extractId, parseISODuration } from '../lib/util.js';

const store = new Map([['videos', JSON.stringify([{ id: 'inlibrary01' }])]]);
const env = {
  YT_API_KEY: 'k',
  DAILY_SEARCH_CAP: '2',
  YT: {
    get: async (k, type) => (store.has(k) ? (type === 'json' ? JSON.parse(store.get(k)) : store.get(k)) : null),
    put: async (k, v) => void store.set(k, v),
  },
};

globalThis.fetch = async (url) => {
  const u = String(url);
  const ok = (body) => new Response(JSON.stringify(body), { status: 200 });
  if (u.includes('/search?')) {
    return ok({ items: ['longvideo01', 'shortvideo1', 'inlibrary01', 'noembed0001', 'livestream1'].map((id) => ({ id: { kind: 'youtube#video', videoId: id } })) });
  }
  const mk = (id, dur, extra = {}) => ({
    id,
    snippet: { title: 'T ' + id, channelTitle: 'Ch', publishedAt: '2024-05-01T00:00:00Z', liveBroadcastContent: 'none', ...extra.snippet },
    contentDetails: { duration: dur },
    statistics: { viewCount: '1234' },
    status: { embeddable: true, ...extra.status },
  });
  return ok({
    items: [
      mk('longvideo01', 'PT1H2M3S'),
      mk('shortvideo1', 'PT58S'),
      mk('inlibrary01', 'PT10M'),
      mk('noembed0001', 'PT10M', { status: { embeddable: false } }),
      mk('livestream1', 'PT10M', { snippet: { liveBroadcastContent: 'live' } }),
    ],
  });
};

const req = new Request('https://x/api/search?q=raft%20consensus');

let r = await (await search({ request: req, env })).json();
assert.deepEqual(r.results.map((v) => v.id), ['longvideo01', 'shortvideo1', 'inlibrary01', 'noembed0001', 'livestream1'], 'shows everything YouTube returned');
assert.equal(r.results[3].embeddable, false);
assert.equal(r.results[4].live, true);
assert.equal(r.results[0].duration, 3723);
assert.equal(r.results[2].in_library, true);
assert.equal(r.caps.searches_left, 1);

r = await (await search({ request: req, env })).json();
assert.equal(r.caps.searches_left, 0);

const locked = await search({ request: req, env });
assert.equal(locked.status, 429, 'third search is locked out');

assert.equal(extractId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=5'), 'dQw4w9WgXcQ');
assert.equal(extractId('https://youtu.be/dQw4w9WgXcQ?si=x'), 'dQw4w9WgXcQ');
assert.equal(extractId('https://m.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
assert.equal(extractId('https://www.youtube.com/shorts/dQw4w9WgXcQ'), null);
assert.equal(extractId('https://evil.com/watch?v=dQw4w9WgXcQ'), null);
assert.equal(parseISODuration('PT4M'), 240);

console.log('all stub tests passed');
