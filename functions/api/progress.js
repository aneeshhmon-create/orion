import { ID_RE, json } from '../../lib/util.js';

// GET ?id=VIDEO_ID -> { progress: { t, d, done, at } | null }: the saved position, read fresh when a video opens
// so a device that has been open for a while still resumes from what another device saved. One KV read.
export async function onRequestGet({ request, env }) {
  const id = new URL(request.url).searchParams.get('id') || '';
  if (!ID_RE.test(id)) return json({ error: 'Bad id.' }, 400);
  const progress = (await env.YT.get('progress', 'json')) || {};
  return json({ progress: progress[id] || null });
}

// POST { id, t, d, done } -> stores resume position. Called sparingly by the client
// (KV's free tier allows ~1000 writes/day).
export async function onRequestPost({ request, env }) {
  const b = await request.json().catch(() => ({}));
  if (!ID_RE.test(b.id || '')) return json({ error: 'Bad id.' }, 400);

  const t = Number(b.t);
  const d = Number(b.d);
  if (!Number.isFinite(t) || t < 0) return json({ error: 'Bad position.' }, 400);

  const videos = (await env.YT.get('videos', 'json')) || [];
  if (!videos.some((v) => v.id === b.id)) {
    const playlists = (await env.YT.get('playlists', 'json')) || [];     // videos that came in with a playlist count too
    if (!playlists.some((p) => (p.videos || []).some((v) => v.id === b.id))) return json({ error: 'Not in library.' }, 404);
  }

  const progress = (await env.YT.get('progress', 'json')) || {};
  progress[b.id] = {
    t: Math.floor(t),
    d: Number.isFinite(d) && d > 0 ? Math.floor(d) : progress[b.id]?.d || 0,
    done: !!b.done,
    at: Date.now(),
  };
  await env.YT.put('progress', JSON.stringify(progress));
  return json({ ok: true });
}
