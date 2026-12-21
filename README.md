# YT Curator

A personal, curated YouTube library at `yt.aneesh.site`: embed-only playback, plain-text search from a Chrome side panel, daily caps so it never becomes a feed.

```
public/      static site (library grid, embed player, resume, tags)
functions/   Cloudflare Pages Functions API (KV storage, key stays server-side)
extension/   Chrome side-panel extension (search + add)
lib/         shared helpers
test/        stubbed tests (npm test)
```

## 1. Get a YouTube Data API key
Google Cloud Console → new project → enable **YouTube Data API v3** → Credentials → API key.
(Optional: restrict the key to that API.) Free quota is 10,000 units/day; one search costs ~101.

## 2. Run locally
```bash
npm install
cp .dev.vars.example .dev.vars     # set API_TOKEN (any long random string) and YT_API_KEY
npm run dev                        # http://localhost:8788
npm test                           # stubbed tests, no network
```
Open http://localhost:8788, paste your `API_TOKEN` when asked.

## 3. Deploy to yt.aneesh.site
```bash
npx wrangler login
npx wrangler kv namespace create YT          # copy the printed id into wrangler.toml
npx wrangler pages project create yt-curator --production-branch main
npx wrangler pages secret put API_TOKEN --project-name yt-curator
npx wrangler pages secret put YT_API_KEY --project-name yt-curator
npm run deploy
```
Then Cloudflare dashboard → Workers & Pages → yt-curator → **Custom domains** → add `yt.aneesh.site`
(DNS record is created for you). Your existing aneesh.site page is untouched.

Generate a token with: `openssl rand -hex 24`

## 4. Install the extension
`chrome://extensions` → Developer mode → **Load unpacked** → pick the `extension/` folder.
Click the toolbar icon (or **Alt+Y**), open ⚙, paste your token. The server URL defaults to
`https://yt.aneesh.site`; use `http://localhost:8788` for local dev.

## Behavior worth knowing
- **Caps** (server-enforced, reset at midnight IST): 5 adds/day, 15 searches/day. Change via `[vars]` in `wrangler.toml`
  (`DAILY_ADD_CAP`, `DAILY_SEARCH_CAP`). When searches hit 0 the extension locks.
- **Search results** are embeddable-only, non-live, and at least 4 minutes long (`MIN_SECONDS`), which drops Shorts.
- **Pasted links** (for videos friends send) work on the library page; they count against the add cap and Shorts links are refused.
- **Resume position** is saved on pause, on end, every ~60 s while playing, and when you leave the page. KV's free tier
  allows ~1000 writes/day, which is plenty for this usage.
- **End of video** shows "Up next in your list" instead of YouTube's suggestions.
- Videos whose uploader disabled embedding show a message with a "Remove" button.
- Everything under `/api` requires `Authorization: Bearer <API_TOKEN>`; the site asks for the token once and keeps it in localStorage.
