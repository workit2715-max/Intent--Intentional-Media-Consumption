"use client";

import * as React from "react";
import { m } from "framer-motion";
import { AppShell } from "@/components/layout/AppShell";
import { BottomSheet } from "@/components/ui/BottomSheet";
import {
  ChevronRightIcon,
  CloseIcon,
  PauseIcon,
  PlayTriangleIcon,
  VideosIcon,
} from "@/components/ui/Icons";
import { surfaceEnterTransition } from "@/components/providers/MotionProvider";
import {
  DailyVideoPlayer,
  type DailyVideoMetrics,
  type DailyVideoPlayerHandle,
  type DailyVideoPlayerState,
} from "@/components/videos/DailyVideoPlayer";
import { MobileVideoControls } from "@/components/videos/MobileVideoControls";
import { useIntentState } from "@/hooks/useIntentState";
import { createClient } from "@/lib/supabase/client";
import { formatCountdownHms, formatCountdownShort } from "@/lib/clock";
import {
  computeDailyWindowStatus,
  getZonedClockParts,
  normalizeTimezone,
} from "@/lib/intent/viewModels";
import { resolveVideoPlaybackSpec } from "@/lib/videos/embedConfig";
import type { DailyVideoSelection, IntentState } from "@/types/intent";

interface VideosClientProps {
  initialState: IntentState;
  userName: string | null;
  userEmail: string | null;
}

const SUPPORTED_PROVIDERS = ["YouTube", "Vimeo", "Dailymotion", "Direct MP4/WebM"];

function formatLocalNowLabel(nowMs: number, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: normalizeTimezone(timeZone),
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    }).format(new Date(nowMs));
  } catch {
    return "--:--";
  }
}

function formatDurationMinutes(seconds: number | null): string {
  if (!seconds || !Number.isFinite(seconds)) return "Embed";
  return `${Math.max(1, Math.round(seconds / 60))}m`;
}

function formatPlayerStatusBadge(state: DailyVideoPlayerState): string | null {
  switch (state.status) {
    case "playing":
      return "Playing";
    case "paused":
      return "Paused";
    case "buffering":
      return "Loading video";
    case "ended":
      return "Ended";
    case "unsupported":
      return "Unsupported embed";
    case "ready":
      return "Ready to play";
    default:
      return null;
  }
}

export function VideosClient({
  initialState,
  userName,
  userEmail,
}: VideosClientProps) {
  const supabaseRef = React.useRef<ReturnType<typeof createClient> | null>(null);
  if (!supabaseRef.current) {
    supabaseRef.current = createClient();
  }

  const { state, clock, refresh } = useIntentState(initialState);
  const [nowMs, setNowMs] = React.useState<number>(() => Date.parse(initialState.server_now));
  const [slotInputs, setSlotInputs] = React.useState<Record<1 | 2, string>>({
    1: "",
    2: "",
  });
  const [slotErrors, setSlotErrors] = React.useState<Record<1 | 2, string | null>>({
    1: null,
    2: null,
  });
  const [busySlot, setBusySlot] = React.useState<1 | 2 | null>(null);

  // Active breakpoint prevents hidden CSS layout from mounting a duplicate YT player
  const [isDesktopViewport, setIsDesktopViewport] = React.useState<boolean | null>(null);
  React.useEffect(() => {
    if (typeof window.matchMedia !== "function") {
      setIsDesktopViewport(true);
      return;
    }
    const mq = window.matchMedia("(min-width: 768px)");
    const update = () => setIsDesktopViewport(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  // Mobile player bottom sheet state
  const [mobileSheetSlot, setMobileSheetSlot] = React.useState<1 | 2 | null>(null);
  const [mobileAutoplay, setMobileAutoplay] = React.useState(false);
  const [mobileSheetNonce, setMobileSheetNonce] = React.useState(0);
  const mobilePlayerRef = React.useRef<DailyVideoPlayerHandle | null>(null);
  const mobilePlayerStageRef = React.useRef<HTMLDivElement | null>(null);
  const [mobilePlaybackState, setMobilePlaybackState] = React.useState<DailyVideoPlayerState>({
    status: "idle",
  });
  const [mobileMetrics, setMobileMetrics] = React.useState<DailyVideoMetrics>({
    currentTime: 0,
    duration: 0,
    bufferedFraction: 0,
    isMuted: false,
    playbackRate: 1,
    availableRates: [1],
  });
  const [isMobileFullscreen, setIsMobileFullscreen] = React.useState(false);

  React.useEffect(() => {
    const onFullscreenChange = () => {
      const fsEl =
        document.fullscreenElement ??
        (document as Document & { webkitFullscreenElement?: Element | null }).webkitFullscreenElement;
      setIsMobileFullscreen(Boolean(fsEl));
    };
    document.addEventListener("fullscreenchange", onFullscreenChange);
    document.addEventListener("webkitfullscreenchange", onFullscreenChange);
    return () => {
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      document.removeEventListener("webkitfullscreenchange", onFullscreenChange);
    };
  }, []);

  // Desktop inline player handles & optional theater modal state
  const desktopPlayer1Ref = React.useRef<DailyVideoPlayerHandle | null>(null);
  const desktopPlayer2Ref = React.useRef<DailyVideoPlayerHandle | null>(null);
  const [desktopStates, setDesktopStates] = React.useState<
    Record<1 | 2, DailyVideoPlayerState>
  >({
    1: { status: "idle" },
    2: { status: "idle" },
  });
  const [desktopTheaterSlot, setDesktopTheaterSlot] = React.useState<1 | 2 | null>(null);
  const desktopTheaterPlayerRef = React.useRef<DailyVideoPlayerHandle | null>(null);
  const [desktopTheaterState, setDesktopTheaterState] = React.useState<DailyVideoPlayerState>({
    status: "idle",
  });

  const tz = normalizeTimezone(state.profile.timezone);
  const windowInfo = React.useMemo(() => computeDailyWindowStatus(nowMs, tz, 8), [nowMs, tz]);
  const prevOpenRef = React.useRef<boolean>(initialState.videos.window_open);

  React.useEffect(() => {
    setNowMs(clock.nowMs());
    const id = window.setInterval(() => {
      const current = clock.nowMs();
      setNowMs(current);
      const nextStatus = computeDailyWindowStatus(current, tz, 8);
      if (prevOpenRef.current !== nextStatus.isOpen) {
        prevOpenRef.current = nextStatus.isOpen;
        void refresh();
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [clock, refresh, tz]);

  const slot1 = state.videos.selections.find((s) => s.slot_index === 1) ?? null;
  const slot2 = state.videos.selections.find((s) => s.slot_index === 2) ?? null;

  const isWindowOpen = windowInfo.isOpen;
  const zoned = getZonedClockParts(nowMs, tz);
  const elapsedMinutesToday = zoned.hour * 60 + zoned.minute;
  const windowProgressRatio = isWindowOpen
    ? Math.max(0.02, Math.min(1, elapsedMinutesToday / 480))
    : 1;

  // Semicircular sunrise dial geometry matching Stitch mobile-videos (M 24 136 A 116 116 0 0 1 256 136)
  const ARC_LENGTH = 364.42;
  const arcOffset = ARC_LENGTH * (1 - windowProgressRatio);
  const angleRad = Math.PI * windowProgressRatio;
  const sunCx = 140 - 116 * Math.cos(angleRad);
  const sunCy = 136 - 116 * Math.sin(angleRad);

  const openMobilePlayerSheet = (slotNum: 1 | 2, autoplay: boolean) => {
    setMobileAutoplay(autoplay);
    setMobileSheetNonce((n) => n + 1);
    setMobilePlaybackState({ status: "idle" });
    setMobileMetrics({
      currentTime: 0,
      duration: 0,
      bufferedFraction: 0,
      isMuted: false,
      playbackRate: 1,
      availableRates: [1],
    });
    setMobileSheetSlot(slotNum);
  };

  const handleCloseMobileSheet = React.useCallback(() => {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    }
    mobilePlayerRef.current?.destroy();
    setMobileSheetSlot(null);
    setMobileAutoplay(false);
    setIsMobileFullscreen(false);
    setMobilePlaybackState({ status: "idle" });
  }, []);

  const handleToggleMobileFullscreen = React.useCallback(async () => {
    const fsDoc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void> | void;
    };
    if (document.fullscreenElement || fsDoc.webkitFullscreenElement) {
      try {
        if (document.exitFullscreen) await document.exitFullscreen();
        else await fsDoc.webkitExitFullscreen?.();
      } catch {
        setIsMobileFullscreen(false);
      }
      return;
    }

    const stage = mobilePlayerStageRef.current as
      | (HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> | void })
      | null;
    if (stage) {
      try {
        if (typeof stage.requestFullscreen === "function") {
          await stage.requestFullscreen();
          return;
        }
        if (typeof stage.webkitRequestFullscreen === "function") {
          await stage.webkitRequestFullscreen();
          return;
        }
      } catch {
        // Fallback to native iOS <video> or viewport-expanded stage
      }
    }

    if (mobilePlayerRef.current?.tryNativeVideoFullscreen()) {
      return;
    }

    setIsMobileFullscreen((prev) => !prev);
  }, []);

  const handleCloseDesktopTheater = React.useCallback(() => {
    desktopTheaterPlayerRef.current?.destroy();
    setDesktopTheaterSlot(null);
    setDesktopTheaterState({ status: "idle" });
  }, []);

  React.useEffect(() => {
    if (desktopTheaterSlot === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        handleCloseDesktopTheater();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [desktopTheaterSlot, handleCloseDesktopTheater]);

  const handleSaveSlot = async (slotIndex: 1 | 2, e?: React.FormEvent) => {
    e?.preventDefault();
    const rawUrl = slotInputs[slotIndex].trim();
    if (!rawUrl) {
      setSlotErrors((prev) => ({ ...prev, [slotIndex]: "Paste a video URL first." }));
      return;
    }

    setBusySlot(slotIndex);
    setSlotErrors((prev) => ({ ...prev, [slotIndex]: null }));

    try {
      const res = await fetch("/api/videos/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: rawUrl, slotIndex, save: true }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setSlotErrors((prev) => ({
          ...prev,
          [slotIndex]:
            data.error ?? "This provider or URL does not allow embedded playback inside Intent.",
        }));
        return;
      }

      setSlotInputs((prev) => ({ ...prev, [slotIndex]: "" }));
      await refresh();
    } catch {
      setSlotErrors((prev) => ({
        ...prev,
        [slotIndex]: "Network error while checking this video link.",
      }));
    } finally {
      setBusySlot(null);
    }
  };

  const handleRemoveSlot = async (slotIndex: 1 | 2) => {
    if (!supabaseRef.current) return;
    setBusySlot(slotIndex);
    setSlotErrors((prev) => ({ ...prev, [slotIndex]: null }));
    try {
      const { error } = await supabaseRef.current.rpc("delete_daily_video", {
        p_slot_index: slotIndex,
      });
      if (error) {
        setSlotErrors((prev) => ({ ...prev, [slotIndex]: error.message }));
        return;
      }
      if (mobileSheetSlot === slotIndex) {
        handleCloseMobileSheet();
      }
      if (desktopTheaterSlot === slotIndex) {
        handleCloseDesktopTheater();
      }
      await refresh();
    } finally {
      setBusySlot(null);
    }
  };

  const localNowLabel = formatLocalNowLabel(nowMs, tz);
  const activeMobileSlotSelection: DailyVideoSelection | null =
    mobileSheetSlot === 1 ? slot1 : mobileSheetSlot === 2 ? slot2 : null;
  const activeMobileSpec = activeMobileSlotSelection
    ? resolveVideoPlaybackSpec(activeMobileSlotSelection)
    : null;
  const mobileStatusBadge = formatPlayerStatusBadge(mobilePlaybackState);

  const activeDesktopTheaterSelection: DailyVideoSelection | null =
    desktopTheaterSlot === 1 ? slot1 : desktopTheaterSlot === 2 ? slot2 : null;
  const activeDesktopTheaterSpec = activeDesktopTheaterSelection
    ? resolveVideoPlaybackSpec(activeDesktopTheaterSelection)
    : null;
  const desktopTheaterStatusBadge = formatPlayerStatusBadge(desktopTheaterState);

  return (
    <AppShell section="videos" userName={userName} userEmail={userEmail}>
      {/* DESKTOP LAYOUT (>= 768px): Timeline + Two Side-by-Side 16:9 Theater Slots */}
      <div className="hidden md:block">
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg mb-gutter-xl items-end">
          <div className="lg:col-span-8 flex flex-col gap-gutter-xs">
            <h1 className="font-display text-display-lg-mobile lg:text-display-lg text-light-videos-brown-ink dark:text-dark-videos-brown-ink text-balance">
              Choose two, before 8 AM.
            </h1>
            <p className="font-body text-body-lg text-light-videos-brown-muted dark:text-dark-videos-brown-muted text-pretty max-w-prose">
              {isWindowOpen
                ? "Plan your calm viewing queue during the morning window. Once 8:00 AM arrives, your slots seal for the day."
                : "Your 8:00 AM selection window is frozen for today. Selected videos remain playable inside Intent until midnight."}
            </p>
          </div>

          <div className="lg:col-span-4 flex lg:justify-end min-w-0">
            <div className="inline-flex max-w-full items-center gap-gutter-sm rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-videos-card dark:bg-dark-videos-card px-gutter-md py-gutter-xs font-label text-label-md text-light-videos-brown-muted dark:text-dark-videos-brown-muted shadow-[0_2px_12px_rgba(0,0,0,0.04)]">
              <span className="w-2 h-2 rounded-full bg-light-videos-gold dark:bg-dark-videos-gold shrink-0" aria-hidden="true" />
              <span className="truncate">
                {isWindowOpen ? `Window open · ${tz}` : `Frozen until 12:00 AM · ${tz}`}
              </span>
            </div>
          </div>
        </section>

        {/* Timeline Bar (12:00 AM to 8:00 AM) */}
        <m.section
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={surfaceEnterTransition}
          className="rounded-card border border-light-outline-variant dark:border-dark-outline-variant bg-light-videos-card dark:bg-dark-videos-card p-gutter-xl shadow-[0_2px_12px_rgba(0,0,0,0.04)] dark:shadow-[0_4px_20px_rgba(0,0,0,0.28)] mb-gutter-xl flex flex-col gap-gutter-md"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md">
            <div className="flex items-center gap-gutter-sm">
              <span
                role="status"
                className="inline-flex items-center gap-gutter-xs rounded-full bg-light-videos-gold-container text-light-on-videos-gold-container dark:bg-dark-videos-gold-container dark:text-dark-on-videos-gold-container px-gutter-sm py-gutter-xs font-label text-label-md"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-light-videos-gold dark:bg-dark-videos-gold" aria-hidden="true" />
                <span>{isWindowOpen ? "Morning window open" : "Window sealed at 8:00 AM"}</span>
              </span>
              <span className="font-mono text-mono-sm tabular-nums text-light-videos-brown-muted dark:text-dark-videos-brown-muted">
                {localNowLabel} now
              </span>
            </div>

            <span className="font-mono text-mono-md tabular-nums text-light-videos-brown-ink dark:text-dark-videos-brown-ink">
              {isWindowOpen
                ? `${formatCountdownHms(windowInfo.msUntilClose)} left to choose`
                : `Resets in ${formatCountdownHms(windowInfo.msUntilNextOpen)}`}
            </span>
          </div>

          <div className="relative py-gutter-xs">
            <div className="w-full h-2.5 rounded-full bg-light-videos-amber-tint dark:bg-dark-videos-amber-tint overflow-hidden">
              <div
                className="h-full rounded-full bg-light-videos-gold dark:bg-dark-videos-gold transition-all duration-state-change"
                style={{ width: `${Math.round(windowProgressRatio * 100)}%` }}
              />
            </div>
            <div
              className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-light-videos-gold dark:bg-dark-videos-gold border-2 border-light-videos-card dark:border-dark-videos-card shadow-[0_0_14px_rgba(245,165,36,0.75)]"
              style={{ left: `${Math.round(windowProgressRatio * 100)}%` }}
              aria-hidden="true"
            />
          </div>

          <div className="flex items-center justify-between">
            <span className="font-mono text-mono-sm tabular-nums text-light-videos-brown-muted dark:text-dark-videos-brown-muted">
              12:00 AM
            </span>
            <span className="font-mono text-mono-sm tabular-nums text-light-videos-brown-muted dark:text-dark-videos-brown-muted">
              04:00 AM
            </span>
            <span className="font-mono text-mono-sm tabular-nums text-light-videos-brown-ink dark:text-dark-videos-brown-ink">
              08:00 AM · Closes
            </span>
          </div>
        </m.section>

        {/* Two Large Slot Cards */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-stretch mb-gutter-xl">
          {([1, 2] as const).map((slotNum) => {
            const selection = slotNum === 1 ? slot1 : slot2;
            const err = slotErrors[slotNum];
            const isBusy = busySlot === slotNum;
            const playerHandleRef = slotNum === 1 ? desktopPlayer1Ref : desktopPlayer2Ref;
            const inlineState = desktopStates[slotNum];
            const spec = selection ? resolveVideoPlaybackSpec(selection) : null;
            const canPlayInline =
              Boolean(selection?.is_embeddable) &&
              spec?.kind !== "unsupported" &&
              inlineState.status !== "unsupported";

            return (
              <article
                key={slotNum}
                className="lg:col-span-6 h-full rounded-card border border-light-outline-variant dark:border-dark-outline-variant bg-light-videos-card dark:bg-dark-videos-card p-gutter-xl shadow-[0_2px_12px_rgba(0,0,0,0.04)] dark:shadow-[0_4px_20px_rgba(0,0,0,0.28)] flex flex-col justify-between gap-gutter-lg"
              >
                <div className="flex flex-col gap-gutter-lg">
                  <header className="flex items-center justify-between gap-gutter-md">
                    <h2 className="font-headline text-headline-md text-light-videos-brown-ink dark:text-dark-videos-brown-ink">
                      Slot {slotNum}
                    </h2>
                    {selection ? (
                      <div className="flex items-center gap-gutter-xs">
                        <span className="inline-flex items-center rounded-full bg-light-videos-gold-container text-light-on-videos-gold-container dark:bg-dark-videos-gold-container dark:text-dark-on-videos-gold-container px-gutter-sm py-gutter-xs font-label text-label-md">
                          {selection.provider}
                        </span>
                        {!isWindowOpen ? (
                          <span className="rounded-sm border border-light-videos-brown-muted/50 px-2 py-0.5 font-mono text-mono-sm uppercase tracking-wider text-light-videos-brown-ink dark:text-dark-videos-brown-ink">
                            SEALED
                          </span>
                        ) : null}
                      </div>
                    ) : (
                      <span className="font-label text-label-md text-light-videos-brown-muted dark:text-dark-videos-brown-muted">
                        {isWindowOpen ? "Empty" : "Locked"}
                      </span>
                    )}
                  </header>

                  {selection && spec ? (
                    <div className="flex flex-col gap-gutter-sm">
                      <div className="aspect-video w-full rounded-lg overflow-hidden border border-light-outline-variant dark:border-dark-outline-variant bg-dark-surface">
                        <DailyVideoPlayer
                          selection={selection}
                          active={isDesktopViewport === true && desktopTheaterSlot !== slotNum}
                          autoplayOnMount={false}
                          playerRef={playerHandleRef}
                          onPlaybackChange={(next) =>
                            setDesktopStates((prev) => ({ ...prev, [slotNum]: next }))
                          }
                        />
                      </div>
                      <div className="flex items-start justify-between gap-gutter-md">
                        <div className="flex flex-col gap-0.5 min-w-0">
                          <span className="font-title text-title-md text-light-videos-brown-ink dark:text-dark-videos-brown-ink line-clamp-2">
                            {selection.title}
                          </span>
                          <span className="font-body text-body-sm text-light-videos-brown-muted dark:text-dark-videos-brown-muted truncate">
                            {selection.url}
                          </span>
                        </div>
                        {isWindowOpen ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleRemoveSlot(slotNum)}
                            className="shrink-0 min-h-[36px] px-gutter-sm rounded-full border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm text-light-videos-brown-muted dark:text-dark-videos-brown-muted hover:text-light-error dark:hover:text-dark-error"
                          >
                            Remove
                          </button>
                        ) : null}
                      </div>

                      {/* Desktop explicit playback & Open controls */}
                      <div className="flex flex-wrap items-center gap-gutter-sm pt-gutter-xs">
                        {canPlayInline ? (
                          <>
                            <button
                              type="button"
                              aria-pressed={
                                inlineState.status === "playing" ||
                                inlineState.status === "buffering"
                              }
                              aria-label={
                                inlineState.status === "playing"
                                  ? `Pause Slot ${slotNum}`
                                  : `Play Slot ${slotNum}`
                              }
                              onClick={() => {
                                desktopPlayer1Ref.current?.pause();
                                desktopPlayer2Ref.current?.pause();
                                playerHandleRef.current?.togglePlay();
                              }}
                              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-full bg-light-videos-gold text-light-on-videos-gold dark:bg-dark-videos-gold dark:text-dark-on-videos-gold px-gutter-md py-gutter-xs font-label text-label-md transition-opacity hover:opacity-90"
                            >
                              {inlineState.status === "playing" ? (
                                <>
                                  <PauseIcon size={16} />
                                  <span>Pause</span>
                                </>
                              ) : inlineState.status === "buffering" ? (
                                <>
                                  <PlayTriangleIcon size={16} filled />
                                  <span>Starting...</span>
                                </>
                              ) : (
                                <>
                                  <PlayTriangleIcon size={16} filled />
                                  <span>Play</span>
                                </>
                              )}
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                desktopPlayer1Ref.current?.pause();
                                desktopPlayer2Ref.current?.pause();
                                setDesktopTheaterState({ status: "idle" });
                                setDesktopTheaterSlot(slotNum);
                              }}
                              className="min-h-[40px] inline-flex items-center justify-center rounded-full border border-light-outline-variant dark:border-dark-outline-variant px-gutter-md py-gutter-xs font-label text-label-md text-light-videos-brown-ink dark:text-dark-videos-brown-ink hover:bg-light-videos-amber-tint/50 dark:hover:bg-dark-videos-amber-tint/50 transition-colors"
                            >
                              Open player
                            </button>
                          </>
                        ) : null}

                        <a
                          href={spec.openUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[40px] inline-flex items-center justify-center rounded-full border border-light-outline-variant dark:border-dark-outline-variant px-gutter-md py-gutter-xs font-label text-label-md text-light-videos-brown-ink dark:text-dark-videos-brown-ink hover:bg-light-videos-amber-tint/50 dark:hover:bg-dark-videos-amber-tint/50 transition-colors"
                        >
                          {spec.openButtonLabel}
                        </a>
                      </div>
                    </div>
                  ) : (
                    <div className="aspect-video w-full rounded-lg border-2 border-dashed border-light-outline-variant dark:border-dark-outline-variant bg-light-videos-cream-bg dark:bg-dark-videos-cream-bg flex flex-col items-center justify-center gap-gutter-xs p-gutter-lg text-center">
                      <VideosIcon
                        size={28}
                        className="text-light-videos-gold dark:text-dark-videos-gold"
                      />
                      <span className="font-title text-title-md text-light-videos-brown-ink dark:text-dark-videos-brown-ink">
                        {isWindowOpen ? "16:9 theater preview" : "No video selected before 8 AM"}
                      </span>
                      <span className="font-body text-body-sm text-light-videos-brown-muted dark:text-dark-videos-brown-muted">
                        {isWindowOpen
                          ? "Paste a video URL below to queue your selection"
                          : "Selection window closed for today. Resets at midnight."}
                      </span>
                    </div>
                  )}

                  {isWindowOpen ? (
                    <form
                      onSubmit={(e) => handleSaveSlot(slotNum, e)}
                      className="flex flex-col gap-gutter-sm"
                    >
                      <label
                        htmlFor={`slot-${slotNum}-url`}
                        className="font-label text-label-md text-light-videos-brown-ink dark:text-dark-videos-brown-ink"
                      >
                        {selection ? "Replace video URL" : "Video URL"}
                      </label>
                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-gutter-sm">
                        <input
                          id={`slot-${slotNum}-url`}
                          type="url"
                          value={slotInputs[slotNum]}
                          onChange={(e) =>
                            setSlotInputs((prev) => ({ ...prev, [slotNum]: e.target.value }))
                          }
                          placeholder="https://www.youtube.com/watch?v=..."
                          className="flex-1 min-h-[42px] rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-videos-cream-bg dark:bg-dark-videos-cream-bg px-gutter-md py-gutter-sm font-body text-body-md text-light-videos-brown-ink dark:text-dark-videos-brown-ink placeholder:text-light-videos-brown-muted dark:placeholder:text-dark-videos-brown-muted focus:border-light-videos-gold dark:focus:border-dark-videos-gold focus:outline-none focus:ring-2 focus:ring-light-videos-gold/25"
                        />
                        <button
                          type="submit"
                          disabled={isBusy}
                          className="min-h-[42px] inline-flex items-center justify-center gap-gutter-xs rounded-md bg-light-videos-gold text-light-on-videos-gold dark:bg-dark-videos-gold dark:text-dark-on-videos-gold px-gutter-lg py-gutter-sm font-label text-label-lg transition-opacity duration-state-change hover:opacity-90 disabled:opacity-60 shrink-0"
                        >
                          <span>{isBusy ? "Checking..." : selection ? "Replace" : "Add video"}</span>
                        </button>
                      </div>
                    </form>
                  ) : null}

                  {err ? (
                    <div
                      role="alert"
                      className="rounded-lg border border-light-videos-gold/50 dark:border-dark-videos-gold/40 bg-light-videos-gold-container/80 dark:bg-dark-videos-gold-container p-gutter-md flex items-start gap-gutter-sm"
                    >
                      <div className="flex flex-col gap-gutter-xs">
                        <p className="font-title text-title-md text-light-on-videos-gold-container dark:text-dark-on-videos-gold-container">
                          Unsupported playback
                        </p>
                        <p className="font-body text-body-sm text-light-on-videos-gold-container dark:text-dark-on-videos-gold-container text-pretty">
                          {err}
                        </p>
                      </div>
                    </div>
                  ) : null}
                </div>
              </article>
            );
          })}
        </section>

        <footer className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md pt-gutter-lg border-t border-light-outline-variant dark:border-dark-outline-variant">
          <div className="flex flex-wrap items-center gap-gutter-xs">
            <span className="font-label text-label-md text-light-videos-brown-muted dark:text-dark-videos-brown-muted mr-gutter-xs">
              Supported providers:
            </span>
            {SUPPORTED_PROVIDERS.map((p) => (
              <span
                key={p}
                className="inline-flex items-center gap-gutter-xs rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-videos-card dark:bg-dark-videos-card px-gutter-sm py-gutter-xs font-label text-label-md text-light-videos-brown-ink dark:text-dark-videos-brown-ink"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-light-videos-gold dark:bg-dark-videos-gold" aria-hidden="true" />
                <span>{p}</span>
              </span>
            ))}
          </div>
          <span className="font-body text-body-sm text-light-videos-brown-muted dark:text-dark-videos-brown-muted">
            Selection window resets at 12:00 AM ({tz}).
          </span>
        </footer>

        {/* Desktop Theater Player Dialog */}
        {desktopTheaterSlot !== null && activeDesktopTheaterSelection && activeDesktopTheaterSpec ? (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-light-on-surface/40 dark:bg-dark-surface-dim/75 backdrop-blur-sm p-gutter-xl"
            onClick={(e) => {
              if (e.target === e.currentTarget) handleCloseDesktopTheater();
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label={`Ticket ${desktopTheaterSlot}: ${activeDesktopTheaterSelection.title}`}
              className="w-full max-w-[820px] max-h-[90dvh] rounded-card border border-light-outline-variant dark:border-dark-outline-variant bg-light-videos-card dark:bg-dark-videos-card p-gutter-xl shadow-[0_24px_60px_rgba(0,0,0,0.28)] flex flex-col gap-gutter-md overflow-y-auto"
            >
              <div className="flex items-start justify-between gap-gutter-md">
                <div className="flex flex-col gap-1 min-w-0">
                  <span className="font-label text-label-md text-light-videos-brown-muted dark:text-dark-videos-brown-muted">
                    {isWindowOpen ? `Ticket ${desktopTheaterSlot} · Morning window` : `Ticket ${desktopTheaterSlot} · Sealed until midnight`}
                  </span>
                  <h2 className="font-headline text-headline-md text-light-videos-brown-ink dark:text-dark-videos-brown-ink truncate">
                    {activeDesktopTheaterSelection.title}
                  </h2>
                </div>
                <button
                  type="button"
                  aria-label="Close dialog"
                  onClick={handleCloseDesktopTheater}
                  className="shrink-0 min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full border border-light-outline-variant dark:border-dark-outline-variant text-light-videos-brown-ink dark:text-dark-videos-brown-ink hover:bg-light-videos-amber-tint/50 dark:hover:bg-dark-videos-amber-tint/50"
                >
                  <CloseIcon size={20} />
                </button>
              </div>

              <div className="aspect-video w-full rounded-lg overflow-hidden bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant">
                <DailyVideoPlayer
                  key={`desktop-theater-${activeDesktopTheaterSelection.id}-${desktopTheaterSlot}`}
                  selection={activeDesktopTheaterSelection}
                  active={isDesktopViewport === true}
                  autoplayOnMount
                  playerRef={desktopTheaterPlayerRef}
                  onPlaybackChange={setDesktopTheaterState}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
                <div className="flex flex-wrap items-center gap-gutter-sm">
                  {activeDesktopTheaterSelection.is_embeddable &&
                  activeDesktopTheaterSpec.kind !== "unsupported" &&
                  desktopTheaterState.status !== "unsupported" ? (
                    <button
                      type="button"
                      aria-pressed={
                        desktopTheaterState.status === "playing" ||
                        desktopTheaterState.status === "buffering"
                      }
                      onClick={() => desktopTheaterPlayerRef.current?.togglePlay()}
                      className="min-h-[44px] inline-flex items-center gap-1.5 rounded-full bg-light-videos-gold text-light-on-videos-gold dark:bg-dark-videos-gold dark:text-dark-on-videos-gold px-gutter-lg py-gutter-xs font-label text-label-md"
                    >
                      {desktopTheaterState.status === "playing" ? (
                        <>
                          <PauseIcon size={16} />
                          <span>Pause</span>
                        </>
                      ) : desktopTheaterState.status === "buffering" ? (
                        <>
                          <PlayTriangleIcon size={16} filled />
                          <span>Starting...</span>
                        </>
                      ) : (
                        <>
                          <PlayTriangleIcon size={16} filled />
                          <span>Play</span>
                        </>
                      )}
                    </button>
                  ) : null}

                  <a
                    href={activeDesktopTheaterSpec.openUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[44px] inline-flex items-center justify-center rounded-full border border-light-outline-variant dark:border-dark-outline-variant px-gutter-lg py-gutter-xs font-label text-label-md text-light-videos-brown-ink dark:text-dark-videos-brown-ink hover:bg-light-videos-amber-tint/50 dark:hover:bg-dark-videos-amber-tint/50"
                  >
                    {activeDesktopTheaterSpec.openButtonLabel}
                  </a>

                  {desktopTheaterStatusBadge ? (
                    <span className="font-mono text-mono-sm text-light-videos-brown-muted dark:text-dark-videos-brown-muted">
                      {desktopTheaterStatusBadge}
                    </span>
                  ) : null}
                </div>

                <button
                  type="button"
                  onClick={handleCloseDesktopTheater}
                  className="min-h-[44px] inline-flex items-center justify-center rounded-full border border-light-outline-variant dark:border-dark-outline-variant px-gutter-lg py-gutter-xs font-label text-label-md text-light-videos-brown-ink dark:text-dark-videos-brown-ink hover:bg-light-videos-amber-tint/50 dark:hover:bg-dark-videos-amber-tint/50"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      {/* MOBILE LAYOUT (< 768px): Semicircular Sunrise Dial + Perforated Ticket Rows */}
      <div className="md:hidden flex-1 flex flex-col">
        <section className="px-gutter-lg pt-gutter-lg pb-gutter-md flex flex-col items-center text-center gap-gutter-md">
          <div className="flex flex-col items-center gap-gutter-xs">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-light-videos-gold-container text-light-on-videos-gold-container dark:bg-dark-videos-gold-container dark:text-dark-on-videos-gold-container px-gutter-sm py-1 font-label text-label-md">
              <span>{isWindowOpen ? "Morning window open" : "Window sealed"}</span>
            </span>
            <h1 className="font-display text-display-lg-mobile text-light-videos-brown-ink dark:text-dark-videos-brown-ink">
              Choose two, before 8 AM.
            </h1>
            {!isWindowOpen ? (
              <p className="font-body text-body-md text-light-videos-brown-muted dark:text-dark-videos-brown-muted">
                Selection closed at 8:00 AM. Resets at midnight.
              </p>
            ) : null}
          </div>

          {/* Semicircular Sunrise Dial */}
          <div className="relative w-full max-w-[300px] pt-gutter-xs">
            <svg
              viewBox="0 0 280 160"
              className="w-full h-auto overflow-visible"
              role="img"
              aria-label={`Morning selection dial from 12 AM to 8 AM, ${
                isWindowOpen
                  ? `${formatCountdownShort(windowInfo.msUntilClose)} left`
                  : "sealed at 8 AM"
              }`}
            >
              <path
                d="M 24 136 A 116 116 0 0 1 256 136"
                fill="none"
                strokeWidth="10"
                strokeLinecap="round"
                className="stroke-light-videos-gold-container dark:stroke-dark-videos-amber-tint"
              />
              <path
                d="M 24 136 A 116 116 0 0 1 256 136"
                fill="none"
                strokeWidth="10"
                strokeLinecap="round"
                strokeDasharray={ARC_LENGTH}
                strokeDashoffset={arcOffset}
                className="stroke-light-videos-gold dark:stroke-dark-videos-gold"
              />
              <circle
                cx={sunCx}
                cy={sunCy}
                r="14"
                className="fill-light-videos-gold/30 dark:fill-dark-videos-gold/30"
              />
              <circle
                cx={sunCx}
                cy={sunCy}
                r="7.5"
                className="fill-light-videos-gold dark:fill-dark-videos-gold stroke-light-videos-cream-bg dark:stroke-dark-videos-cream-bg"
                strokeWidth="2.5"
              />
            </svg>

            <div className="absolute inset-x-0 bottom-7 flex flex-col items-center justify-end pointer-events-none">
              <span className="font-mono text-mono-lg tabular-nums text-light-videos-brown-ink dark:text-dark-videos-brown-ink">
                {isWindowOpen ? `${formatCountdownShort(windowInfo.msUntilClose)} left` : "08:00 AM"}
              </span>
              <span className="font-label text-label-sm text-light-videos-brown-muted dark:text-dark-videos-brown-muted">
                {isWindowOpen ? `${localNowLabel} now` : "Resets at midnight"}
              </span>
            </div>

            <div className="flex items-center justify-between px-3 -mt-1">
              <span className="font-mono text-mono-sm tabular-nums text-light-videos-brown-muted dark:text-dark-videos-brown-muted">
                12:00 AM
              </span>
              <span className="font-mono text-mono-sm tabular-nums text-light-videos-brown-ink dark:text-dark-videos-brown-ink">
                {isWindowOpen ? "08:00 AM" : "Sealed"}
              </span>
            </div>
          </div>
        </section>

        {/* Two Perforated Ticket Rows */}
        <section
          aria-label="Daily video tickets"
          className="border-t border-b border-light-outline-variant dark:border-dark-outline-variant divide-y divide-light-outline-variant dark:divide-dark-outline-variant"
        >
          {([1, 2] as const).map((slotNum) => {
            const selection = slotNum === 1 ? slot1 : slot2;
            const spec = selection ? resolveVideoPlaybackSpec(selection) : null;

            return (
              <div
                key={slotNum}
                className="w-full min-h-[76px] flex items-stretch"
              >
                <button
                  type="button"
                  onClick={() => openMobilePlayerSheet(slotNum, false)}
                  className="flex-1 min-w-0 flex items-stretch text-left transition-colors duration-state-change hover:bg-light-videos-amber-tint/45 dark:hover:bg-dark-videos-amber-tint/45"
                >
                  <div className="w-14 shrink-0 border-r border-dashed border-light-outline-variant dark:border-dark-outline-variant flex flex-col items-center justify-center gap-0.5 py-gutter-sm">
                    <span className="font-label text-label-sm text-light-videos-brown-muted dark:text-dark-videos-brown-muted uppercase">
                      No.
                    </span>
                    <span className="font-mono text-mono-lg tabular-nums text-light-videos-brown-ink dark:text-dark-videos-brown-ink">
                      {slotNum}
                    </span>
                  </div>

                  {selection ? (
                    <div className="flex-1 px-gutter-md py-gutter-sm flex items-center justify-between gap-gutter-sm min-w-0">
                      <div className="flex items-center gap-gutter-sm min-w-0">
                        <div className="w-14 h-9 rounded-sm bg-light-videos-gold-container dark:bg-dark-videos-gold-container border border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-center shrink-0">
                          <VideosIcon
                            size={16}
                            className="text-light-on-videos-gold-container dark:text-dark-on-videos-gold-container"
                          />
                        </div>
                        <div className="flex flex-col gap-0.5 min-w-0">
                          <span className="font-title text-title-md text-light-videos-brown-ink dark:text-dark-videos-brown-ink truncate">
                            {selection.title}
                          </span>
                          <span className="font-body text-body-sm text-light-videos-brown-muted dark:text-dark-videos-brown-muted">
                            {selection.provider} · {formatDurationMinutes(selection.duration_seconds)}
                          </span>
                        </div>
                      </div>

                      {!isWindowOpen ? (
                        <span className="shrink-0 rounded-sm border border-light-videos-brown-muted/50 px-2 py-0.5 font-mono text-mono-sm uppercase tracking-wider text-light-videos-brown-ink dark:text-dark-videos-brown-ink">
                          SEALED
                        </span>
                      ) : null}
                    </div>
                  ) : (
                    <div className="flex-1 px-gutter-md py-gutter-sm flex items-center justify-between gap-gutter-sm">
                      <div className="flex flex-col">
                        <span className="font-title text-title-md text-light-videos-brown-ink dark:text-dark-videos-brown-ink">
                          {isWindowOpen ? "Tap to add a video" : `No slot ${slotNum} video selected`}
                        </span>
                        <span className="font-body text-body-sm text-light-videos-brown-muted dark:text-dark-videos-brown-muted">
                          Optional · resets at midnight
                        </span>
                      </div>
                      {!isWindowOpen ? (
                        <span className="shrink-0 rounded-sm border border-light-videos-brown-muted/50 px-2 py-0.5 font-mono text-mono-sm uppercase tracking-wider text-light-videos-brown-muted">
                          SEALED
                        </span>
                      ) : (
                        <ChevronRightIcon size={20} className="text-light-videos-brown-muted shrink-0" />
                      )}
                    </div>
                  )}
                </button>

                {selection && spec ? (
                  <div className="shrink-0 pr-gutter-md flex items-center">
                    {selection.is_embeddable && spec.kind !== "unsupported" ? (
                      <button
                        type="button"
                        aria-label={`Play Ticket ${slotNum}: ${selection.title}`}
                        onClick={() => openMobilePlayerSheet(slotNum, true)}
                        className="min-h-[44px] inline-flex items-center gap-1 rounded-full bg-light-videos-gold text-light-on-videos-gold dark:bg-dark-videos-gold dark:text-dark-on-videos-gold px-gutter-md py-gutter-xs font-label text-label-md transition-opacity hover:opacity-90"
                      >
                        <PlayTriangleIcon size={15} filled />
                        <span>Play</span>
                      </button>
                    ) : (
                      <a
                        href={spec.openUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`${spec.openButtonLabel} (Ticket ${slotNum})`}
                        className="min-h-[44px] inline-flex items-center justify-center rounded-full border border-light-outline-variant dark:border-dark-outline-variant px-gutter-md py-gutter-xs font-label text-label-md text-light-videos-brown-ink dark:text-dark-videos-brown-ink"
                      >
                        Open
                      </a>
                    )}
                  </div>
                ) : null}
              </div>
            );
          })}
        </section>

        {isWindowOpen ? (
          <section className="px-gutter-lg pt-gutter-lg">
            <button
              type="button"
              onClick={() => openMobilePlayerSheet(slot1 ? 2 : 1, false)}
              className="w-full min-h-[48px] inline-flex items-center justify-center gap-gutter-xs rounded-full bg-light-videos-gold text-light-on-videos-gold dark:bg-dark-videos-gold dark:text-dark-on-videos-gold px-gutter-lg py-gutter-sm font-label text-label-lg"
            >
              <span>{slot1 && slot2 ? "Manage today's tickets" : `Add video to Ticket ${slot1 ? 2 : 1}`}</span>
            </button>
          </section>
        ) : null}

        <BottomSheet
          open={mobileSheetSlot !== null}
          aboveDock={mobileSheetSlot !== null && activeMobileSlotSelection !== null}
          onOpenChange={(open) => {
            if (!open) handleCloseMobileSheet();
          }}
          eyebrow={isWindowOpen ? "Morning window open" : "Window sealed"}
          title={mobileSheetSlot ? `Ticket ${mobileSheetSlot}` : "Daily Video"}
        >
          {mobileSheetSlot ? (
            <div className="flex flex-col gap-gutter-md">
              {activeMobileSlotSelection && activeMobileSpec ? (
                <div className="flex flex-col gap-gutter-sm">
                  <div
                    ref={mobilePlayerStageRef}
                    data-vaul-no-drag
                    data-testid="mobile-player-stage"
                    className={`flex flex-col gap-gutter-sm touch-auto ${
                      isMobileFullscreen
                        ? "bg-dark-surface p-gutter-md justify-center"
                        : ""
                    }`}
                  >
                    <div
                      data-vaul-no-drag
                      className="aspect-video w-full rounded-lg overflow-hidden bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant pointer-events-auto touch-auto"
                    >
                      <DailyVideoPlayer
                        key={`mobile-${activeMobileSlotSelection.id}-${mobileSheetNonce}`}
                        selection={activeMobileSlotSelection}
                        active={isDesktopViewport === false}
                        controlsMode="custom"
                        autoplayOnMount={mobileAutoplay}
                        playerRef={mobilePlayerRef}
                        onPlaybackChange={setMobilePlaybackState}
                        onMetricsChange={setMobileMetrics}
                      />
                    </div>

                    {activeMobileSlotSelection.is_embeddable &&
                    activeMobileSpec.kind !== "unsupported" &&
                    mobilePlaybackState.status !== "unsupported" ? (
                      <MobileVideoControls
                        playbackState={mobilePlaybackState}
                        metrics={mobileMetrics}
                        playerRef={mobilePlayerRef}
                        isFullscreen={isMobileFullscreen}
                        onToggleFullscreen={() => void handleToggleMobileFullscreen()}
                      />
                    ) : null}
                  </div>

                  <div className="flex items-start justify-between gap-gutter-sm">
                    <p className="font-title text-title-md text-light-videos-brown-ink dark:text-dark-videos-brown-ink">
                      {activeMobileSlotSelection.title}
                    </p>
                    {mobileStatusBadge ? (
                      <span className="shrink-0 rounded-full bg-light-videos-amber-tint dark:bg-dark-videos-amber-tint px-2.5 py-0.5 font-mono text-mono-sm text-light-videos-brown-ink dark:text-dark-videos-brown-ink">
                        {mobileStatusBadge}
                      </span>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap items-center gap-gutter-sm pt-gutter-xs">
                    <a
                      href={activeMobileSpec.openUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[44px] inline-flex items-center justify-center rounded-full border border-light-outline-variant dark:border-dark-outline-variant px-gutter-md py-gutter-xs font-label text-label-md text-light-videos-brown-ink dark:text-dark-videos-brown-ink"
                    >
                      {activeMobileSpec.openButtonLabel}
                    </a>

                    <button
                      type="button"
                      onClick={handleCloseMobileSheet}
                      className="min-h-[44px] inline-flex items-center justify-center rounded-full border border-light-outline-variant dark:border-dark-outline-variant px-gutter-md py-gutter-xs font-label text-label-md text-light-videos-brown-ink dark:text-dark-videos-brown-ink"
                    >
                      Close
                    </button>
                  </div>

                  {isWindowOpen ? (
                    <button
                      type="button"
                      disabled={busySlot === mobileSheetSlot}
                      onClick={() => handleRemoveSlot(mobileSheetSlot)}
                      className="min-h-[40px] self-start px-gutter-md rounded-full border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-md text-light-error dark:text-dark-error"
                    >
                      Remove selection
                    </button>
                  ) : null}
                </div>
              ) : !isWindowOpen ? (
                <div className="flex flex-col gap-gutter-sm">
                  <p className="font-body text-body-md text-light-videos-brown-muted dark:text-dark-videos-brown-muted">
                    The 8:00 AM selection window closed for today. Your ticket unlocks at midnight.
                  </p>
                  <button
                    type="button"
                    onClick={handleCloseMobileSheet}
                    className="min-h-[44px] self-start inline-flex items-center justify-center rounded-full border border-light-outline-variant dark:border-dark-outline-variant px-gutter-md py-gutter-xs font-label text-label-md text-light-videos-brown-ink dark:text-dark-videos-brown-ink"
                  >
                    Close
                  </button>
                </div>
              ) : null}

              {isWindowOpen ? (
                <form
                  onSubmit={(e) => handleSaveSlot(mobileSheetSlot, e)}
                  className="flex flex-col gap-gutter-sm"
                >
                  <label
                    htmlFor="ticket-url-input"
                    className="font-label text-label-md text-light-videos-brown-ink dark:text-dark-videos-brown-ink"
                  >
                    {activeMobileSlotSelection ? "Replace Video URL" : "Video URL"}
                  </label>
                  <input
                    id="ticket-url-input"
                    type="url"
                    value={slotInputs[mobileSheetSlot]}
                    onChange={(e) =>
                      setSlotInputs((prev) => ({
                        ...prev,
                        [mobileSheetSlot]: e.target.value,
                      }))
                    }
                    placeholder="https://youtube.com/watch?v=..."
                    className="w-full min-h-[44px] rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-videos-cream-bg dark:bg-dark-videos-cream-bg px-gutter-md py-gutter-sm font-body text-body-md text-light-videos-brown-ink dark:text-dark-videos-brown-ink"
                  />

                  {slotErrors[mobileSheetSlot] ? (
                    <div
                      role="alert"
                      className="rounded-lg border border-light-videos-gold/50 bg-light-videos-gold-container/80 dark:bg-dark-videos-gold-container p-gutter-sm font-body text-body-sm text-light-on-videos-gold-container dark:text-dark-on-videos-gold-container flex items-start justify-between gap-2"
                    >
                      <span>{slotErrors[mobileSheetSlot]}</span>
                      <button
                        type="button"
                        aria-label="Dismiss error"
                        onClick={() =>
                          setSlotErrors((prev) => ({ ...prev, [mobileSheetSlot]: null }))
                        }
                      >
                        <CloseIcon size={16} />
                      </button>
                    </div>
                  ) : null}

                  <button
                    type="submit"
                    disabled={busySlot === mobileSheetSlot}
                    className="w-full min-h-[48px] inline-flex items-center justify-center rounded-full bg-light-videos-gold text-light-on-videos-gold dark:bg-dark-videos-gold dark:text-dark-on-videos-gold font-label text-label-lg"
                  >
                    {busySlot === mobileSheetSlot ? "Checking embed..." : "Save to ticket"}
                  </button>
                </form>
              ) : null}
            </div>
          ) : null}
        </BottomSheet>
      </div>
    </AppShell>
  );
}
