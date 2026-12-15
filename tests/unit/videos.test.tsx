import * as React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MotionProvider } from "@/components/providers/MotionProvider";
import { VideosClient } from "@/components/videos/VideosClient";
import { DailyVideoPlayer, type DailyVideoPlayerHandle } from "@/components/videos/DailyVideoPlayer";
import { MobileVideoControls } from "@/components/videos/MobileVideoControls";
import {
  mapYoutubePlayerErrorReason,
  resolveVideoPlaybackSpec,
  YOUTUBE_EMBED_ALLOW,
  YOUTUBE_EMBED_SANDBOX,
} from "@/lib/videos/embedConfig";
import type { IntentState } from "@/types/intent";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ prefetch: vi.fn(), push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/videos",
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

function makeVideosState(serverNow: string, windowOpen: boolean): IntentState {
  return {
    server_now: serverNow,
    local_date: "2026-12-09",
    local_time: windowOpen ? "07:00:00" : "08:05:00",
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
      window_open: windowOpen,
      closes_at_local: "08:00:00",
      selections: [
        {
          id: "v1",
          user_id: "00000000-0000-0000-0000-000000000001",
          local_date: "2026-12-09",
          slot_index: 1,
          url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
          embed_url: "https://www.youtube.com/embed/dQw4w9WgXcQ?rel=0&playsinline=1",
          provider: "YouTube",
          title: "Architectural Lighting in Tokyo",
          thumbnail_url: null,
          duration_seconds: 2280,
          is_embeddable: true,
          unsupported_reason: null,
          created_at: "2026-12-09T01:00:00Z",
          updated_at: "2026-12-09T01:00:00Z",
        },
      ],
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
  };
}

describe("VideosClient (Desktop Timeline & Mobile Sunrise Dial)", () => {
  it("renders open window slots and sandboxed embedded iframe when before 8:00 AM local", () => {
    // 07:00 IST = 01:30 UTC
    render(
      <MotionProvider>
        <VideosClient
          initialState={makeVideosState("2026-12-09T01:30:00Z", true)}
          userName="Elena Lin"
          userEmail="elena@example.com"
        />
      </MotionProvider>
    );

    expect(screen.getAllByText("Morning window open").length).toBeGreaterThanOrEqual(1);
    const iframe = screen.getByTitle("Architectural Lighting in Tokyo");
    expect(iframe).toHaveAttribute("sandbox", YOUTUBE_EMBED_SANDBOX);
    expect(iframe).toHaveAttribute("referrerpolicy", "strict-origin-when-cross-origin");
    expect(iframe).toHaveAttribute("allow", YOUTUBE_EMBED_ALLOW);
    expect(iframe).toHaveAttribute(
      "src",
      expect.stringContaining("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ")
    );
    expect(screen.getByRole("button", { name: "Play Slot 1" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open on YouTube" })).toHaveAttribute(
      "href",
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
    );
    expect(screen.getByRole("button", { name: "Add video" })).toBeInTheDocument();
  });

  it("seals slots and removes edit/delete inputs once 8:00 AM local passes", () => {
    // 08:05 IST = 02:35 UTC
    render(
      <MotionProvider>
        <VideosClient
          initialState={makeVideosState("2026-12-09T02:35:00Z", false)}
          userName="Elena Lin"
          userEmail="elena@example.com"
        />
      </MotionProvider>
    );

    expect(screen.getAllByText("SEALED").length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByRole("button", { name: "Add video" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove" })).not.toBeInTheDocument();
    // Selected video remains playable inside Intent when sealed
    expect(screen.getByTitle("Architectural Lighting in Tokyo")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Play Slot 1" })).toBeInTheDocument();
  });

  it("upgrades YouTube embed URLs to youtube-nocookie with enablejsapi and maps error codes cleanly", () => {
    const spec = resolveVideoPlaybackSpec({
      url: "https://youtu.be/M7lc1UVf-VE",
      embed_url: "https://www.youtube.com/embed/M7lc1UVf-VE",
      provider: "YouTube",
      is_embeddable: true,
      unsupported_reason: null,
    });
    expect(spec.kind).toBe("youtube");
    expect(spec.embedSrc).toBe(
      "https://www.youtube-nocookie.com/embed/M7lc1UVf-VE?playsinline=1&rel=0&enablejsapi=1"
    );
    expect(spec.openUrl).toBe("https://www.youtube.com/watch?v=M7lc1UVf-VE");
    expect(spec.sandbox).toContain("allow-popups-to-escape-sandbox");
    expect(spec.sandbox).toContain("allow-forms");

    expect(mapYoutubePlayerErrorReason(101)).toMatch(/uploader disabled/i);
    expect(mapYoutubePlayerErrorReason(150)).toMatch(/uploader disabled/i);
    expect(mapYoutubePlayerErrorReason(153)).toMatch(/Error 153/i);
  });

  it("shows honest unsupported state with Open on YouTube link when YT fires onError 150 or 153", async () => {
    let capturedOnError: ((e: { data: number }) => void) | undefined;
    const destroySpy = vi.fn();

    window.YT = {
      Player: vi.fn(function (_el, opts) {
        capturedOnError = opts.events?.onError;
        return {
          playVideo: vi.fn(),
          pauseVideo: vi.fn(),
          stopVideo: vi.fn(),
          mute: vi.fn(),
          unMute: vi.fn(),
          isMuted: () => false,
          seekTo: vi.fn(),
          getCurrentTime: () => 0,
          getDuration: () => 120,
          getVideoLoadedFraction: () => 0,
          getAvailablePlaybackRates: () => [1],
          getPlaybackRate: () => 1,
          setPlaybackRate: vi.fn(),
          getPlayerState: () => -1,
          destroy: destroySpy,
        };
      }) as unknown as NonNullable<typeof window.YT>["Player"],
    };

    const { unmount } = render(
      <DailyVideoPlayer
        selection={makeVideosState("2026-12-09T01:30:00Z", true).videos.selections[0]!}
      />
    );

    await screen.findByTitle("Architectural Lighting in Tokyo");
    expect(capturedOnError).toBeDefined();

    fireEvent(window, new Event("noop"));
    React.act(() => {
      capturedOnError?.({ data: 150 });
    });

    expect(screen.getByTestId("video-unsupported-fallback")).toHaveTextContent(
      /uploader disabled embedded playback/i
    );
    expect(screen.getByRole("link", { name: "Open on YouTube" })).toHaveAttribute(
      "href",
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
    );

    unmount();
    expect(destroySpy).toHaveBeenCalled();
    delete window.YT;
  });

  it("wires custom mobile touch controls to Play/Pause, +/-10s seek, slider, Mute, dynamic Speed rates, and Fullscreen", () => {
    const mockHandle: DailyVideoPlayerHandle = {
      play: vi.fn(),
      pause: vi.fn(),
      togglePlay: vi.fn(),
      seekTo: vi.fn(),
      seekBy: vi.fn(),
      toggleMute: vi.fn(),
      setPlaybackRate: vi.fn(),
      tryNativeVideoFullscreen: vi.fn(() => false),
      destroy: vi.fn(),
    };
    const playerRef = { current: mockHandle };
    const onToggleFullscreen = vi.fn();

    render(
      <MobileVideoControls
        playbackState={{ status: "playing" }}
        metrics={{
          currentTime: 35,
          duration: 180,
          bufferedFraction: 0.5,
          isMuted: false,
          playbackRate: 1,
          availableRates: [0.5, 1, 1.25, 1.5, 2],
        }}
        playerRef={playerRef}
        isFullscreen={false}
        onToggleFullscreen={onToggleFullscreen}
      />
    );

    expect(screen.getByTestId("video-current-time")).toHaveTextContent("0:35");
    expect(screen.getByTestId("video-total-time")).toHaveTextContent("3:00");

    fireEvent.click(screen.getByRole("button", { name: /Pause/i }));
    expect(mockHandle.togglePlay).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Back 10 seconds" }));
    expect(mockHandle.seekBy).toHaveBeenCalledWith(-10);

    fireEvent.click(screen.getByRole("button", { name: "Forward 10 seconds" }));
    expect(mockHandle.seekBy).toHaveBeenCalledWith(10);

    fireEvent.click(screen.getByRole("button", { name: "Mute video" }));
    expect(mockHandle.toggleMute).toHaveBeenCalledTimes(1);

    const slider = screen.getByRole("slider", { name: "Seek video position" });
    fireEvent.change(slider, { target: { value: "90" } });
    expect(mockHandle.seekTo).toHaveBeenCalledWith(90);

    fireEvent.click(screen.getByRole("button", { name: "Playback speed 1x" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "1.5x" }));
    expect(mockHandle.setPlaybackRate).toHaveBeenCalledWith(1.5);

    fireEvent.click(screen.getByRole("button", { name: "Enter fullscreen" }));
    expect(onToggleFullscreen).toHaveBeenCalledTimes(1);
  });
});
