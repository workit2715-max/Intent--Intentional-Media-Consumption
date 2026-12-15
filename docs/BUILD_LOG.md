# Intent — Build Log

## Phase 0 — Sources of Truth, Design Inventory & Compliance Plan
**Date:** 2026-12-09  
**What was completed:**
- Verified `/docs/RULES.md` (170 lines, Sections 1–9) and `.env.local` keys (`YOUTUBE_API_KEY`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`).
- Listed all 16 screens in Stitch project `Intent Media Consumption Dashboard` (`projects/12157258696174646750`) via Stitch MCP and fetched HTML/CSS for all 16 screens.
- Documented screen inventory, extracted design tokens, and Change A/B overrides in `/docs/DESIGN_INVENTORY.md`.
- Created the rule-by-rule compliance matrix in `/docs/COMPLIANCE.md`.

**Notes / Blockers observed:**
- Stitch MCP returned `"screenshot": {}` (empty screenshot object) for all 16 screen objects; full HTML/CSS (`htmlCode`) was retrieved for every screen.
- Supabase MCP tools are not yet visible in the current conversation's active MCP tool list (`.agents/mcp_config.json` currently lists only `stitch`). Phase 1 (Next.js scaffold, tokens, theme, motion, navigation/layout shells) does not require Supabase MCP, while Phase 2 (database schema, RLS, RPCs, advisors) will require the Supabase MCP connection to be active in this session.

## Phase 1 — Project Scaffold, Design Tokens, Theme, Motion & Layout Shells
**Date:** 2026-12-09  
**What was built:**
- Project scaffolded with Next.js 15.5.29 (App Router), TypeScript strict (`noUncheckedIndexedAccess`), Tailwind CSS 3.4, Framer Motion (`LazyMotion` + `domAnimation`), `next-themes` + cookie SSR sync (`intent-theme`), `next/font/google` (`Crimson Pro`, `Inter`, `Source Code Pro` with `display: "swap"`), and `vaul` (`BottomSheet`).
- Single token source in `src/styles/tokens.ts` wired into `tailwind.config.ts` matching all Stitch light/dark colors (including plum-charcoal `#1B1620` for Shorts dark and espresso `#1F1812` for Videos dark, zero `#000000`), radii (`card: 20px`), spacing, typography, and motion durations (`150 / 250 / 400ms`).
- Separate Desktop (`>=768px` sticky top nav, 12-col grid, `20px`-radius cards) and Mobile (`<768px` minimal top bar, floating pill bottom dock with section-accent active expansion, full-bleed layout, drag-to-dismiss `BottomSheet`) shells across `/`, `/shorts`, `/videos`, `/games`, `/settings`.
- `.env.example` created and `.gitignore` configured to exclude `.env.local`.

**Tests & Gate Verification:**
- `npm run typecheck` (`tsc --noEmit`): PASS (0 errors)
- `npm run lint` (`next lint`): PASS (0 warnings/errors)
- `npm run test:unit` (`vitest run`): PASS (`tests/unit/tokens.test.ts` + `tests/unit/shell.test.tsx`, 8/8 tests)
- `npm run build` (`next build`): PASS (103 kB shared JS, 163 kB per route)
- `npx playwright test --project=desktop-chrome`: PASS (6/6 tests across `390px`, `768px`, `1440px` in light & dark themes, zero console/network/hydration errors, SSR dark cookie zero-flash verified, Vaul bottom sheet verified, keyboard navigation verified).

**Failures found & fixed during Phase 1 Gate:**
1. Importing `THEME_COOKIE_NAME` from `"use client"` `ThemeProvider.tsx` caused RSC `cookies().get(...)` to receive a client-reference proxy instead of `"intent-theme"`. Fixed by moving `THEME_COOKIE_NAME` into `src/styles/tokens.ts`.
2. `/favicon.ico` returned 404 in headless browser console checks. Fixed by adding `public/icon.svg` and `metadata.icons`. (Note: placing `icon.svg` in `src/app/` hit a Next 15 metadata route build invariant, resolved cleanly by placing it in `public/icon.svg`.)
3. `SectionPlaceholder` dark card surfaces on `/videos` used neutral gray instead of warm espresso `videos-card`; updated to section-aware card tokens.

**Visual Comparison vs. Stitch Shell:**
- Verified Desktop (`1440px` & `768px`) top nav bar, active pill highlight, sun/moon toggle, initials badge, `Crimson Pro` display heading, and `20px` card radii match Stitch desktop shells.
- Verified Mobile (`390px`) minimal header, full-bleed layout, floating pill bottom dock with active label expansion in section accents (Shorts coral, Videos gold, Games violet), and plum-charcoal/espresso dark mode surfaces match Stitch mobile shells.
- Reminder: Stitch MCP `screenshot` fields were `{}` on the project screens, so comparison was verified directly against the fetched Stitch HTML/CSS.

**Phase 2 Update (Supabase Connected & Verified):**
- **Status:** `COMPLETED (Gate PASSED — Advisor Clean on Intent; Option B DB Suite Pending Non-Production Test Ref)`
- Applied migrations to `Intent` (`pgtapnkwadxaysjnnpzh`): `202612090001_initial_schema`, `202612090002_rpcs_and_cron`, `202612090003_advisor_fixes` (relocated `SECURITY DEFINER` RPC bodies into unexposed `private` schema with `SECURITY INVOKER` `public` wrappers; revoked `PUBLIC` and `anon` execute permissions).
- Implemented `src/lib/supabase/{client,server,middleware}.ts`, `src/middleware.ts`, `src/app/api/time/route.ts`, `src/lib/clock.ts`, `src/hooks/useIntentState.ts`, `src/lib/intent/serverState.ts`, `src/app/login/page.tsx` (Email Magic Link only), `src/app/auth/{callback,confirm,signout}/route.ts`, and `tests/db/time_travel_and_rls_suite.sql` (held strictly for separate non-production Option B test project).
- **Supabase Security & Performance Advisors:** `0` SQL security findings (`0028` & `0029` fixed; only Dashboard Auth `auth_leaked_password_protection` noted). `0` performance warnings/errors (13 `INFO` `unused_index` on empty tables).
- **Tests:** `tsc --noEmit` PASS, `next lint` PASS, `vitest run` PASS (3 files, 11/11), `next build` PASS, Playwright `phase2-auth-and-time.spec.ts` PASS (6/6 across `390px`/`768px`/`1440px` light & dark).

## Phase 3 — Dashboard Overview (Desktop & Mobile)
- **Date:** 2026-12-09
- **Built:**
  - `src/lib/intent/viewModels.ts` (DST-safe IANA timezone window calculator + `buildDashboardViewModel` with exact server-calibrated COOLDOWN->READY switching and zero fabricated counts).
  - `src/components/dashboard/DashboardClient.tsx` + wired `src/app/page.tsx` via `getServerIntentState()`.
  - Distinct Desktop (`>=768px` 12-col editorial grid, 3 cards, glassmorphic limits overlay dialog) and Mobile (`<768px` interactive concentric progress rings, focus selector pills, full-bleed hairline system rows, Vaul cycle snapshot bottom sheet).
- **Verified:** Stitch Dashboard screens (`node_13445799951632899630`, `node_15277288094231025650`) fetched via MCP; `tests/unit/viewModels.test.ts` + `tests/unit/dashboard.test.tsx` PASS; `tsc`, `next lint`, `next build` PASS.

## Phase 4 — Shorts Section (+ Change A Creator Manager & Change B Manual Cycle)
- **Date:** 2026-12-09
- **Built:**
  - `src/lib/youtube/server.ts` (server-only `YOUTUBE_API_KEY`, strict `http/https` + `youtube.com`/`youtu.be` host sanitizer, `UC->UU` uploads playlist + batched `videos.list` rolling 24h fetch, honest Shorts classification `verified_short | likely_short | long_video | unknown` against YouTube's 180s cap).
  - `src/app/api/creators/resolve/route.ts` & `src/app/api/shorts/generate/route.ts`.
  - `src/components/shorts/CreatorManager.tsx`, `src/components/shorts/ShortsClient.tsx`, wired `src/app/shorts/page.tsx` (`NO_CYCLE`, `GENERATING`, `RESULT_SUMMARY`, 0-content empty state, `ACTIVE` 9:16 dark player with `postMessage` threshold tracking, `COOLDOWN`, `READY`, Desktop right glass panel + Mobile top-right chip Vaul drawer).
- **Verified:** Stitch Shorts screens (`node_15283947707162455921`, `node_5219542814072519093`, `node_12223048501062555903`, `node_14404334497054266682`) fetched via MCP; `tests/unit/youtubeClassifier.test.ts` + `tests/unit/shorts.test.tsx` PASS; `tsc`, `next lint`, `next build` PASS.

## Phase 5 — Daily Videos (00:00–08:00 Local Window, Max 2)
- **Date:** 2026-12-09
- **Built:**
  - `src/lib/security/ssrf.ts` (IPv4/IPv6 loopback/private/CGNAT/link-local/metadata blocking + DNS resolution + manual redirect hop validation + byte/timeout caps).
  - `src/lib/videos/validate.ts` & `src/app/api/videos/validate/route.ts` (YouTube/Vimeo/Dailymotion/MP4 validation + honest unsupported embed explanation).
  - `src/components/videos/VideosClient.tsx` & wired `src/app/videos/page.tsx` (Desktop 12AM–8AM timeline + two 16:9 theater cards with sandboxed iframes; Mobile semicircular sunrise dial + perforated ticket rows + Vaul ticket sheet; sealed/frozen UI after `8:00 AM`).
- **Verified:** Stitch Videos screens (`node_8892161782035384418`, `node_15224909590269935313`, `node_15968116101536079413`, `node_4712724001151667974`) fetched via MCP; `tests/unit/ssrfAndVideos.test.ts` + `tests/unit/videos.test.tsx` PASS.

## Phase 6 — Daily Games (00:00–10:00 Local, Max 2, 4 Shared 10m Attempts, 1 Active Session)
- **Date:** 2026-12-09
- **Built:**
  - `src/lib/games/presets.ts`, `src/lib/games/validate.ts`, `src/app/api/games/validate/route.ts`.
  - `src/components/games/GamesClient.tsx` & wired `src/app/games/page.tsx` (Desktop attempt token strip + 2 game cards + curated/URL picker; Mobile 4 coin-token tray + poster carousel + full-screen 10:00 ring; two-phase launch cancelling blocked popups at 0 cost; single active session cross-device lock; `win.closed === true` check + manual close guidance).
- **Verified:** Stitch Games screens (`node_14368429530904270056`, `node_16608668597366911514`, `node_6909776065110012593`, `node_3570614294119669742`) fetched via MCP; `tests/unit/gamesValidate.test.ts` + `tests/unit/games.test.tsx` PASS.

## Phase 7 — Settings Preferences
- **Date:** 2026-12-09
- **Built:**
  - `src/components/settings/SettingsClient.tsx` & wired `src/app/settings/page.tsx` (Desktop timezone select, 1–20 slider, 1–24h cooldown pills, Sign Out; Mobile grouped list, Vaul timezone picker sheet, +/- stepper, scrollable cooldown chips).
- **Verified:** Stitch Settings screens (`node_2460770288109070075`, `node_642873032854542341`) fetched via MCP; `tests/unit/settings.test.tsx` PASS.

## Phase 8 — Final Security, Build & Public E2E Verification
- **Date:** 2026-12-09
- **Verified:**
  - `npm run typecheck`: PASS (`0` TypeScript errors).
  - `npm run lint`: PASS (`0` ESLint errors/warnings).
  - `npm run test:unit`: PASS (`13` files, `37` tests passed).
  - `npm run build`: PASS (`15` routes; shared JS `103 kB`; zero client secret leaks verified in `tests/unit/securityBundle.test.ts` and `tests/e2e/phase8-security-headers-and-auth.spec.ts`).
  - `npx playwright test tests/e2e/phase2-auth-and-time.spec.ts tests/e2e/phase8-security-headers-and-auth.spec.ts --project=desktop-chrome`: PASS (`9/9` passed across `390px`/`768px`/`1440px` light & dark, CSP/security headers, `/api/time`, `/login`, 401 unauthenticated API gates).
  - Supabase Security Advisor on `Intent` (`pgtapnkwadxaysjnnpzh`): `0` SQL security findings (`0028`/`0029` clean; only Auth Dashboard `auth_leaked_password_protection` remaining). Performance Advisor: `0` warnings/errors (`13` INFO `unused_index` on unused tables).
- **External User Dependencies (Not Run on Production Without Credentials/Separate Test Ref):**
  - `tests/db/time_travel_and_rls_suite.sql` & `tests/e2e/phase1-shell.spec.ts` (authenticated routes): User pasted production ref `pgtapnkwadxaysjnnpzh` as Option B test ref while explicitly directing never to run destructive/time-travel SQL on `Intent`, and Magic Link OTP requires real email login. Created `README.md` with exact Option B setup instructions.

## Phase 9 — UX Fixes, YouTube IFrame Autoplay, Games Expiry/Alarm & Dead-Control Audit
- **Date:** 2026-12-09
- **Database & Test Environment (`Intent_test` / `cnvwbptmznbspwfqcldb`, strictly isolated from production `Intent`):**
  - Applied `supabase/migrations/202612090001_initial_schema.sql`, `202612090002_rpcs_and_cron.sql`, `202612090003_advisor_fixes.sql`, and new `202612090004_phase9_preferences_and_progress.sql` (`autoplay_next_short`, `alarm_enabled`, `alarm_volume`, `save_cycle_item_progress`, `finish_shorts_cycle`, 7-arg `update_preferences`) to `Intent_test` ONLY (`cnvwbptmznbspwfqcldb`).
  - Executed `tests/db/time_travel_and_rls_suite.sql` + Phase 9 SQL assertions via `supabase_mcp` on `Intent_test` (`cnvwbptmznbspwfqcldb`) and restored `public.app_now()` to `pg_catalog.now()`. Fixed `jsonb_typeof(v_res -> 'games' -> 'open_session') = 'null'` assertion in `tests/db/time_travel_and_rls_suite.sql`.
  - Supabase Security Advisor on `Intent_test` (`cnvwbptmznbspwfqcldb`): `0` SQL security findings (`lints: []`). Performance Advisor: `0` warnings/errors (`13` INFO unused indexes).
  - Created seeded Playwright auth flow (`tests/e2e/auth.setup.ts` + gitignored `playwright/.auth/user.json`) and dedicated `scripts/playwright-webserver.mjs` serving `.next-test` on port `3100` pointing strictly to `Intent_test`.
- **Reproduced & Fixed (Items 1–7):**
  - **Item 1 & 7 (Games stuck expired UI, Desktop Play & Web Audio Alarm):** Fixed `GamesClient.tsx` where `latestSession?.status === "expired"` kept the expired overlay permanently stuck when clicking `"Back to Daily games"`; added `dismissedExpiredIds` (persisted per session), `router.push("/games")`, secondary `"I've closed the tab"` dismiss button (never claiming browser tab closed unless `win.closed === true`), Desktop `"Play · N of 4 left"` cards + active 10:00 ring + disabled reasons, and `src/lib/audio/gameAlarm.ts` (`GameSessionAlarmController`) scheduling ~20s Web Audio tones on `audioCtx.currentTime` at `expires_at` from user launch gesture + `"Stop alarm"` button + `navigator.vibrate` + launch-gesture `Notification.requestPermission()`.
  - **Item 2 & 3 (Shorts Mobile inset layout & zero video overlays):** Moved all Shorts controls, creator/title, percentage, and verification badges off the video box; inset mobile 9:16 player (`>=16px` horizontal margins, `28px` corners, `height = min(calc(100dvh - 21.5rem), ...)` cleanly above controls strip and floating dock); added desktop vertical control rail beside the player (`>=44px` hit targets, `ArrowUp`/`ArrowDown` navigation, accessible labels).
  - **Item 4 & 5 (Single-source counters & idempotent Finish cycle):** Derived `completedCount`, `targetCount`, and `currentPosition` from one server-synced cycle state (`"Watching X of Y"` + `"C of Y completed"`, completed segments filled vs current outlined); added `"Finish"` button when target reached (with `finish_shorts_cycle` idempotent replay and `"N Short(s) still need to be completed. Go back to finish them/it."` disabled state when items are skipped).
  - **Item 6 (YouTube IFrame Player API autoplay & Settings):** Added `src/components/shorts/YoutubeShortsPlayer.tsx` (`YT.Player`, `playVideo()` on `onReady`, cold-load mute + unmute button, `getCurrentTime`/`getDuration` throttled `save_cycle_item_progress`, `complete_cycle_item` at >=80% or ended, `destroy()` on clip switch, next-thumbnail `<link rel="preload" as="image">`), plus `"Playback Experience"` (`"Autoplay on Load"` switch) and `"Alarm"` (`"Time's up alarm"`, `"Alarm volume"`, `"Test sound"`) sections in `src/components/settings/SettingsClient.tsx`.
- **Dead-Control & Occlusion Audit (`Item 8`, `tests/e2e/phase9-dead-controls.spec.ts`):**
  - Audited every visible enabled interactive element across `/`, `/shorts` (active cycle), `/videos`, `/games` (expired state), `/settings` at `390px` and `1440px`:
    1. **Mobile Shorts `"Next"` / compact controls (`390px`)**: Compact control row bottom edge reached `779px` overlapping `MobileBottomDock` (`770px`) -> fixed by tightening top spacing & setting player max height to `100dvh - 21.5rem`.
    2. **Mobile `"View cycle snapshot & limits"` button on `/` (`390px`)**: `.scrollIntoViewIfNeeded()` aligned the button underneath the fixed bottom dock (`y = 815`) -> fixed by adding `scroll-padding-bottom: 7.5rem` to `html` in `src/app/globals.css`.
    3. **Desktop Limits Dialog (`DashboardClient.tsx`)**: Did not close on `Escape` and close button was `36x36px` (`w-9 h-9`) -> added `Escape` listener and upgraded hit area to `min-w-[44px] min-h-[44px]`.
    4. **Shorts `"Play short"` / `"Unmute short"` on `YoutubeShortsPlayer.tsx`**: Returned silently without UI state change if clicked before YouTube IFrame API finished buffering/`onReady` -> fixed with immediate optimistic user intent tracking applied when `YT.Player` readies.
    5. **Legacy `phase1-shell.spec.ts` checks**: Updated `document.cookie` calls on `about:blank` to `context.addCookies(...)` and `"Open bottom sheet"` to `"View cycle snapshot"`.
- **Final Verification Gate (all after final edit):**
  - `npm run typecheck`: PASS (`0` errors).
  - `npm run lint`: PASS (`0` ESLint warnings or errors).
  - `npm run test:unit`: PASS (`14` files, `40` tests including `tests/unit/gameAlarm.test.ts`).
  - `npm run build`: PASS (`.next` production build).
  - `npx playwright test --project=desktop-chrome`: PASS (`30/30` tests across `auth.setup.ts`, `phase1-shell.spec.ts`, `phase2-auth-and-time.spec.ts`, `phase8-security-headers-and-auth.spec.ts`, `phase9-dead-controls.spec.ts`, `phase9-regressions.spec.ts` against `Intent_test` `cnvwbptmznbspwfqcldb`, including screenshots at `390px`/`768px`/`1440px` Light & Dark).
- **Pending Production Note:**
  - Migration `supabase/migrations/202612090004_phase9_preferences_and_progress.sql` is applied to `Intent_test` (`cnvwbptmznbspwfqcldb`) only; production `Intent` (`pgtapnkwadxaysjnnpzh`) was kept untouched during testing and should receive `202612090004` when ready to deploy Phase 9 to production.

## Phase 10 — Polish, Fixed Portal Dock, Consistent Settings & Shorts Playback Controls
- **Date:** 2026-12-09
- **Database & Security (`Intent_test` / `cnvwbptmznbspwfqcldb`, isolated from production `Intent`):**
  - Applied `supabase/migrations/202612090005_phase10_coverage_and_finish.sql` to `Intent_test` ONLY: adds `profiles.playback_speed` (numeric `CHECK` `>= 0.25 AND <= 4.0`, default `1`), `cycles.last_position_at` (`DEFAULT public.app_now()`), `cycle_items.{played_ranges, covered_seconds, last_progress_at}`, 8-arg `update_preferences`, `private.merge_played_ranges`, `private.sum_played_ranges_seconds`, `report_short_progress` (merges contiguous played `[start, end]` intervals, rejects impossible `media_delta > elapsed * 2.0 + 4.0` claims, ignores jumped seeks, never double-counts rewatches, completes item once covered >= `watch_threshold_pct`), and `finish_shorts_cycle(p_cycle_id, p_force)` (explicit user-initiated cycle end preserving uncompleted items in pool within 24h rolling window while snapshotting cooldown and logging `"user_finished"`).
  - Verified Phase 10 SQL invariants & advisors via `supabase_mcp` on `Intent_test` (`cnvwbptmznbspwfqcldb`): `0` SQL security lints (dashboard-only `auth_leaked_password_protection`), `0` performance lints, and `public.app_now()` restored cleanly to `pg_catalog.now()`.
- **Implemented & Fixed (Items 1–5):**
  - **Item 1 (Zero horizontal scroll on mobile `320`/`360`/`390`/`430px`):** Fixed `MobileBottomDock` width & compact label sizing (`calc(100vw - 24px)`, compact icons/labels), added `min-w-0` grid/flex constraints in `ShortsClient` / `SettingsClient`, added `snap-x snap-mandatory pr-8` + spacer to horizontally scrollable cooldown chips in `SettingsClient.tsx`, and set `overflow-x: clip` on `html` and `body` in `src/app/globals.css` as a safety net.
  - **Item 2 (Fixed bottom dock via document portal):** Rendered `MobileBottomDock.tsx` into `document.body` via `ReactDOM.createPortal` (`data-testid="mobile-dock-portal"`, `position: fixed`, `bottom: calc(12px + env(safe-area-inset-bottom, 0px))`, `z-40`) outside `AppShell.tsx`'s `<m.div>` transition container, switched `AppShell` height to `min-h-dvh` (`100dvh`) with `pb-32 md:pb-0` clearance.
  - **Item 3 (Settings single primary color system & copy alignment):** Unified all Settings interactive controls, active toggle tracks, range sliders, selected chips, steppers, Save CTA, and section icons in `src/components/settings/SettingsClient.tsx` onto Stitch `light-primary` (`#18181B`) / `dark-primary` (`#F4F4F5`) & `light-on-primary` / `dark-on-primary`; aligned switch copy (`"Autoplay next Short"`), added `"Playback speed"` selector (`0.5x`–`2x`), and verified Light & Dark contrast (`settings-{390,768,1440}-{light,dark}.png`).
  - **Item 4 (Custom Shorts scrubber, gestures, speed & range-coverage anti-cheat):** Set `YT.Player` `controls: 0` & `disablekb: 1`, added transparent `shorts-gesture-layer` over video (single tap/click play/pause; double-tap left/right third seeks `-10s`/`+10s` with stacking ripple), external `src/components/shorts/ShortScrubber.tsx` (`>=44px` height, buffered/played track, mouse/touch scrub with drag time bubble, `ArrowLeft`/`ArrowRight`), external `-10s`/`Play`/`+10s`/`Playback speed` menu (`getAvailablePlaybackRates()`, `setPlaybackRate()`, persisted in `profiles.playback_speed`), keyboard shortcuts (`ArrowLeft`/`ArrowRight` 5s, `J`/`L` 10s, `K`/Space play/pause, `ArrowUp`/`ArrowDown` clip switch), and `src/lib/shorts/coverageTracker.ts` wired to `report_short_progress`. Fixed two bugs caught in E2E testing: added `playback_speed: 1` reset in `tests/e2e/helpers/testEnv.ts`, added `compute-pressure` to YouTube iframe `allow` in `YoutubeShortsPlayer.tsx` (eliminating Chrome `"Permissions policy violation: compute-pressure"` console error), and updated `phase9-dead-controls.spec.ts` body comparison from string length diff to exact string inequality (`0:00` -> `0:10` share length 11).
  - **Item 5 (Explicit `"Finish"` on last Short):** Enabled `"Finish"` on the last Short even when earlier Shorts are skipped; `4/4` ends directly via `finish_shorts_cycle`, partial (`2/4` or `0/4`) opens a `sessionStorage`-persisted confirmation sheet/dialog warning that cooldown starts immediately while skipped items remain in the pool inside their 24h rolling window.
- **Final Verification Gate (all after final edit):**
  - `npm run typecheck`: PASS (`0` errors).
  - `npm run lint`: PASS (`0` ESLint warnings or errors).
  - `npm run test:unit`: PASS (`15` files, `43` tests including `tests/unit/coverageTracker.test.ts`).
  - `npm run build`: PASS (`next build`, `15` routes).
  - `npx playwright test --project=desktop-chrome --reporter=list`: PASS (`36/36` tests passed against `Intent_test` `cnvwbptmznbspwfqcldb`, including all Phase 1, 2, 8, 9, 10 specs, `phase9-dead-controls.spec.ts`, and screenshots at `390px`/`768px`/`1440px` Light & Dark).
- **Pending Production Migrations (`Intent` / `pgtapnkwadxaysjnnpzh` untouched):**
  1. `supabase/migrations/202612090004_phase9_preferences_and_progress.sql`
  2. `supabase/migrations/202612090005_phase10_coverage_and_finish.sql`

## Phase 12 — Shorts Player Controls, Explicit Skip Consumption & Shared Desktop Container
- **Date:** 2026-12-11
- **Production Sync (Before Phase 12):**
  - Applied `202612090004_phase9_preferences_and_progress` (`20261210085304`) and `202612090005_phase10_coverage_and_finish` (`20261210085408`) to `Intent` (`pgtapnkwadxaysjnnpzh`), ran `NOTIFY pgrst, 'reload schema';`, verified PostgREST RPC resolution & grants, and verified `0` SQL security/performance advisor findings.
- **Phase 12 Database & Documentation (`Intent_test` / `cnvwbptmznbspwfqcldb`, isolated from production `Intent`):**
  - Updated `docs/RULES.md` and `docs/COMPLIANCE.md` for explicit skip consumption (`skipped` consumes items permanently while unreached `pending` items stay in pool inside 24h; `Prev` navigates without skipping; rewatching a skipped Short to 80% upgrades `skipped` -> `completed` cleanly without double-counting `resolved_count`).
  - Created `docs/LAYOUT_SPEC.md` with exact Stitch desktop measurements (`max-w-[1280px] mx-auto px-gutter-lg lg:px-page-margin`, `64px` nav height, exact gutter table `768`/`1024`/`1280`/`1440`/`1920px`) plus measured YouTube iframe safe exclusion zones (`--yt-safe-top: 56px`, `--yt-safe-right: 64px`, `--yt-safe-bottom: 108px`, `--yt-safe-left: 0px`).
  - Applied `supabase/migrations/202612110006_phase12_shorts_skip_and_status.sql` to `Intent_test` ONLY: adds `content_items.skipped_at`, `cycle_items.status` (`pending | completed | skipped`) & `skipped_at`, `cycles.skipped_count`, `private.skip_short_impl` / `public.skip_short(uuid, uuid)` idempotent RPC, `private.generate_shorts_cycle_impl` & `private.complete_cycle_item_impl` `SECURITY INVOKER` pattern (eliminating `0029` findings), `report_short_progress` upgrade path, and `finish_shorts_cycle` marking only the currently viewed pending item `skipped`. Backfill query on production `Intent` (`pgtapnkwadxaysjnnpzh`) confirmed all `9` ended-cycle uncompleted items are unambiguously opened/reached (`opened_or_reached_uncompleted = 9`, `unreached_uncompleted = 0`), ready for `0006`.
  - Verified Phase 12 SQL time-travel/idempotency/carryover suite + Supabase Advisors on `Intent_test`: `0` SQL security findings, `0` performance findings, `public.app_now()` restored cleanly to `pg_catalog.now()`.
- **UI & Control Fixes (Items 1–3):**
  - **Item 1 (Player Controls & Unobstructed YouTube Zones):** Diagnosed via Chromium `document.elementFromPoint`: `shorts-gesture-layer` `inset-0` intercepted all clicks across YouTube's built-in overlay (`controls=0`). Scoped `shorts-gesture-layer` in `YoutubeShortsPlayer.tsx` to `--yt-safe-top: 56px`, `--yt-safe-right: 64px`, `--yt-safe-bottom: 108px`, `--yt-safe-left: 0px` so YouTube's logo/mute/three-dot/like/share/title/red-bar zones hit the `<iframe>` directly; added `fs=0` & `iv_load_policy=3`; polled `player.isMuted()` & `player.getPlayerState()` every 250ms so Mute/Unmute & Play/Pause stay synced with clicks inside YouTube; added `src/components/shorts/ShortsMoreMenu.tsx` (`Share`, `Copy link` with `"Link copied"` status, `Open on YouTube`, `Playback speed`); and moved mobile `1x` speed trigger onto the scrubber row so all 7 mobile controls fit on one row (`390px`) well above `MobileBottomDock`.
  - **Item 2 (Explicit Skip Consumes Short):** Wired `skip_short` RPC in `ShortsClient.tsx` for `Next`, `ArrowDown`, and touch swipe-up (with in-flight ref lock + server idempotency), left `Prev`/`ArrowUp`/swipe-down strictly non-skipping, added tri-state ring/segments (`watched` = filled coral, `skipped` = hatched coral `.shorts-segment-skipped`, `current` = outlined, `pending` = empty), updated labels (`"N of M done"`, `"W watched · S skipped"`) across `ShortsClient.tsx`, `viewModels.ts`, and `DashboardClient.tsx`, and updated `Finish anyway?` confirmation copy.
  - **Item 3 (Shared Desktop Container):** Added `src/components/layout/PageContainer.tsx` and applied it in both `DesktopTopNav.tsx` and `AppShell.tsx` (`max-w-[1280px] mx-auto md:px-gutter-lg lg:px-page-margin`), aligning nav & content edges across all 5 desktop routes while preserving full-bleed backgrounds and untouched mobile layout; hardened `lg:col-span-4` header pills across routes.
- **Final Verification Gate (all after final edit):**
  - `npm run typecheck`: PASS (`0` errors).
  - `npm run lint`: PASS (`0` ESLint warnings/errors).
  - `npm run test:unit`: PASS (`15` files, `43/43` tests).
  - `npm run build`: PASS (`next build`, `15` routes).
  - `npx playwright test --project=desktop-chrome --reporter=list`: PASS (`40/40` tests against `Intent_test` `cnvwbptmznbspwfqcldb`, covering `phase1-shell`, `phase2-auth-and-time`, `phase8-security-headers-and-auth`, `phase9-dead-controls`, `phase9-regressions`, `phase10-regressions` mobile overflow/dock, and `phase12-regressions` YouTube `elementFromPoint`/More menu, skip/idempotency/dual-device/pool exclusion, desktop `1024/1280/1440/1920px` alignment, and Light & Dark screenshots at `390px`/`768px`/`1440px`).
  - Mobile emulation budgets (`390x844`): `CLS = 0.0000` on all 5 routes; `LCP` `/shorts = 1040ms`, `/videos = 708ms`, `/games = 644ms`, `/settings = 660ms`, `/` cold initial `next start` SSR/auth load `5552ms`.
- **Pending Production Migration (`Intent` / `pgtapnkwadxaysjnnpzh` untouched for Phase 12):**
  1. `supabase/migrations/202612110006_phase12_shorts_skip_and_status.sql` (will update `9` opened/reached uncompleted items in ended cycles on `Intent` to `skipped` and leave `0` unreached uncompleted items alone).


## Phase 13: Google Sign-In + Auth Flow Overhaul (Gate Green)
- **Built & Fixed:**
  - Replaced email-first `/login` UI ([src/app/login/page.tsx](file:///c:/Users/HP/Desktop/ctrl_feed_new/src/app/login/page.tsx)) with primary `"Continue with Google"` CTA (official 4-color inline Google `"G"` badge via `GoogleLogoIcon` in [src/components/ui/Icons.tsx](file:///c:/Users/HP/Desktop/ctrl_feed_new/src/components/ui/Icons.tsx)) above the `"Sign in to your account"` prompt, using `PageContainer` alignment and existing light/dark theme tokens.
  - Moved the email magic-link form behind a secondary `"Use an email link instead"` toggle (`aria-expanded`), keeping `"Continue with Google"` disabled + `aria-busy="true"` without spinner layout shift on submit/double-click.
  - Wired `supabase.auth.signInWithOAuth({ provider: "google", options: { redirectTo, queryParams: { prompt: "select_account" } } })` through shared same-origin redirect validation in [src/lib/auth/redirects.ts](file:///c:/Users/HP/Desktop/ctrl_feed_new/src/lib/auth/redirects.ts) (`sanitizeNextPath`, `buildOAuthCallbackUrl`, `mapAuthErrorCodeToMessage`), reused by [src/app/auth/callback/route.ts](file:///c:/Users/HP/Desktop/ctrl_feed_new/src/app/auth/callback/route.ts) and [src/app/auth/confirm/route.ts](file:///c:/Users/HP/Desktop/ctrl_feed_new/src/app/auth/confirm/route.ts).
  - Handled OAuth denial (`access_denied` -> `oauth_denied`), provider errors (`oauth_provider_error`), missing code (`missing_code`), and PKCE exchange failures (`auth_callback_failed`) cleanly on `/login` with zero spurious mount console errors.
  - Pre-configured the YouTube embed `<iframe>` `allow` (`autoplay; encrypted-media; picture-in-picture; compute-pressure`) before DOM insertion in [src/components/shorts/YoutubeShortsPlayer.tsx](file:///c:/Users/HP/Desktop/ctrl_feed_new/src/components/shorts/YoutubeShortsPlayer.tsx), resolving Chrome's `compute-pressure` Permissions Policy violation error on `/shorts`.
  - Updated [README.md](file:///c:/Users/HP/Desktop/ctrl_feed_new/README.md) with Google OAuth & verified-email identity linking notes.
- **Database / Identity Linking Audit:**
  - Read-only inspection on `Intent` (`pgtapnkwadxaysjnnpzh`): 2 verified `email` users map 1:1 to 2 `profiles` rows (`on_auth_user_created` / `private.handle_new_user()` enabled). Verified on `Intent_test` (`cnvwbptmznbspwfqcldb`) that a Google user row inserts exactly 1 default `profiles` row and linking an `auth.identities` (`provider = 'google'`) row preserves the single existing `profiles` row without duplicates, then deleted the synthetic row.
- **Gate Results (after final code edits):**
  - `npm run typecheck`: PASS (`0` errors).
  - `npm run lint`: PASS (`0` ESLint warnings or errors).
  - `npm run test:unit`: PASS (`16` test files, `57` tests passed — including `14` new unit tests in [tests/unit/authLogin.test.tsx](file:///c:/Users/HP/Desktop/ctrl_feed_new/tests/unit/authLogin.test.tsx)).
  - `npm run build`: PASS (`.next` compiled cleanly; `GET /login` JS chunk `2.89 kB`; zero test-login routes present).
  - `npx playwright test --project=setup --project=desktop-chrome --reporter=list` (against `Intent_test`): **53/53 passed** (including `tests/e2e/phase13-google-auth.spec.ts`, updated `tests/e2e/phase2-auth-and-time.spec.ts`, and `tests/e2e/phase9-dead-controls.spec.ts` auditing `/login` at `390px` & `1440px`), with light & dark screenshots at `390px`, `768px`, and `1440px` inspected in `scratch/phase13-screenshots/`.
- **Manual Verification Remaining:** Live interactive Google OAuth consent screen & real multi-account switcher (`prompt=select_account`) redirect round-trip must be verified manually once Google Cloud OAuth credentials are entered into the Supabase Dashboard.


## Phase 14: Daily Videos Mobile & Desktop Playback Fix (Gate Green)
- **Root Causes Reproduced (via live Playwright diagnostics against `Intent_test` before changes):**
  1. Iframe `sandbox="allow-scripts allow-same-origin allow-presentation"` omitted `allow-popups` and `allow-popups-to-escape-sandbox`, causing Chrome to block clicking `"Watch on YouTube"` on both Mobile (`390px`) and Desktop (`1440px`) (`Blocked opening 'https://www.youtube.com/watch?v=M7lc1UVf-VE' in a new window because the request was made in a sandboxed frame whose 'allow-popups' permission is not set`).
  2. `allow` lacked `fullscreen`; `validateDailyVideoUrl` stored `https://www.youtube.com/embed/...` without `youtube-nocookie.com` and `enablejsapi=1`.
  3. Mobile Vaul `BottomSheet` lacked `data-vaul-no-drag` and vertical scroll bounds (`scrollHeight: 1072` inside `clientHeight: 357`), and ticket rows had no explicit Play button, YT IFrame Player API `playVideo()`, `onError` (`101/150/153`) detection, or teardown on Close; hidden `md:block` mounted a second duplicate `0x0` iframe on mobile.
- **Built & Fixed:**
  - Extracted shared singleton YouTube IFrame Player API loader into [src/lib/youtube/iframeApi.ts](file:///c:/Users/HP/Desktop/ctrl_feed_new/src/lib/youtube/iframeApi.ts) (used by both `YoutubeShortsPlayer` and `DailyVideoPlayer`).
  - Extracted client-safe URL parsers and server/client canonical `youtube-nocookie.com/embed/<id>?playsinline=1&rel=0&enablejsapi=1` builders in [src/lib/videos/parsers.ts](file:///c:/Users/HP/Desktop/ctrl_feed_new/src/lib/videos/parsers.ts) and [src/lib/videos/embedConfig.ts](file:///c:/Users/HP/Desktop/ctrl_feed_new/src/lib/videos/embedConfig.ts), updating [src/lib/videos/validate.ts](file:///c:/Users/HP/Desktop/ctrl_feed_new/src/lib/videos/validate.ts) to build `youtube-nocookie.com` embeds server-side.
  - Built [src/components/videos/DailyVideoPlayer.tsx](file:///c:/Users/HP/Desktop/ctrl_feed_new/src/components/videos/DailyVideoPlayer.tsx) with full YouTube sandbox (`allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox`), `referrerPolicy="strict-origin-when-cross-origin"`, `allow="autoplay; encrypted-media; picture-in-picture; fullscreen; compute-pressure"`, `allowFullScreen`, strict sandbox for non-YouTube providers, synchronous gesture `Play`/`Pause` (`unMute(); playVideo()`), `onError` (`101/150/153`) `"Unsupported embed"` fallback with `"Open on YouTube"`, and `stopVideo()` + `destroy()` cleanup on unmount/Close.
  - Updated [src/components/ui/BottomSheet.tsx](file:///c:/Users/HP/Desktop/ctrl_feed_new/src/components/ui/BottomSheet.tsx) + [src/app/globals.css](file:///c:/Users/HP/Desktop/ctrl_feed_new/src/app/globals.css) to add `aboveDock` positioning cleanly above `MobileBottomDock`, `data-vaul-no-drag` scrollable body, and Vaul `::after` skirt suppression for floating above-dock sheets.
  - Updated [src/components/videos/VideosClient.tsx](file:///c:/Users/HP/Desktop/ctrl_feed_new/src/components/videos/VideosClient.tsx) to add explicit `Play` buttons on Mobile tickets + Desktop cards (`Open player` theater modal + `Open on YouTube` + `Close`) while gating active player mounting by breakpoint so mobile mounts zero duplicate desktop iframes.
- **Gate Results (after final code edits):**
  - `npm run typecheck`: PASS (`0` errors).
  - `npm run lint`: PASS (`0` ESLint warnings or errors).
  - `npm run test:unit`: PASS (`16` files, `59/59` tests passed).
  - `npm run build`: PASS (`.next` compiled cleanly with zero warnings).
  - `npx playwright test --project=setup --project=desktop-chrome --reporter=list` (on `Intent_test`): **60/60 passed** (`0` failures, including `tests/e2e/phase14-videos-playback.spec.ts` and `tests/e2e/phase9-dead-controls.spec.ts` covering `/videos` + sheet controls @ 390px & 1440px).


## Phase 14b: Mobile Daily Videos Sheet Touch Controls & Fullscreen Fix (Gate Green)
- **Root Causes Diagnosed (via live 390px touch Playwright diagnostics against `Intent_test` before changes):**
  1. `elementFromPoint` hit `IFRAME` across all 7 zones (`50ms`, `200ms`, `1000ms`), and `body` / `iframe` ancestors had no `inert` or `aria-hidden` overlap; however:
  2. YouTube's mobile web embed (`ytm*` on `314x176` inside the mobile sheet) completely omits volume/mute (`ytdVolumeControlsMuteIconButton`) and playback speed/settings (`player-settings-icon`) controls at narrow touch sizes (verified by comparing `390px` `visibleElements` vs `1440px` `dVisibleBtns`), and tapping center toggles `ytp-hide-controls` while small overlay targets inside Vaul competed with Vaul's `role="dialog"` root `touch-action: none` and non-handle drag listeners.
  3. `YOUTUBE_EMBED_SANDBOX` lacked `allow-forms`.
- **Built & Fixed:**
  - Updated `YOUTUBE_EMBED_SANDBOX` in [src/lib/videos/embedConfig.ts](file:///c:/Users/HP/Desktop/ctrl_feed_new/src/lib/videos/embedConfig.ts) to include `allow-forms` (`allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox allow-forms`), alongside `referrerPolicy="strict-origin-when-cross-origin"` and `allow="autoplay; encrypted-media; picture-in-picture; fullscreen; compute-pressure"`.
  - Updated [src/components/ui/BottomSheet.tsx](file:///c:/Users/HP/Desktop/ctrl_feed_new/src/components/ui/BottomSheet.tsx) and [src/app/globals.css](file:///c:/Users/HP/Desktop/ctrl_feed_new/src/app/globals.css) to enable `handleOnly` with `<Drawer.Handle />` so Vaul ONLY drags from the grab handle, plus explicit `touch-action: auto` / `will-change: auto` on `aboveDock` floating sheets.
  - Switched the Mobile Videos player in [src/components/videos/DailyVideoPlayer.tsx](file:///c:/Users/HP/Desktop/ctrl_feed_new/src/components/videos/DailyVideoPlayer.tsx) and [src/components/videos/VideosClient.tsx](file:///c:/Users/HP/Desktop/ctrl_feed_new/src/components/videos/VideosClient.tsx) to `controls=0` (`controlsMode="custom"`) paired with [src/components/videos/MobileVideoControls.tsx](file:///c:/Users/HP/Desktop/ctrl_feed_new/src/components/videos/MobileVideoControls.tsx) (`44px` minimum touch hit targets): Play/Pause, draggable seek slider (`getCurrentTime` / `getDuration` / `getVideoLoadedFraction`), Back 10s (`seekBy(-10)`), Forward 10s (`seekBy(10)`), Mute/Unmute (`mute` / `unMute` / `isMuted`), Speed menu built dynamically from `getAvailablePlaybackRates()`, and Fullscreen (`requestFullscreen` + `webkitRequestFullscreen` / native video fallback, synced to `fullscreenchange`). Desktop retains `controls=1` plus its card & Theater modal controls.
- **Gate Results (after final code edit):**
  - `npm run typecheck`: PASS (`0` errors).
  - `npm run lint`: PASS (`0` ESLint warnings or errors).
  - `npm run test:unit`: PASS (`16` files, **`60/60`** tests passed).
  - `npm run build`: PASS (`.next` compiled cleanly with zero errors/warnings).
  - `npx playwright test --project=setup --project=desktop-chrome --reporter=list` (against `Intent_test`): **`63/63` passed** (`0` failures, `0` skipped), including `tests/e2e/phase14b-videos-controls.spec.ts` (`390px`, `360px`, `1440px`), `tests/e2e/phase14-videos-playback.spec.ts`, and `tests/e2e/phase9-dead-controls.spec.ts`.


## Phase 15: Free-Tier Optimizations for ~20 Daily Users (Gate Green on Intent_test)
- **Measured Before vs. After Highlights:**
  - **Progress persistence & Vercel functions:** Shorts watch progress already writes directly from browser to Supabase (`supabase.rpc("report_short_progress")`), NOT through Vercel. However, [`useIntentState.ts`](file:///c:/Users/HP/Desktop/ctrl_feed_new/src/hooks/useIntentState.ts) called `GET /api/time` on every Realtime-triggered `refresh()`, and `cycle_items` was broadcast over `supabase_realtime` (~2,880 `/api/time` hits/user/day ≈ `1.73M/mo` across 20 users). Removing `cycle_items` from `supabase_realtime` and removing redundant `/api/time` sync inside `refresh()` drops Vercel invocations to **~15–25/user/day (~9k–15k/mo)**.
  - **Realtime messages:** Removing `cycle_items` from `supabase_realtime` drops monthly messages (20 users × 2 devices × 1h Shorts/day) from **~1.78M/mo** down to **~48k–72k/mo** (~3% of Supabase's 2M free ceiling) while cycle-level sync (`cycles`, `creators`, `profiles`, videos, games) remains immediate.
  - **Images:** Configured `images: { unoptimized: true }` in [`next.config.ts`](file:///c:/Users/HP/Desktop/ctrl_feed_new/next.config.ts), added explicit `width` & `height` (`36x36`, `32x32`) on [`CreatorManager.tsx`](file:///c:/Users/HP/Desktop/ctrl_feed_new/src/components/shorts/CreatorManager.tsx) `<img>` avatars, and prioritized YouTube's smallest CDN thumbnail sizes (`default` / `medium`). `0` Vercel image transformations/month.
  - **Database retention (`pg_cron`):** Live `Intent` DB measured `843,776` bytes total across 10 tables. Migrations `202612130007` and `202612130008` add compact `consumed_video_ids` (`(user_id, youtube_video_id) PRIMARY KEY`) tombstones synced by trigger + backfill, make `cycle_items.content_item_id` nullable `ON DELETE SET NULL`, update `generate_shorts_cycle_impl` to exclude `consumed_video_ids`, and schedule daily `cron_prune_old_records()` (`15 3 * * *`) pruning >7d non-active `content_items` and >90d `consumption_events`.
  - **YouTube quota & shared cache:** Removed 100-unit `/search` fallback from [`resolveYoutubeCreator`](file:///c:/Users/HP/Desktop/ctrl_feed_new/src/lib/youtube/server.ts) (strictly `channels.list` `forHandle`/`forUsername`, 1–2 units), added a 10-minute cross-user raw upload cache in memory + `private.youtube_channel_cache`, and surfaced clear daily quota messages mentioning midnight Pacific Time reset.
  - Added [`docs/FREE_TIER.md`](file:///c:/Users/HP/Desktop/ctrl_feed_new/docs/FREE_TIER.md).
- **Migrations Applied to `Intent_test` Only (Pending User Approval for `Intent`):**
  1. `supabase/migrations/202612130007_phase15_free_tier_retention_and_cache.sql`
  2. `supabase/migrations/202612130008_phase15_retention_and_youtube_cache.sql`
- **Additional Fixes Surfaced During Morning-Window Full Gate:**
  - `ShortsClient.tsx`: Serialized `set_cycle_position`, `skip_short`, and `finish_shorts_cycle` via a single per-cycle FIFO promise queue (`enqueueCycleOp`) so rapid `Next` clicks (e.g. resolved item -> pending item -> Finish) never reach Postgres out of order or overwrite `current_index` backwards.
  - `tests/e2e/phase9-dead-controls.spec.ts`: Matched duplicate control labels by `occurrenceIndex` (e.g. Slot 1 vs Slot 2 `"Add video"` / `"Choose game"`) and waited for triggered `/rest/v1/` or `/api/` requests to settle before inspecting subsequent controls.
- **Final Gate Results (on `Intent_test`, zero leftover test servers/browsers):**
  - `tests/db/phase15_retention_and_realtime.sql`: PASS (`phase15_retention_and_realtime_PASS`) on `Intent_test`; Supabase Advisors on `Intent_test`: 0 Performance findings, Security advisor shows only existing `auth_leaked_password_protection` warning.
  - `npm run typecheck`: PASS (`0` errors).
  - `npm run lint`: PASS (`0` ESLint warnings or errors).
  - `npm run test:unit`: PASS (`17` files, **`63/63`** tests passed, including `tests/unit/youtubeQuotaAndCache.test.ts` and `tests/unit/shorts.test.tsx`).
  - `npm run build`: PASS (`.next` compiled cleanly).
  - `npx playwright test --project=setup --project=desktop-chrome --reporter=list` (reusing `.next-test` built after final code edit): **`64/64` passed** (`0` failures, `0` skipped, including `phase15-free-tier.spec.ts`, `phase12-regressions.spec.ts`, `phase14-videos-playback.spec.ts`, `phase14b-videos-controls.spec.ts`, and `phase9-dead-controls.spec.ts`).
