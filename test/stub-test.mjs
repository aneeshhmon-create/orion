// Tests /api/search with a stubbed YouTube Data API (no network, no real key).
import assert from 'node:assert/strict';
import { onRequestGet as search } from '../functions/api/search.js';
import { onRequestGet as musicGet, onRequestPost as musicPost } from '../functions/api/music.js';
import worker from '../src/worker.js';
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

const calls = [];
globalThis.fetch = async (url) => {
  const u = String(url);
  calls.push(u);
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

// /api/music: save, no duplicates, remove
const post = (body) => musicPost({ request: new Request('https://x/api/music', { method: 'POST', body: JSON.stringify(body) }), env }).then((x) => x.json());
let m = await post({ action: 'add', id: 'song0000001', title: '  Song   One ', channel: 'Artist - Topic', duration: 200.7 });
assert.equal(m.track.title, 'Song One');
assert.equal(m.track.duration, 200);
m = await post({ action: 'add', id: 'song0000002', title: 'Song Two' });
assert.deepEqual(m.tracks.map((t) => t.id), ['song0000002', 'song0000001'], 'newest first');
m = await post({ action: 'add', id: 'song0000001', title: 'again' });
assert.equal(m.duplicate, true);
assert.equal(m.tracks.length, 2);
m = await post({ action: 'remove', id: 'song0000002' });
assert.deepEqual(m.tracks.map((t) => t.id), ['song0000001']);
assert.equal((await musicPost({ request: new Request('https://x/api/music', { method: 'POST', body: '{"action":"add","id":"bad"}' }), env })).status, 400);
assert.deepEqual((await (await musicGet({ env })).json()).tracks.map((t) => t.id), ['song0000001']);

// music search: Music category, songs only, "in library" means saved music
env.DAILY_SEARCH_CAP = '10';
calls.length = 0;
store.set('music', JSON.stringify([{ id: 'longvideo01' }]));
r = await (await search({ request: new Request('https://x/api/search?q=song&music=1'), env })).json();
const first = new URL(calls.find((u) => u.includes('/search?')));
assert.equal(first.searchParams.get('videoCategoryId'), '10');
assert.equal(first.searchParams.get('type'), 'video');
assert.equal(r.results.find((v) => v.id === 'longvideo01').in_library, true);
assert.equal(r.results.find((v) => v.id === 'inlibrary01').in_library, false, 'video queue does not count as saved music');

// /api/remove: one video or several, with their saved positions, and nothing else
{
  const { onRequestPost: remove } = await import('../functions/api/remove.js');
  const ids = ['groupvideo1', 'groupvideo2', 'groupvideo3', 'groupvideo4'];
  const kv = new Map([['videos', JSON.stringify(ids.map((id) => ({ id })))], ['progress', JSON.stringify({ groupvideo1: { t: 5 }, groupvideo4: { t: 9 } })]]);
  let writes = 0;
  const renv = { YT: { get: async (k) => JSON.parse(kv.get(k)), put: async (k, v) => { writes++; kv.set(k, v); } } };
  const call = (body) => remove({ request: new Request('https://x/api/remove', { method: 'POST', body: JSON.stringify(body) }), env: renv });
  const left = () => JSON.parse(kv.get('videos')).map((v) => v.id);
  for (const bad of [{}, null, { ids: [] }, { ids: ['groupvideo1', 'nope'] }, { ids: [['groupvideo1']] }]) assert.equal((await call(bad)).status, 400);
  assert.equal(writes, 0, 'a bad request removes nothing');
  assert.equal((await call({ ids: ['groupvideo1', 'groupvideo3'] })).status, 200);
  assert.deepEqual(left(), ['groupvideo2', 'groupvideo4']);
  assert.deepEqual(JSON.parse(kv.get('progress')), { groupvideo4: { t: 9 } });
  assert.equal(writes, 2, 'one write per list, however many videos');
  assert.equal((await call({ id: 'groupvideo2' })).status, 200, 'removing a single video still works');
  assert.deepEqual(left(), ['groupvideo4']);
}

// saved captions: which tracks are kept, the sync route, and /api/subs + /api/captions when YouTube refuses the server
{
  const { pickTracks, slimJson3 } = await import('../lib/captions.js');
  const T = (languageCode, kind) => ({ languageCode, kind, baseUrl: 'https://www.youtube.com/api/timedtext?l=' + languageCode });
  const keep = (raw, langs, d) => pickTracks(raw, langs, d).map((t) => t.languageCode + (t.kind ? ':' + t.kind : ''));
  assert.deepEqual(keep([T('ar', 'asr'), T('en', 'asr'), T('en-GB')], ['en']), ['en-GB'], 'a written track beats the automatic one');
  assert.deepEqual(keep([T('en-GB'), T('en'), T('ml')], ['en', 'ml']), ['en', 'ml']);
  assert.deepEqual(keep([T('hi', 'asr'), T('fr')], ['en'], 0), ['hi:asr'], 'another language: what the video starts with');
  assert.deepEqual(keep([], ['en']), []);
  assert.deepEqual(JSON.parse(slimJson3({ events: [{ tStartMs: 1, wWinId: 1 }, { tStartMs: 5, dDurationMs: 9, segs: [{ utf8: 'hi', acAsrConf: 1, tOffsetMs: 2 }] }, { segs: [{ utf8: '\n' }] }] })),
    { events: [{ tStartMs: 5, dDurationMs: 9, segs: [{ utf8: 'hi', tOffsetMs: 2 }] }] });
  assert.equal(slimJson3({ events: [] }), '');

  const { onRequestGet: syncGet, onRequestPost: syncPost } = await import('../functions/api/captions-sync.js');
  const { onRequestGet: subs } = await import('../functions/api/subs.js');
  const { onRequestGet: captions } = await import('../functions/api/captions.js');
  const kv = new Map(), meta = new Map();
  const cenv = { YT: {
    get: async (k, type) => (kv.has(k) ? (type === 'json' ? JSON.parse(kv.get(k)) : kv.get(k)) : null),
    put: async (k, v, o) => { kv.set(k, v); meta.set(k, o?.metadata); }, delete: async (k) => { kv.delete(k); meta.delete(k); },
    list: async ({ prefix, cursor }) => {                    // two keys a page, as KV pages its lists
      const all = [...kv.keys()].filter((k) => k.startsWith(prefix)).sort(), i = Number(cursor || 0);
      return { keys: all.slice(i, i + 2).map((name) => ({ name, metadata: meta.get(name) })), list_complete: i + 2 >= all.length, cursor: String(i + 2) };
    } } };
  const ids = ['capvideo001', 'capvideo002', 'capvideo003', 'capvideo004'];
  kv.set('videos', JSON.stringify(ids.slice(0, 3).map((id) => ({ id }))));
  kv.set('playlists', JSON.stringify([{ videos: [{ id: ids[3] }, { id: ids[0] }] }]));
  const sync = async () => (await syncGet({ env: cenv })).json();
  const save = (body) => syncPost({ request: new Request('https://x/api/captions-sync', { method: 'POST', body: JSON.stringify(body) }), env: cenv });
  assert.deepEqual((await sync()).todo.map((t) => t.id), ids);
  const track = { lang: 'en', label: 'English', auto: false, text: '{"events":[1]}' };
  for (const id of ids.slice(0, 2)) assert.equal((await save({ id, tries: 0, tracks: [track] })).status, 200);
  assert.equal((await save({ id: ids[2], tries: 0, tracks: [] })).status, 200);
  let q = await sync();
  assert.deepEqual([q.todo.map((t) => t.id), q.saved, q.none, q.total], [[ids[3]], 2, 1, 4]);
  for (const bad of [null, { id: 'notinlib001', tracks: [] }, { id: ids[3] }, { id: ids[3], tracks: [{ lang: 'en' }] }, { id: ids[3], tracks: [{ ...track, lang: '../x' }] }]) assert.ok((await save(bad)).status >= 400);
  meta.set('caps:' + ids[2], { n: 0, at: Date.now() - 4 * 86400000, tries: 1 });
  assert.deepEqual((await sync()).todo.find((t) => t.id === ids[2]), { id: ids[2], tries: 1 }, 'looked at again later');
  meta.set('caps:' + ids[2], { n: 0, at: Date.now() - 4 * 86400000, tries: 3 });
  assert.ok(!(await sync()).todo.some((t) => t.id === ids[2]), 'but not for ever');

  const old = globalThis.fetch;
  const list = async () => (await subs({ request: new Request('https://x/api/subs?id=' + ids[0]), env: cenv })).json();
  globalThis.fetch = async () => new Response(JSON.stringify({ playabilityStatus: { status: 'LOGIN_REQUIRED' } }));
  assert.deepEqual((await list()).tracks, [{ lang: 'en', label: 'English', auto: false, saved: 0 }], 'refused: the saved ones');
  globalThis.fetch = async () => new Response(JSON.stringify({ playabilityStatus: { status: 'OK' }, streamingData: {}, captions: { playerCaptionsTracklistRenderer: { captionTracks: [T('en'), T('fr')] } } }));
  assert.deepEqual((await list()).tracks.map((t) => [t.lang, t.saved]), [['en', 0], ['fr', undefined]], 'answered: every language, the saved one marked');
  globalThis.fetch = old;
  const text = (s) => captions({ request: new Request(`https://x/api/captions?id=${ids[0]}&saved=${s}`), env: cenv });
  assert.equal(await (await text(0)).text(), track.text);
  assert.equal((await text(1)).status, 404);
  assert.equal((await text('x')).status, 400);

  kv.set('videos', JSON.stringify([{ id: ids[1] }])); kv.set('playlists', '[]');
  assert.deepEqual((await sync()).gone, [ids[0], ids[2]]);
  await save({ drop: [ids[0], ids[1], ids[2]] });
  assert.ok(!kv.has('caps:' + ids[0]) && !kv.has('capt:' + ids[0] + ':0') && kv.has('capt:' + ids[1] + ':0'), 'only what left the library is dropped');
}

// Worker router: static files go to ASSETS, /api/* goes through the auth middleware to functions/api/<name>.js
{
  const wenv = { ...env, API_TOKEN: 'secret', ASSETS: { fetch: async (req) => new Response('asset ' + new URL(req.url).pathname) } };
  const ctx = { waitUntil() {} };
  const call = (path, init = {}) => worker.fetch(new Request('https://x' + path, init), wenv, ctx);
  const auth = { authorization: 'Bearer secret' };
  assert.equal(await (await call('/music.js')).text(), 'asset /music.js');
  assert.equal((await call('/api/list')).status, 401);
  const lr = await call('/api/list', { headers: auth });
  assert.equal(lr.status, 200);
  assert.ok(Array.isArray((await lr.json()).videos));
  assert.equal(lr.headers.get('access-control-allow-origin'), '*');
  assert.equal((await call('/api/music', { method: 'POST', headers: auth, body: JSON.stringify({ action: 'add', id: 'worker00001', title: 'W' }) })).status, 200);
  assert.equal((await call('/api/nope', { headers: auth })).status, 404);
  assert.equal((await call('/api/constructor', { headers: auth })).status, 404, 'no prototype keys as routes');
  assert.equal((await call('/api/list', { method: 'POST', headers: auth })).status, 405);
  assert.equal((await call('/api/list', { method: 'OPTIONS' })).status, 204);
}

// /api/channel, /api/channel-live, /api/comments, and progress for playlist videos
{
  const UC = 'UC' + 'a'.repeat(22);
  const vid = (id, state, streamed) => ({ id, snippet: { title: id, liveBroadcastContent: state }, contentDetails: { duration: 'PT5M' },
    status: { embeddable: true, privacyStatus: 'public' }, ...(streamed ? { liveStreamingDetails: {} } : {}) });
  const all = [vid('paststream1', 'none', true), vid('scheduled01', 'upcoming', true), vid('onairnow001', 'live', true), vid('plainvideo1', 'none')];
  let noLiveTab = false, asked = [];
  const old = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = new URL(url), p = u.searchParams;
    asked.push(u);
    const ok = (b, status = 200) => new Response(JSON.stringify(b), { status });
    if (u.pathname.endsWith('/channels')) return ok({ items: [{ snippet: { title: 'Chan' }, contentDetails: { relatedPlaylists: { uploads: 'UU' + UC.slice(2) } } }] });
    if (u.pathname.endsWith('/playlistItems')) {
      if (noLiveTab && p.get('playlistId').startsWith('UULV')) return ok({ error: { message: 'nope' } }, 404);
      return ok({ items: all.map((v) => ({ contentDetails: { videoId: v.id } })) });
    }
    if (u.pathname.endsWith('/videos')) return ok({ items: all });
    if (u.pathname.endsWith('/commentThreads')) {
      if (p.get('videoId') === 'nocomments1') return ok({ error: { message: 'off', errors: [{ reason: 'commentsDisabled' }] } }, 403);
      return ok({ nextPageToken: 'N', items: [{ snippet: { totalReplyCount: 2, topLevelComment: { id: 'c1', snippet: { authorDisplayName: '@a', textDisplay: 'hi', likeCount: 3 } } } }] });
    }
    return ok({ items: [{ id: 'c1.r1', snippet: { authorDisplayName: '@b', textDisplay: 'yo' } }] });
  };
  const wenv = { ...env, API_TOKEN: 'secret' };
  const call = async (path, init = {}) => {
    const res = await worker.fetch(new Request('https://x/api/' + path, { ...init, headers: { authorization: 'Bearer secret' } }), wenv, { waitUntil() {} });
    return { status: res.status, ...(await res.json()) };
  };
  assert.deepEqual((await call('channel?id=' + UC)).videos.map((v) => v.id), ['paststream1', 'plainvideo1'], 'nothing on air or scheduled among videos');
  let l = await call('channel-live?id=' + UC);
  assert.deepEqual(l.videos.map((v) => [v.id, v.live]), [['onairnow001', true], ['paststream1', false]], 'on air first, no scheduled, no plain videos');
  noLiveTab = true; asked = [];
  l = await call('channel-live?id=' + UC);
  assert.equal(l.videos.length, 2, 'falls back to uploads without a Live tab');
  assert.ok(asked.every((u) => !u.pathname.endsWith('/search')), 'never spends a search call');
  assert.equal((await call('channel-live?id=bad')).status, 400);

  const c = await call('comments?id=plainvideo1&order=time');
  assert.equal(asked.at(-1).searchParams.get('order'), 'time');
  assert.equal(c.next, 'N');
  assert.deepEqual([c.comments[0].author, c.comments[0].text, c.comments[0].likes, c.comments[0].replies], ['@a', 'hi', 3, 2]);
  assert.equal((await call('comments?parent=Ugabcdefghij')).comments[0].text, 'yo');
  assert.equal((await call('comments?id=nocomments1')).disabled, true);
  assert.equal((await call('comments')).status, 400);

  store.set('playlists', JSON.stringify([{ id: 'PL1', videos: [{ id: 'plvideo0001' }] }]));
  const prog = (id) => call('progress', { method: 'POST', body: JSON.stringify({ id, t: 50, d: 100, done: true }) });
  assert.equal((await prog('plvideo0001')).status, 200, 'playlist videos keep their position');
  assert.equal((await prog('unknown0001')).status, 404);
  assert.equal((await call('progress?id=plvideo0001')).progress.t, 50, 'GET returns the saved position');
  assert.equal((await call('progress?id=plvideo0002')).progress, null);
  assert.equal((await call('progress?id=bad')).status, 400);
  assert.equal(JSON.parse(store.get('progress')).plvideo0001.t, 50);
  globalThis.fetch = old;
}

assert.equal(extractId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=5'), 'dQw4w9WgXcQ');
assert.equal(extractId('https://youtu.be/dQw4w9WgXcQ?si=x'), 'dQw4w9WgXcQ');
assert.equal(extractId('https://m.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
assert.equal(extractId('https://www.youtube.com/shorts/dQw4w9WgXcQ'), null);
assert.equal(extractId('https://evil.com/watch?v=dQw4w9WgXcQ'), null);
assert.equal(parseISODuration('PT4M'), 240);

console.log('all stub tests passed');
