# Rules and Regulations — Intentionally Focused Consumption Platform

## 1. Core Principles

1. The platform must encourage intentional consumption rather than unlimited scrolling or gaming.
2. Shorts, daily videos, and games must operate as three independent systems.
3. Each system must have its own limits, selection windows, history, and restrictions.
4. Completing, exhausting, or locking one system must not change the limits of another.
5. All restrictions must be enforced by the backend, not merely by frontend timers or interface controls.
6. Restrictions must remain consistent across devices using the same account.
7. Refreshing the page, closing the browser, logging in from another device, or reconnecting to the internet must not reset consumption limits.
8. The platform must never fabricate content, usage statistics, completion status, or remaining allowances.

## 2. Shorts Consumption Rules

### Content eligibility
1. Users can add YouTube creators to an allowed-creators list.
2. Only active, approved creators can contribute content to the user's Shorts feed.
3. The platform must fetch eligible uploads from the rolling 24-hour period immediately preceding feed generation. This is a rolling 24-hour window, not a calendar-day window.
4. All eligible content must enter the content pool. The cycle limit must not restrict how much content is retrieved.
5. YouTube does not provide a universally reliable way to identify every Short. Content classification must account for uncertain results; unknown content must not be falsely represented as verified Shorts.
6. Completed content must not be repeated in subsequent cycles while it remains eligible.
7. Explicitly skipped content (`Next`, swipe, arrow down, or `Finish` while viewing an unresolved item) is consumed immediately as `skipped` and must never repeat in subsequent cycles. Unreached eligible content (never opened or skipped) remains available for subsequent cycles within its 24-hour eligibility window.

### Consumption cycles
1. Each cycle must have a configurable completion limit from **1 to 20 Shorts**.
2. The default cycle limit is **10 resolved Shorts** (watched or explicitly skipped).
3. The cycle limit represents the maximum number of resolved Shorts in the cycle, not the number of videos fetched.
4. Opening a Short without reaching the watch threshold or explicitly skipping it does not count as completed or skipped.
5. Completion is recorded when the configured watch threshold is reached (default **80%**) from real played coverage; explicit skipping consumes the item as `skipped` unless the user navigates back (`Prev`) and watches it to the threshold (which upgrades `skipped` to `completed` without double-counting).
6. Only one active Shorts cycle may exist per user at a time.
7. If a user leaves an unfinished cycle, the next visit must resume that same cycle from its saved position.
8. Refreshing the page must not create a new cycle or reset progress.
9. A generated cycle must retain its original content snapshot rather than silently changing its content during playback.
10. If fewer eligible Shorts exist than the configured cycle limit, the platform must show the actual available number. It must not create fake content or falsely report a full cycle.

### Consumption modes
Users must be able to choose between:
- Shorts Only
- Videos Only
- Mixed Feed

### Cooldown rules
1. After completing a cycle, the user must enter a cooldown period.
2. Available cooldown durations: **1, 2, 3, 4, 6, 8, 12, or 24 hours**.
3. The default cooldown is **3 hours**.
4. The cooldown must begin when the cycle is completed.
5. The selected cooldown duration must be saved at the moment the cycle is completed.
6. Changing cooldown preferences during an active cooldown must not shorten, extend, or otherwise change that existing cooldown.
7. A preference change must apply only to the next completed cycle.
8. The cooldown must use a fixed server-calculated expiry timestamp. It must not depend on the user's browser clock.
9. The same cooldown and remaining time must apply across all devices using the account.

## 3. Daily Video Consumption Rules

1. Daily video selection is independent of the Shorts system.
2. Users may select **a maximum of two videos per calendar day**.
3. Users may select zero, one, or two videos. Selection is optional.
4. The selection window opens at **12:00 AM (midnight)** and closes at **8:00 AM**, using the user's configured timezone.
5. Once 8:00 AM is reached, the day's selection must be frozen.
6. After the selection window closes, users cannot add, replace, or delete that day's selections.
7. The selection resets at midnight for the next local calendar day.
8. Videos may come from different supported providers; selection must not be restricted to YouTube.
9. The intended playback experience is inside the platform.
10. A video must only be accepted when its provider and URL permit technically and legally supported playback inside the platform.
11. If a provider blocks embedding or playback is otherwise unsupported, the platform must explain the limitation instead of pretending the video can play.
12. Video selections and playback must not affect the user's Shorts or game allowances.

## 4. Daily Games Consumption Rules

### Game selection
1. Game selection is independent of Shorts and daily videos.
2. Users may select a maximum of **two games per local calendar day**.
3. The selection window opens at **12:00 AM (midnight)** and closes at **10:00 AM**, using the user's configured timezone.
4. Users may select games only during this window.
5. Once 10:00 AM is reached, the day's game selection must be permanently frozen for that day.
6. Users cannot add, replace, or delete selected games after the selection window closes.
7. If the user makes no selection before 10:00 AM, the opportunity to select games is locked for that day.
8. The selection resets at midnight for the next local calendar day.
9. Games may come from Poki or other providers, provided playback is technically and legally supported.

### Game usage limits
1. Users receive **four total play attempts per local calendar day**.
2. The four-attempt allowance is shared across both selected games. It is not four attempts per game.
3. Each successful play attempt has a maximum duration of **10 minutes**.
4. An attempt is consumed immediately after the game successfully launches.
5. A blocked popup or failed launch must not consume an attempt when the game never successfully launches.
6. Leaving a game before the 10-minute limit does not restore the consumed attempt.
7. Every attempt must have a server-recorded start time and expiry time.
8. The timer must continue running when:
   - The user switches browser tabs.
   - The browser is minimized.
   - The user switches applications.
   - The device goes to sleep.
   - The internet connection is interrupted.
   - The page is refreshed.
9. The timer must never pause or restart because of these actions.
10. Only **one active game session per user account** is permitted at a time.
11. The four-attempt allowance and active-session restriction must be shared across all devices using the same account.

### Expiration rules
1. When the 10-minute limit expires, an embedded game must be stopped or its player/iframe reset or removed.
2. If a game was opened in an external tab, the platform may attempt to close it if the browser still permits that action.
3. The platform must not claim that an external game was closed if the browser prevented it.
4. If the external tab cannot be closed automatically, the user must be clearly instructed to close it manually.
5. The backend must mark the session as expired regardless of whether the external tab can be closed.
6. An expired session must not remain usable as an active session.

## 5. Cross-Device and Account Rules

1. All consumption limits must be tied to the user's authenticated account.
2. Shorts progress, cooldowns, daily video selections, daily game selections, game attempts, and active sessions must synchronize across devices.
3. A user must not receive separate allowances by signing in on another device.
4. The same active Shorts cycle must be available across devices.
5. The same cooldown expiry must apply across devices.
6. Daily selections must remain identical across devices.
7. Game attempts must be deducted from one shared daily allowance.
8. Starting a game on one device must prevent another device from starting a conflicting active game session.
9. Logging out, refreshing, or reopening the platform must not reset account-level consumption records.

## 6. Time and Reset Rules

1. All timestamps must be stored and processed using a consistent server-side time standard, preferably UTC.
2. Daily selection windows and daily resets must follow the user's saved IANA timezone.
3. The default timezone is **Asia/Kolkata**.
4. Browser time and device clock must never be treated as the authoritative source for restrictions.
5. The backend must independently validate selection windows, cooldown expiry, game-session expiry, and daily allowances.
6. Refreshing, changing devices, or manipulating the browser clock must not bypass time-based restrictions.
7. After reconnecting or reopening the website, the platform must retrieve the latest server-side state.

## 7. Security and Restriction Enforcement

1. Every user's data must remain isolated from other users.
2. Users must not be able to modify another user's selections, history, cooldowns, or usage records.
3. Database security policies must protect all user-specific records.
4. Consumption limits must be checked and enforced by the backend for every relevant operation.
5. Simultaneous requests must not allow users to exceed their limits.
6. Updates involving attempts, selections, cycles, and sessions must be transaction-safe.
7. Client-side code must not be trusted to decide whether a user has remaining allowance.
8. No secret administrative or service-role credentials may be exposed in frontend code.
9. User-submitted URLs must be validated before they are accepted.
10. Only HTTP and HTTPS URLs may be accepted as remote content links.
11. Unsafe URLs, private-network destinations, and URLs capable of exposing internal server resources must be rejected.
12. Third-party games and videos must be isolated appropriately and must not receive unnecessary access to the main application.
13. The platform must not bypass provider restrictions, DRM, access controls, or embedding protections.
14. Scraping or copying third-party game files without authorization is not permitted.

## 8. Accuracy and User Transparency

1. The platform must always show the actual remaining allowance.
2. A consumed attempt must never be restored unless the system confirms that the game did not successfully launch.
3. An unfinished Shorts cycle must never be marked completed automatically.
4. A cooldown must never be displayed as finished before its server-side expiry.
5. A selection window must close according to the configured timezone, not the browser's local clock.
6. Unsupported content must be clearly identified.
7. Failed operations must not silently consume allowances.
8. The interface must clearly explain why an action is unavailable, such as an expired selection window, active cooldown, exhausted attempts, or unsupported playback.
9. The platform must preserve a reliable record of consumption and relevant restriction-enforcement events.

## 9. Non-Negotiable Independence Rules

- Completing a Shorts cycle must not consume a daily video selection or game attempt.
- A Shorts cooldown must not block daily videos or games.
- Selecting or watching daily videos must not affect Shorts progress or game attempts.
- Selecting or playing games must not affect Shorts progress or daily video selections.
- Daily videos and games must reset according to their own selection rules.
- The Shorts system must follow its own rolling 24-hour content eligibility and cycle/cooldown rules.
- All three systems must share account authentication, security, server-side time validation, and cross-device synchronization.

**The central rule: limits must be real, consistent, account-wide, and enforced by the backend. The platform must never rely on the user voluntarily following a restriction that the system can technically enforce.**