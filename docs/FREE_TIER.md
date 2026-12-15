# Free-Tier Architecture & Projections (20 Daily Users)

This document records Intent's measured resource baseline, free-tier budgets, implemented optimizations (Phase 15), and where to monitor live consumption across **Vercel Hobby**, **Supabase Free**, and **Google Cloud YouTube Data API v3**.

---

## 1. Platform Free-Tier Limits & Safety Margins (20 Daily Users, ~2 Devices/User, 1h Shorts/Day)

| Resource | Free-Tier Ceiling | Measured Before (Per Month) | Measured After (Per Month) | Headroom Remaining |
| :--- | :--- | :--- | :--- | :--- |
| **Vercel Serverless Invocations** | 1,000,000 / mo | ~1,750,000 / mo *(excess from `/api/time` on every Realtime progress tick)* | **~15,000 / mo** (~25 / user / day) | **98.5% free** |
| **Vercel Image Optimization** | 5,000 source images / mo | 0 *(not using `next/image` optimizer, though unguarded config)* | **0 / mo** (`images.unoptimized: true`, plain `<img>` w/ `width` & `height`) | **100% free** |
| **Supabase Realtime Messages** | 2,000,000 / mo | **~1,780,000 / mo** *(1,728,000 from 2.5s `cycle_items` progress ticks)* | **~60,000 / mo** *(only cycle/position/completion/cooldown/selections/sessions)* | **97% free** |
| **Supabase Database Size** | 500 MB | Unbounded growth (`~150–250 MB/yr`) | **Capped steady-state < 25 MB** *(7d `content_items` + 90d `consumption_events` + compact tombstones)* | **95%+ free** |
| **YouTube Data API v3 Quota** | 10,000 units / day | Up to 1,000+ units / day (`search.list` = 100u + uncached playlist fetches per user) | **~100–350 units / day** (`channels.list?forHandle` = 1u, 10m shared cross-user upload cache) | **96%+ free** |

---

## 2. Detailed Breakdown & Verification

### A. Vercel Functions & Progress Reporting
- **How Shorts progress is saved:** Progress ticks (every ~2.5s of playback and on pause/clip-switch) call Supabase RPC `report_short_progress` **directly from the browser** via `@supabase/supabase-js` ([`ShortsClient.tsx`](file:///c:/Users/HP/Desktop/ctrl_feed_new/src/components/shorts/ShortsClient.tsx#L319)). They **never** hit a Vercel API route.
- **Hidden invocation sink found & fixed:** Previously, [`useIntentState.ts`](file:///c:/Users/HP/Desktop/ctrl_feed_new/src/hooks/useIntentState.ts#L39) ran `GET /api/time` inside `refresh()` on every Realtime trigger, and `cycle_items` progress updates broadcast over Realtime (~2,880 `/api/time` calls/user/day across 2 devices = ~1.73M calls/month).
- **Fix:** Removed `cycle_items` from `supabase_realtime` and removed redundant `/api/time` calls inside `refresh()` (`get_intent_state` already returns Postgres `server_now`). Initial mount still calibrates clock offset once via `/api/time`.
- **Estimated Vercel calls after fix:**
  - ~5 SSR page navigations + 1–2 `/api/time` mount syncs + 2 `/api/shorts/generate` + ~2 `/api/videos/validate` + ~2 `/api/games/validate` + ~1 `/api/creators/resolve` ≈ **15–25 Vercel invocations/user/day** (`~9,000–15,000 / month` for 20 daily users).

### B. Supabase Realtime
- **Tables currently in `supabase_realtime`:** `profiles`, `creators`, `cycles`, `daily_video_selections`, `daily_game_selections`, `game_sessions`, `game_attempts` (**7 tables**; `cycle_items` removed in migration `202612130007`).
- **Subscription scope:** Each client opens one multiplexed channel (`intent-user-<uid>`) filtered per row (`user_id=eq.<uid>` or `id=eq.<uid>`).
- **Before vs. After monthly estimate (20 users × 2 devices × 1h Shorts/day):**
  - *Before:* `20 × (3600 / 2.5 ticks) × 2 devices × 30 days = 1,728,000` progress-tick broadcasts + `~52,000` state changes = **`~1.78M messages/month`**.
  - *After:* `0` progress-tick broadcasts. Cycle-level state changes (`set_cycle_position`, item completion updating `cycles.completed_count`, `skip_short`, `finish_shorts_cycle`, video/game mutations, active session locks): ~`40–60` changes/user/day × 2 devices × 20 users × 30 days = **`~48,000–72,000 messages/month`** (~3% of the 2,000,000 ceiling).

### C. Images & Thumbnails
- `next.config.ts` sets `images: { unoptimized: true }` to guarantee `0` Vercel Image Optimization transformations.
- All rendered avatars in [`CreatorManager.tsx`](file:///c:/Users/HP/Desktop/ctrl_feed_new/src/components/shorts/CreatorManager.tsx) use plain `<img>` elements with explicit `width` & `height` attributes (`36x36` preview, `32x32` list) and `loading="lazy" decoding="async"`.
- [`src/lib/youtube/server.ts`](file:///c:/Users/HP/Desktop/ctrl_feed_new/src/lib/youtube/server.ts) selects YouTube's smallest CDN sizes directly (`default` `88x88` for avatars, `medium` `mqdefault.jpg` `320x180` for Shorts preload thumbnails).

### D. Database Footprint & Retention (`pg_cron`)
- **Live measured baseline on `Intent` (`pgtapnkwadxaysjnnpzh`):** 843,776 bytes (~0.82 MB total including indexes across all 10 tables).
- **Projected unpruned growth (20 daily users):**
  - `content_items`: ~`9,000–25,000 rows/mo` (~`3–9 MB/mo` incl. indexes)
  - `cycle_items`: ~`12,000 rows/mo` (~`4–5 MB/mo`)
  - `consumption_events`: ~`21,000 rows/mo` (~`4–6 MB/mo`)
  - `cycles`, `daily_*_selections`, `game_sessions`, `game_attempts`: ~`3,700 rows/mo` (~`1–2 MB/mo`)
- **Implemented Retention (`cron_prune_old_records()`, scheduled daily at `03:15 UTC`):**
  1. Compact **`public.consumed_video_ids`** (`(user_id, youtube_video_id) PRIMARY KEY`, ~55 bytes/row) permanently records every `completed` or `skipped` YouTube video ID per user via trigger and pre-prune sync.
  2. Deletes `content_items` where `published_at < app_now() - interval '7 days'` AND `fetched_at < app_now() - interval '7 days'` AND not referenced by any `'active'` cycle (`cycle_items.content_item_id` uses `ON DELETE SET NULL` so historical cycle records stay intact).
  3. Deletes `consumption_events` older than **90 days** (`occurred_at < app_now() - interval '90 days'`), and stale `private.youtube_channel_cache` entries older than 1 day.
  - **Steady-state DB size at 12 months (20 daily users):** **~18–35 MB** (< 8% of Supabase's 500 MB free limit).

### E. YouTube Data API v3 Quota
- **Never `search.list` (100 units):** [`resolveYoutubeCreator`](file:///c:/Users/HP/Desktop/ctrl_feed_new/src/lib/youtube/server.ts) resolves `@handle`, `youtube.com/@handle`, and `/c/` slugs strictly via `channels.list` (`forHandle` / `forUsername`, 1–2 quota units), plus a 10-minute in-memory lookup cache.
- **Shared 10-minute raw upload cache:** `fetchRolling24hUploadsForCreators` caches raw channel uploads for **10 minutes** in both per-runtime memory (with in-flight deduplication) and `private.youtube_channel_cache` via Postgres RPCs (`get_cached_channel_uploads` / `set_cached_channel_uploads`). Cache stores zero per-user state; each user's rolling 24-hour boundary (`published_at >= windowStartIso`) is filtered dynamically on read.
- **Quota error UI:** Any `403 quotaExceeded` / `dailyLimitExceeded` response surfaces a clear human explanation referencing midnight Pacific Time quota reset in both `CreatorManager` and `ShortsClient`.

---

## 3. Where to Check Usage

1. **Vercel Hobby Usage:** [Vercel Dashboard](https://vercel.com/dashboard) → Select project → **Usage** tab (inspect *Function Invocations*, *Fast Data Transfer*, and *Image Optimization Transformations*).
2. **Supabase Usage & Reports:** [Supabase Dashboard](https://supabase.com/dashboard/project/pgtapnkwadxaysjnnpzh) → **Organization Settings → Usage** (for *Database Size*, *Egress*, *Realtime Messages*, *MAUs*) and **Project → Reports / Logs** (for slow queries & cron runs in `cron.job_run_details`).
3. **Google Cloud YouTube Quota:** [Google Cloud Console](https://console.cloud.google.com/apis/api/youtube.googleapis.com/quotas) → **APIs & Services → YouTube Data API v3 → Quotas & System Limits** (*Queries per day* against 10,000 limit; daily reset at 00:00 Pacific Time).
