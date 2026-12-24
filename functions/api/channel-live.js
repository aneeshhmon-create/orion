import { json } from '../../lib/util.js';
import { playable, playlistIds, toRow, videosByIds } from '../../lib/channel.js';

// GET /api/channel-live?id=UC...  -> { videos } : streams on air now first, then past streams, newest first.
// Reads the channel's "UULV" playlist (its Live tab). If that is missing, the streams among its latest uploads.
// Scheduled streams are left out: there is nothing to play yet. Costs 2-3 YouTube quota units.
const MAX = 30;
const TTL = 60;          // short, so a stream that just started or ended shows up soon

export async function onRequestGet({ request, env }) {
  if (!env.YT_API_KEY) return json({ error: 'YT_API_KEY is not configured on the server.' }, 500);
  const key = env.YT_API_KEY;
  const id = new URL(request.url).searchParams.get('id') || '';
  if (!/^UC[A-Za-z0-9_-]{22}$/.test(id)) return json({ error: 'Bad channel id.' }, 400);

  try {
    let ids = [];
    try {
      ids = await playlistIds('UULV' + id.slice(2), key, TTL);
    } catch (e) {
      if (e.status !== 404) throw e;      // 404: this channel has no Live tab
    }
    if (!ids.length) ids = await playlistIds('UU' + id.slice(2), key, TTL);

    const rows = (await videosByIds(ids, key, TTL))
      .filter((v) => v.liveStreamingDetails && v.snippet?.liveBroadcastContent !== 'upcoming' && playable(v))
      .map(toRow);
    return json({ videos: [...rows.filter((v) => v.live), ...rows.filter((v) => !v.live)].slice(0, MAX) });
  } catch (e) {
    return json({ error: e.message || 'Failed to load live streams.' }, 502);
  }
}
