# AGENTS.md

## Project

K-pop photocard price tracker (Pocamarket → Turso; groups: IVE, aespa, Hearts2Hearts). Live: https://kpop-tracker-six.vercel.app. GitHub: https://github.com/randitorizkypratama/PhotocardKpop.

**Do not `git push` or deploy (`npx vercel --prod`) unless the user explicitly says so.**

## Layout

- Monorepo root: bun workspaces (`apps/*`); scripts delegate via `bun run --cwd apps/kpop-tracker …`
- App: `apps/kpop-tracker` (Nuxt 4.5, Vue 3, Tailwind CSS **v3** pinned as `"tailwindcss": "3"` — never migrate to v4)

## Commands

Run from app dir (`apps/kpop-tracker`) unless noted. Every bash call on this Windows box needs:

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass -Force
```

- Install / add deps: `bun install` / `bun add <pkg>` — **bun only**; `npm install` fails (`Cannot read properties of null (matches)`)
- Dev: `bun run dev` (root or app)
- Build: `npx nuxt build` — if build lock error, kill the PID from the message or set `NUXT_IGNORE_LOCK=1`
- Test: `bun run test` (vitest, `apps/kpop-tracker/tests/`); watch: `npx vitest`
- Smoke test: `bun run smoke [base-url]` — verifies prod endpoints/pages, exits non-zero on failure
- Search index rebuild: `node scripts/rebuild-index.mjs [--resume|--force]` (from `apps/kpop-tracker`) — downloads card images, sharpens them (`sharp` devDep), embeds with CLIP and rewrites `public/search/{index.bin,index.json}`; needs `TURSO_DATABASE_URL`/`TURSO_AUTH_TOKEN` from `.env` **or** the process env (CI has no `.env`). Checkpoint in `.index-checkpoint.json` + `.index-embeddings.bin` (gitignored, cached by the workflow).
- Deploy (only when user permits): **pushing `main` auto-deploys to production** (Vercel↔GitHub, Root Directory = `apps/kpop-tracker`); manual `npx vercel --prod --yes` from `apps/kpop-tracker` is the **rollback** tool when a git build is broken (retry once on "Not authorized", then wait ~10s and verify `/api/releases/timeline`).
- Typecheck: `bun run typecheck` (root delegates to app script `nuxt typecheck` via vue-tsc + typescript). **Must stay at 0 errors.** No lint/format tooling exists.

## Architecture

- `nuxt.config.ts`: `components: [{ path: '~/components', pathPrefix: false, ignore: ['**/ui/**/index.ts', '**/ui/**/interface.ts', '**/ui/**/use*.ts'] }]` — keeps `<Button>`, `<Card>` etc. resolving by filename and avoids NUXT_B3011 collisions. Do not remove `pathPrefix: false` or the ignore globs.
- UI: shadcn-vue on **reka-ui** (not radix-vue), deps in `apps/kpop-tracker/package.json`. Utils: `cn()` at `app/lib/utils.ts` → import as `@/lib/utils`.
- `components.json` → aliases `@/components`, `@/lib`. shadcn-vue CLI is broken here (registry fetch fails); add components by raw JSON: `Invoke-WebRequest https://shadcn-vue.com/r/styles/default/{name}.json` then write files into `app/components/ui/{name}/`.
- `tailwind.config.js` is **ESM** — `import tailwindcssAnimate from 'tailwindcss-animate'` (never `require`). Colors use `hsl(var(--…))` with shadcn vars in `app/assets/css/main.css`; keep custom component classes inside `@layer components` (an extra `}` there breaks the build).
- Pages: `app/pages/{index,browse,collection}.vue` + `app/pages/card/[id].vue`; shared header `app/components/AppHeader.vue` (`back`/`active` props); tab bar `MobileTabBar.vue`.
- Server: `server/api/*` (cards, collection, cron/sync, sync/group, init, exchangerate); DB client `server/utils/turso.ts`; Pocamarket `server/utils/pocamarket.ts`; FX `server/utils/exchangerate.ts`.
- Runtime env (server): `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `NUXT_PUBLIC_API_BASE_URL`, `CRON_SECRET`; example in `.env` / `.env.example` under `apps/kpop-tracker`.

## Data / API notes

- Pocamarket search: `https://pocamarket.com/apis/card/gb/v2/search?q=GROUP&page=1`; GitHub Actions `sync-pocamarket.yml` runs daily at `0 17 * * *` UTC (= 00:00 WIB) and supports manual `workflow_dispatch`.
- Releases: `cards.release_name` comes from matching the card name against the group's MusicBrainz discography (`server/utils/releases/discography.ts`, table `discography`, refreshed by the daily cron — 3 MB requests, 1 req/s limit). Version siblings (Japanese/English/track-video) merge into one entry, earliest date wins. The token list in `server/utils/pocamarket.ts` is only a fallback for when MB is unreachable; `getGroupDiscography` falls back to the stale cache first. `cards_release_name_backup` holds pre-migration labels (rollback).
- `/api/releases/timeline` and `/api/releases/detail` read the discography **first**, so releases with zero photocards still render ("No cards yet"); `app/pages/releases/` is the timeline + album pages. Timeline rows carry an `artwork` field (Apple Music/iTunes via `release_cache`,600×600) with the card image as fallback — render `release.artwork || release.image`. The timeline supports `?group=` / `?type=` filters.
- `/api/sync/status` → `{ last_synced, total, last_run }` from `MAX(cards.updated_at)` — drives the "Synced …" badge in `SiteFooter.vue`. `last_run` reads `sync_log` (one row per Pocamarket sync run: `running` → `ok`/`partial`/`error`); the footer shows an amber/red line when the last run failed, was partial, or stays `running` >15 min.
- Manual calls to `init` need `Authorization: Bearer <CRON_SECRET>` (fail-closed 401 when `CRON_SECRET` is unset).
- **Accounts (per-user)**: `/api/auth/{register,login,logout,me}` — scrypt hashes (`server/utils/password.ts`), DB-backed sessions in `sessions` (random 32-byte token, httpOnly cookie `hp_session`, 30-day TTL, `secure` only in production). Collections are scoped by `collections.user_id`: GET/POST/DELETE on `/api/collection*` all require a session (401 otherwise); writes additionally require an allowed `Origin` (`https://kpop-tracker-six.vercel.app`, `http://localhost:3000`, `http://127.0.0.1:3000` — curl tests must send `-H "Origin: http://localhost:3000"`). The first registered account inherits all pre-login rows (`UPDATE collections SET user_id = … WHERE user_id IS NULL`) **and becomes the admin** (`users.role`; assigned atomically on insert + idempotent backfill in `ensureAuthTables()`). Only the admin can open `/status` (client gate + footer/palette links hidden for others) and call `GET /api/errors` / `GET /api/sync/history` (`requireAdmin`, 403 otherwise). Login/register are capped at 15 attempts / 10 min per IP (`checkAuthAttempt`) on top of the global limits. `ensureAuthTables()` (`server/utils/turso.ts`) creates users/sessions/error_log and swaps the collections unique index to `(user_id, card_id, status)` once per process, so auth works before `/api/init` runs.
- Error monitoring: Nitro `error` hook (`server/plugins/errorlog.ts`) + client reporter (`app/plugins/error-report.client.ts`) → `POST /api/errors` into table `error_log` (self-creating, capped at 500 rows); `GET /api/errors` (admin only) feeds the "Recent errors" panel on `/status`.
- `/api/tiktok/products` and `/api/tiktok/videos` (third-party quota burners) use `requireSameOriginRead`: they accept `Origin` **or** a `Referer` from the allowlist, so the shop page works (browsers send same-origin `Referer` under our Referrer-Policy) while headerless curl gets 403. `/api/tiktok/callback` must stay unguarded (OAuth redirect from TikTok carries neither header).
- All `/api/**` requests are rate-limited in memory (`server/middleware/ratelimit.ts`): 300 reads + 60 writes per minute per IP **per serverless instance** (best-effort; 429 past the budget). Security headers (X-Frame-Options, nosniff, Referrer-Policy, Permissions-Policy, HSTS, partial CSP) come from `nitro.routeRules` in `nuxt.config.ts`.
- Currency: IDR primary; rates from Frankfurter with fallback 17800; price `0` renders as "Tidak tersedia".
- Branding: HIBIKISHOP (`public/hibikishop-logo.png`); outbound POCAMARKET links → `https://pocamarket.com`. Social: Tokopedia/Shopee/TikTok URLs live in `SocialLinks` / footer components; assets under `public/social/`.

## News

- **Weekly recaps.** `.github/workflows/news.yml` (Sunday 20:00 WIB, `0 13 * * 0` UTC) runs the seven-day harvest (`scripts/run-news-pipeline.ts`, up to 30 stories per group by default) and then generates one Gemini recap draft per group with eligible articles (`scripts/run-news-rewrite.ts`). `.github/workflows/news-rewrite.yml` reruns only the recap step, with an optional UTC end date.
- **Tables.** `news_articles` holds harvested rows plus the deterministic `verification_status`/`verification_score` — internal only now. `news_rewrites` holds the AI output; the pipeline writes `status = 'draft'` and only an admin `publish` (`POST /api/news/admin/rewrite/:id`, which also stamps `published_at`) makes a row `published`.
- **Public surface.** `/news` + `/news/[slug]` read published rewrites via `/api/news/articles*`. The old `VERIFIED` tier was removed (`/news/verified`, `/api/news`, `/api/news/[id]`, `/api/news/sources`, `server/utils/news/feed.ts`) — verification still runs and its score is shown per draft in `/admin/news` as context, never as a publish gate.
- **Admin.** `/admin/news` lists `draft` + `approved` recaps (`listRecapsByStatuses`), each with the source article's status/score; actions are publish / approve / edit / reject.
- **Secrets (GitHub Actions).** Required: `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `GEMINI_API_KEYS` (comma-separate keys). Optional: `YOUTUBE_CHANNELS`, `NAVER_CLIENT_ID`, `NAVER_CLIENT_SECRET`.
- **Official videos.** `YOUTUBE_CHANNELS=aespa:UC…,hearts2hearts:UC…,ive:UC…` (channel IDs, never display names) enables official-channel discovery through the public Atom feed (`adapters/youtubeRss.ts`) — **no API key, no quota**. MVs, teasers and Shorts all come through and are stored as `PENDING_VERIFICATION` articles with a video id, so they become normal AI-draft candidates; a published one embeds the player on `/news/[slug]` via the `video` field from `news_evidence.video_id`.
- **Discovery quirks.** Bing News returns 0 items from GitHub runner IPs (the same feed works from a residential IP); Google News is robots-blocked. Korean outlet sitemaps (edaily, joongang, mydaily, sportchosun, xportsnews…) do the heavy lifting.

## Hibiki News video

- Publishing a weekly recap in `/admin/news` dispatches **Hibiki News** (`.github/workflows/hibiki-news.yml`) for its recap week. The workflow waits for the aespa, Hearts2Hearts, and IVE recaps from that same week to be published. Automatic runs for a week are serialized and reuse a cached success marker for identical inputs and renderer code. The marker is saved after the MP4 artifact is uploaded.
- Set `HIBIKI_NEWS_GITHUB_TOKEN` in Vercel's production environment. Use a fine-grained GitHub token scoped to this repository with **Contents: read and write** for repository dispatch. A failed dispatch is logged and publication still succeeds. The manual **Run workflow** option accepts an edition date or inclusive date range in WIB and can recover a missed dispatch. Manual runs select the latest published rewrite per group in the given publication window.
- The manifest job uses the existing `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` Actions secrets. The render job uses the `ELEVENLABS_API_KEY` Actions secret to synthesize Indonesian narration with the Harry preset. Turn off `render_video` for a manifest-only run.
- `tools/hibiki-news` owns the Remotion and Three.js composition, Bun lockfile, and audio/caption preparation. It is separate from the Nuxt workspace and has no dependency on the local Kirou checkout. The Windows render job verifies a 1080 × 1920 H.264/AAC MP4 at 30 fps. The `hibiki-news-episode` artifact contains the MP4, SRT, and source list. TikTok upload is manual.
- To render an exported manifest locally, run these commands from `tools/hibiki-news` with Node, Bun, FFmpeg, and `ELEVENLABS_API_KEY` already available in the environment.

  ```powershell
  bun install --frozen-lockfile
  bun run prepare-episode <manifest.json> out/episode.json
  $publicDir = (Resolve-Path public).Path
  bun run render-episode "--public-dir=$publicDir"
  ```

## Platform quirks

- PowerShell: `$home` is read-only; no `Join-String`; prefer `ConvertFrom-Json` for JSON; use the grep tool over complex quoted regex in bash.
- `bun add` of `@unovis/*` fails (integrity errors) — chart component was abandoned; do not retry without a different approach.
- Two CI workflows exist: `.github/workflows/security-audit.yml` (monthly `bun audit` + manual dispatch — audit only, never deploys) and `.github/workflows/rebuild-index.yml` (Sunday 00:00 UTC + manual `workflow_dispatch`, `force` input) which **does deploy**: it rebuilds the identify index and commits `public/search/*` to `main`. It resumes from a checkpoint kept in `actions/cache` (saved with `if: always()`, skipped when `force`), and its commit step re-syncs onto `origin/main` with a push retry loop because the rebuild takes hours. No ESLint/Prettier/Biome, no pre-commit hooks in this repo.

## Photo Identify Improvements

- Added EXIF orientation handling via `app/lib/exifUtil.ts` to correctly rotate images before processing.
- Implemented bitmap fallback in `app/lib/photoSearch.ts` using `createImageBitmap` with HTMLImageElement fallback for Edge compatibility.
- Updated error handling in `app/pages/identify.vue` to send detailed error reports to `/api/errors`.
- Commits:
  - `b8de576` – EXIF handling.
  - `7d19690` – Detailed error reporting.
  - `9d2d698` – Bitmap fallback implementation.
