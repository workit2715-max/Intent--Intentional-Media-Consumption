# Intent — Rules & Overrides Compliance Matrix

Authority: [/docs/RULES.md](file:///c:/Users/HP/Desktop/ctrl_feed_new/docs/RULES.md) + Section 2 Overrides (`Change A` & `Change B`).  
Last audited: 2026-12-16 against migrations `0001`–`0010` and current `src/` + `tests/`.

---

## 1. Core Principles

| ID | Rule Summary | Where Implemented | How Tested | Status |
|----|--------------|-------------------|------------|--------|
| 1.1 | Encourage intentional consumption rather than unlimited scrolling/gaming | Bounded Shorts cycles + cooldowns, daily selection windows, 10m game sessions (`supabase/migrations/202612090001_initial_schema.sql`, `202612090002_rpcs_and_cron.sql`, UI routes) | `tests/e2e/phase9-regressions.spec.ts`, `tests/e2e/phase10-regressions.spec.ts`, `tests/e2e/phase12-regressions.spec.ts` | PASS |
| 1.2 | Shorts, daily videos, and games operate as three independent systems | Separate domain tables (`cycles`/`cycle_items`, `daily_video_selections`, `daily_game_selections`/`game_attempts`/`game_sessions`) & separate RPCs | `tests/db/time_travel_and_rls_suite.sql`, `tests/unit/dashboard.test.tsx`, `tests/e2e/phase14-videos-playback.spec.ts` | PASS |
| 1.3 | Each system has own limits, selection windows, history, and restrictions | Distinct columns, CHECKs, unique indexes per domain + append-only `consumption_events` | `tests/db/time_travel_and_rls_suite.sql`, `supabase/migrations/202612130009_security_lockdown_batch_b.sql` | PASS |
| 1.4 | Completing/exhausting/locking one system must not change limits of another | Domain RPCs touch only their own tables & `consumption_events` | `tests/db/time_travel_and_rls_suite.sql`, `tests/e2e/phase14-videos-playback.spec.ts` | PASS |
| 1.5 | All restrictions enforced by backend, not frontend timers/UI | `SECURITY DEFINER` RPCs in `private.*` (`search_path=""`) + RLS + partial unique indexes + CHECK constraints | `tests/db/time_travel_and_rls_suite.sql` | PASS |
| 1.6 | Restrictions remain consistent across devices using same account | Account-scoped Postgres state + Supabase Realtime + `visibilitychange`/`focus`/`online` refetch (`src/hooks/useIntentState.ts`) | `tests/e2e/phase12-regressions.spec.ts`, `tests/e2e/phase15-free-tier.spec.ts` | PASS |
| 1.7 | Refresh, close, cross-device login, or reconnect must not reset limits | Persistent Postgres state + idempotent resume across reload/signout | `tests/e2e/mobile-390-flows.spec.ts`, `tests/e2e/phase12-regressions.spec.ts`, `tests/e2e/phase13-google-auth.spec.ts` | PASS |
| 1.8 | Never fabricate content, stats, completion, or remaining allowances | Server-derived `get_intent_state` counts + honest empty/error/unsupported states | `tests/unit/shorts.test.tsx`, `tests/unit/dashboard.test.tsx`, `tests/unit/games.test.tsx` | PASS |

---

## 2. Shorts Consumption Rules (+ Change A & Change B)

### Content Eligibility & Creator Management (Change A)
| ID | Rule Summary | Where Implemented | How Tested | Status |
|----|--------------|-------------------|------------|--------|
| 2.1.1 | Users can add YouTube creators to allowed-creators list | `creators` table + `POST /api/creators/resolve` + `add_creator` RPC + `src/components/shorts/CreatorManager.tsx` | `tests/unit/shorts.test.tsx`, `tests/db/time_travel_and_rls_suite.sql` | PASS |
| 2.1.2 | Only active, approved creators contribute to Shorts feed | `creators.is_active = true` filter in `src/app/api/shorts/generate/route.ts` | `tests/unit/shorts.test.tsx`, `tests/db/time_travel_and_rls_suite.sql` | PASS |
| 2.1.3 | Fetch eligible uploads from rolling 24h immediately preceding generation | `publishedAt >= app_now() - interval '24 hours'` via `UC…` → `UU…` uploads playlist (`src/lib/youtube/server.ts`, `generate_shorts_cycle`) | `tests/unit/youtubeQuotaAndCache.test.ts`, `tests/db/time_travel_and_rls_suite.sql` | PASS |
| 2.1.4 | All eligible content enters content pool; cycle limit does not restrict retrieval | `content_items` + `generate_shorts_cycle` stores full pool and snapshots `LEAST(limit, available)` | `tests/db/time_travel_and_rls_suite.sql` | PASS |
| 2.1.5 | Account for uncertain Short classification; never mislabel unknown/likely as verified | `content_items.classification` (`verified_short`, `likely_short`, `long_video`, `unknown`) + honest UI badges (`src/lib/youtube/classifier.ts`) | `tests/unit/youtubeClassifier.test.ts`, `tests/unit/shorts.test.tsx` | PASS |
| 2.1.6 | Completed & explicitly skipped content never repeats in subsequent cycles | `content_items.completed_at`/`skipped_at` + durable `consumed_video_ids` backfill across 7-day retention pruning (`202612130007`, `202612130008`) | `tests/db/phase15_retention_and_realtime.sql`, `tests/e2e/phase12-regressions.spec.ts` | PASS |
| 2.1.7 | Unreached pending content remains available within rolling 24h window | Eligible pool selects `completed_at IS NULL AND skipped_at IS NULL AND published_at >= v_now - interval '24 hours'` | `tests/e2e/phase10-regressions.spec.ts`, `tests/e2e/phase12-regressions.spec.ts` | PASS |
| CA.1 | Server-only YouTube resolution, preview, toggle/remove, empty state, strict `youtube.com`/`youtu.be` input check | `src/app/api/creators/resolve/route.ts`, `src/lib/youtube/server.ts` (`YOUTUBE_API_KEY` server-only), `CreatorManager.tsx` | `tests/unit/shorts.test.tsx`, `tests/unit/securityBundle.test.ts`, `tests/e2e/phase8-security-headers-and-auth.spec.ts` | PASS |
| CA.2 | Toggling/removing creators must not alter an already generated cycle snapshot | Immutable `cycle_items` snapshot created in `generate_shorts_cycle` | `tests/db/time_travel_and_rls_suite.sql` | PASS |

### Consumption Cycles & Manual Generate Now (Change B)
| ID | Rule Summary | Where Implemented | How Tested | Status |
|----|--------------|-------------------|------------|--------|
| 2.2.1 | Configurable limit 1 to 20 Shorts | `profiles.cycle_limit CHECK (cycle_limit BETWEEN 1 AND 20)` + `update_preferences` | `tests/db/time_travel_and_rls_suite.sql`, `tests/unit/settings.test.tsx` | PASS |
| 2.2.2 | Default cycle limit is 10 resolved Shorts | `profiles.cycle_limit DEFAULT 10` | `supabase/migrations/202612090001_initial_schema.sql` | PASS |
| 2.2.3 | Cycle limit caps resolved (`completed + skipped`) Shorts, not fetched items | `cycles.target_count = LEAST(profile.cycle_limit, available_count)` (`202612110006`) | `tests/e2e/phase12-regressions.spec.ts` | PASS |
| 2.2.4 | Opening a Short without threshold or explicit skip does not count | `report_short_progress` (coverage check) + `skip_short` | `tests/unit/coverageTracker.test.ts`, `tests/e2e/phase10-regressions.spec.ts`, `tests/e2e/phase12-regressions.spec.ts` | PASS |
| 2.2.5 | Completion at >= 80% real played coverage (`coverageTracker.ts`); explicit skip consumes as `skipped`; `Prev` rewatch upgrades `skipped` → `completed` without double-counting; manual `Finish anyway` marks current unresolved item `skipped` & leaves unreached items in pool | `report_short_progress_impl`, `skip_short_impl`, `finish_shorts_cycle_impl` (`202612090005`, `202612110006`, `202612130010`) + `ShortsClient.tsx` | `tests/unit/coverageTracker.test.ts`, `tests/e2e/phase10-regressions.spec.ts`, `tests/e2e/phase12-regressions.spec.ts`, `tests/e2e/mobile-390-flows.spec.ts` | PASS |
| 2.2.6 | Only one active Shorts cycle per user at a time | Partial unique index `idx_cycles_one_active_per_user` (`WHERE status = 'active'`) + `FOR UPDATE` locking | `tests/db/time_travel_and_rls_suite.sql` | PASS |
| 2.2.7 | Leaving unfinished cycle resumes same cycle at saved position | `cycles.current_index` + `set_cycle_position` (`202612130010`) | `tests/e2e/phase9-regressions.spec.ts`, `tests/e2e/mobile-390-flows.spec.ts` | PASS |
| 2.2.8 | Refreshing page must not create new cycle or reset progress | Persisted `cycles`/`cycle_items` loaded via `get_intent_state` | `tests/e2e/phase12-regressions.spec.ts`, `tests/e2e/mobile-390-flows.spec.ts` | PASS |
| 2.2.9 | Generated cycle retains original snapshot during playback | Immutable `cycle_items` snapshot | `tests/db/time_travel_and_rls_suite.sql` | PASS |
| 2.2.10 | Fewer eligible Shorts than limit shows actual available count; never fakes full cycle | `target_count = actual_count` + `Result Summary` screen | `tests/e2e/phase9-regressions.spec.ts` | PASS |
| CB.1 | Manual-only state machine (`NO_CYCLE` → `ACTIVE` → `COOLDOWN` → `READY` → `ACTIVE`), persistent `READY`, no auto-generation | `get_intent_state` lazy expiry + `generate_shorts_cycle` RPC | `tests/db/time_travel_and_rls_suite.sql` | PASS |
| CB.2 | Result Summary before playback, zero-content creates no cycle/cooldown, idempotency key prevents duplicate cycles | `generate_shorts_cycle(p_items, p_idempotency_key)` + `ShortsClient.tsx` | `tests/db/time_travel_and_rls_suite.sql`, `tests/e2e/phase12-regressions.spec.ts` | PASS |

### Consumption Modes
| ID | Rule Summary | Where Implemented | How Tested | Status |
|----|--------------|-------------------|------------|--------|
| 2.3.1 | Modes: Shorts Only (`shorts_only`), Videos Only (`videos_only`), Mixed Feed (`mixed`) | `profiles.feed_mode` CHECK constraint + server filtering in `generate_shorts_cycle_impl` | `tests/unit/shorts.test.tsx`, `tests/db/time_travel_and_rls_suite.sql` | PASS |

### Cooldown Rules
| ID | Rule Summary | Where Implemented | How Tested | Status |
|----|--------------|-------------------|------------|--------|
| 2.4.1–2.4.7 | Cycle completion (via target reached or explicit `finish_shorts_cycle`) enters cooldown, snapshots `cooldown_hours` (`{1,2,3,4,6,8,12,24}`, default `3`), and preserves active cooldown across later settings edits | `report_short_progress_impl`, `skip_short_impl`, `finish_shorts_cycle_impl`, `profiles.cooldown_hours` CHECK + `cycles.cooldown_hours_snapshot` | `tests/db/time_travel_and_rls_suite.sql`, `tests/e2e/phase10-regressions.spec.ts`, `tests/e2e/phase12-regressions.spec.ts` | PASS |
| 2.4.8–2.4.9 | Fixed server-calculated expiry timestamp (`cooldown_until`), synced across devices without browser clock dependency | `cooldown_until = v_now + make_interval(hours => v_cooldown_hours)` + `ServerClock` (`/api/time`) | `tests/unit/clock.test.ts`, `tests/db/time_travel_and_rls_suite.sql`, `tests/e2e/phase2-auth-and-time.spec.ts` | PASS |

---

## 3. Daily Video Consumption Rules

| ID | Rule Summary | Where Implemented | How Tested | Status |
|----|--------------|-------------------|------------|--------|
| 3.1–3.3 | Independent from Shorts; optional 0, 1, or max 2 videos per local calendar day | `daily_video_selections` + `(user_id, local_date, slot_index IN (1,2))` unique constraint + `upsert_daily_video_impl` | `tests/db/time_travel_and_rls_suite.sql`, `tests/unit/videos.test.tsx` | PASS |
| 3.4–3.7 | `00:00–08:00` selection window in user's IANA timezone, freezes at `08:00`, resets at local midnight | SQL `local_time_now` / `local_today` in `upsert_daily_video_impl` / `delete_daily_video_impl` | `tests/db/time_travel_and_rls_suite.sql`, `tests/unit/viewModels.test.ts` | PASS |
| 3.8–3.12 | Multi-provider embedded playback (YouTube, Vimeo, Dailymotion), SSRF/embeddability validation (`/api/videos/validate`), honest unsupported state with external link fallback, zero cross-domain side effects | `src/lib/videos/validate.ts`, `src/components/videos/DailyVideoPlayer.tsx`, `VideosClient.tsx`, CSP `frame-src` | `tests/unit/ssrfAndVideos.test.ts`, `tests/unit/videos.test.tsx`, `tests/e2e/phase14-videos-playback.spec.ts`, `tests/e2e/phase14b-videos-controls.spec.ts` | PASS |

---

## 4. Daily Games Consumption Rules

### Game Selection & Usage Limits
| ID | Rule Summary | Where Implemented | How Tested | Status |
|----|--------------|-------------------|------------|--------|
| 4.1.1–4.1.9 | Independent from Shorts/Videos; max 2 games; `00:00–10:00` local window; permanently frozen at `10:00`; midnight reset; Poki/NYT presets + URL/SSRF validation (`/api/games/validate`) | `daily_game_selections`, `upsert_daily_game_impl`, `delete_daily_game_impl`, `src/lib/games/validate.ts`, `src/lib/games/presets.ts` | `tests/db/time_travel_and_rls_suite.sql`, `tests/unit/gamesValidate.test.ts`, `tests/unit/viewModels.test.ts` | PASS |
| 4.2.1–4.2.7 | 4 shared 10-minute attempts per local day across both games; two-phase launch (`begin_game_launch` → `confirm_game_launch`); blocked popups cancel pending session without consuming attempt; early leave does not restore attempt | `game_attempts` (`attempt_number BETWEEN 1 AND 4`), `game_sessions`, `begin_game_launch_impl`, `cancel_pending_game_launch_impl`, `confirm_game_launch_impl`, `end_game_session_impl` | `tests/db/time_travel_and_rls_suite.sql`, `tests/unit/games.test.tsx`, `tests/e2e/phase9-regressions.spec.ts` | PASS |
| 4.2.8–4.2.11 | Continuous server-time countdown across tabs/refresh/offline; one active session per account globally across devices | `idx_game_sessions_one_open_per_user`, `ServerClock` + `subscribeSharedClock`, Realtime sync | `tests/unit/games.test.tsx`, `tests/db/time_travel_and_rls_suite.sql`, `tests/e2e/games-tab-close.spec.ts` | PASS |

### Expiration Rules
| ID | Rule Summary | Where Implemented | How Tested | Status |
|----|--------------|-------------------|------------|--------|
| 4.3.1–4.3.6 | Inline iframe unmounts on expiry; external tab attempts `close()` ONLY for curated preset hosts (`isCuratedGameHost`) and verifies `!wasClosedBefore && opened.closed === true` before claiming closed; custom URLs launch isolated with `noopener,noreferrer` and show manual close from start; lazy expiry + `pg_cron` `cron_sweep_expired_game_sessions` | `GamesClient.tsx`, `src/lib/games/presets.ts`, `src/lib/audio/gameAlarm.ts`, `supabase/migrations/202612090002_rpcs_and_cron.sql` | `tests/unit/games.test.tsx`, `tests/unit/gameAlarm.test.ts`, `tests/e2e/games-tab-close.spec.ts`, `tests/e2e/phase9-regressions.spec.ts` | PASS |

---

## 5. Cross-Device, Time & Security Rules (Sections 5–9)

| ID | Rule Summary | Where Implemented | How Tested | Status |
|----|--------------|-------------------|------------|--------|
| 5.1–5.9 | `auth.uid()` scoping, Realtime cross-device sync (without per-tick `cycles` broadcast), logout/reload persistence | `src/hooks/useIntentState.ts`, `202612130010`, `src/app/auth/*` | `tests/db/phase15_retention_and_realtime.sql`, `tests/e2e/phase13-google-auth.spec.ts`, `tests/e2e/phase15-free-tier.spec.ts` | PASS |
| 6.1–6.7 | UTC storage, IANA timezone windows (default `Asia/Kolkata`), `app_now()` server authority (`pg_catalog.now()` on Intent), `/api/time` calibration | `src/lib/clock.ts`, `src/app/api/time/route.ts`, SQL migrations | `tests/unit/clock.test.ts`, `tests/db/time_travel_and_rls_suite.sql`, `tests/e2e/phase2-auth-and-time.spec.ts` | PASS |
| 7.1–7.14 | RLS enabled on all 11 `public` tables (`private.youtube_channel_cache` unexposed), `FOR UPDATE` locking, client bundle clean of secrets, SSRF guard (DNS + reserved ranges + ports 80/443 + resolved IP fetch), sandboxed iframes + tight CSP (`frame-src`, HSTS, `X-Frame-Options: DENY`), no test routes in build | `next.config.ts`, `src/lib/security/ssrf.ts`, `src/lib/security/urls.ts`, `src/lib/security/errors.ts`, RLS policies & `202612130009` | `tests/unit/securityBatchA.test.ts`, `tests/unit/securityBundle.test.ts`, `tests/unit/ssrfAndVideos.test.ts`, `tests/e2e/phase8-security-headers-and-auth.spec.ts`, `tests/db/time_travel_and_rls_suite.sql` | PASS |
| 8.1–8.9 | Truthful allowances, no auto-completion, `consumption_events` audit log with 90-day `pg_cron` retention | Domain RPCs + `consumption_events` + `cron_prune_old_records` | `tests/db/phase15_retention_and_realtime.sql`, `tests/e2e/phase12-regressions.spec.ts`, `tests/e2e/phase10-regressions.spec.ts` | PASS |
| 9.1–9.7 | Strict domain isolation across Shorts, Daily Videos, Daily Games; shared Auth, Realtime, and server time | Separate domain RPCs & constraints | `tests/db/time_travel_and_rls_suite.sql`, `tests/e2e/phase14-videos-playback.spec.ts`, `tests/e2e/mobile-390-flows.spec.ts` | PASS |
