// Shared by /api/channel and /api/channel-live.
import { clean, parseISODuration } from './util.js';
import { EMBED_SIZE, isVertical } from './vertical.js';

const API = 'https://www.googleapis.com/youtube/v3/';

export async function yt(path, params, key, cacheTtl = 600) {
  const r = await fetch(API + path + '?' + new URLSearchParams({ ...params, key }), { cf: { cacheTtl, cacheEverything: true } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(`YouTube API: ${d?.error?.message || r.status}`), { status: r.status });
  return d;
}

/** Newest 50 video ids of a playlist. */
export async function playlistIds(playlistId, key, cacheTtl) {
  const d = await yt('playlistItems', { part: 'contentDetails', playlistId, maxResults: '50' }, key, cacheTtl);
  return (d.items || []).map((i) => i.contentDetails?.videoId).filter(Boolean);
}

/** Full video resources for these ids, in the same order (missing ones are dropped). */
export async function videosByIds(ids, key, cacheTtl) {
  if (!ids.length) return [];
  const d = await yt('videos', { part: 'contentDetails,statistics,status,snippet,player,liveStreamingDetails', id: ids.join(','), ...EMBED_SIZE }, key, cacheTtl);
  const byId = new Map((d.items || []).map((v) => [v.id, v]));
  return ids.map((id) => byId.get(id)).filter(Boolean);
}

/** Can it be played here at all: embeddable, public, not portrait. */
export const playable = (v) => !isVertical(v) && v.status?.embeddable !== false
  && (!v.status?.privacyStatus || v.status.privacyStatus === 'public');

/** The row shape /api/search returns. */
export function toRow(v) {
  const sn = v.snippet || {};
  return {
    kind: 'video',
    id: v.id,
    title: clean(sn.title),
    channel: clean(sn.channelTitle, 100),
    duration: parseISODuration(v.contentDetails?.duration),
    views: Number(v.statistics?.viewCount) || 0,
    year: (sn.publishedAt || '').slice(0, 4),
    thumbnail: sn.thumbnails?.high?.url || sn.thumbnails?.medium?.url || null,
    embeddable: true,
    live: sn.liveBroadcastContent === 'live',
  };
}
