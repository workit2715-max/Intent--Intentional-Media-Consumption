# Intent — Intentional Media Consumption

Intent is a backend-enforced web platform built with **Next.js (App Router)**, **TypeScript (strict)**, **Tailwind CSS**, **Supabase**, **Framer Motion (`LazyMotion` + `domAnimation`)**, **next-themes** (cookie SSR), and **vaul**.

It governs three independent bounded systems per authenticated user account (`auth.uid()`):

1. **Shorts (`/shorts`) — Change A + Change B**
   - **Allowed Creators (Change A):** Server-side YouTube channel lookup (`/api/creators/resolve` using server-only `YOUTUBE_API_KEY`, strictly accepting `http/https` on `youtube.com`/`youtu.be`), preview confirmation, active toggle (`creators.is_active`), removal confirm, and immutable active cycle snapshots.
   - **Manual Generation (Change B):** Explicit state machine `NO_CYCLE -> (Generate Now) -> ACTIVE -> COOLDOWN -> READY -> ACTIVE`. Never auto-generates via cron or background tasks. Fetches rolling 24h uploads (`publishedAt >= app_now() - interval '24 hours'`) via uploads playlist `UC… -> UU…` + `videos.list`, classifies honestly (`verified_short` / `likely_short` / `long_video` / `unknown` against YouTube's 3-minute Shorts cap), and records completion at >= 80% watch or playback ended.

2. **Daily Videos (`/videos`)**
   - Maximum **2** selections per local calendar day during `[00:00, 08:00)` in the user's IANA timezone (default `Asia/Kolkata`), then permanently frozen (`SEALED`) until local midnight.
   - Server URL & SSRF validation (`/api/videos/validate`, blocking private/loopback/link-local/metadata IPs & redirects) with honest unsupported-embed reporting (YouTube, Vimeo, Dailymotion, direct MP4/WebM).

3. **Daily Games (`/games`)**
   - Maximum **2** selections per local calendar day during `[00:00, 10:00)` in the user's IANA timezone.
   - **4 shared 10-minute attempts/day**, two-phase launch (`begin_game_launch` -> popup/iframe load -> `confirm_game_launch`, or `cancel_pending_game_launch` on popup block with 0 attempt cost), **1 active session per user across all devices**, and honest external-tab close checks (`win.closed === true` or explicit manual-close instructions).

4. **Settings (`/settings`) & Dashboard (`/`)**
   - IANA timezone switcher, cycle limit (`1–20`, default `10`), cooldown duration (`1, 2, 3, 4, 6, 8, 12, 24h`, default `3h`), preference updates that never mutate active cycles/cooldowns mid-flight, and distinct Desktop (`>=768px`) vs. Mobile (`<768px`) Stitch layouts.

---

## Local Setup

1. Copy environment template and populate keys:
   ```bash
   cp .env.example .env.local
   ```
   Required in `.env.local`:
   - `YOUTUBE_API_KEY` (server-side only; never exposed in client bundles)
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`

2. Install & verify locally:
   ```bash
   npm install
   npm run typecheck
   npm run lint
   npm run test:unit
   npm run build
   ```

---

## Database Migrations & Advisors

Migrations under `supabase/migrations/`:
- `202612090001_initial_schema.sql`: Tables, partial unique indexes, CHECK constraints, SELECT-only RLS policies (`(SELECT auth.uid())`), Realtime publication.
- `202612090002_rpcs_and_cron.sql`: Transactional RPCs with `app_now()` and advisory/row locks + `pg_cron` 1-minute expired-session sweep.
- `202612090003_advisor_fixes.sql`: Relocates `SECURITY DEFINER` RPC bodies to non-exposed schema `private`, exposes `SECURITY INVOKER` `public.*` wrappers, and revokes `PUBLIC`/`anon` execute permissions.

> **Important (Option B SQL Test Suite):** `tests/db/time_travel_and_rls_suite.sql` overrides `public.app_now()` inside a rolled-back / test environment to verify 24h rolling boundaries, DST transitions, and parallel concurrency locks. **Run it ONLY on a disposable test Supabase project — never on production `Intent` (`pgtapnkwadxaysjnnpzh`).**

---

## Auth Setup Notes

- **Google Sign-In (Primary)** is configured on `/login` using PKCE (`signInWithOAuth({ provider: "google", options: { redirectTo: "${origin}/auth/callback", queryParams: { prompt: "select_account" } } })`), always prompting the Google account chooser. The Google OAuth Client ID and Client Secret live strictly inside **Supabase Dashboard -> Authentication -> Providers -> Google** (never in `.env.local` or frontend code).
- **Email Magic Link (Fallback)** remains available behind the secondary `"Use an email link instead"` toggle on `/login` (`/auth/callback`, `/auth/confirm`, `/auth/signout`).
- **Identity Linking:** Supabase Auth's default verified-email identity linking attaches a Google OAuth login with a matching verified email to the existing `auth.users` account so creators, cycles, selections, and settings carry over without creating duplicate profiles (`private.handle_new_user()` uses `ON CONFLICT (id) DO NOTHING`).
- In Supabase Dashboard -> **Authentication -> Settings**, you may enable **Leaked Password Protection** if you ever enable password sign-ins later (currently flagged only as a Dashboard Auth setting advisory).
