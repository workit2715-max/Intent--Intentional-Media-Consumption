import * as React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DashboardClient } from "@/components/dashboard/DashboardClient";
import { MotionProvider } from "@/components/providers/MotionProvider";
import type { IntentState } from "@/types/intent";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ prefetch: vi.fn(), push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/",
}));

vi.mock("next-themes", () => ({
  ThemeProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useTheme: () => ({
    resolvedTheme: "light",
    setTheme: vi.fn(),
  }),
}));

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => {
    const channelObj = {
      on: () => channelObj,
      subscribe: () => channelObj,
    };
    return {
      channel: () => channelObj,
      removeChannel: vi.fn(async () => "ok"),
      rpc: vi.fn(async () => ({ data: null, error: null })),
    };
  },
}));

const sampleState: IntentState = {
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
    state: "ACTIVE",
    active_creator_count: 2,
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
      {
        id: "c2",
        user_id: "00000000-0000-0000-0000-000000000001",
        channel_id: "UCXuqSBlHAE6Xw-yeJA0Tunw",
        handle: "@LinusTechTips",
        title: "Linus Tech Tips",
        avatar_url: null,
        is_active: true,
        added_at: "2026-12-02T00:00:00Z",
      },
    ],
    active_cycle: {
      id: "cyc-1",
      user_id: "00000000-0000-0000-0000-000000000001",
      feed_mode: "shorts_only",
      target_count: 6,
      completed_count: 2,
      current_index: 2,
      status: "active",
      window_start_at: "2026-12-08T01:30:00Z",
      generated_at: "2026-12-09T01:15:00Z",
      completed_at: null,
      cooldown_hours_snapshot: null,
      cooldown_until: null,
    },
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
    attempts_used: 1,
    attempts_remaining: 3,
    selections: [],
    attempts: [],
    open_session: null,
    latest_session: null,
  },
};

describe("DashboardClient (Desktop & Mobile Layouts)", () => {
  it("renders truthful active counts, concentric rings, and hairline system rows", async () => {
    render(
      <MotionProvider>
        <DashboardClient
          initialState={sampleState}
          userName="Elena Lin"
          userEmail="elena@example.com"
        />
      </MotionProvider>
    );

    expect(screen.getByText("Today’s media budget")).toBeInTheDocument();
    expect(screen.getByText("Today, intentionally.")).toBeInTheDocument();
    expect(screen.getByText("2 / 6 done")).toBeInTheDocument();
    expect(screen.getAllByText("0 / 2 picked")).toHaveLength(2);
    expect(screen.getByText("3 of 4")).toBeInTheDocument();

    // Focus mobile ring pill updates center readout
    const gamesFocusButton = screen.getByRole("button", { name: "Focus Games ring: 3 left" });
    fireEvent.click(gamesFocusButton);
    expect(screen.getByText("3 left")).toBeInTheDocument();

    // Open desktop limits dialog cleanly
    fireEvent.click(screen.getByRole("button", { name: "Inspect Shorts session limits" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("2 of 6 done");
    fireEvent.click(screen.getByRole("button", { name: "Close dialog" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });
});
