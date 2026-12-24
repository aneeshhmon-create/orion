import { ID_RE, json } from '../../lib/util.js';

// GET /api/comments?id=VIDEO_ID&order=relevance|time&page=TOKEN -> { comments, next } (20 a page)
// GET /api/comments?parent=COMMENT_ID&page=TOKEN                -> { comments, next } (replies, 50 a page)
// Read-only, plain text. 1 YouTube quota unit per call. { disabled: true } when the uploader turned comments off.
const API = 'https://www.googleapis.com/youtube/v3/';

const toComment = (c, replies = 0) => ({
  id: c.id,
  author: c.snippet?.authorDisplayName || '',
  avatar: c.snippet?.authorProfileImageUrl || null,
  text: c.snippet?.textDisplay || '',
  likes: Number(c.snippet?.likeCount) || 0,
  at: c.snippet?.publishedAt || null,
  replies,
});

export async function onRequestGet({ request, env }) {
  if (!env.YT_API_KEY) return json({ error: 'YT_API_KEY is not configured on the server.' }, 500);
  const q = new URL(request.url).searchParams;
  const id = q.get('id') || '', parent = q.get('parent') || '';
  if (parent ? !/^[A-Za-z0-9_.-]{10,80}$/.test(parent) : !ID_RE.test(id)) return json({ error: 'Bad id.' }, 400);

  const params = new URLSearchParams({ part: 'snippet', textFormat: 'plainText', key: env.YT_API_KEY });
  if (parent) {
    params.set('parentId', parent);
    params.set('maxResults', '50');
  } else {
    params.set('videoId', id);
    params.set('maxResults', '20');
    params.set('order', q.get('order') === 'time' ? 'time' : 'relevance');
  }
  if (q.get('page')) params.set('pageToken', q.get('page'));

  const r = await fetch(API + (parent ? 'comments?' : 'commentThreads?') + params);
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (d?.error?.errors?.[0]?.reason === 'commentsDisabled') return json({ comments: [], next: null, disabled: true });
    return json({ error: `YouTube API: ${d?.error?.message || r.status}` }, 502);
  }
  const comments = (d.items || []).map((x) => (parent ? toComment(x)
    : toComment(x.snippet?.topLevelComment || {}, x.snippet?.totalReplyCount || 0)));
  return json({ comments, next: d.nextPageToken || null });
}
