import { ID_RE, clean, json } from '../../lib/util.js';
import { capsKey, textKey } from '../../lib/captions.js';

// For the job on your own computer that fetches captions (scripts/captions-job.mjs).
const PER_DAY = 200;                  // videos a day: two KV writes each, out of the free plan's 1000
const RETRY_MS = 3 * 86400000;        // a video without captions is looked at again after this long (automatic ones can
const MAX_TRIES = 3;                  // arrive late), this many times in all
const MAX_TRACKS = 5, MAX_TEXT = 3000000;

async function library(env) {
  const [videos, playlists] = await Promise.all([env.YT.get('videos', 'json'), env.YT.get('playlists', 'json')]);
  return [...new Set([...(videos || []), ...(playlists || []).flatMap((p) => p.videos || [])].map((v) => v.id))].filter((id) => ID_RE.test(id));
}

async function savedKeys(env) {
  const out = new Map();
  let cursor;
  do {
    const r = await env.YT.list({ prefix: capsKey(''), cursor });
    for (const k of r.keys) out.set(k.name.slice(5), k.metadata || {});
    cursor = r.list_complete ? null : r.cursor;
  } while (cursor);
  return out;
}

// GET -> { todo: [{ id, tries }], waiting, saved, none, total, gone: [ids whose video has left the library] }
export async function onRequestGet({ env }) {
  const [ids, saved] = await Promise.all([library(env), savedKeys(env)]);
  const now = Date.now();
  const need = ids.filter((id) => {
    const m = saved.get(id);
    return !m || (!m.n && (m.tries || 1) < MAX_TRIES && now - (m.at || 0) > RETRY_MS);
  });
  const today = [...saved.values()].filter((m) => now - (m.at || 0) < 86400000).length;
  const todo = need.slice(0, Math.max(0, PER_DAY - today)).map((id) => ({ id, tries: saved.get(id)?.tries || 0 }));
  const have = ids.filter((id) => saved.get(id)?.n).length;
  const here = new Set(ids);
  return json({ todo, waiting: need.length, saved: have, none: ids.filter((id) => saved.has(id)).length - have, total: ids.length,
    gone: [...saved.keys()].filter((id) => !here.has(id)).slice(0, 100) });
}

// POST { id, tries, tracks: [{ lang, label, auto, text }] }   an empty list means: looked, there are none
// POST { drop: [ids] }                                        forget videos that are no longer in the library
export async function onRequestPost({ request, env }) {
  const b = (await request.json().catch(() => null)) || {};
  const here = new Set(await library(env));

  if (Array.isArray(b.drop)) {
    const ids = b.drop.filter((id) => ID_RE.test(id) && !here.has(id)).slice(0, 100);
    const saved = ids.length ? await savedKeys(env) : new Map();
    for (const id of ids.filter((x) => saved.has(x))) {
      for (let i = 0; i < (saved.get(id).n || 0); i++) await env.YT.delete(textKey(id, i));
      await env.YT.delete(capsKey(id));
    }
    return json({ ok: true });
  }

  if (!ID_RE.test(b.id || '') || !here.has(b.id)) return json({ error: 'Not in library.' }, 404);
  const tracks = Array.isArray(b.tracks) ? b.tracks : null;
  if (!tracks || tracks.length > MAX_TRACKS || !tracks.every((t) => t && /^[A-Za-z0-9-]{1,20}$/.test(t.lang || '') && typeof t.text === 'string' && t.text && t.text.length <= MAX_TEXT)) {
    return json({ error: 'Bad captions.' }, 400);
  }
  // the texts first: once the caps: key is there, they all are
  for (let i = 0; i < tracks.length; i++) await env.YT.put(textKey(b.id, i), tracks[i].text);
  const at = Date.now();
  const list = tracks.map((t) => ({ lang: t.lang, label: clean(t.label, 80) || t.lang, auto: !!t.auto }));
  await env.YT.put(capsKey(b.id), JSON.stringify({ at, tracks: list }), { metadata: { n: list.length, at, tries: (Number(b.tries) || 0) + 1 } });
  return json({ ok: true });
}
