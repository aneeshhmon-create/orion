import { clean, json } from '../../lib/util.js';
import { playable, playlistIds, toRow, videosByIds, yt } from '../../lib/channel.js';

// GET /api/channel?id=UC...         -> a channel's latest uploads
// GET /api/channel?video=VIDEO_ID   -> same, for the channel that owns that video
//
// Returns { channel: { id, title }, videos: [...] } in the same shape as /api/search results.
// Newest first, at most MAX videos, no paging: the list has an end on purpose.
// Costs ~4 YouTube quota units per call (search costs 100), so it is not counted against the
// daily search cap. Like /api/search it has no auth check of its own and relies on the same
// middleware that protects the rest of /api.
//
// Filters: embeddable only, public only, no live/upcoming (see channel-live.js), no vertical (portrait) videos.
// The channel's "UULF" playlist (long-form uploads) is read first, falling back to the full uploads
// playlist. MIN_SECONDS (env) is optional and defaults to 0.

const MAX = 30;

export async function onRequestGet({ request, env }) {
  if (!env.YT_API_KEY) return json({ error: 'YT_API_KEY is not configured on the server.' }, 500);
  const key = env.YT_API_KEY;
  const minSeconds = Number.isFinite(parseInt(env.MIN_SECONDS, 10)) ? parseInt(env.MIN_SECONDS, 10) : 0;

  const q = new URL(request.url).searchParams;
  let channelId = q.get('id') || '';
  try {
    if (!channelId) {
      const vid = q.get('video') || '';
      if (!/^[A-Za-z0-9_-]{11}$/.test(vid)) return json({ error: 'Bad video id.' }, 400);
      const v = await yt('videos', { part: 'snippet', id: vid }, key);
      channelId = v.items?.[0]?.snippet?.channelId || '';
    }
    if (!/^UC[A-Za-z0-9_-]{22}$/.test(channelId)) return json({ error: 'Channel not found.' }, 404);

    const c = await yt('channels', { part: 'snippet,contentDetails', id: channelId }, key);
    const ch = c.items?.[0];
    const uploads = ch?.contentDetails?.relatedPlaylists?.uploads;
    if (!uploads) return json({ error: 'Channel not found.' }, 404);

    // The uploads playlist is newest first. Ask for more than MAX because some get filtered out.
    let ids = [];
    try {
      ids = await playlistIds('UULF' + channelId.slice(2), key);
    } catch { /* no long-form playlist for this channel */ }
    if (!ids.length) ids = await playlistIds(uploads, key);

    const videos = (await videosByIds(ids, key))
      .filter((v) => playable(v) && (v.snippet?.liveBroadcastContent || 'none') === 'none')
      .map(toRow)
      .filter((v) => v.duration >= minSeconds)
      .slice(0, MAX);
    return json({ channel: { id: channelId, title: clean(ch.snippet?.title, 100) }, videos });
  } catch (e) {
    return json({ error: e.message || 'Failed to load channel.' }, 502);
  }
}
