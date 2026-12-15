import * as React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MotionProvider } from "@/components/providers/MotionProvider";
import { SettingsClient } from "@/components/settings/SettingsClient";
import type { IntentState } from "@/types/intent";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ prefetch: vi.fn(), push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/settings",
}));

vi.mock("next-themes", () => ({
  ThemeProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useTheme: () => ({
    resolvedTheme: "light",
    setTheme: vi.fn(),
  }),
}));

const mockRpc = vi.fn(async (fnName: string) => {
  if (fnName === "get_intent_state") {
    return { data: baseState, error: null };
  }
  return { data: baseState.profile, error: null };
});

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

const baseState: IntentState = {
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

describe("SettingsClient (Timezone, Cycle Limit & Cooldown Preferences)", () => {
  it("saves updated timezone, cycle limit, and cooldown via update_preferences RPC", async () => {
    render(
      <MotionProvider>
        <SettingsClient
          initialState={baseState}
          userName="Elena Lin"
          userEmail="elena@example.com"
        />
      </MotionProvider>
    );

    const select = screen.getByLabelText("Timezone");
    fireEvent.change(select, { target: { value: "America/New_York" } });

    const slider = screen.getByLabelText("Cycle limit");
    fireEvent.change(slider, { target: { value: "14" } });

    const pill12h = screen.getAllByRole("button", { name: "12h" })[0]!;
    fireEvent.click(pill12h);

    const saveBtn = screen.getAllByRole("button", { name: "Save preferences" })[0]!;
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(mockRpc).toHaveBeenCalledWith("update_preferences", {
        p_timezone: "America/New_York",
        p_cycle_limit: 14,
        p_cooldown_hours: 12,
      });
    });
  });
});
