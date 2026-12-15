import * as React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MotionProvider } from "@/components/providers/MotionProvider";
import { ShortsClient } from "@/components/shorts/ShortsClient";
import type { IntentState } from "@/types/intent";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ prefetch: vi.fn(), push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/shorts",
}));

vi.mock("next-themes", () => ({
  ThemeProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useTheme: () => ({
    resolvedTheme: "light",
    setTheme: vi.fn(),
  }),
}));

const mockRpc = vi.fn(async () => ({ data: null, error: null }));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => {
    const channelObj = {
      on: () => channelObj,
      subscribe: () => channelObj,
    };
    return {
      channel: () => channelObj,
      removeChannel: vi.fn(async () => "ok"),
      rpc: mockRpc,
    };
  },
}));

function makeShortsState(overrides: Partial<IntentState["shorts"]> = {}): IntentState {
  return {
    server_now: "2026-12-09T01:30:00Z",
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
      ...overrides,
    },
    videos: { window_open: true, closes_at_local: "08:00:00", selections: [] },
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
  };
}

describe("ShortsClient (Change A Creators + Change B Manual Cycle)", () => {
  it("disables Generate Now and shows friendly empty state when zero active creators exist", () => {
    render(
      <MotionProvider>
        <ShortsClient
          initialState={makeShortsState()}
          userName="Elena Lin"
          userEmail="elena@example.com"
        />
      </MotionProvider>
    );

    expect(screen.getAllByText("Add your first creator to start a cycle").length).toBeGreaterThanOrEqual(
      1
    );
    const generateButtons = screen.getAllByRole("button", { name: /Generate Now/i });
    for (const btn of generateButtons) {
      expect(btn).toBeDisabled();
    }
  });

  it("renders Cooldown state with no Generate Now button while server cooldown_until > now", () => {
    const cooldownState = makeShortsState({
      state: "COOLDOWN",
      active_creator_count: 1,
      latest_completed_cycle: {
        id: "cyc-done",
        user_id: "00000000-0000-0000-0000-000000000001",
        feed_mode: "shorts_only",
        target_count: 4,
        completed_count: 4,
        current_index: 3,
        status: "completed",
        window_start_at: "2026-12-08T01:30:00Z",
        generated_at: "2026-12-09T01:00:00Z",
        completed_at: "2026-12-09T01:15:00Z",
        cooldown_hours_snapshot: 3,
        cooldown_until: "2026-12-09T04:15:00Z",
      },
    });

    render(
      <MotionProvider>
        <ShortsClient
          initialState={cooldownState}
          userName="Elena Lin"
          userEmail="elena@example.com"
        />
      </MotionProvider>
    );

    expect(screen.getAllByText("Resting between cycles").length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByRole("button", { name: /Generate Now/i })).not.toBeInTheDocument();
  });

  it("shows honest classification label and mode controls on an ACTIVE cycle", () => {
    const activeState = makeShortsState({
      state: "ACTIVE",
      active_creator_count: 1,
      creators: [
        {
          id: "c1",
          user_id: "00000000-0000-0000-0000-000000000001",
          channel_id: "UCBJycsmduvYEL83R_U4JriQ",
          handle: "@mkbhd",
          title: "Marques Brownlee",
          avatar_url: null,
          is_active: true,
          added_at: "2026-12-01T00:00:00Z",
        },
      ],
      active_cycle: {
        id: "cyc-active",
        user_id: "00000000-0000-0000-0000-000000000001",
        feed_mode: "shorts_only",
        target_count: 1,
        completed_count: 0,
        current_index: 0,
        status: "active",
        window_start_at: "2026-12-08T01:30:00Z",
        generated_at: "2026-12-09T01:20:00Z",
        completed_at: null,
        cooldown_hours_snapshot: null,
        cooldown_until: null,
      },
      cycle_items: [
        {
          id: "ci-1",
          cycle_id: "cyc-active",
          user_id: "00000000-0000-0000-0000-000000000001",
          content_item_id: "item-1",
          position: 0,
          youtube_video_id: "dQw4w9WgXcQ",
          title: "Camera Test Clip",
          creator_title: "Marques Brownlee",
          creator_handle: "@mkbhd",
          thumbnail_url: null,
          duration_seconds: 52,
          classification: "likely_short",
          is_completed: false,
          completed_at: null,
          watch_percent: 0,
        },
      ],
    });

    render(
      <MotionProvider>
        <ShortsClient
          initialState={activeState}
          userName="Elena Lin"
          userEmail="elena@example.com"
        />
      </MotionProvider>
    );

    expect(screen.getAllByText(/Likely Short/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Camera Test Clip").length).toBeGreaterThanOrEqual(1);
    fireEvent.click(screen.getByRole("button", { name: "Mixed Feed" }));
    expect(mockRpc).toHaveBeenCalledWith("update_preferences", { p_feed_mode: "mixed" });
  });
});
