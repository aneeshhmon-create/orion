import { fromHelper, fromWorker } from '../../lib/helper.js';
import { json } from '../../lib/util.js';

/**
 * GET /api/captions?url=ENCODED_YT_CAPTION_URL
 *
 * Proxies YouTube caption (VTT) files through our server so the browser
 * never makes a request to google/youtube servers for caption data.
 * Also adds CORS headers so Video.js text tracks load cleanly.
 */
export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const target = url.searchParams.get('url');

  if (!target) return json({ error: 'Missing url param.' }, 400);

  // Only allow proxying from YouTube caption servers
  let parsed;
  try {
    parsed = new URL(target);
  } catch {
    return json({ error: 'Invalid URL.' }, 400);
  }

  const allowedHosts = ['www.youtube.com', 'youtube.com'];
  if (parsed.protocol !== 'https:' || parsed.port || !allowedHosts.includes(parsed.hostname) || parsed.pathname !== '/api/timedtext') {
    return json({ error: 'URL not from an allowed host.' }, 403);
  }

  const helped = await fromHelper(request, env);
  if (helped) return helped;

  try {
    const res = await fetch(target, {
      headers: {
        'User-Agent': 'Mozilla/5.0',
        'Accept': 'text/vtt, text/plain, */*',
      },
    });

    const body = await res.text();

    return fromWorker(new Response(body, {
      status: res.status,
      headers: {
        'Content-Type': res.headers.get('content-type') || 'text/vtt; charset=utf-8',  // vtt, or json3 for /api/subs
        'Cache-Control': res.ok ? 'public, max-age=3600' : 'no-store',
        'Access-Control-Allow-Origin': '*',
      },
    }), env);
  } catch (e) {
    return json({ error: 'Failed to fetch captions.' }, 502);
  }
}
