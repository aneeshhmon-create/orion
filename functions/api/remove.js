import { ID_RE, json } from '../../lib/util.js';

// POST { id } or { ids: [...] }: takes videos out of the library, along with their saved positions.
// However many there are, it is one write per list (KV's free tier allows ~1000 writes/day).
export async function onRequestPost({ request, env }) {
  const { id, ids } = (await request.json().catch(() => null)) || {};
  const list = Array.isArray(ids) ? ids : [id];
  if (!list.length || !list.every((x) => typeof x === 'string' && ID_RE.test(x))) return json({ error: 'Bad id.' }, 400);
  const gone = new Set(list);

  const [videos, progress] = await Promise.all([
    env.YT.get('videos', 'json'),
    env.YT.get('progress', 'json'),
  ]);
  await env.YT.put('videos', JSON.stringify((videos || []).filter((v) => !gone.has(v.id))));
  const saved = list.filter((x) => progress && progress[x]);
  if (saved.length) {
    for (const x of saved) delete progress[x];
    await env.YT.put('progress', JSON.stringify(progress));
  }
  return json({ ok: true });
}
