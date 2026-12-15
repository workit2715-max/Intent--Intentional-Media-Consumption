import * as React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GamesClient } from "@/components/games/GamesClient";
import { MotionProvider } from "@/components/providers/MotionProvider";
import { GameSessionAlarmController } from "@/lib/audio/gameAlarm";
import { isCuratedGameHost } from "@/lib/games/presets";
import type { IntentState } from "@/types/intent";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ prefetch: vi.fn(), push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/games",
}));

vi.mock("next-themes", () => ({
  ThemeProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useTheme: () => ({
    resolvedTheme: "light",
    setTheme: vi.fn(),
  }),
}));

const mockRpc = vi.fn();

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

function makeGamesState(overrides: Partial<IntentState["games"]> = {}): IntentState {
  return {
    server_now: "2026-12-09T03:30:00Z", // 09:00 IST (< 10:00 AM open)
    local_date: "2026-12-09",
    local_time: "09:00:00",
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
    videos: { window_open: false, closes_at_local: "08:00:00", selections: [] },
    games: {
      window_open: true,
      closes_at_local: "10:00:00",
      attempts_used: 1,
      attempts_remaining: 3,
      selections: [
        {
          id: "g1",
          user_id: "00000000-0000-0000-0000-000000000001",
          local_date: "2026-12-09",
          slot_index: 1,
          provider: "NYT Games",
          title: "Connections",
          url: "https://www.nytimes.com/games/connections",
          embed_url: null,
          launch_mode: "external_tab",
          unsupported_reason: null,
          created_at: "2026-12-09T01:00:00Z",
          updated_at: "2026-12-09T01:00:00Z",
        },
      ],
      attempts: [],
      open_session: null,
      latest_session: null,
      ...overrides,
    },
  };
}

describe("GamesClient (Two-Phase Launch, Shared 4 Attempts, Cross-Device Lock)", () => {
  it("cancels pending launch without consuming attempt when browser blocks external tab popup", async () => {
    mockRpc.mockImplementation(async (fnName: string) => {
      if (fnName === "begin_game_launch") {
        return { data: { id: "sess-pending-1" }, error: null };
      }
      if (fnName === "cancel_pending_game_launch") {
        return { data: true, error: null };
      }
      return { data: null, error: null };
    });
    const openSpy = vi.spyOn(window, "open").mockReturnValue(null);

    render(
      <MotionProvider>
        <GamesClient
          initialState={makeGamesState()}
          userName="Elena Lin"
          userEmail="elena@example.com"
        />
      </MotionProvider>
    );

    const startBtn = screen.getAllByRole("button", { name: /^Play/i })[0]!;
    fireEvent.click(startBtn);

    await waitFor(() => {
      expect(mockRpc).toHaveBeenCalledWith("cancel_pending_game_launch", {
        p_session_id: "sess-pending-1",
        p_reason: "popup_blocked",
      });
    });

    expect(mockRpc).not.toHaveBeenCalledWith("confirm_game_launch", expect.anything());
    expect(screen.getAllByRole("alert")[0]).toHaveTextContent(/No attempt was consumed/i);
    openSpy.mockRestore();
  });

  it("shows Active on another device and disables launching when another session is open", () => {
    const lockedState = makeGamesState({
      open_session: {
        id: "sess-other",
        user_id: "00000000-0000-0000-0000-000000000001",
        selection_id: "g1",
        local_date: "2026-12-09",
        device_label: "iPad Air · Safari",
        launch_mode: "external_tab",
        status: "active",
        pending_expires_at: "2026-12-09T03:20:30Z",
        started_at: "2026-12-09T03:20:05Z",
        expires_at: "2026-12-09T03:30:05Z",
        ended_at: null,
        created_at: "2026-12-09T03:20:00Z",
      },
    });

    render(
      <MotionProvider>
        <GamesClient
          initialState={lockedState}
          userName="Elena Lin"
          userEmail="elena@example.com"
        />
      </MotionProvider>
    );

    expect(screen.getByText("Active on another device")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^Play/i })[0]!).toBeDisabled();
    expect(screen.getByText(/session active on another device/i)).toBeInTheDocument();
  });

  it("shows manual external tab close instruction on expired session", () => {
    const expiredState = makeGamesState({
      latest_session: {
        id: "sess-exp",
        user_id: "00000000-0000-0000-0000-000000000001",
        selection_id: "g1",
        local_date: "2026-12-09",
        device_label: "Desktop · Web",
        launch_mode: "external_tab",
        status: "expired",
        pending_expires_at: "2026-12-09T03:00:30Z",
        started_at: "2026-12-09T03:00:02Z",
        expires_at: "2026-12-09T03:10:02Z",
        ended_at: "2026-12-09T03:10:02Z",
        created_at: "2026-12-09T03:00:00Z",
      },
    });

    render(
      <MotionProvider>
        <GamesClient
          initialState={expiredState}
          userName="Elena Lin"
          userEmail="elena@example.com"
        />
      </MotionProvider>
    );

    expect(screen.getAllByText(/Close the external tab manually/i).length).toBeGreaterThanOrEqual(
      1
    );
  });

  it("blocks javascript: URL before calling window.open and preserves closable handle on valid https launch", async () => {
    mockRpc.mockClear();
    mockRpc.mockImplementation(async (fnName: string) => {
      if (fnName === "begin_game_launch") {
        return { data: { id: "sess-unsafe-1" }, error: null };
      }
      if (fnName === "cancel_pending_game_launch") {
        return { data: true, error: null };
      }
      if (fnName === "confirm_game_launch") {
        return { data: { id: "sess-unsafe-1" }, error: null };
      }
      return { data: null, error: null };
    });

    const openSpy = vi.spyOn(window, "open").mockReturnValue(null);
    const unsafeState = makeGamesState({
      selections: [
        {
          id: "g-bad",
          user_id: "00000000-0000-0000-0000-000000000001",
          local_date: "2026-12-09",
          slot_index: 1,
          provider: "Custom",
          title: "Bad Game",
          url: "javascript:alert(1)",
          embed_url: null,
          launch_mode: "external_tab",
          unsupported_reason: null,
          created_at: "2026-12-09T01:00:00Z",
          updated_at: "2026-12-09T01:00:00Z",
        },
      ],
    });

    const { unmount } = render(
      <MotionProvider>
        <GamesClient
          initialState={unsafeState}
          userName="Elena Lin"
          userEmail="elena@example.com"
        />
      </MotionProvider>
    );

    fireEvent.click(screen.getAllByRole("button", { name: /^Play/i })[0]!);
    await waitFor(() => {
      expect(mockRpc).toHaveBeenCalledWith("cancel_pending_game_launch", {
        p_session_id: "sess-unsafe-1",
        p_reason: "unsafe_url",
      });
    });
    expect(openSpy).not.toHaveBeenCalled();
    unmount();

    const fakeWin = { closed: false, opener: window as unknown, close: vi.fn() };
    openSpy.mockReturnValue(fakeWin as unknown as Window);
    render(
      <MotionProvider>
        <GamesClient
          initialState={makeGamesState()}
          userName="Elena Lin"
          userEmail="elena@example.com"
        />
      </MotionProvider>
    );

    fireEvent.click(screen.getAllByRole("button", { name: /^Play/i })[0]!);
    await waitFor(() => {
      expect(openSpy).toHaveBeenCalledWith("https://www.nytimes.com/games/connections", "_blank");
    });
    // Preserve opener link on launched handle so Chrome allows opened.close() on expiry
    expect(fakeWin.opener).not.toBeNull();
    openSpy.mockRestore();
  });
});

describe("GamesClient Reliable Tab Close, Triggers & Refreshed Handle Loss", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    mockRpc.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    window.sessionStorage.clear();
  });

  it("shows manual close instruction straight away during active session when tab was refreshed and handle was lost", () => {
    window.sessionStorage.setItem("intent-external-launch-session-id", "sess-refreshed-1");
    const activeAfterRefresh = makeGamesState({
      open_session: {
        id: "sess-refreshed-1",
        user_id: "00000000-0000-0000-0000-000000000001",
        selection_id: "g1",
        local_date: "2026-12-09",
        device_label: "Desktop · Web",
        launch_mode: "external_tab",
        status: "active",
        pending_expires_at: "2026-12-09T03:20:30Z",
        started_at: "2026-12-09T03:20:05Z",
        expires_at: "2026-12-09T03:35:00Z",
        ended_at: null,
        created_at: "2026-12-09T03:20:00Z",
      },
    });

    render(
      <MotionProvider>
        <GamesClient
          initialState={activeAfterRefresh}
          userName="Elena Lin"
          userEmail="elena@example.com"
        />
      </MotionProvider>
    );

    const notice = screen.getByTestId("active-manual-close-warning");
    expect(notice).toHaveTextContent(/Close the external tab manually/i);
    expect(notice).toHaveTextContent(/refreshed/i);
    expect(notice).toHaveTextContent(/lost the tab handle/i);
  });

  it("closes external tab on window focus after expires_at passes and never shows closed unless opened.closed === true", async () => {
    // 1) Window close succeeds -> closed becomes true -> "external tab closed"
    let currentServerNow = "2026-12-09T03:30:00Z";
    const activeSessionObj = {
      id: "sess-focus-close",
      user_id: "00000000-0000-0000-0000-000000000001",
      selection_id: "g1",
      local_date: "2026-12-09",
      device_label: "Desktop · Web",
      launch_mode: "external_tab" as const,
      status: "active" as const,
      pending_expires_at: "2026-12-09T03:29:59Z",
      started_at: "2026-12-09T03:30:00Z",
      expires_at: "2026-12-09T03:30:02Z", // 2s later
      ended_at: null,
      created_at: "2026-12-09T03:30:00Z",
    };

    mockRpc.mockImplementation(async (fnName: string) => {
      if (fnName === "begin_game_launch") {
        return { data: { id: "sess-focus-close" }, error: null };
      }
      if (fnName === "confirm_game_launch") {
        return { data: activeSessionObj, error: null };
      }
      if (fnName === "get_intent_state") {
        const expired = Date.parse(currentServerNow) >= Date.parse(activeSessionObj.expires_at);
        return {
          data: {
            ...makeGamesState({
              open_session: expired ? null : activeSessionObj,
              latest_session: expired
                ? { ...activeSessionObj, status: "expired", ended_at: activeSessionObj.expires_at }
                : activeSessionObj,
            }),
            server_now: currentServerNow,
          },
          error: null,
        };
      }
      return { data: null, error: null };
    });

    const closableWin = {
      closed: false,
      opener: window as unknown,
      close: vi.fn(function (this: { closed: boolean }) {
        this.closed = true;
      }),
    };
    const openSpy = vi.spyOn(window, "open").mockReturnValue(closableWin as unknown as Window);

    const { unmount } = render(
      <MotionProvider>
        <GamesClient
          initialState={makeGamesState()}
          userName="Elena Lin"
          userEmail="elena@example.com"
        />
      </MotionProvider>
    );

    fireEvent.click(screen.getAllByRole("button", { name: /^Play/i })[0]!);
    await waitFor(() => {
      expect(mockRpc).toHaveBeenCalledWith("confirm_game_launch", {
        p_session_id: "sess-focus-close",
      });
    });

    // Advance clock past expires_at and fire window focus (simulating throttled background tab resuming)
    currentServerNow = "2026-12-09T03:30:05Z";
    const perfSpy = vi.spyOn(performance, "now").mockReturnValue(performance.now() + 6000);
    fireEvent(window, new Event("focus"));

    await waitFor(() => {
      expect(closableWin.close).toHaveBeenCalled();
      expect(
        screen.getAllByText(/Your 10-minute session ended and the external tab closed/i).length
      ).toBeGreaterThanOrEqual(1);
    });

    perfSpy.mockRestore();
    openSpy.mockRestore();
    unmount();

    // 2) Browser refuses to close (opened.closed remains false) -> NEVER claim "closed"
    currentServerNow = "2026-12-09T03:30:00Z";
    const unclosableWin = {
      closed: false,
      opener: window as unknown,
      close: vi.fn(), // does NOT flip closed to true
    };
    vi.spyOn(window, "open").mockReturnValue(unclosableWin as unknown as Window);

    const r2 = render(
      <MotionProvider>
        <GamesClient
          initialState={makeGamesState()}
          userName="Elena Lin"
          userEmail="elena@example.com"
        />
      </MotionProvider>
    );

    fireEvent.click(screen.getAllByRole("button", { name: /^Play/i })[0]!);
    await waitFor(() => {
      expect(mockRpc).toHaveBeenCalledWith("confirm_game_launch", {
        p_session_id: "sess-focus-close",
      });
    });

    currentServerNow = "2026-12-09T03:30:05Z";
    vi.spyOn(performance, "now").mockReturnValue(performance.now() + 6000);
    fireEvent(window, new Event("focus"));

    await waitFor(() => {
      expect(unclosableWin.close).toHaveBeenCalled();
      expect(screen.getAllByText(/Close the external tab manually/i).length).toBeGreaterThanOrEqual(
        1
      );
    });
    expect(screen.queryByText(/external tab closed/i)).not.toBeInTheDocument();
    r2.unmount();
  });

  it("classifies curated preset hosts vs custom pasted URLs cleanly", () => {
    expect(isCuratedGameHost("https://www.nytimes.com/games/connections")).toBe(true);
    expect(isCuratedGameHost("https://nytimes.com/games/wordle")).toBe(true);
    expect(isCuratedGameHost("https://poki.com/en/g/2048")).toBe(true);
    expect(isCuratedGameHost("https://games.poki.com/play")).toBe(true);

    expect(isCuratedGameHost("https://example.com/custom-game")).toBe(false);
    expect(isCuratedGameHost("https://evil-nytimes.com/games/wordle")).toBe(false);
    expect(isCuratedGameHost("https://lichess.org/")).toBe(false);
    expect(isCuratedGameHost("javascript:alert(1)")).toBe(false);
  });

  it("opens non-curated custom URLs with noopener,noreferrer, never retains window handle, and shows manual close from start", async () => {
    let currentServerNow = "2026-12-09T03:30:00Z";
    const customSelection = {
      id: "g-custom-1",
      user_id: "00000000-0000-0000-0000-000000000001",
      local_date: "2026-12-09",
      slot_index: 1 as const,
      provider: "example.com",
      title: "Custom Puzzle",
      url: "https://example.com/custom-puzzle",
      embed_url: null,
      launch_mode: "external_tab" as const,
      unsupported_reason: null,
      created_at: "2026-12-09T01:00:00Z",
      updated_at: "2026-12-09T01:00:00Z",
    };

    const customSession = {
      id: "sess-custom-1",
      user_id: "00000000-0000-0000-0000-000000000001",
      selection_id: "g-custom-1",
      local_date: "2026-12-09",
      device_label: "Desktop · Web",
      launch_mode: "external_tab" as const,
      status: "active" as const,
      pending_expires_at: "2026-12-09T03:29:59Z",
      started_at: "2026-12-09T03:30:00Z",
      expires_at: "2026-12-09T03:30:02Z",
      ended_at: null,
      created_at: "2026-12-09T03:30:00Z",
    };

    mockRpc.mockImplementation(async (fnName: string) => {
      if (fnName === "begin_game_launch") {
        return { data: { id: "sess-custom-1" }, error: null };
      }
      if (fnName === "confirm_game_launch") {
        return { data: customSession, error: null };
      }
      if (fnName === "get_intent_state") {
        const expired = Date.parse(currentServerNow) >= Date.parse(customSession.expires_at);
        return {
          data: {
            ...makeGamesState({
              selections: [customSelection],
              open_session: expired ? null : customSession,
              latest_session: expired
                ? { ...customSession, status: "expired", ended_at: customSession.expires_at }
                : customSession,
            }),
            server_now: currentServerNow,
          },
          error: null,
        };
      }
      return { data: null, error: null };
    });

    // Browsers return null when "noopener" is passed even when the tab opens cleanly
    const openSpy = vi.spyOn(window, "open").mockReturnValue(null);

    render(
      <MotionProvider>
        <GamesClient
          initialState={makeGamesState({ selections: [customSelection] })}
          userName="Elena Lin"
          userEmail="elena@example.com"
        />
      </MotionProvider>
    );

    // Pre-launch card shows manual close instruction from the start
    expect(screen.getByTestId("custom-manual-close-hint-1")).toHaveTextContent(
      /Close the tab manually/i
    );
    expect(screen.getByTestId("custom-manual-close-hint-mobile")).toHaveTextContent(
      /Close the tab manually/i
    );

    fireEvent.click(screen.getAllByRole("button", { name: /^Play/i })[0]!);
    await waitFor(() => {
      expect(mockRpc).toHaveBeenCalledWith("confirm_game_launch", {
        p_session_id: "sess-custom-1",
      });
    });

    expect(openSpy).toHaveBeenCalledWith(
      "https://example.com/custom-puzzle",
      "_blank",
      "noopener,noreferrer"
    );
    expect(mockRpc).not.toHaveBeenCalledWith("cancel_pending_game_launch", expect.anything());
    expect(window.sessionStorage.getItem("intent-external-launch-session-id")).toBeNull();

    // Active session shows manual close instruction straight away
    expect(screen.getByTestId("active-manual-close-warning")).toHaveTextContent(
      /Close the external tab manually when time expires/i
    );
    expect(screen.getByTestId("active-manual-close-warning")).toHaveTextContent(
      /noopener and noreferrer/i
    );

    // Expiry keeps manual close instruction and never claims tab closed
    currentServerNow = "2026-12-09T03:30:05Z";
    vi.spyOn(performance, "now").mockReturnValue(performance.now() + 6000);
    fireEvent(window, new Event("focus"));

    await waitFor(() => {
      expect(
        screen.getAllByText(/custom game URLs open with noopener and noreferrer/i).length
      ).toBeGreaterThanOrEqual(1);
    });
    expect(screen.queryByText(/external tab closed/i)).not.toBeInTheDocument();
  });

  it("keeps gesture-unlocked alarm schedule without cancelling on refresh, triggers playAlarmNow fallback, and preserves closed_verified across retries", async () => {
    const scheduleSpy = vi.spyOn(GameSessionAlarmController.prototype, "scheduleAtDelay");
    const playNowSpy = vi
      .spyOn(GameSessionAlarmController.prototype, "playAlarmNow")
      .mockReturnValue("scheduled");

    let serverConfirmedExpired = false;
    let currentServerNow = "2026-12-09T03:30:00Z";
    const curatedSession = {
      id: "sess-curated-retry",
      user_id: "00000000-0000-0000-0000-000000000001",
      selection_id: "g1",
      local_date: "2026-12-09",
      device_label: "Desktop · Web",
      launch_mode: "external_tab" as const,
      status: "active" as const,
      pending_expires_at: "2026-12-09T03:29:59Z",
      started_at: "2026-12-09T03:30:00Z",
      expires_at: "2026-12-09T03:40:00Z", // exactly 10m later
      ended_at: null,
      created_at: "2026-12-09T03:30:00Z",
    };

    mockRpc.mockImplementation(async (fnName: string) => {
      if (fnName === "begin_game_launch") {
        return { data: { id: "sess-curated-retry" }, error: null };
      }
      if (fnName === "confirm_game_launch") {
        return { data: curatedSession, error: null };
      }
      if (fnName === "get_intent_state") {
        const stillActive = !serverConfirmedExpired;
        return {
          data: {
            ...makeGamesState({
              open_session: stillActive ? curatedSession : null,
              latest_session: stillActive
                ? curatedSession
                : { ...curatedSession, status: "expired", ended_at: curatedSession.expires_at },
            }),
            server_now: currentServerNow,
          },
          error: null,
        };
      }
      return { data: null, error: null };
    });

    const closableWin = {
      closed: false,
      opener: window as unknown,
      close: vi.fn(function (this: { closed: boolean }) {
        this.closed = true;
      }),
    };
    vi.spyOn(window, "open").mockReturnValue(closableWin as unknown as Window);

    render(
      <MotionProvider>
        <GamesClient
          initialState={makeGamesState()}
          userName="Elena Lin"
          userEmail="elena@example.com"
        />
      </MotionProvider>
    );

    fireEvent.click(screen.getAllByRole("button", { name: /^Play/i })[0]!);
    await waitFor(() => {
      expect(mockRpc).toHaveBeenCalledWith("confirm_game_launch", {
        p_session_id: "sess-curated-retry",
      });
      expect(screen.getByText(/Active game session/i)).toBeInTheDocument();
    });

    // Must schedule ONCE during click gesture, NOT cancel & reschedule inside useEffect after refresh
    expect(scheduleSpy).toHaveBeenCalledTimes(1);

    // Jump past expires_at while server still reports active (simulating 20ms clock ahead):
    // try #1 closes the tab and does NOT ring alarm yet.
    currentServerNow = "2026-12-09T03:40:01Z";
    const basePerf = performance.now();
    const perfSpy = vi.spyOn(performance, "now").mockReturnValue(basePerf + 602_000);
    fireEvent(window, new Event("focus"));

    await waitFor(() => {
      expect(closableWin.close).toHaveBeenCalledTimes(1);
    });
    expect(playNowSpy).not.toHaveBeenCalled();

    // Retry #2 confirms expiry on server -> must call playAlarmNow() and preserve closed_verified
    serverConfirmedExpired = true;
    fireEvent(window, new Event("focus"));

    await waitFor(() => {
      expect(playNowSpy).toHaveBeenCalledWith({ enabled: true, volumePercent: 80 });
      expect(
        screen.getAllByText(/Your 10-minute session ended and the external tab closed/i).length
      ).toBeGreaterThanOrEqual(1);
    });
    expect(screen.getAllByRole("button", { name: "Stop alarm" }).length).toBeGreaterThanOrEqual(1);
    perfSpy.mockRestore();
  });
});
