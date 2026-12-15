"use client";

import * as React from "react";
import { m } from "framer-motion";
import { AppShell } from "@/components/layout/AppShell";
import { BottomSheet } from "@/components/ui/BottomSheet";
import { CreatorManager } from "@/components/shorts/CreatorManager";
import {
  YoutubeShortsPlayer,
  type YoutubeShortsPlayerControls,
} from "@/components/shorts/YoutubeShortsPlayer";
import { ShortScrubber } from "@/components/shorts/ShortScrubber";
import { ShortsMoreMenu } from "@/components/shorts/ShortsMoreMenu";
import type { TimeRange } from "@/lib/shorts/coverageTracker";
import {
  ArrowForwardIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  PauseIcon,
  PlayTriangleIcon,
  ShortsIcon,
  TuneIcon,
  VolumeOffIcon,
  VolumeOnIcon,
} from "@/components/ui/Icons";
import { surfaceEnterTransition } from "@/components/providers/MotionProvider";
import { useIntentState } from "@/hooks/useIntentState";
import { createClient } from "@/lib/supabase/client";
import { formatCountdownHms, formatCountdownShort } from "@/lib/clock";
import { normalizeTimezone } from "@/lib/intent/viewModels";
import type {
  ContentClassification,
  Cycle,
  CycleItem,
  FeedMode,
  IntentState,
} from "@/types/intent";

interface ShortsClientProps {
  initialState: IntentState;
  userName: string | null;
  userEmail: string | null;
}

interface GenerateSummary {
  created: boolean;
  available_count: number;
  target_count: number;
  feed_mode: FeedMode;
  window_start_at: string;
  generated_at: string;
  cycle_id?: string;
}

const FEED_MODE_OPTIONS: ReadonlyArray<{
  value: FeedMode;
  label: string;
  shortLabel: string;
}> = [
  { value: "shorts_only", label: "Shorts Only", shortLabel: "Shorts Only" },
  { value: "videos_only", label: "Videos Only", shortLabel: "Videos Only" },
  { value: "mixed", label: "Mixed Feed", shortLabel: "Mixed" },
];

function classificationLabel(classification: ContentClassification): string {
  switch (classification) {
    case "verified_short":
      return "Verified Short";
    case "likely_short":
      return "Likely Short";
    case "long_video":
      return "Long Video";
    default:
      return "Unverified Format";
  }
}

function formatDurationBadge(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return "--:--";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function formatLocalUnlockTime(iso: string | null | undefined, timeZone: string): string {
  if (!iso) return "";
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: normalizeTimezone(timeZone),
      hour: "numeric",
      minute: "2-digit",
      month: "short",
      day: "numeric",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function deriveItemStatus(item: CycleItem): "pending" | "completed" | "skipped" {
  if (item.is_completed || item.status === "completed") return "completed";
  if (item.status === "skipped") return "skipped";
  return "pending";
}

export function ShortsClient({
  initialState,
  userName,
  userEmail,
}: ShortsClientProps) {
  const supabaseRef = React.useRef<ReturnType<typeof createClient> | null>(null);
  if (!supabaseRef.current) {
    supabaseRef.current = createClient();
  }

  const { state, clock, refresh } = useIntentState(initialState);
  const [nowMs, setNowMs] = React.useState<number>(() => Date.parse(initialState.server_now));
  const [sheetOpen, setSheetOpen] = React.useState(false);
  const [phase, setPhase] = React.useState<"idle" | "generating" | "summary">("idle");
  const [summary, setSummary] = React.useState<GenerateSummary | null>(null);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [updatingMode, setUpdatingMode] = React.useState(false);
  const [activePosition, setActivePosition] = React.useState<number>(
    initialState.shorts.active_cycle?.current_index ?? 0
  );
  const [watchPercent, setWatchPercent] = React.useState<number>(0);
  const [finishingCycle, setFinishingCycle] = React.useState(false);
  const [confirmFinishOpen, setConfirmFinishOpen] = React.useState(false);
  const [speedMenuOpen, setSpeedMenuOpen] = React.useState(false);
  const [availableRates, setAvailableRates] = React.useState<number[]>(() => {
    const saved = Number(initialState.profile.playback_speed ?? 1);
    return [saved > 0 ? saved : 1];
  });
  const [activePlaybackRate, setActivePlaybackRate] = React.useState<number>(() => {
    const saved = Number(initialState.profile.playback_speed ?? 1);
    return saved > 0 ? saved : 1;
  });
  const [telemetry, setTelemetry] = React.useState({
    currentTime: 0,
    duration: 30,
    bufferedFraction: 0,
    coveragePercent: 0,
    coveredSeconds: 0,
  });
  const [pendingFinishSnapshot, setPendingFinishSnapshot] = React.useState<{
    cycle: Cycle;
    items: CycleItem[];
  } | null>(null);
  const [isDesktopViewport, setIsDesktopViewport] = React.useState<boolean | null>(null);
  const [playbackState, setPlaybackState] = React.useState({
    isPlaying: false,
    isMuted: true,
    autoplayBlocked: false,
  });

  const playerControlsRef = React.useRef<YoutubeShortsPlayerControls | null>(null);
  const hasUserAudioGestureRef = React.useRef(false);
  const skipInFlightItemRef = React.useRef<string | null>(null);
  const [cycleOpsInFlight, setCycleOpsInFlight] = React.useState(0);
  const cycleOpQueueRef = React.useRef<Promise<void>>(Promise.resolve());
  const enqueueCycleOp = React.useCallback((task: () => Promise<void>) => {
    setCycleOpsInFlight((c) => c + 1);
    const wrapped = async () => {
      try {
        await task();
      } finally {
        setCycleOpsInFlight((c) => Math.max(0, c - 1));
      }
    };
    const next = cycleOpQueueRef.current.then(wrapped, wrapped);
    cycleOpQueueRef.current = next.catch(() => {});
    return next;
  }, []);
  const syncedCycleIdRef = React.useRef<string | null>(
    initialState.shorts.active_cycle?.id ?? null
  );

  // Track responsive breakpoint once on client so only ONE YT.Player & control set mounts (no double audio or hidden duplicate controls)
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

  const prevShortsRef = React.useRef<{
    stateKind: string;
    cooldownIso: string | null;
  }>({
    stateKind: initialState.shorts.state,
    cooldownIso: initialState.shorts.latest_completed_cycle?.cooldown_until ?? null,
  });

  // Calibrated server-clock tick that swaps COOLDOWN -> READY the exact moment server expiry passes
  React.useEffect(() => {
    setNowMs(clock.nowMs());
    const id = window.setInterval(() => {
      const current = clock.nowMs();
      setNowMs(current);

      if (
        prevShortsRef.current.stateKind === "COOLDOWN" &&
        prevShortsRef.current.cooldownIso &&
        current >= Date.parse(prevShortsRef.current.cooldownIso)
      ) {
        prevShortsRef.current.stateKind = "READY";
        void refresh();
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [clock, refresh]);

  React.useEffect(() => {
    prevShortsRef.current = {
      stateKind: state.shorts.state,
      cooldownIso: state.shorts.latest_completed_cycle?.cooldown_until ?? null,
    };
  }, [state.shorts.state, state.shorts.latest_completed_cycle?.cooldown_until]);

  // Single source of truth for cycle state, counters, and active index
  const liveCycle = state.shorts.active_cycle;
  const effectiveCycle = liveCycle ?? pendingFinishSnapshot?.cycle ?? null;
  const effectiveItems = React.useMemo(
    () => (liveCycle ? state.shorts.cycle_items : pendingFinishSnapshot?.items ?? []),
    [liveCycle, pendingFinishSnapshot?.items, state.shorts.cycle_items]
  );

  React.useEffect(() => {
    if (!effectiveCycle) {
      syncedCycleIdRef.current = null;
      return;
    }
    if (cycleOpsInFlight > 0) return;
    const maxIdx = Math.max(0, effectiveItems.length - 1);
    const serverIdx = Math.min(maxIdx, Math.max(0, effectiveCycle.current_index ?? 0));
    if (syncedCycleIdRef.current !== effectiveCycle.id) {
      syncedCycleIdRef.current = effectiveCycle.id;
    }
    setActivePosition(serverIdx);
  }, [cycleOpsInFlight, effectiveCycle, effectiveItems.length]);

  const itemStatusList = React.useMemo(
    () => effectiveItems.map((ci) => deriveItemStatus(ci)),
    [effectiveItems]
  );

  const cooldownIso = state.shorts.latest_completed_cycle?.cooldown_until ?? null;
  const cooldownMsRemaining = cooldownIso ? Math.max(0, Date.parse(cooldownIso) - nowMs) : 0;

  let effectiveShortsState = state.shorts.state;
  if (effectiveShortsState === "COOLDOWN" && cooldownMsRemaining <= 0) {
    effectiveShortsState = "READY";
  }

  const cycleItems = effectiveItems;
  const currentPosition = Math.min(
    Math.max(0, activePosition),
    Math.max(0, cycleItems.length - 1)
  );
  const currentItem: CycleItem | null = cycleItems[currentPosition] ?? cycleItems[0] ?? null;
  const nextItem: CycleItem | null = cycleItems[currentPosition + 1] ?? null;

  // Reset per-clip progress & telemetry when switching clips
  React.useEffect(() => {
    const fallbackDur = Math.max(1, currentItem?.duration_seconds ?? 30);
    const pct = currentItem?.is_completed ? 100 : currentItem?.watch_percent ?? 0;
    setWatchPercent(pct);
    setTelemetry({
      currentTime: 0,
      duration: fallbackDur,
      bufferedFraction: 0,
      coveragePercent: pct,
      coveredSeconds: currentItem?.covered_seconds ?? 0,
    });
    setSpeedMenuOpen(false);
  }, [currentItem?.id, currentItem?.is_completed, currentItem?.watch_percent, currentItem?.duration_seconds, currentItem?.covered_seconds]);

  // Hydrate playback speed preference from profile
  React.useEffect(() => {
    const saved = Number(state.profile.playback_speed ?? 1);
    if (saved > 0) {
      setActivePlaybackRate(saved);
      setAvailableRates((prev) => (prev.includes(saved) ? prev : [...prev, saved].sort((a, b) => a - b)));
    }
  }, [state.profile.playback_speed]);

  // Restore partial-finish confirmation dialog across page refreshes while cycle remains active
  React.useEffect(() => {
    if (!effectiveCycle) {
      setConfirmFinishOpen(false);
      return;
    }
    try {
      const savedCycleId = window.sessionStorage.getItem("intent-finish-confirm-cycle");
      if (savedCycleId === effectiveCycle.id && effectiveCycle.status === "active") {
        setConfirmFinishOpen(true);
      }
    } catch {
      // Ignore sessionStorage errors
    }
  }, [effectiveCycle]);

  const setConfirmModalPersisted = React.useCallback(
    (open: boolean) => {
      setConfirmFinishOpen(open);
      try {
        if (open && effectiveCycle) {
          window.sessionStorage.setItem("intent-finish-confirm-cycle", effectiveCycle.id);
        } else {
          window.sessionStorage.removeItem("intent-finish-confirm-cycle");
        }
      } catch {
        // Ignore sessionStorage errors
      }
    },
    [effectiveCycle]
  );

  const handleReportProgress = React.useCallback(
    async (
      item: CycleItem,
      newRanges: TimeRange[],
      durationSeconds: number,
      playbackEnded: boolean
    ) => {
      if (!supabaseRef.current || item.is_completed) return;
      try {
        const { data, error } = await supabaseRef.current.rpc("report_short_progress", {
          p_cycle_item_id: item.id,
          p_new_ranges: newRanges,
          p_duration_seconds: Math.max(1, Math.round(durationSeconds)),
          p_playback_ended: playbackEnded,
        });

        if (error) {
          // Ignore silent throttled rejections cleanly; surface fatal ones only if needed
          return;
        }

        const result = data as {
          watch_percent?: number;
          is_completed?: boolean;
          cycle_completed?: boolean;
          completed_count?: number;
          skipped_count?: number;
        } | null;

        if (typeof result?.watch_percent === "number") {
          setWatchPercent((prev) => Math.max(prev, result.watch_percent ?? prev));
        }

        if (result?.cycle_completed && liveCycle) {
          const updatedItems = state.shorts.cycle_items.map((ci) =>
            ci.id === item.id
              ? { ...ci, status: "completed" as const, is_completed: true, skipped_at: null, watch_percent: 100 }
              : ci
          );
          setPendingFinishSnapshot({
            cycle: {
              ...liveCycle,
              completed_count: result.completed_count ?? liveCycle.completed_count + 1,
              skipped_count: result.skipped_count ?? liveCycle.skipped_count ?? 0,
              current_index: currentPosition,
            },
            items: updatedItems,
          });
        }

        if (result?.is_completed) {
          await refresh();
        }
      } catch {
        // Network drops retry on next throttled interval
      }
    },
    [currentPosition, liveCycle, refresh, state.shorts.cycle_items]
  );

  const handleSelectPlaybackSpeed = React.useCallback(async (rate: number) => {
    setActivePlaybackRate(rate);
    setSpeedMenuOpen(false);
    playerControlsRef.current?.setPlaybackRate(rate);
    if (!supabaseRef.current) return;
    await supabaseRef.current.rpc("update_preferences", {
      p_playback_speed: rate,
    });
  }, []);

  const handleMovePosition = React.useCallback(
    async (nextIndex: number) => {
      if (!effectiveCycle || !supabaseRef.current) return;
      const client = supabaseRef.current;
      const cycleId = effectiveCycle.id;
      hasUserAudioGestureRef.current = true;
      const bounded = Math.max(0, Math.min(cycleItems.length - 1, nextIndex));
      setActivePosition(bounded);

      if (pendingFinishSnapshot) {
        setPendingFinishSnapshot((prev) =>
          prev
            ? { ...prev, cycle: { ...prev.cycle, current_index: bounded } }
            : null
        );
        return;
      }

      await enqueueCycleOp(async () => {
        const { error } = await client.rpc("set_cycle_position", {
          p_cycle_id: cycleId,
          p_position: bounded,
        });
        if (!error) {
          await refresh();
        }
      });
    },
    [cycleItems.length, effectiveCycle, enqueueCycleOp, pendingFinishSnapshot, refresh]
  );

  const handleSkipOrNext = React.useCallback(async () => {
    if (!effectiveCycle || !currentItem || !supabaseRef.current) return;
    if (currentPosition >= cycleItems.length - 1) return;

    hasUserAudioGestureRef.current = true;
    const itemStatus = deriveItemStatus(currentItem);

    // Already completed or already skipped (e.g. visited via Prev): navigate forward without modifying state
    if (itemStatus !== "pending") {
      await handleMovePosition(currentPosition + 1);
      return;
    }

    // Prevent rapid double-click on Next/ArrowDown from invoking skip twice on adjacent items
    if (skipInFlightItemRef.current !== null) return;
    const client = supabaseRef.current;
    const cycleId = effectiveCycle.id;
    const itemId = currentItem.id;
    const fallbackNextIndex = Math.min(cycleItems.length - 1, currentPosition + 1);
    skipInFlightItemRef.current = itemId;
    setErrorMsg(null);

    await enqueueCycleOp(async () => {
      try {
        const { data, error } = await client.rpc("skip_short", {
          p_cycle_id: cycleId,
          p_cycle_item_id: itemId,
        });

        if (error) {
          setErrorMsg(error.message);
          return;
        }

        const res = data as {
          current_index?: number;
          cycle_completed?: boolean;
        } | null;

        if (!res?.cycle_completed && typeof res?.current_index === "number") {
          setActivePosition(res.current_index);
        } else if (!res?.cycle_completed) {
          setActivePosition(fallbackNextIndex);
        }
        await refresh();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Could not skip Short.");
      } finally {
        skipInFlightItemRef.current = null;
      }
    });
  }, [
    currentItem,
    currentPosition,
    cycleItems.length,
    effectiveCycle,
    enqueueCycleOp,
    handleMovePosition,
    refresh,
  ]);

  const handleConfirmFinish = React.useCallback(
    async (force: boolean) => {
      if (!supabaseRef.current || !effectiveCycle || finishingCycle) return;
      const client = supabaseRef.current;
      const cycleId = effectiveCycle.id;
      setFinishingCycle(true);
      setErrorMsg(null);
      await enqueueCycleOp(async () => {
        try {
          const { error } = await client.rpc("finish_shorts_cycle", {
            p_cycle_id: cycleId,
            p_force: force,
          });
          if (error) {
            setErrorMsg(error.message);
            return;
          }
          setConfirmModalPersisted(false);
          setPendingFinishSnapshot(null);
          await refresh();
        } catch (err) {
          setErrorMsg(err instanceof Error ? err.message : "Could not finish cycle.");
        } finally {
          setFinishingCycle(false);
        }
      });
    },
    [effectiveCycle, enqueueCycleOp, finishingCycle, refresh, setConfirmModalPersisted]
  );

  const handleModeChange = async (nextMode: FeedMode) => {
    if (!supabaseRef.current || nextMode === state.profile.feed_mode) return;
    setUpdatingMode(true);
    setErrorMsg(null);
    try {
      const { error } = await supabaseRef.current.rpc("update_preferences", {
        p_feed_mode: nextMode,
      });
      if (error) {
        setErrorMsg(error.message);
        return;
      }
      await refresh();
    } finally {
      setUpdatingMode(false);
    }
  };

  const handleGenerateNow = async () => {
    setErrorMsg(null);
    setSummary(null);
    setPhase("generating");

    const idempotencyKey =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

    try {
      const res = await fetch("/api/shorts/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idempotencyKey }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        result?: GenerateSummary;
        error?: string;
      };

      if (!res.ok || !data.result) {
        setErrorMsg(data.error ?? "Failed to generate cycle.");
        setPhase("idle");
        return;
      }

      setSummary(data.result);
      setPhase("summary");
      await refresh();
    } catch {
      setErrorMsg("Network error while fetching rolling 24h uploads.");
      setPhase("idle");
    }
  };

  const activeModeLabel =
    FEED_MODE_OPTIONS.find((mOpt) => mOpt.value === state.profile.feed_mode)?.shortLabel ??
    "Shorts Only";

  const completedCount = effectiveCycle
    ? effectiveItems.filter((item) => deriveItemStatus(item) === "completed").length
    : 0;
  const skippedCount = effectiveCycle
    ? effectiveItems.filter((item) => deriveItemStatus(item) === "skipped").length
    : 0;
  const resolvedCount = completedCount + skippedCount;
  const targetCount = Math.max(1, effectiveCycle?.target_count ?? state.profile.cycle_limit);
  const progressRatio = effectiveCycle ? Math.min(1, resolvedCount / targetCount) : 0;
  const allCompleted = effectiveCycle !== null && resolvedCount >= targetCount;
  const isAtLastItem = cycleItems.length > 0 && currentPosition >= cycleItems.length - 1;
  const showFinishInsteadOfNext = allCompleted || isAtLastItem;
  const currentViewedWillSkipOnFinish =
    currentItem !== null && deriveItemStatus(currentItem) === "pending";
  const previewSkippedOnFinish =
    skippedCount + (currentViewedWillSkipOnFinish ? 1 : 0);
  const handleFinishTrigger = () => {
    if (allCompleted) {
      void handleConfirmFinish(false);
    } else {
      setConfirmModalPersisted(true);
    }
  };

  // Cooldown SVG ring math (Desktop & Mobile)
  const C_COOLDOWN = 2 * Math.PI * 98; // 615.75
  const totalCooldownMs = Math.max(
    1,
    (state.shorts.latest_completed_cycle?.cooldown_hours_snapshot ??
      state.profile.cooldown_hours) *
      3600 *
      1000
  );
  const cooldownProgress =
    effectiveShortsState === "COOLDOWN"
      ? 1 - Math.min(1, cooldownMsRemaining / totalCooldownMs)
      : 1;
  const cooldownOffset = C_COOLDOWN * (1 - cooldownProgress);

  // Active player ring math
  const C_PLAYER = 2 * Math.PI * 60; // 376.99
  const playerOffset = C_PLAYER * (1 - progressRatio);

  // Show pre-cycle stage if NO_CYCLE/READY or if Change B result summary hasn't dismissed yet
  const showActivePlayer =
    (effectiveShortsState === "ACTIVE" || pendingFinishSnapshot !== null) &&
    currentItem !== null &&
    phase !== "summary";

  // Keyboard navigation: Left/Right = 5s seek, J/L = 10s seek, K/Space = Play/Pause, Up/Down = Prev/Next Short
  React.useEffect(() => {
    if (!showActivePlayer || confirmFinishOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.getAttribute("role") === "slider" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === "ArrowUp" && currentPosition > 0) {
        e.preventDefault();
        void handleMovePosition(currentPosition - 1);
      } else if (e.key === "ArrowDown" && currentPosition < cycleItems.length - 1) {
        e.preventDefault();
        void handleSkipOrNext();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        playerControlsRef.current?.seekBy(-5);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        playerControlsRef.current?.seekBy(5);
      } else if (e.key === "j" || e.key === "J") {
        e.preventDefault();
        playerControlsRef.current?.seekBy(-10);
      } else if (e.key === "l" || e.key === "L") {
        e.preventDefault();
        playerControlsRef.current?.seekBy(10);
      } else if (e.key === "k" || e.key === "K" || e.key === " ") {
        e.preventDefault();
        hasUserAudioGestureRef.current = true;
        playerControlsRef.current?.togglePlay();
      } else if (e.key === "Escape" && speedMenuOpen) {
        setSpeedMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showActivePlayer, confirmFinishOpen, currentPosition, cycleItems.length, handleMovePosition, handleSkipOrNext, speedMenuOpen]);

  // COOLDOWN STATE (overrides generation & player while server cooldown_until > nowMs and Finish isn't awaiting tap)
  if (effectiveShortsState === "COOLDOWN" && pendingFinishSnapshot === null) {
    const cooldownCycle = state.shorts.latest_completed_cycle;
    const completedTotal = Math.max(
      1,
      cooldownCycle?.target_count ?? state.profile.cycle_limit
    );
    const cooldownCompleted = cooldownCycle?.completed_count ?? 0;
    const cooldownSkipped = cooldownCycle?.skipped_count ?? 0;
    const cooldownResolved = cooldownCompleted + cooldownSkipped;
    const localUnlock = formatLocalUnlockTime(cooldownIso, state.profile.timezone);

    return (
      <AppShell section="shorts" userName={userName} userEmail={userEmail}>
        {/* DESKTOP COOLDOWN */}
        <div className="hidden md:flex flex-1 items-center justify-center py-section">
          <section aria-label="Shorts cooldown" className="w-full grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg">
            <m.article
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={surfaceEnterTransition}
              className="lg:col-start-4 lg:col-span-6 rounded-card border border-light-outline-variant dark:border-dark-outline-variant bg-light-shorts-plum-card dark:bg-dark-shorts-plum-card p-gutter-xl shadow-[0_8px_32px_rgba(255,107,94,0.10)] dark:shadow-[0_4px_20px_rgba(0,0,0,0.28)] flex flex-col items-center text-center gap-gutter-xl"
            >
              <span
                role="status"
                className="inline-flex items-center gap-gutter-xs rounded-full bg-light-shorts-lavender text-light-on-shorts-lavender dark:bg-dark-shorts-lavender dark:text-dark-on-shorts-lavender px-gutter-md py-gutter-xs font-label text-label-md"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-light-shorts-coral dark:bg-dark-shorts-coral" aria-hidden="true" />
                <span>Cooldown</span>
                <span aria-hidden="true">·</span>
                <span>Resting between cycles</span>
              </span>

              <div className="relative w-64 h-64 flex items-center justify-center animate-pulse [animation-duration:4s]">
                <svg className="w-64 h-64 -rotate-90" viewBox="0 0 220 220" aria-hidden="true">
                  <defs>
                    <linearGradient id="cooldown-ring-grad-desktop" x1="0%" y1="0%" x2="100%" y2="100%">
                      <stop offset="0%" stopColor="#FF6B5E" />
                      <stop offset="100%" stopColor="#C084FC" />
                    </linearGradient>
                  </defs>
                  <circle
                    cx="110"
                    cy="110"
                    r="98"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="8"
                    className="text-light-shorts-lavender dark:text-dark-surface-container-high"
                  />
                  <circle
                    cx="110"
                    cy="110"
                    r="98"
                    fill="none"
                    stroke="url(#cooldown-ring-grad-desktop)"
                    strokeWidth="8"
                    strokeLinecap="round"
                    strokeDasharray={C_COOLDOWN}
                    strokeDashoffset={cooldownOffset}
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-gutter-xs px-gutter-lg">
                  <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Next cycle in
                  </span>
                  <span className="font-mono text-headline-lg lg:text-display-lg tabular-nums text-light-on-surface dark:text-dark-on-surface">
                    {formatCountdownHms(cooldownMsRemaining)}
                  </span>
                </div>
              </div>

              <div className="flex flex-col items-center gap-gutter-sm max-w-prose">
                <h1 className="font-headline text-headline-lg-mobile lg:text-headline-lg text-light-on-surface dark:text-dark-on-surface text-balance">
                  Finish a cycle, then rest.
                </h1>
                <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant text-pretty">
                  {cooldownResolved} of {completedTotal} done ({cooldownCompleted} watched ·{" "}
                  {cooldownSkipped} skipped). Manual Generate Now unlocks at{" "}
                  <span className="font-mono">{localUnlock}</span> ({state.profile.timezone}).
                </p>
              </div>

              <div
                className="flex items-center justify-center gap-gutter-xs"
                role="img"
                aria-label={`${cooldownResolved} of ${completedTotal} done`}
              >
                {Array.from({ length: completedTotal }).map((_, i) => (
                  <span
                    key={i}
                    className={`w-2.5 h-2.5 rounded-full ${
                      i < cooldownCompleted
                        ? "bg-light-shorts-coral dark:bg-dark-shorts-coral"
                        : i < cooldownResolved
                          ? "shorts-segment-skipped border border-light-shorts-coral/40"
                          : "bg-light-shorts-coral-container dark:bg-dark-surface-container-highest"
                    }`}
                  />
                ))}
              </div>

              <footer className="w-full pt-gutter-lg border-t border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-gutter-md">
                <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Synced across all your devices.
                </span>
                <button
                  type="button"
                  onClick={() => setSheetOpen(true)}
                  className="inline-flex items-center gap-gutter-xs rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container px-gutter-md py-gutter-xs font-label text-label-md text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container transition-colors"
                >
                  <TuneIcon size={16} />
                  <span>Creators &amp; mode</span>
                </button>
              </footer>
            </m.article>
          </section>
        </div>

        {/* MOBILE COOLDOWN */}
        <div className="md:hidden flex-1 px-gutter-lg pt-gutter-xl pb-10 flex flex-col items-center justify-between text-center gap-gutter-xl bg-gradient-to-b from-light-shorts-lavender/70 via-light-shorts-lavender/35 to-transparent dark:from-dark-shorts-lavender/50 dark:via-transparent dark:to-transparent">
          <span
            role="status"
            className="inline-flex items-center gap-gutter-xs rounded-full bg-light-shorts-plum-card/85 text-light-on-shorts-lavender dark:bg-dark-shorts-lavender dark:text-dark-on-shorts-lavender px-gutter-md py-gutter-xs font-label text-label-md border border-light-outline-variant/70 dark:border-dark-outline-variant"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-light-shorts-coral dark:bg-dark-shorts-coral" aria-hidden="true" />
            <span>Cooldown</span>
            <span aria-hidden="true">·</span>
            <span>Resting between cycles</span>
          </span>

          <div className="relative w-64 h-64 flex items-center justify-center animate-pulse [animation-duration:4s]">
            <div className="absolute inset-4 rounded-full bg-light-shorts-coral/15 dark:bg-dark-shorts-coral/15 blur-2xl pointer-events-none" aria-hidden="true" />
            <svg className="w-64 h-64 -rotate-90" viewBox="0 0 220 220" aria-hidden="true">
              <defs>
                <linearGradient id="mobile-cooldown-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#FF6B5E" />
                  <stop offset="100%" stopColor="#C084FC" />
                </linearGradient>
              </defs>
              <circle
                cx="110"
                cy="110"
                r="98"
                fill="none"
                stroke="currentColor"
                strokeWidth="8"
                className="text-light-shorts-plum-card/70 dark:text-dark-surface-container-high"
              />
              <circle
                cx="110"
                cy="110"
                r="98"
                fill="none"
                stroke="url(#mobile-cooldown-grad)"
                strokeWidth="8"
                strokeLinecap="round"
                strokeDasharray={C_COOLDOWN}
                strokeDashoffset={cooldownOffset}
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-gutter-xs px-gutter-lg">
              <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Next cycle in
              </span>
              <span className="font-mono text-display-lg-mobile tabular-nums text-light-on-surface dark:text-dark-on-surface">
                {formatCountdownShort(cooldownMsRemaining)}
              </span>
            </div>
          </div>

          <div className="flex flex-col items-center gap-gutter-sm">
            <h1 className="font-headline text-headline-lg-mobile text-light-on-surface dark:text-dark-on-surface text-balance">
              Finish a cycle, then rest.
            </h1>
            <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {cooldownResolved} of {completedTotal} done · {cooldownCompleted} watched ·{" "}
              {cooldownSkipped} skipped
            </p>
            <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Unlocks {localUnlock} · Synced across devices
            </p>
          </div>

          <button
            type="button"
            onClick={() => setSheetOpen(true)}
            className="w-full min-h-[48px] inline-flex items-center justify-center gap-gutter-xs rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-shorts-plum-card/85 dark:bg-dark-shorts-plum-card/85 backdrop-blur-md font-label text-label-lg text-light-on-surface dark:text-dark-on-surface"
          >
            <TuneIcon size={18} />
            <span>Feed &amp; creators</span>
          </button>
        </div>

        <BottomSheet
          open={sheetOpen}
          onOpenChange={setSheetOpen}
          title="Feed & creators"
          description="Changes apply to your next generated cycle."
        >
          <div className="flex flex-col gap-gutter-lg">
            <div className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Feed mode
              </span>
              <div role="group" aria-label="Feed mode" className="grid grid-cols-3 gap-1 p-1 rounded-md bg-light-surface-container-low dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant">
                {FEED_MODE_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={state.profile.feed_mode === opt.value}
                    disabled={updatingMode}
                    onClick={() => handleModeChange(opt.value)}
                    className={`min-h-[42px] rounded-sm px-2 font-label text-label-md transition-colors ${
                      state.profile.feed_mode === opt.value
                        ? "bg-light-shorts-plum-card dark:bg-dark-shorts-plum-card text-light-on-surface dark:text-dark-on-surface shadow-sm"
                        : "text-light-on-surface-variant dark:text-dark-on-surface-variant"
                    }`}
                  >
                    {opt.shortLabel}
                  </button>
                ))}
              </div>
            </div>

            <CreatorManager
              creators={state.shorts.creators}
              onMutated={refresh}
              variant="mobile"
            />
          </div>
        </BottomSheet>
      </AppShell>
    );
  }

  return (
    <AppShell section="shorts" userName={userName} userEmail={userEmail}>
      {/* DESKTOP LAYOUT (>= 768px) */}
      <div className="hidden md:block">
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg mb-gutter-xl items-end">
          <div className="lg:col-span-8 flex flex-col gap-gutter-xs">
            <h1 className="font-display text-display-lg-mobile lg:text-display-lg text-light-on-surface dark:text-dark-on-surface text-balance">
              {showActivePlayer ? "Finish a cycle, then rest." : "Ready for a deliberate cycle."}
            </h1>
          </div>
          <div className="lg:col-span-4 flex lg:justify-end min-w-0">
            <div className="inline-flex max-w-full items-center gap-gutter-sm rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-shorts-plum-card dark:bg-dark-shorts-plum-card px-gutter-md py-gutter-xs font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              <span className="w-2 h-2 rounded-full bg-light-shorts-coral dark:bg-dark-shorts-coral shrink-0" aria-hidden="true" />
              <span className="truncate">
                {showActivePlayer && isDesktopViewport !== false
                  ? `${resolvedCount} of ${targetCount} done`
                  : effectiveShortsState === "READY"
                    ? "Cooldown ended · Ready"
                    : `${state.shorts.active_creator_count} active creators`}
              </span>
            </div>
          </div>
        </section>

        {errorMsg ? (
          <div
            role="alert"
            className="mb-gutter-lg rounded-lg border border-light-error/30 dark:border-dark-error/30 bg-light-error-container dark:bg-dark-error-container px-gutter-lg py-gutter-md font-body text-body-md text-light-on-error-container dark:text-dark-on-error-container"
          >
            {errorMsg}
          </div>
        ) : null}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-xl items-start">
          {/* LEFT COLUMN (3 cols): Cycle Progress Card */}
          <aside className="lg:col-span-3 flex flex-col gap-gutter-lg">
            <div className="rounded-card border border-light-outline-variant dark:border-dark-outline-variant bg-light-shorts-plum-card dark:bg-dark-shorts-plum-card p-gutter-xl shadow-[0_4px_24px_rgba(255,107,94,0.08)] dark:shadow-[0_4px_20px_rgba(0,0,0,0.28)] flex flex-col items-center text-center gap-gutter-lg">
              <div className="relative w-40 h-40 flex items-center justify-center">
                <svg className="w-40 h-40 -rotate-90" viewBox="0 0 140 140" aria-hidden="true">
                  <circle
                    cx="70"
                    cy="70"
                    r="60"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="8"
                    className="text-light-shorts-coral-container dark:text-dark-surface-container-high"
                  />
                  <circle
                    cx="70"
                    cy="70"
                    r="60"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="8"
                    strokeLinecap="round"
                    strokeDasharray={C_PLAYER}
                    strokeDashoffset={playerOffset}
                    className="text-light-shorts-coral dark:text-dark-shorts-coral transition-[stroke-dashoffset] duration-surface-enter ease-surface-enter"
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-gutter-xs">
                  <span className="font-mono text-mono-lg tabular-nums text-light-on-surface dark:text-dark-on-surface">
                    {showActivePlayer ? `${resolvedCount} / ${targetCount}` : `0 / ${state.profile.cycle_limit}`}
                  </span>
                  <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {showActivePlayer ? "done" : "cycle limit"}
                  </span>
                </div>
              </div>

              {showActivePlayer && isDesktopViewport !== false ? (
                <div className="flex flex-col gap-0.5">
                  <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
                    Watching {currentPosition + 1} of {targetCount}
                  </span>
                  <span
                    data-testid="shorts-breakdown-desktop"
                    className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
                  >
                    {completedCount} watched · {skippedCount} skipped
                  </span>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center justify-center gap-gutter-xs">
                {Array.from({ length: showActivePlayer ? targetCount : state.profile.cycle_limit }).map(
                  (_, idx) => {
                    const st = showActivePlayer ? (itemStatusList[idx] ?? "pending") : "pending";
                    const isCurrent = showActivePlayer && idx === currentPosition && st === "pending";
                    const segState =
                      st === "completed"
                        ? "watched"
                        : st === "skipped"
                          ? "skipped"
                          : isCurrent
                            ? "current"
                            : "pending";
                    return (
                      <span
                        key={idx}
                        data-segment-state={segState}
                        aria-label={`Item ${idx + 1} ${segState}`}
                        className={`w-3 h-3 rounded-full transition-colors ${
                          segState === "watched"
                            ? "bg-light-shorts-coral dark:bg-dark-shorts-coral"
                            : segState === "skipped"
                              ? "shorts-segment-skipped border border-light-shorts-coral/40"
                              : segState === "current"
                                ? "border-2 border-light-shorts-coral dark:border-dark-shorts-coral bg-transparent"
                                : "bg-light-shorts-coral-container dark:bg-dark-surface-container-highest"
                        }`}
                      />
                    );
                  }
                )}
              </div>

              <div className="pt-gutter-md border-t border-light-outline-variant dark:border-dark-outline-variant w-full flex justify-center">
                <span
                  role="status"
                  className="inline-flex items-center gap-gutter-xs rounded-full bg-light-shorts-coral-container text-light-on-shorts-coral-container dark:bg-dark-shorts-coral-container dark:text-dark-on-shorts-coral-container px-gutter-md py-gutter-xs font-label text-label-md"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-light-shorts-coral dark:bg-dark-shorts-coral shrink-0" aria-hidden="true" />
                  <span>
                    {showActivePlayer
                      ? "Cycle saved. Resumes where you left off"
                      : `Manual generation · ${state.profile.cooldown_hours}h cooldown after`}
                  </span>
                </span>
              </div>
            </div>
          </aside>

          {/* CENTER COLUMN (5 cols): 9:16 Vertical Player OR Change B Generator / Summary */}
          <section aria-label="Shorts center stage" className="lg:col-span-5 flex flex-col items-center">
            {phase === "generating" ? (
              <div className="w-full max-w-[380px] rounded-card border border-light-outline-variant dark:border-dark-outline-variant bg-light-shorts-plum-card dark:bg-dark-shorts-plum-card p-gutter-xl flex flex-col items-center text-center gap-gutter-md shadow-[0_8px_32px_rgba(255,107,94,0.12)]">
                <div className="w-14 h-14 rounded-full bg-light-shorts-coral-container dark:bg-dark-shorts-coral-container text-light-shorts-coral dark:text-dark-shorts-coral inline-flex items-center justify-center animate-pulse">
                  <ShortsIcon size={26} />
                </div>
                <h2 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
                  Checking rolling 24h uploads…
                </h2>
                <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Inspecting recent uploads from your {state.shorts.active_creator_count} active
                  creator{state.shorts.active_creator_count === 1 ? "" : "s"} and building one immutable cycle snapshot.
                </p>
              </div>
            ) : phase === "summary" && summary ? (
              <div className="w-full max-w-[380px] rounded-card border border-light-outline-variant dark:border-dark-outline-variant bg-light-shorts-plum-card dark:bg-dark-shorts-plum-card p-gutter-xl flex flex-col gap-gutter-lg shadow-[0_8px_32px_rgba(255,107,94,0.12)]">
                <span className="self-start inline-flex items-center gap-1.5 rounded-full bg-light-shorts-coral-container text-light-on-shorts-coral-container dark:bg-dark-shorts-coral-container dark:text-dark-on-shorts-coral-container px-gutter-sm py-1 font-label text-label-md">
                  Cycle result summary
                </span>

                {summary.created ? (
                  <>
                    <div className="flex flex-col gap-gutter-xs">
                      <h2 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
                        {summary.target_count} item{summary.target_count === 1 ? "" : "s"} ready
                      </h2>
                      <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        Found {summary.available_count} eligible unwatched upload
                        {summary.available_count === 1 ? "" : "s"} in the last 24 hours.
                        {summary.available_count < state.profile.cycle_limit
                          ? ` Showing all ${summary.available_count} actually available (never padded).`
                          : ""}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        hasUserAudioGestureRef.current = true;
                        setPhase("idle");
                      }}
                      className="w-full min-h-[48px] inline-flex items-center justify-center gap-gutter-sm rounded-full bg-light-shorts-coral text-light-on-shorts-coral dark:bg-dark-shorts-coral dark:text-dark-on-shorts-coral font-label text-label-lg hover:opacity-90 transition-opacity"
                    >
                      <span>Start cycle playback</span>
                      <ArrowForwardIcon size={18} />
                    </button>
                  </>
                ) : (
                  <>
                    <div className="flex flex-col gap-gutter-xs">
                      <h2 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
                        Nothing new in the last 24h
                      </h2>
                      <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        No eligible unwatched uploads matched {activeModeLabel} across your active creators.
                        No cycle or cooldown was started.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPhase("idle")}
                      className="w-full min-h-[44px] rounded-full border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-lg text-light-on-surface dark:text-dark-on-surface"
                    >
                      Back
                    </button>
                  </>
                )}
              </div>
            ) : showActivePlayer && currentItem && isDesktopViewport !== false ? (
              <div className="w-full max-w-[440px] flex flex-col items-center gap-gutter-md">
                <div className="flex items-center justify-center gap-gutter-md">
                  <div className="relative">
                    <div
                      className="absolute -inset-6 rounded-[28px] bg-light-shorts-coral/25 dark:bg-dark-shorts-coral/20 blur-3xl pointer-events-none"
                      aria-hidden="true"
                    />
                    {/* Clean 9:16 Dark Player Frame — ZERO app bars/badges cover video */}
                    <div
                      data-testid="shorts-desktop-player-frame"
                      className="relative aspect-[9/16] w-[290px] xl:w-[310px] rounded-[28px] overflow-hidden border border-light-outline-variant dark:border-dark-outline-variant bg-dark-surface shadow-[0_20px_50px_rgba(255,107,94,0.22)]"
                    >
                      {isDesktopViewport === true ? (
                        <YoutubeShortsPlayer
                          itemKey={currentItem.id}
                          videoId={currentItem.youtube_video_id}
                          title={currentItem.title}
                          fallbackDurationSeconds={currentItem.duration_seconds}
                          initialPlayedRanges={currentItem.played_ranges ?? []}
                          initialPlaybackRate={activePlaybackRate}
                          autoplayEnabled={state.profile.autoplay_next_short ?? true}
                          startMuted={!hasUserAudioGestureRef.current}
                          nextThumbnailUrl={nextItem?.thumbnail_url ?? null}
                          onProgressUi={(t) => {
                            setTelemetry(t);
                            setWatchPercent((prev) => Math.max(prev, t.coveragePercent));
                          }}
                          onReportProgress={(ranges, dur, ended) =>
                            void handleReportProgress(currentItem, ranges, dur, ended)
                          }
                          onAvailableRatesChange={(rates, applied) => {
                            setAvailableRates(rates);
                            setActivePlaybackRate(applied);
                          }}
                          onPlaybackStateChange={setPlaybackState}
                          onSwipeNext={() => void handleSkipOrNext()}
                          onSwipePrev={() => {
                            if (currentPosition > 0) void handleMovePosition(currentPosition - 1);
                          }}
                          controlsRef={playerControlsRef}
                        />
                      ) : (
                        <div className="w-full h-full bg-dark-surface animate-pulse" />
                      )}
                    </div>
                  </div>

                  {/* Desktop Vertical Control Rail BESIDE Player */}
                  <div
                    data-testid="shorts-desktop-control-rail"
                    className="flex flex-col items-center gap-gutter-sm"
                  >
                    <button
                      type="button"
                      aria-label="Previous short"
                      disabled={currentPosition === 0}
                      onClick={() => void handleMovePosition(currentPosition - 1)}
                      className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-shorts-plum-card dark:bg-dark-shorts-plum-card text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
                    >
                      <ChevronUpIcon size={20} />
                    </button>

                    {showFinishInsteadOfNext ? (
                      <button
                        type="button"
                        aria-label="Finish"
                        disabled={finishingCycle}
                        onClick={handleFinishTrigger}
                        className="min-w-[44px] min-h-[44px] px-3 inline-flex items-center justify-center rounded-full bg-light-shorts-coral text-light-on-shorts-coral dark:bg-dark-shorts-coral dark:text-dark-on-shorts-coral font-label text-label-md disabled:opacity-40 shadow-sm"
                      >
                        {finishingCycle ? "..." : "Finish"}
                      </button>
                    ) : (
                      <button
                        type="button"
                        aria-label="Next short"
                        disabled={currentPosition >= cycleItems.length - 1}
                        onClick={() => void handleSkipOrNext()}
                        className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-shorts-plum-card dark:bg-dark-shorts-plum-card text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
                      >
                        <ChevronDownIcon size={20} />
                      </button>
                    )}
                  </div>
                </div>

                {/* Controls & Info Strip UNDERNEATH Desktop Player */}
                <div className="w-full max-w-[390px] rounded-card border border-light-outline-variant dark:border-dark-outline-variant bg-light-shorts-plum-card/90 dark:bg-dark-shorts-plum-card/90 px-gutter-md py-gutter-sm flex flex-col gap-2">
                  <ShortScrubber
                    currentTime={telemetry.currentTime}
                    duration={telemetry.duration}
                    bufferedFraction={telemetry.bufferedFraction}
                    onSeekCommit={(sec) => playerControlsRef.current?.seekTo(sec)}
                  />

                  <div className="relative flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-label="Back 10 seconds"
                        onClick={() => playerControlsRef.current?.seekBy(-10)}
                        className="min-w-[44px] min-h-[44px] px-2.5 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface"
                      >
                        -10s
                      </button>
                      <button
                        type="button"
                        aria-label={playbackState.isPlaying ? "Pause short" : "Play short"}
                        onClick={() => {
                          hasUserAudioGestureRef.current = true;
                          playerControlsRef.current?.togglePlay();
                        }}
                        className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface"
                      >
                        {playbackState.isPlaying ? (
                          <PauseIcon size={18} />
                        ) : (
                          <PlayTriangleIcon size={18} />
                        )}
                      </button>
                      <button
                        type="button"
                        aria-label="Forward 10 seconds"
                        onClick={() => playerControlsRef.current?.seekBy(10)}
                        className="min-w-[44px] min-h-[44px] px-2.5 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface"
                      >
                        +10s
                      </button>
                    </div>

                    <div className="flex items-center gap-1 relative">
                      <button
                        type="button"
                        aria-label="Playback speed"
                        aria-expanded={speedMenuOpen}
                        onClick={() => setSpeedMenuOpen((o) => !o)}
                        className="min-w-[44px] min-h-[44px] px-2.5 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface"
                      >
                        {activePlaybackRate}x
                      </button>

                      {speedMenuOpen ? (
                        <div
                          role="menu"
                          aria-label="Playback speed options"
                          className="absolute right-12 bottom-12 z-30 min-w-[96px] rounded-lg border border-light-outline-variant dark:border-dark-outline-variant bg-light-shorts-plum-card dark:bg-dark-shorts-plum-card p-1 shadow-lg flex flex-col gap-0.5"
                        >
                          {availableRates.map((rate) => (
                            <button
                              key={rate}
                              type="button"
                              role="menuitemradio"
                              aria-checked={Math.abs(rate - activePlaybackRate) < 0.01}
                              onClick={() => void handleSelectPlaybackSpeed(rate)}
                              className={`min-h-[36px] px-3 rounded-sm font-mono text-mono-sm text-left ${
                                Math.abs(rate - activePlaybackRate) < 0.01
                                  ? "bg-light-shorts-coral text-light-on-shorts-coral dark:bg-dark-shorts-coral dark:text-dark-on-shorts-coral"
                                  : "text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container"
                              }`}
                            >
                              {rate}x
                            </button>
                          ))}
                        </div>
                      ) : null}

                      <button
                        type="button"
                        aria-label={playbackState.isMuted ? "Unmute short" : "Mute short"}
                        onClick={() => {
                          hasUserAudioGestureRef.current = true;
                          playerControlsRef.current?.toggleMute();
                        }}
                        className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface"
                      >
                        {playbackState.isMuted ? (
                          <VolumeOffIcon size={18} />
                        ) : (
                          <VolumeOnIcon size={18} />
                        )}
                      </button>

                      <ShortsMoreMenu
                        youtubeVideoId={currentItem.youtube_video_id}
                        isShort={currentItem.classification !== "long_video"}
                        title={currentItem.title}
                        availableRates={availableRates}
                        activeRate={activePlaybackRate}
                        onSelectRate={(rate) => void handleSelectPlaybackSpeed(rate)}
                      />
                    </div>
                  </div>

                  <div className="pt-1 border-t border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-2">
                    <span className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface truncate">
                      {currentItem.creator_handle ?? currentItem.creator_title}
                    </span>
                    <span className="inline-flex items-center rounded-full bg-light-shorts-coral-container dark:bg-dark-shorts-coral-container px-2 py-0.5 font-label text-label-sm text-light-on-shorts-coral-container dark:text-dark-on-shorts-coral-container shrink-0">
                      {classificationLabel(currentItem.classification)} ·{" "}
                      {formatDurationBadge(currentItem.duration_seconds)}
                    </span>
                  </div>

                  <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant line-clamp-1">
                    {currentItem.title}
                  </p>

                  <div className="flex items-center justify-between text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    <span>
                      {deriveItemStatus(currentItem) === "completed"
                        ? "Watched (100%)"
                        : deriveItemStatus(currentItem) === "skipped"
                          ? `Skipped · watch to ${state.profile.watch_threshold_pct}% to count watched`
                          : `Watched coverage: ${watchPercent}% · Counts at ${state.profile.watch_threshold_pct}%`}
                    </span>
                    {playbackState.autoplayBlocked ? (
                      <span>Tap Play to start</span>
                    ) : null}
                  </div>
                </div>
              </div>
            ) : (
              /* NO_CYCLE / READY Manual Generate Card */
              <div className="w-full max-w-[380px] rounded-card border border-light-outline-variant dark:border-dark-outline-variant bg-light-shorts-plum-card dark:bg-dark-shorts-plum-card p-gutter-xl shadow-[0_8px_32px_rgba(255,107,94,0.12)] flex flex-col gap-gutter-lg text-center items-center">
                <div className="inline-flex items-center justify-center w-14 h-14 rounded-full bg-light-shorts-coral-container dark:bg-dark-shorts-coral-container text-light-shorts-coral dark:text-dark-shorts-coral">
                  <ShortsIcon size={26} />
                </div>

                <div className="flex flex-col gap-gutter-xs">
                  <h2 className="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">
                    {state.shorts.active_creator_count === 0
                      ? "Add your first creator to start a cycle"
                      : effectiveShortsState === "READY"
                        ? "Cooldown complete"
                        : "Start your cycle manually"}
                  </h2>
                  <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant text-pretty">
                    {state.shorts.active_creator_count === 0
                      ? "Add at least one active YouTube creator on the right before generating."
                      : `Fetches all rolling 24h uploads from ${state.shorts.active_creator_count} active creator${
                          state.shorts.active_creator_count === 1 ? "" : "s"
                        } in ${activeModeLabel} mode (capped at ${state.profile.cycle_limit}).`}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={state.shorts.active_creator_count === 0}
                  onClick={handleGenerateNow}
                  className="w-full min-h-[48px] inline-flex items-center justify-center gap-gutter-sm rounded-full bg-light-shorts-coral text-light-on-shorts-coral dark:bg-dark-shorts-coral dark:text-dark-on-shorts-coral px-gutter-lg font-label text-label-lg hover:opacity-90 disabled:opacity-45 disabled:cursor-not-allowed transition-opacity"
                >
                  <span>Generate Now</span>
                  <ArrowForwardIcon size={18} />
                </button>
              </div>
            )}
          </section>

          {/* RIGHT COLUMN (4 cols): Glass Panel with Mode Switcher + Change A Allowed Creators */}
          <aside className="lg:col-span-4 rounded-card border border-light-outline-variant dark:border-dark-outline-variant bg-light-shorts-plum-card/85 dark:bg-dark-shorts-plum-card/90 backdrop-blur-md p-gutter-xl shadow-[0_4px_24px_rgba(255,107,94,0.08)] dark:shadow-[0_4px_20px_rgba(0,0,0,0.28)] flex flex-col gap-gutter-xl">
            <div className="flex flex-col gap-gutter-sm">
              <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Feed mode
              </span>
              <div
                role="group"
                aria-label="Feed mode"
                className="grid grid-cols-3 gap-gutter-xs p-gutter-xs rounded-md bg-light-surface-container-low dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant"
              >
                {FEED_MODE_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={state.profile.feed_mode === opt.value}
                    disabled={updatingMode}
                    onClick={() => handleModeChange(opt.value)}
                    className={`rounded-sm py-gutter-xs px-gutter-sm font-label text-label-md transition-colors duration-state-change ${
                      state.profile.feed_mode === opt.value
                        ? "bg-light-shorts-plum-card dark:bg-dark-shorts-plum-card text-light-on-surface dark:text-dark-on-surface shadow-[0_1px_4px_rgba(0,0,0,0.06)]"
                        : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="pt-gutter-lg border-t border-light-outline-variant dark:border-dark-outline-variant">
              <CreatorManager
                creators={state.shorts.creators}
                activeCycleWarning={effectiveShortsState === "ACTIVE"}
                onMutated={refresh}
                variant="desktop"
              />
            </div>
          </aside>
        </div>
      </div>

      {/* MOBILE LAYOUT (< 768px): Story Segmented Progress + Top-Right Chip + Inset 9:16 + Uncovered Controls */}
      <div className="md:hidden flex-1 flex flex-col justify-between">
        <section aria-label="Cycle progress" className="px-4 pt-2 pb-1 flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <div
              className="flex-1 min-w-0 grid gap-0.5"
              style={{
                gridTemplateColumns: `repeat(${showActivePlayer ? targetCount : state.profile.cycle_limit}, minmax(0, 1fr))`,
              }}
              role="img"
              aria-label={`${resolvedCount} of ${targetCount} done`}
            >
              {Array.from({ length: showActivePlayer ? targetCount : state.profile.cycle_limit }).map(
                (_, i) => {
                  const st = showActivePlayer ? (itemStatusList[i] ?? "pending") : "pending";
                  const isCurrent = showActivePlayer && i === currentPosition && st === "pending";
                  const segState =
                    st === "completed"
                      ? "watched"
                      : st === "skipped"
                        ? "skipped"
                        : isCurrent
                          ? "current"
                          : "pending";
                  return (
                    <span
                      key={i}
                      data-segment-state={segState}
                      className={`h-1.5 rounded-full transition-colors ${
                        segState === "watched"
                          ? "bg-light-shorts-coral dark:bg-dark-shorts-coral"
                          : segState === "skipped"
                            ? "shorts-segment-skipped border border-light-shorts-coral/40"
                            : segState === "current"
                              ? "border border-light-shorts-coral dark:border-dark-shorts-coral bg-light-shorts-coral/25"
                              : "bg-light-on-surface/15 dark:bg-dark-on-surface/15"
                      }`}
                    />
                  );
                }
              )}
            </div>

            <span className="font-mono text-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface shrink-0">
              {showActivePlayer && isDesktopViewport === false
                ? `${resolvedCount} of ${targetCount} done`
                : `0 / ${state.profile.cycle_limit}`}
            </span>
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="flex flex-col min-w-0">
              <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {showActivePlayer && isDesktopViewport === false
                  ? `Watching ${currentPosition + 1} of ${targetCount}`
                  : "Manual cycle generation"}
              </span>
              {showActivePlayer && isDesktopViewport === false ? (
                <span
                  data-testid="shorts-breakdown-mobile"
                  className="font-body text-[11px] leading-tight text-light-on-surface-variant dark:text-dark-on-surface-variant"
                >
                  {completedCount} watched · {skippedCount} skipped
                </span>
              ) : null}
            </div>

            <button
              type="button"
              onClick={() => setSheetOpen(true)}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-shorts-plum-card/85 dark:bg-dark-shorts-plum-card/85 backdrop-blur-md px-gutter-sm py-1 font-label text-label-md text-light-on-surface dark:text-dark-on-surface shadow-[0_2px_10px_rgba(255,107,94,0.10)]"
            >
              <TuneIcon size={16} className="text-light-shorts-coral dark:text-dark-shorts-coral" />
              <span>
                {activeModeLabel} · {state.shorts.active_creator_count}
              </span>
            </button>
          </div>
        </section>

        {errorMsg ? (
          <div
            role="alert"
            className="mx-4 mb-2 rounded-lg border border-light-error/30 dark:border-dark-error/30 bg-light-error-container dark:bg-dark-error-container px-gutter-md py-gutter-sm font-body text-body-sm text-light-on-error-container dark:text-dark-on-error-container"
          >
            {errorMsg}
          </div>
        ) : null}

        {showActivePlayer && currentItem && isDesktopViewport === false ? (
          <div className="flex-1 flex flex-col items-center justify-between px-4 pb-2 gap-1.5 min-w-0 max-w-full">
            {/* Inset 9:16 Player Container (>=16px side margins, 28px corners, soft shadow, ZERO bars covering video) */}
            <div
              data-testid="shorts-mobile-player-frame"
              style={{
                height: "min(calc(100dvh - 25rem), calc((100vw - 32px) * 16 / 9))",
                width: "min(calc(100vw - 32px), calc((100dvh - 25rem) * 9 / 16))",
              }}
              className="mx-auto rounded-[28px] overflow-hidden bg-dark-surface border border-light-outline-variant/60 dark:border-dark-outline-variant shadow-[0_14px_34px_rgba(255,107,94,0.22)] shrink-0"
            >
              <YoutubeShortsPlayer
                itemKey={currentItem.id}
                videoId={currentItem.youtube_video_id}
                title={currentItem.title}
                fallbackDurationSeconds={currentItem.duration_seconds}
                initialPlayedRanges={currentItem.played_ranges ?? []}
                initialPlaybackRate={activePlaybackRate}
                autoplayEnabled={state.profile.autoplay_next_short ?? true}
                startMuted={!hasUserAudioGestureRef.current}
                nextThumbnailUrl={nextItem?.thumbnail_url ?? null}
                onProgressUi={(t) => {
                  setTelemetry(t);
                  setWatchPercent((prev) => Math.max(prev, t.coveragePercent));
                }}
                onReportProgress={(ranges, dur, ended) =>
                  void handleReportProgress(currentItem, ranges, dur, ended)
                }
                onAvailableRatesChange={(rates, applied) => {
                  setAvailableRates(rates);
                  setActivePlaybackRate(applied);
                }}
                onPlaybackStateChange={setPlaybackState}
                onSwipeNext={() => void handleSkipOrNext()}
                onSwipePrev={() => {
                  if (currentPosition > 0) void handleMovePosition(currentPosition - 1);
                }}
                controlsRef={playerControlsRef}
              />
            </div>

            {/* Scrubber + Creator Strip + Wrap-safe Compact Controls Row BETWEEN player and dock */}
            <div className="w-full min-w-0 flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2 text-xs min-w-0">
                <span className="font-label text-label-sm text-light-on-surface dark:text-dark-on-surface truncate">
                  {currentItem.creator_handle ?? currentItem.creator_title} · {currentItem.title}
                </span>
                <span className="font-mono text-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0">
                  {classificationLabel(currentItem.classification)} ·{" "}
                  {deriveItemStatus(currentItem) === "completed"
                    ? "Watched"
                    : deriveItemStatus(currentItem) === "skipped"
                      ? "Skipped"
                      : `${watchPercent}%`}
                </span>
              </div>

              <div className="relative flex items-center gap-1.5 min-w-0">
                <div className="flex-1 min-w-0">
                  <ShortScrubber
                    currentTime={telemetry.currentTime}
                    duration={telemetry.duration}
                    bufferedFraction={telemetry.bufferedFraction}
                    onSeekCommit={(sec) => playerControlsRef.current?.seekTo(sec)}
                  />
                </div>
                <button
                  type="button"
                  aria-label="Playback speed"
                  aria-expanded={speedMenuOpen}
                  onClick={() => setSpeedMenuOpen((o) => !o)}
                  className="min-w-[44px] min-h-[44px] px-2 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-shorts-plum-card dark:bg-dark-shorts-plum-card font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface shrink-0"
                >
                  {activePlaybackRate}x
                </button>
                {speedMenuOpen ? (
                  <div
                    role="menu"
                    aria-label="Playback speed options"
                    className="absolute right-0 bottom-12 z-30 min-w-[96px] rounded-lg border border-light-outline-variant dark:border-dark-outline-variant bg-light-shorts-plum-card dark:bg-dark-shorts-plum-card p-1 shadow-lg flex flex-col gap-0.5"
                  >
                    {availableRates.map((rate) => (
                      <button
                        key={rate}
                        type="button"
                        role="menuitemradio"
                        aria-checked={Math.abs(rate - activePlaybackRate) < 0.01}
                        onClick={() => void handleSelectPlaybackSpeed(rate)}
                        className={`min-h-[36px] px-3 rounded-sm font-mono text-mono-sm text-left ${
                          Math.abs(rate - activePlaybackRate) < 0.01
                            ? "bg-light-shorts-coral text-light-on-shorts-coral dark:bg-dark-shorts-coral dark:text-dark-on-shorts-coral"
                            : "text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container"
                        }`}
                      >
                        {rate}x
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>

              <div
                data-testid="shorts-mobile-controls"
                className="relative flex flex-wrap items-center justify-between gap-1 pt-0.5 min-w-0"
              >
                <button
                  type="button"
                  aria-label="Previous short"
                  disabled={currentPosition === 0}
                  onClick={() => void handleMovePosition(currentPosition - 1)}
                  className="min-h-[44px] px-2.5 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-shorts-plum-card dark:bg-dark-shorts-plum-card font-label text-label-sm text-light-on-surface dark:text-dark-on-surface disabled:opacity-40"
                >
                  Prev
                </button>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label="Back 10 seconds"
                    onClick={() => playerControlsRef.current?.seekBy(-10)}
                    className="min-w-[44px] min-h-[44px] px-2 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-shorts-plum-card dark:bg-dark-shorts-plum-card font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface"
                  >
                    -10s
                  </button>

                  <button
                    type="button"
                    aria-label={playbackState.isPlaying ? "Pause short" : "Play short"}
                    onClick={() => {
                      hasUserAudioGestureRef.current = true;
                      playerControlsRef.current?.togglePlay();
                    }}
                    className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-shorts-plum-card dark:bg-dark-shorts-plum-card text-light-on-surface dark:text-dark-on-surface"
                  >
                    {playbackState.isPlaying ? (
                      <PauseIcon size={18} />
                    ) : (
                      <PlayTriangleIcon size={18} />
                    )}
                  </button>

                  <button
                    type="button"
                    aria-label="Forward 10 seconds"
                    onClick={() => playerControlsRef.current?.seekBy(10)}
                    className="min-w-[44px] min-h-[44px] px-2 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-shorts-plum-card dark:bg-dark-shorts-plum-card font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface"
                  >
                    +10s
                  </button>

                  {playbackState.isMuted ? (
                    <button
                      type="button"
                      aria-label="Unmute short"
                      onClick={() => {
                        hasUserAudioGestureRef.current = true;
                        playerControlsRef.current?.toggleMute();
                      }}
                      className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-shorts-plum-card dark:bg-dark-shorts-plum-card text-light-on-surface dark:text-dark-on-surface"
                    >
                      <VolumeOffIcon size={18} />
                    </button>
                  ) : (
                    <button
                      type="button"
                      aria-label="Mute short"
                      onClick={() => {
                        hasUserAudioGestureRef.current = true;
                        playerControlsRef.current?.toggleMute();
                      }}
                      className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-shorts-plum-card dark:bg-dark-shorts-plum-card text-light-on-surface dark:text-dark-on-surface"
                    >
                      <VolumeOnIcon size={18} />
                    </button>
                  )}

                  <ShortsMoreMenu
                    youtubeVideoId={currentItem.youtube_video_id}
                    isShort={currentItem.classification !== "long_video"}
                    title={currentItem.title}
                    availableRates={availableRates}
                    activeRate={activePlaybackRate}
                    onSelectRate={(rate) => void handleSelectPlaybackSpeed(rate)}
                  />
                </div>

                {showFinishInsteadOfNext ? (
                  <button
                    type="button"
                    aria-label="Finish"
                    disabled={finishingCycle}
                    onClick={handleFinishTrigger}
                    className="min-h-[44px] px-3 rounded-full bg-light-shorts-coral text-light-on-shorts-coral dark:bg-dark-shorts-coral dark:text-dark-on-shorts-coral font-label text-label-sm disabled:opacity-40"
                  >
                    {finishingCycle ? "..." : "Finish"}
                  </button>
                ) : (
                  <button
                    type="button"
                    aria-label="Next short"
                    disabled={currentPosition >= cycleItems.length - 1}
                    onClick={() => void handleSkipOrNext()}
                    className="min-h-[44px] px-2.5 rounded-full bg-light-shorts-coral text-light-on-shorts-coral dark:bg-dark-shorts-coral dark:text-dark-on-shorts-coral font-label text-label-sm disabled:opacity-40"
                  >
                    Next
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="flex-1 px-gutter-lg py-gutter-xl flex flex-col items-center justify-center text-center gap-gutter-lg">
            <div className="inline-flex items-center justify-center w-14 h-14 rounded-full bg-light-shorts-coral-container dark:bg-dark-shorts-coral-container text-light-shorts-coral dark:text-dark-shorts-coral">
              <ShortsIcon size={26} />
            </div>

            {phase === "generating" ? (
              <>
                <h1 className="font-headline text-headline-lg-mobile text-light-on-surface dark:text-dark-on-surface">
                  Checking rolling 24h uploads…
                </h1>
                <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Inspecting recent uploads across your active creators.
                </p>
              </>
            ) : phase === "summary" && summary ? (
              <>
                <h1 className="font-headline text-headline-lg-mobile text-light-on-surface dark:text-dark-on-surface">
                  {summary.created
                    ? `${summary.target_count} item${summary.target_count === 1 ? "" : "s"} ready`
                    : "Nothing new in the last 24h"}
                </h1>
                <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {summary.created
                    ? `Found ${summary.available_count} eligible uploads in rolling 24h.`
                    : "No eligible unwatched uploads found. No cycle or cooldown started."}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    hasUserAudioGestureRef.current = true;
                    setPhase("idle");
                  }}
                  className="w-full min-h-[48px] rounded-full bg-light-shorts-coral text-light-on-shorts-coral font-label text-label-lg"
                >
                  {summary.created ? "Start playback" : "Back"}
                </button>
              </>
            ) : (
              <>
                <h1 className="font-headline text-headline-lg-mobile text-light-on-surface dark:text-dark-on-surface">
                  {state.shorts.active_creator_count === 0
                    ? "Add your first creator to start a cycle"
                    : "Ready for a new cycle"}
                </h1>
                <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {state.shorts.active_creator_count === 0
                    ? "Tap the chip above to add a YouTube creator."
                    : `Generates up to ${state.profile.cycle_limit} items from the rolling 24h uploads of your ${state.shorts.active_creator_count} active creator${
                        state.shorts.active_creator_count === 1 ? "" : "s"
                      }.`}
                </p>
                <button
                  type="button"
                  disabled={state.shorts.active_creator_count === 0}
                  onClick={handleGenerateNow}
                  className="w-full min-h-[48px] inline-flex items-center justify-center gap-gutter-sm rounded-full bg-light-shorts-coral text-light-on-shorts-coral dark:bg-dark-shorts-coral dark:text-dark-on-shorts-coral font-label text-label-lg disabled:opacity-45"
                >
                  <span>Generate Now</span>
                  <ArrowForwardIcon size={18} />
                </button>
                {state.shorts.active_creator_count === 0 ? (
                  <button
                    type="button"
                    onClick={() => setSheetOpen(true)}
                    className="min-h-[44px] px-gutter-md rounded-full border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-md text-light-on-surface dark:text-dark-on-surface"
                  >
                    + Add creator
                  </button>
                ) : null}
              </>
            )}
          </div>
        )}

        <BottomSheet
          open={sheetOpen}
          onOpenChange={setSheetOpen}
          title="Feed & creators"
          description="Control feed mode and manage Allowed Creators."
        >
          <div className="flex flex-col gap-gutter-lg">
            <div className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Feed mode
              </span>
              <div
                role="group"
                aria-label="Feed mode"
                className="grid grid-cols-3 gap-1 p-1 rounded-md bg-light-surface-container-low dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant"
              >
                {FEED_MODE_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={state.profile.feed_mode === opt.value}
                    disabled={updatingMode}
                    onClick={() => handleModeChange(opt.value)}
                    className={`min-h-[44px] rounded-sm px-2 font-label text-label-md transition-colors ${
                      state.profile.feed_mode === opt.value
                        ? "bg-light-shorts-plum-card dark:bg-dark-shorts-plum-card text-light-on-surface dark:text-dark-on-surface shadow-sm"
                        : "text-light-on-surface-variant dark:text-dark-on-surface-variant"
                    }`}
                  >
                    {opt.shortLabel}
                  </button>
                ))}
              </div>
            </div>

            <CreatorManager
              creators={state.shorts.creators}
              activeCycleWarning={effectiveShortsState === "ACTIVE"}
              onMutated={refresh}
              variant="mobile"
            />
          </div>
        </BottomSheet>

        {/* Partial Finish Confirmation (Mobile BottomSheet) */}
        <BottomSheet
          open={confirmFinishOpen && isDesktopViewport === false}
          onOpenChange={(open) => setConfirmModalPersisted(open)}
          eyebrow="End cycle early"
          title={`Watched ${completedCount}, skipped ${previewSkippedOnFinish}. Finish anyway?`}
        >
          <div className="flex flex-col gap-gutter-md">
            <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {completedCount === 0
                ? `No Shorts were watched to completion in this cycle. Shorts you haven't opened stay available in your next cycle while they are inside their 24-hour window. Skipped Shorts won't come back. Your ${state.profile.cooldown_hours}-hour cooldown starts now anyway.`
                : "Shorts you haven't opened stay available in your next cycle while they are inside their 24-hour window. Skipped Shorts won't come back. Your cooldown starts now."}
            </p>
            <button
              type="button"
              disabled={finishingCycle}
              onClick={() => void handleConfirmFinish(true)}
              className="w-full min-h-[48px] rounded-full bg-light-shorts-coral text-light-on-shorts-coral dark:bg-dark-shorts-coral dark:text-dark-on-shorts-coral font-label text-label-lg disabled:opacity-50"
            >
              {finishingCycle ? "Finishing..." : "Finish cycle"}
            </button>
            <button
              type="button"
              onClick={() => setConfirmModalPersisted(false)}
              className="w-full min-h-[48px] rounded-full border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-lg text-light-on-surface dark:text-dark-on-surface"
            >
              Keep watching
            </button>
          </div>
        </BottomSheet>
      </div>

      {/* Partial Finish Confirmation (Desktop Dialog) */}
      {confirmFinishOpen && isDesktopViewport !== false ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="desktop-finish-confirm-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-gutter-lg bg-light-on-surface/25 dark:bg-dark-surface-dim/65 backdrop-blur-md"
          onClick={() => setConfirmModalPersisted(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-card border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-low p-gutter-xl shadow-2xl flex flex-col gap-gutter-lg"
          >
            <div className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-md text-light-shorts-coral dark:text-dark-shorts-coral">
                End cycle early
              </span>
              <h2
                id="desktop-finish-confirm-title"
                className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface"
              >
                Watched {completedCount}, skipped {previewSkippedOnFinish}. Finish anyway?
              </h2>
              <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {completedCount === 0
                  ? `No Shorts were watched to completion in this cycle. Shorts you haven't opened stay available in your next cycle while they are inside their 24-hour window. Skipped Shorts won't come back. Your ${state.profile.cooldown_hours}-hour cooldown starts now anyway.`
                  : "Shorts you haven't opened stay available in your next cycle while they are inside their 24-hour window. Skipped Shorts won't come back. Your cooldown starts now."}
              </p>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-gutter-sm">
              <button
                type="button"
                onClick={() => setConfirmModalPersisted(false)}
                className="min-h-[44px] px-gutter-lg rounded-full border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-lg text-light-on-surface dark:text-dark-on-surface"
              >
                Keep watching
              </button>
              <button
                type="button"
                disabled={finishingCycle}
                onClick={() => void handleConfirmFinish(true)}
                className="min-h-[44px] px-gutter-lg rounded-full bg-light-shorts-coral text-light-on-shorts-coral dark:bg-dark-shorts-coral dark:text-dark-on-shorts-coral font-label text-label-lg disabled:opacity-50"
              >
                {finishingCycle ? "Finishing..." : "Finish cycle"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </AppShell>
  );
}
