// Captions saved in KV. YouTube often refuses Cloudflare's addresses ("Sign in to confirm you're not a bot"), so a small
// job on your own computer (scripts/captions-job.mjs) fetches them once per video and stores them here.
//   caps:<video id>      { at, tracks: [{ lang, label, auto }] }, KV metadata { n: tracks, at, tries }
//   capt:<video id>:<n>  the text of track n, in YouTube's json3 form with only the parts the page uses
// Listing the caps: keys is enough to know which videos are done, so there is no index to keep in step.

export const capsKey = (id) => 'caps:' + id;
export const textKey = (id, n) => `capt:${id}:${n}`;
export const isAuto = (t) => t.kind === 'asr';
const base = (lang) => String(lang || '').toLowerCase().split('-')[0];

/** Which of YouTube's tracks to keep: per wanted language the written one, else the automatic one. None of them there:
 *  the track the video itself starts with, so a lecture in another language still has something. */
export function pickTracks(raw, langs, defaultIndex) {
  const all = (raw || []).filter((t) => t && t.baseUrl && t.languageCode);
  const out = [];
  for (const want of langs) {
    const same = all.filter((t) => t.languageCode.toLowerCase() === want.toLowerCase() || base(t.languageCode) === want.toLowerCase());
    const exactFirst = (list) => list.find((t) => t.languageCode.toLowerCase() === want.toLowerCase()) || list[0];
    const pick = exactFirst(same.filter((t) => !isAuto(t))) || exactFirst(same.filter(isAuto));
    if (pick && !out.includes(pick)) out.push(pick);
  }
  if (!out.length && all.length) out.push((raw || [])[defaultIndex]?.baseUrl ? raw[defaultIndex] : all.find((t) => !isAuto(t)) || all[0]);
  return out;
}

export const trackLabel = (t) => t.name?.simpleText || t.name?.runs?.map((r) => r.text).join('') || t.languageCode;

/** YouTube's json3 without styling and window data (automatic captions shrink to about a third). '' when there is no text. */
export function slimJson3(d) {
  const events = [];
  for (const ev of d?.events || []) {
    if (!ev.segs || !ev.segs.some((g) => (g.utf8 || '').trim())) continue;
    events.push({ tStartMs: ev.tStartMs || 0, dDurationMs: ev.dDurationMs, segs: ev.segs.map((g) => ({ utf8: g.utf8 || '', tOffsetMs: g.tOffsetMs })) });
  }
  return events.length ? JSON.stringify({ events }) : '';
}
