// YouTube often answers Cloudflare's addresses with "Sign in to confirm you're not a bot", so subtitles can be
// fetched by a small server on your own computer instead (github.com/aneeshhmon-create/orion-sub), reached through a
// Cloudflare Tunnel. It answers /api/subs and /api/captions just like the routes here do: keep the two in step.
// Set SUBS_HELPER_URL (its https address) and SUBS_HELPER_TOKEN (the shared secret) on the Worker to use it.

const TIMEOUT_MS = 8000;
const FROM = 'x-subs-from';   // who fetched it: 'pc' or 'cloudflare'; the player's subtitle menu shows it

/** The helper's answer to this same /api request, or null (not set up, switched off, or it failed too). */
export async function fromHelper(request, env) {
  if (!env?.SUBS_HELPER_URL || !env.SUBS_HELPER_TOKEN) return null;
  try {
    const { pathname, search } = new URL(request.url);
    const res = await fetch(new URL(pathname + search, env.SUBS_HELPER_URL).toString(), {
      headers: { authorization: 'Bearer ' + env.SUBS_HELPER_TOKEN },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const body = await res.text();   // read it all here, so a connection that drops half way also counts as a failure
    if (!body) return null;
    return new Response(body, {
      headers: {
        'content-type': res.headers.get('content-type') || 'application/json',
        'cache-control': res.headers.get('cache-control') || 'no-store',
        [FROM]: 'pc',
      },
    });
  } catch {
    return null;
  }
}

/** Marks an answer the Worker fetched itself (only worth telling apart when a helper is set up). */
export function fromWorker(res, env) {
  if (env?.SUBS_HELPER_URL) res.headers.set(FROM, 'cloudflare');
  return res;
}
