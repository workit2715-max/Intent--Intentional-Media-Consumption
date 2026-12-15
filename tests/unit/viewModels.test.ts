import { describe, expect, it } from "vitest";
import {
  buildDashboardViewModel,
  computeDailyWindowStatus,
  getZonedClockParts,
} from "@/lib/intent/viewModels";
import type { IntentState } from "@/types/intent";

function makeBaseState(overrides: Partial<IntentState> = {}): IntentState {
  return {
    server_now: "2026-12-09T01:30:00Z", // 07:00:00 Asia/Kolkata
    local_date: "2026-12-09",
    local_time: "07:00:00",
    profile: {
      id: "00000000-0000-0000-0000-000000000001",
      display_name: "Elena Lin",
      email: "elena@example.com",
      timezone: "Asia/Kolkata",
      cycle_limit: 10,
      cooldown_hours: 3,
      feed_mode: "shorts_only",
      watch_threshold_pct: 80,
      created_at: "2026-12-01T00:00:00Z",
      updated_at: "2026-12-01T00:00:00Z",
    },
    shorts: {
      state: "NO_CYCLE",
      active_creator_count: 0,
      creators: [],
      active_cycle: null,
      cycle_items: [],
      latest_completed_cycle: null,
    },
    videos: {
      window_open: true,
      closes_at_local: "08:00:00",
      selections: [],
    },
    games: {
      window_open: true,
      closes_at_local: "10:00:00",
      attempts_used: 0,
      attempts_remaining: 4,
      selections: [],
      attempts: [],
      open_session: null,
      latest_session: null,
    },
    ...overrides,
  };
}

describe("Timezone windows & Dashboard ViewModels", () => {
  it("computes Asia/Kolkata 08:00 AM video window boundary accurately", () => {
    // 07:59:59 IST = 02:29:59 UTC
    const beforeClose = Date.parse("2026-12-09T02:29:59Z");
    const openStatus = computeDailyWindowStatus(beforeClose, "Asia/Kolkata", 8);
    expect(openStatus.isOpen).toBe(true);
    expect(openStatus.msUntilClose).toBe(1000);

    // 08:00:00 IST = 02:30:00 UTC
    const atClose = Date.parse("2026-12-09T02:30:00Z");
    const closedStatus = computeDailyWindowStatus(atClose, "Asia/Kolkata", 8);
    expect(closedStatus.isOpen).toBe(false);
    expect(closedStatus.msUntilClose).toBe(0);
    expect(closedStatus.msUntilNextOpen).toBe(16 * 3600 * 1000);
  });

  it("handles America/New_York DST spring-forward date cleanly (7h elapsed between 00:00 and 08:00)", () => {
    // 2026-03-08 00:00:00 EST (UTC-5) = 2026-03-08T05:00:00Z
    // 2026-03-08 08:00:00 EDT (UTC-4) = 2026-03-08T12:00:00Z
    const midnightEst = Date.parse("2026-03-08T05:00:00Z");
    const status = computeDailyWindowStatus(midnightEst, "America/New_York", 8);
    expect(status.isOpen).toBe(true);
    expect(status.msUntilClose).toBe(7 * 3600 * 1000);

    const parts = getZonedClockParts(Date.parse("2026-03-08T12:00:00Z"), "America/New_York");
    expect(parts.hour).toBe(8);
  });

  it("switches Shorts COOLDOWN to READY at exact server cooldown expiry, never before", () => {
    const cooldownUntil = "2026-12-09T04:00:00Z";
    const state = makeBaseState({
      shorts: {
        state: "COOLDOWN",
        active_creator_count: 2,
        creators: [],
        active_cycle: null,
        cycle_items: [],
        latest_completed_cycle: {
          id: "cycle-1",
          user_id: "00000000-0000-0000-0000-000000000001",
          feed_mode: "shorts_only",
          target_count: 6,
          completed_count: 6,
          current_index: 5,
          status: "completed",
          window_start_at: "2026-12-08T01:00:00Z",
          generated_at: "2026-12-09T00:00:00Z",
          completed_at: "2026-12-09T01:00:00Z",
          cooldown_hours_snapshot: 3,
          cooldown_until: cooldownUntil,
        },
      },
    });

    const beforeExpiry = buildDashboardViewModel(state, Date.parse("2026-12-09T03:59:59Z"));
    expect(beforeExpiry.shorts.statusLabel).toBe("Cooldown");
    expect(beforeExpiry.shorts.countdownText).toBe("00:00:01");

    const atExpiry = buildDashboardViewModel(state, Date.parse("2026-12-09T04:00:00Z"));
    expect(atExpiry.shorts.statusLabel).toBe("Ready");
    expect(atExpiry.shorts.ctaLabel).toBe("Generate cycle");
  });

  it("displays true zero/empty state with no fabricated numbers when no creators exist", () => {
    const state = makeBaseState();
    const vm = buildDashboardViewModel(state, Date.parse(state.server_now));

    expect(vm.shorts.statusLabel).toBe("Setup needed");
    expect(vm.shorts.progressText).toBe("0 / 10 clips");
    expect(vm.shorts.ctaLabel).toBe("Add creators");
    expect(vm.videos.slotsText).toBe("0 / 2 picked");
    expect(vm.games.attemptsText).toBe("4 of 4");
  });
});
