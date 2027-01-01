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

const realHttp = globalThis.fetch;   // for talking to the local subtitle helper below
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

// the home screen icon: a whole PNG for a valid address, and nothing else answers there
{
  const { inflateSync, crc32 } = await import('node:zlib');
  const assets = { ...env, ASSETS: { fetch: async () => new Response('asset', { status: 404 }) } };
  const get = (path) => worker.fetch(new Request('https://x' + path), assets, { waitUntil() {} });
  const r = await get('/app-icon/14173f-080a18-c4b5fd-8b5cf6.png');
  assert.equal(r.headers.get('content-type'), 'image/png');
  const png = Buffer.from(await r.arrayBuffer());
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  const parts = {};
  for (let at = 8; at < png.length;) {
    const n = png.readUInt32BE(at), body = png.subarray(at + 4, at + 8 + n);
    assert.equal(png.readUInt32BE(at + 8 + n), crc32(body));
    parts[body.subarray(0, 4)] = body.subarray(4);
    at += 12 + n;
  }
  assert.deepEqual([parts.IHDR.readUInt32BE(0), parts.IHDR.readUInt32BE(4)], [180, 180]);
  assert.equal(inflateSync(parts.IDAT).length, 180 * 541);
  for (const bad of ['/app-icon/red.png', '/app-icon/14173f-080a18-c4b5fd.png', '/app-icon/']) assert.equal((await get(bad)).status, 404);
}

// subtitles: the helper on your own computer is asked first, and the Worker fetches them itself when it can't
{
  const { createHelper } = await import('../helper/server.mjs');
  const realFetch = globalThis.fetch;
  const player = { playabilityStatus: { status: 'OK' }, streamingData: {}, captions: { playerCaptionsTracklistRenderer: {
    captionTracks: [{ languageCode: 'en', name: { simpleText: 'English' }, baseUrl: 'https://www.youtube.com/api/timedtext?v=dQw4w9WgXcQ' }] } } };
  const cues = encodeURIComponent('https://www.youtube.com/api/timedtext?v=dQw4w9WgXcQ&fmt=json3');
  let seen = [], helper = () => new Response('{"tracks":["home"]}'), blocked = false;
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    seen.push(u);
    if (u.startsWith('https://helper.test/')) { assert.equal(opts.headers.authorization, 'Bearer s3cret'); return helper(); }
    if (blocked) return new Response('{"playabilityStatus":{"status":"LOGIN_REQUIRED"}}');
    return new Response(u.includes('/player') ? JSON.stringify(player) : '{"events":[]}');
  };
  const withHelper = { ...env, API_TOKEN: 'pw', SUBS_HELPER_URL: 'https://helper.test', SUBS_HELPER_TOKEN: 's3cret' };
  const get = async (path, e = withHelper) => {
    seen = [];
    const r = await worker.fetch(new Request('https://x/api/' + path, { headers: { authorization: 'Bearer pw' } }), e, { waitUntil() {} });
    return { status: r.status, from: r.headers.get('x-subs-from'), body: await r.json() };
  };

  assert.deepEqual((await get('subs?id=dQw4w9WgXcQ')).body, { tracks: ['home'] }, 'the list comes from the helper');
  assert.deepEqual(seen, ['https://helper.test/api/subs?id=dQw4w9WgXcQ'], 'and YouTube is not asked from the Worker');
  assert.equal((await get('subs?id=dQw4w9WgXcQ')).from, 'pc');
  assert.equal((await get('captions?url=' + cues)).from, 'pc');
  assert.deepEqual(seen, ['https://helper.test/api/captions?url=' + cues], 'the cues too, with their address intact');

  // asleep, tunnel down, wrong token, empty: each falls back, and a helper 401 never reaches the page (it would sign you out)
  for (const bad of [() => { throw new Error('down'); }, () => new Response('', { status: 530 }), () => new Response('{}', { status: 401 }), () => new Response('')]) {
    helper = bad;
    const r = await get('subs?id=dQw4w9WgXcQ');
    assert.deepEqual([r.status, r.from, r.body.tracks[0].lang], [200, 'cloudflare', 'en']);
    const c = await get('captions?url=' + cues);
    assert.deepEqual([c.status, c.from], [200, 'cloudflare']);
  }
  assert.equal((await get('subs?id=dQw4w9WgXcQ', { ...withHelper, SUBS_HELPER_URL: undefined })).from, null, 'no label without a helper');
  assert.ok(!seen.some((u) => u.includes('helper.test')), 'not set up: never asked');
  blocked = true;
  assert.equal((await get('subs?id=dQw4w9WgXcQ')).status, 502, 'a refusal is an error, not "no subtitles"');
  blocked = false;
  for (const no of ['https://www.youtube.com/redirect?q=x', 'http://www.youtube.com/api/timedtext', 'https://evil.com/api/timedtext']) {
    assert.equal((await get('captions?url=' + encodeURIComponent(no))).status, 403);
    assert.deepEqual(seen, [], 'nothing is fetched for other addresses');
  }

  // the helper itself: needs the token, and answers only the two subtitle routes
  assert.throws(() => createHelper(''));
  const server = createHelper('s3cret');
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const at = `http://127.0.0.1:${server.address().port}/api/`;
  const ask = (path, token) => realHttp(at + path, { headers: token ? { authorization: 'Bearer ' + token } : {} });
  assert.equal((await ask('subs?id=dQw4w9WgXcQ')).status, 401);
  assert.equal((await ask('subs?id=dQw4w9WgXcQ', 'wrong')).status, 401);
  assert.equal((await ask('list', 's3cret')).status, 404);
  const good = await ask('subs?id=dQw4w9WgXcQ', 's3cret');
  assert.deepEqual([good.status, (await good.json()).tracks[0].lang], [200, 'en']);
  server.closeAllConnections(); server.close();

  const { countLog } = await import('../helper/cli.mjs');
  assert.deepEqual(countLog('subtitle helper on http://127.0.0.1:7843\n200 GET /api/subs 312ms\n200 GET /api/captions 90ms\n400 GET /api/subs 1ms\n429 GET /api/captions 80ms\n502 GET /api/subs 700ms\n401 GET /api/subs\n'),
    { served: 2, failed: 2 }, 'the status command counts real answers, not its own checks');
  globalThis.fetch = realFetch;
}

console.log('all stub tests passed');
