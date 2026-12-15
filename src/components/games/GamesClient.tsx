"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { m } from "framer-motion";
import { AppShell } from "@/components/layout/AppShell";
import { BottomSheet } from "@/components/ui/BottomSheet";
import {
  ArrowForwardIcon,
  GamesIcon,
  TuneIcon,
} from "@/components/ui/Icons";
import { surfaceEnterTransition } from "@/components/providers/MotionProvider";
import { useIntentState } from "@/hooks/useIntentState";
import {
  GameSessionAlarmController,
  requestNotificationPermissionOnLaunch,
  triggerExpiryConvenienceFeedback,
  type AlarmAudioStatus,
} from "@/lib/audio/gameAlarm";
import { createClient } from "@/lib/supabase/client";
import { formatCountdownHms, formatCountdownShort, subscribeSharedClock } from "@/lib/clock";
import { CURATED_GAME_PRESETS, isCuratedGameHost } from "@/lib/games/presets";
import { computeDailyWindowStatus, normalizeTimezone } from "@/lib/intent/viewModels";
import { toSafeHttpUrl } from "@/lib/security/urls";
import type { DailyGameSelection, IntentState } from "@/types/intent";

interface GamesClientProps {
  initialState: IntentState;
  userName: string | null;
  userEmail: string | null;
}

type ExternalTabCloseStatus =
  | "idle"
  | "closed_verified"
  | "manual_custom_url"
  | "manual_handle_lost_refresh"
  | "manual_handle_lost_other_tab"
  | "manual_close_blocked"
  | "manual_close_required";

const EXTERNAL_LAUNCH_STORAGE_KEY = "intent-external-launch-session-id";

function describeExternalTabCloseStatus(status: ExternalTabCloseStatus): {
  mobileHeading: string;
  body: string;
} {
  if (status === "closed_verified") {
    return {
      mobileHeading: "Session ended",
      body: "Your 10-minute session ended and the external tab closed.",
    };
  }
  if (status === "manual_custom_url") {
    return {
      mobileHeading: "Close the external tab manually.",
      body: "Close the external tab manually — custom game URLs open with noopener and noreferrer without keeping a browser window handle, so Intent cannot close the tab automatically. Close your game tab before launching another attempt.",
    };
  }
  if (status === "manual_handle_lost_refresh") {
    return {
      mobileHeading: "Close the external tab manually.",
      body: "Close the external tab manually — this Intent tab was refreshed during your session, so the browser lost the tab handle and cannot close the game tab automatically.",
    };
  }
  if (status === "manual_handle_lost_other_tab") {
    return {
      mobileHeading: "Close the external tab manually.",
      body: "Close the external tab manually — this session was started in another tab or device, so this tab has no handle to close your game tab automatically.",
    };
  }
  if (status === "manual_close_blocked") {
    return {
      mobileHeading: "Close the external tab manually.",
      body: "Close the external tab manually — your browser or the game site blocked automatic closing (for example via Cross-Origin-Opener-Policy or popup focus rules). Close your game tab before launching another attempt.",
    };
  }
  return {
    mobileHeading: "Close the external tab manually.",
    body: "Close the external tab manually — Intent does not hold the browser handle to that tab (the page may have been refreshed or opened separately). Close your game tab before launching another attempt.",
  };
}

function formatMmSs(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function formatAttemptTime(iso: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: normalizeTimezone(timeZone),
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso.slice(11, 16);
  }
}

export function GamesClient({
  initialState,
  userName,
  userEmail,
}: GamesClientProps) {
  const router = useRouter();
  const supabaseRef = React.useRef<ReturnType<typeof createClient> | null>(null);
  if (!supabaseRef.current) {
    supabaseRef.current = createClient();
  }

  const { state, clock, refresh, refreshWithResult } = useIntentState(initialState);
  const [nowMs, setNowMs] = React.useState<number>(() => Date.parse(initialState.server_now));
  const [selectedMobileSlot, setSelectedMobileSlot] = React.useState<1 | 2>(1);
  const [pickerSlot, setPickerSlot] = React.useState<1 | 2 | null>(null);
  const [customUrl, setCustomUrl] = React.useState("");
  const [customTitle, setCustomTitle] = React.useState("");
  const [busyAction, setBusyAction] = React.useState<string | null>(null);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [localSessionId, setLocalSessionId] = React.useState<string | null>(null);
  const [externalTabCloseStatus, setExternalTabCloseStatus] =
    React.useState<ExternalTabCloseStatus>("idle");
  const [launchedSessionIdInThisTab, setLaunchedSessionIdInThisTab] = React.useState<string | null>(
    null
  );
  const [dismissedExpiredIds, setDismissedExpiredIds] = React.useState<string[]>([]);
  const [isAlarmRinging, setIsAlarmRinging] = React.useState(false);
  const [alarmAudioStatus, setAlarmAudioStatus] = React.useState<AlarmAudioStatus>("idle");
  const [rulesSheetOpen, setRulesSheetOpen] = React.useState(false);

  const externalWindowRef = React.useRef<Window | null>(null);
  const verifiedClosedSessionIdRef = React.useRef<string | null>(null);
  const handledExpirySessionIdRef = React.useRef<string | null>(null);
  const earlyExpiryRetryTimerRef = React.useRef<number | null>(null);
  const scheduledAlarmRef = React.useRef<{ sessionId: string; expiresAtMs: number } | null>(null);
  const alarmControllerRef = React.useRef<GameSessionAlarmController | null>(null);
  if (!alarmControllerRef.current) {
    alarmControllerRef.current = new GameSessionAlarmController();
  }

  const tz = normalizeTimezone(state.profile.timezone);
  const windowInfo = React.useMemo(() => computeDailyWindowStatus(nowMs, tz, 10), [nowMs, tz]);
  const prevWindowOpenRef = React.useRef<boolean>(initialState.games.window_open);

  const openSession = state.games.open_session;
  const activeSession = openSession?.status === "active" ? openSession : null;
  const latestSession = state.games.latest_session;
  const alarmEnabled = state.profile.alarm_enabled ?? true;
  const alarmVolume = state.profile.alarm_volume ?? 80;

  const activeSessionRef = React.useRef(activeSession);
  activeSessionRef.current = activeSession;
  const latestSessionRef = React.useRef(latestSession);
  latestSessionRef.current = latestSession;
  const selectionsRef = React.useRef(state.games.selections);
  selectionsRef.current = state.games.selections;
  const alarmEnabledRef = React.useRef(alarmEnabled);
  alarmEnabledRef.current = alarmEnabled;
  const alarmVolumeRef = React.useRef(alarmVolume);
  alarmVolumeRef.current = alarmVolume;
  const launchedSessionIdInThisTabRef = React.useRef(launchedSessionIdInThisTab);
  launchedSessionIdInThisTabRef.current = launchedSessionIdInThisTab;

  const activeSessionMsRemaining = activeSession?.expires_at
    ? Math.max(0, Date.parse(activeSession.expires_at) - nowMs)
    : 0;

  // Hydrate dismissed expired IDs and prior launch tab sessionStorage marker on mount
  React.useEffect(() => {
    try {
      const stored = window.sessionStorage.getItem("intent-dismissed-expired-sessions");
      if (stored) {
        const parsed = JSON.parse(stored) as unknown;
        if (Array.isArray(parsed)) {
          setDismissedExpiredIds(parsed.filter((v): v is string => typeof v === "string"));
        }
      }
      const launchedHere = window.sessionStorage.getItem(EXTERNAL_LAUNCH_STORAGE_KEY);
      if (launchedHere) {
        setLaunchedSessionIdInThisTab(launchedHere);
        launchedSessionIdInThisTabRef.current = launchedHere;
      }
    } catch {
      // Ignore sessionStorage errors.
    }
    return () => {
      if (earlyExpiryRetryTimerRef.current !== null) {
        window.clearTimeout(earlyExpiryRetryTimerRef.current);
        earlyExpiryRetryTimerRef.current = null;
      }
      alarmControllerRef.current?.stop();
    };
  }, []);

  const attemptCloseExternalWindow = React.useCallback(
    (
      sessionId: string,
      selectionUrl?: string | null
    ): Exclude<ExternalTabCloseStatus, "idle"> => {
      if (selectionUrl && !isCuratedGameHost(selectionUrl)) {
        externalWindowRef.current = null;
        return "manual_custom_url";
      }

      // Preserve verified close across clock-jitter retries so a second pass never flips
      // closed_verified to manual_close_blocked because win.closed was already true.
      if (verifiedClosedSessionIdRef.current === sessionId) {
        return "closed_verified";
      }

      const win = externalWindowRef.current;
      if (!win) {
        return launchedSessionIdInThisTabRef.current === sessionId
          ? "manual_handle_lost_refresh"
          : "manual_handle_lost_other_tab";
      }

      let wasClosedBefore = false;
      try {
        wasClosedBefore = win.closed === true;
      } catch {
        return "manual_close_blocked";
      }

      if (!wasClosedBefore) {
        try {
          win.close();
        } catch {
          return "manual_close_blocked";
        }
      }

      try {
        // Never show "closed" unless opened.closed === true after calling close on an open handle.
        if (!wasClosedBefore && win.closed === true) {
          verifiedClosedSessionIdRef.current = sessionId;
          return "closed_verified";
        }
        return "manual_close_blocked";
      } catch {
        return "manual_close_blocked";
      }
    },
    []
  );

  // Single authoritative expiry check invoked by shared ticker, visibilitychange, focus, and Web Audio callback
  const checkSessionExpiryNow = React.useCallback(
    (sourceNowMs?: number): boolean => {
      const currentActive = activeSessionRef.current;
      if (!currentActive || !currentActive.expires_at) return false;
      const currentNow = sourceNowMs ?? clock.nowMs();
      const expiryMs = Date.parse(currentActive.expires_at);
      const remainingMs = expiryMs - currentNow;

      if (remainingMs > 0) {
        // If woken slightly early (e.g. ConstantSourceNode.onended drifted a few ms early),
        // schedule a short retry right after expires_at so background tabs don't drop the trigger.
        if (remainingMs <= 5000 && earlyExpiryRetryTimerRef.current === null) {
          earlyExpiryRetryTimerRef.current = window.setTimeout(() => {
            earlyExpiryRetryTimerRef.current = null;
            checkSessionExpiryNow();
          }, Math.min(remainingMs + 40, 1000));
        }
        return false;
      }

      if (earlyExpiryRetryTimerRef.current !== null) {
        window.clearTimeout(earlyExpiryRetryTimerRef.current);
        earlyExpiryRetryTimerRef.current = null;
      }

      if (handledExpirySessionIdRef.current === currentActive.id) return true;

      handledExpirySessionIdRef.current = currentActive.id;
      const expiredSelection = selectionsRef.current.find(
        (s) => s.id === currentActive.selection_id
      );
      const expiredTitle = expiredSelection?.title ?? null;

      if (currentActive.launch_mode === "external_tab") {
        setExternalTabCloseStatus(
          attemptCloseExternalWindow(currentActive.id, expiredSelection?.url)
        );
      }

      void (async () => {
        const refreshed = await refreshWithResult();
        if (refreshed?.games.open_session?.status === "active") {
          // Server still considers the session active (client clock slightly fast); permit retry.
          handledExpirySessionIdRef.current = null;
          return;
        }
        setLocalSessionId(null);
        if (alarmEnabledRef.current) {
          setIsAlarmRinging(true);
          const nowStatus = alarmControllerRef.current?.playAlarmNow({
            enabled: alarmEnabledRef.current,
            volumePercent: alarmVolumeRef.current,
          });
          if (nowStatus) setAlarmAudioStatus(nowStatus);
          triggerExpiryConvenienceFeedback(expiredTitle);
        }
      })();
      return true;
    },
    [attemptCloseExternalWindow, clock, refreshWithResult]
  );

  // Shared ticker (1s interval + visibilitychange + focus + pageshow + online)
  React.useEffect(() => {
    const syncTick = (current: number) => {
      setNowMs(current);

      const nextWindow = computeDailyWindowStatus(current, tz, 10);
      if (prevWindowOpenRef.current !== nextWindow.isOpen) {
        prevWindowOpenRef.current = nextWindow.isOpen;
        void refresh();
      }

      checkSessionExpiryNow(current);
    };

    syncTick(clock.nowMs());
    return subscribeSharedClock(clock, syncTick);
  }, [checkSessionExpiryNow, clock, refresh, tz]);

  // Schedule Web Audio alarm (plus onTrigger expiry callback) on audioCtx clock when an active session runs
  React.useEffect(() => {
    if (!activeSession || !activeSession.expires_at) {
      return;
    }
    const serverExpiresAtMs = Date.parse(activeSession.expires_at);
    const prev = scheduledAlarmRef.current;
    // Keep the gesture-unlocked schedule from handleLaunchGame intact unless the session
    // changed or expires_at shifted materially (> 5s, e.g. clock correction / test override).
    if (
      prev &&
      prev.sessionId === activeSession.id &&
      Math.abs(prev.expiresAtMs - serverExpiresAtMs) <= 5000
    ) {
      return;
    }
    const delayMs = serverExpiresAtMs - clock.nowMs();
    if (delayMs > 0) {
      scheduledAlarmRef.current = {
        sessionId: activeSession.id,
        expiresAtMs: serverExpiresAtMs,
      };
      const status = alarmControllerRef.current?.scheduleAtDelay(delayMs, {
        enabled: alarmEnabled,
        volumePercent: alarmVolume,
        onTrigger: () => checkSessionExpiryNow(),
      });
      if (status) setAlarmAudioStatus(status);
    }
  }, [activeSession, alarmEnabled, alarmVolume, checkSessionExpiryNow, clock]);

  // React to server state updates / nowMs crossing expires_at
  React.useEffect(() => {
    checkSessionExpiryNow(nowMs);
  }, [activeSession, checkSessionExpiryNow, nowMs]);

  const slot1 = state.games.selections.find((s) => s.slot_index === 1) ?? null;
  const slot2 = state.games.selections.find((s) => s.slot_index === 2) ?? null;

  const handleSaveGame = async (
    slotIndex: 1 | 2,
    url: string,
    title?: string
  ) => {
    setBusyAction(`save-${slotIndex}`);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/games/validate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slotIndex, url, title }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setErrorMsg(data.error ?? "Could not save game selection.");
        return;
      }
      setCustomUrl("");
      setCustomTitle("");
      setPickerSlot(null);
      await refresh();
    } catch {
      setErrorMsg("Network error while validating game URL.");
    } finally {
      setBusyAction(null);
    }
  };

  const handleRemoveGame = async (slotIndex: 1 | 2) => {
    if (!supabaseRef.current) return;
    setBusyAction(`remove-${slotIndex}`);
    setErrorMsg(null);
    try {
      const { error } = await supabaseRef.current.rpc("delete_daily_game", {
        p_slot_index: slotIndex,
      });
      if (error) {
        setErrorMsg(error.message);
        return;
      }
      await refresh();
    } finally {
      setBusyAction(null);
    }
  };

  const handleLaunchGame = async (selection: DailyGameSelection) => {
    if (!supabaseRef.current) return;
    // Unlock Web Audio + ask Notification permission inside user gesture (never on page load)
    alarmControllerRef.current?.unlockFromGesture();
    requestNotificationPermissionOnLaunch();

    setBusyAction(`launch-${selection.id}`);
    setErrorMsg(null);
    setExternalTabCloseStatus("idle");
    setIsAlarmRinging(false);

    const deviceLabel =
      typeof window !== "undefined"
        ? window.innerWidth < 768
          ? "Mobile · Web"
          : "Desktop · Web"
        : "Browser";

    try {
      // Phase 1: create pending session (locks user row, rejects if session already active or 4 attempts used)
      const { data: pendingSession, error: beginError } = await supabaseRef.current.rpc(
        "begin_game_launch",
        {
          p_selection_id: selection.id,
          p_device_label: deviceLabel,
        }
      );

      if (beginError || !pendingSession) {
        setErrorMsg(beginError?.message ?? "Could not begin game session.");
        return;
      }

      const sessionId = (pendingSession as { id: string }).id;

      // Attempt launch BEFORE consuming attempt
      if (selection.launch_mode === "external_tab") {
        const safeUrl = toSafeHttpUrl(selection.url);
        if (!safeUrl) {
          await supabaseRef.current.rpc("cancel_pending_game_launch", {
            p_session_id: sessionId,
            p_reason: "unsafe_url",
          });
          setErrorMsg("Only http:// and https:// game links can be opened. No attempt was consumed.");
          await refresh();
          return;
        }
        const isCuratedPreset = isCuratedGameHost(safeUrl);
        if (isCuratedPreset) {
          const opened = window.open(safeUrl, "_blank");
          if (!opened || opened.closed) {
            await supabaseRef.current.rpc("cancel_pending_game_launch", {
              p_session_id: sessionId,
              p_reason: "popup_blocked",
            });
            setErrorMsg(
              "Popup blocked by your browser — allow popups for Intent and try again. No attempt was consumed."
            );
            await refresh();
            return;
          }
          // Note: Do NOT set opened.opener = null or pass "noopener" for curated preset hosts;
          // preserving the opener handle allows opened.close() when the 10-minute timer ends.
          externalWindowRef.current = opened;
          launchedSessionIdInThisTabRef.current = sessionId;
          setLaunchedSessionIdInThisTab(sessionId);
          try {
            window.sessionStorage.setItem(EXTERNAL_LAUNCH_STORAGE_KEY, sessionId);
          } catch {
            // Ignore sessionStorage failures.
          }
        } else {
          // Non-curated custom URLs: open isolated with noopener,noreferrer and never retain a handle.
          externalWindowRef.current = null;
          launchedSessionIdInThisTabRef.current = null;
          setLaunchedSessionIdInThisTab(null);
          try {
            window.sessionStorage.removeItem(EXTERNAL_LAUNCH_STORAGE_KEY);
          } catch {
            // Ignore sessionStorage failures.
          }
          window.open(safeUrl, "_blank", "noopener,noreferrer");
        }
      }

      // Phase 2: launch succeeded -> consume attempt & start fixed 10:00 server timer
      const { data: confirmedSession, error: confirmError } = await supabaseRef.current.rpc(
        "confirm_game_launch",
        {
          p_session_id: sessionId,
        }
      );

      if (confirmError) {
        setErrorMsg(confirmError.message);
        await refresh();
        return;
      }

      const confirmedExpiresAt = (confirmedSession as { expires_at?: string | null } | null)
        ?.expires_at;
      const targetExpiresAtMs = confirmedExpiresAt
        ? Date.parse(confirmedExpiresAt)
        : clock.nowMs() + 10 * 60 * 1000;
      const launchDelayMs = Math.max(50, targetExpiresAtMs - clock.nowMs());

      verifiedClosedSessionIdRef.current = null;
      scheduledAlarmRef.current = { sessionId, expiresAtMs: targetExpiresAtMs };
      const schedStatus = alarmControllerRef.current?.scheduleAtDelay(launchDelayMs, {
        enabled: alarmEnabled,
        volumePercent: alarmVolume,
        onTrigger: () => checkSessionExpiryNow(),
      });
      if (schedStatus) setAlarmAudioStatus(schedStatus);

      setLocalSessionId(sessionId);
      await refresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to start game session.");
    } finally {
      setBusyAction(null);
    }
  };

  const handleStopAlarm = () => {
    alarmControllerRef.current?.stop();
    setIsAlarmRinging(false);
  };

  const handleDismissExpired = (navigateToGames: boolean) => {
    alarmControllerRef.current?.stop();
    setIsAlarmRinging(false);
    setExternalTabCloseStatus("idle");
    launchedSessionIdInThisTabRef.current = null;
    setLaunchedSessionIdInThisTab(null);
    try {
      window.sessionStorage.removeItem(EXTERNAL_LAUNCH_STORAGE_KEY);
    } catch {
      // Ignore sessionStorage failures.
    }

    if (latestSession?.id) {
      setDismissedExpiredIds((prev) => {
        if (prev.includes(latestSession.id)) return prev;
        const next = [...prev, latestSession.id];
        try {
          window.sessionStorage.setItem(
            "intent-dismissed-expired-sessions",
            JSON.stringify(next)
          );
        } catch {
          // Ignore sessionStorage failures.
        }
        return next;
      });
    }

    if (navigateToGames) {
      router.push("/games");
    }
    void refresh();
  };

  const handleEndEarly = async () => {
    if (!supabaseRef.current || !activeSession) return;
    setBusyAction("end-early");
    setErrorMsg(null);
    alarmControllerRef.current?.stop();
    setIsAlarmRinging(false);

    try {
      if (activeSession.launch_mode === "external_tab") {
        setExternalTabCloseStatus(
          attemptCloseExternalWindow(activeSession.id, activeGameSelection?.url)
        );
      }

      const { error } = await supabaseRef.current.rpc("end_game_session", {
        p_session_id: activeSession.id,
      });
      if (error) {
        setErrorMsg(error.message);
        return;
      }
      setLocalSessionId(null);
      await refresh();
    } finally {
      setBusyAction(null);
    }
  };

  const activeGameSelection = activeSession
    ? state.games.selections.find((s) => s.id === activeSession.selection_id) ?? null
    : null;
  const latestGameSelection = latestSession
    ? state.games.selections.find((s) => s.id === latestSession.selection_id) ?? null
    : null;
  const isActiveOnAnotherDevice =
    activeSession !== null && localSessionId !== activeSession.id;
  const activeIsCustomExternalUrl =
    activeSession !== null &&
    activeSession.launch_mode === "external_tab" &&
    activeGameSelection !== null &&
    !isCuratedGameHost(activeGameSelection.url);
  const activeExternalHandleLost =
    activeSession !== null &&
    activeSession.launch_mode === "external_tab" &&
    !activeIsCustomExternalUrl &&
    externalWindowRef.current === null;
  const activeExternalLostReason = activeIsCustomExternalUrl
    ? "Close the external tab manually when time expires — custom game URLs open with noopener and noreferrer without keeping a window handle, so Intent cannot close this tab automatically."
    : activeExternalHandleLost && launchedSessionIdInThisTab === activeSession?.id
      ? "Close the external tab manually when time expires — this Intent tab was refreshed, so the browser lost the tab handle and cannot close it automatically."
      : activeExternalHandleLost
        ? "Close the external tab manually when time expires — this session was started in another tab or device, so this tab has no handle to close it automatically."
        : null;

  const isLatestExpiredUnacknowledged =
    latestSession?.status === "expired" &&
    !dismissedExpiredIds.includes(latestSession.id);
  const isManualCloseRequiredStatus =
    externalTabCloseStatus === "manual_close_required" ||
    externalTabCloseStatus === "manual_custom_url" ||
    externalTabCloseStatus === "manual_handle_lost_refresh" ||
    externalTabCloseStatus === "manual_handle_lost_other_tab" ||
    externalTabCloseStatus === "manual_close_blocked";
  const effectiveExpiredCloseStatus: ExternalTabCloseStatus =
    externalTabCloseStatus !== "idle"
      ? externalTabCloseStatus
      : latestSession?.status === "expired" && latestSession.launch_mode === "external_tab"
        ? latestGameSelection && !isCuratedGameHost(latestGameSelection.url)
          ? "manual_custom_url"
          : launchedSessionIdInThisTab === latestSession.id
            ? "manual_handle_lost_refresh"
            : "manual_close_required"
        : "idle";
  const expiredCloseCopy = describeExternalTabCloseStatus(effectiveExpiredCloseStatus);
  const isExpiredState =
    !activeSession &&
    (isLatestExpiredUnacknowledged || isManualCloseRequiredStatus);

  const attemptsRemaining = state.games.attempts_remaining;
  const attemptsUsed = state.games.attempts_used;
  const activeRatio = activeSessionMsRemaining / (10 * 60 * 1000);
  const C_SESSION = 2 * Math.PI * 60; // 376.99
  const C_MOBILE_SESSION = 2 * Math.PI * 108; // 678.58
  const sessionOffset = C_SESSION * (1 - Math.max(0, Math.min(1, activeRatio)));
  const mobileSessionOffset = C_MOBILE_SESSION * (1 - Math.max(0, Math.min(1, activeRatio)));

  const currentMobileSelection = selectedMobileSlot === 1 ? slot1 : slot2;

  return (
    <AppShell section="games" userName={userName} userEmail={userEmail}>
      {/* DESKTOP LAYOUT (>= 768px) */}
      <div className="hidden md:block">
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg mb-gutter-xl items-end">
          <div className="lg:col-span-8 flex flex-col gap-gutter-sm">
            <h1 className="font-display text-display-lg-mobile lg:text-display-lg text-light-on-surface dark:text-dark-on-surface text-balance">
              Daily games
            </h1>
            <p className="font-body text-body-lg text-light-on-surface-variant dark:text-dark-on-surface-variant text-pretty max-w-prose">
              Four bounded ten-minute attempts shared across up to two daily games. Choose your
              two games before 10:00 AM, one active session at a time.
            </p>
          </div>

          <div className="lg:col-span-4 flex lg:justify-end min-w-0">
            <div className="inline-flex max-w-full items-center gap-gutter-sm rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-low px-gutter-md py-gutter-xs font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              <span className="w-2 h-2 rounded-full bg-light-games-violet dark:bg-dark-games-violet shrink-0" aria-hidden="true" />
              <span className="truncate">{tz} · One session only</span>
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

        {/* Window Countdown + 4 Shared Attempt Token Strip */}
        <m.section
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={surfaceEnterTransition}
          className="rounded-card border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-low p-gutter-xl shadow-[0_2px_12px_rgba(0,0,0,0.04)] dark:shadow-[0_4px_20px_rgba(0,0,0,0.28)] mb-gutter-xl flex flex-col gap-gutter-lg"
        >
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-gutter-md pb-gutter-lg border-b border-light-outline-variant dark:border-dark-outline-variant">
            <div className="flex items-center gap-gutter-md">
              <span
                role="status"
                className="inline-flex items-center gap-gutter-xs rounded-full bg-light-games-violet-container text-light-on-games-violet-container dark:bg-dark-games-violet-container dark:text-dark-on-games-violet-container px-gutter-sm py-gutter-xs font-label text-label-md"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-light-games-violet dark:bg-dark-games-violet" aria-hidden="true" />
                <span>{windowInfo.isOpen ? "Selection window open" : "Selection locked"}</span>
              </span>
              <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                {windowInfo.isOpen
                  ? "Pick up to 2 games before 10:00 AM"
                  : "Game selections sealed at 10:00 AM until midnight"}
              </span>
            </div>

            <div className="flex items-center gap-gutter-sm">
              <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {windowInfo.isOpen ? "Closes in" : "Resets in"}
              </span>
              <span className="font-mono text-mono-lg tabular-nums text-light-games-violet dark:text-dark-games-violet">
                {formatCountdownHms(
                  windowInfo.isOpen ? windowInfo.msUntilClose : windowInfo.msUntilNextOpen
                )}
              </span>
            </div>
          </div>

          <div className="flex flex-col gap-gutter-sm">
            <div className="flex items-center justify-between gap-gutter-md">
              <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Shared daily attempt tokens
              </span>
              <span className="font-mono text-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface">
                {attemptsRemaining} of 4 available
              </span>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-gutter-md items-stretch">
              {[1, 2, 3, 4].map((num) => {
                const attemptRecord = state.games.attempts.find((a) => a.attempt_number === num);
                const isUsed = Boolean(attemptRecord);
                const isTeal = num % 2 === 0;
                return (
                  <div
                    key={num}
                    className={`rounded-lg border px-gutter-md py-gutter-sm flex items-center justify-between gap-gutter-sm ${
                      isUsed
                        ? "border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container"
                        : isTeal
                          ? "border-light-games-teal/40 dark:border-dark-games-teal/40 bg-light-games-teal-container dark:bg-dark-games-teal-container"
                          : "border-light-games-violet/40 dark:border-dark-games-violet/40 bg-light-games-violet-container dark:bg-dark-games-violet-container"
                    }`}
                  >
                    <div className="flex flex-col">
                      <span
                        className={`font-label text-label-lg ${
                          isUsed
                            ? "text-light-on-surface-variant dark:text-dark-on-surface-variant line-through"
                            : isTeal
                              ? "text-light-on-games-teal-container dark:text-dark-on-games-teal-container"
                              : "text-light-on-games-violet-container dark:text-dark-on-games-violet-container"
                        }`}
                      >
                        Attempt {num}
                      </span>
                      <span
                        className={`font-mono text-mono-sm tabular-nums ${
                          isUsed
                            ? "text-light-on-surface-variant dark:text-dark-on-surface-variant"
                            : isTeal
                              ? "text-light-on-games-teal-container dark:text-dark-on-games-teal-container"
                              : "text-light-on-games-violet-container dark:text-dark-on-games-violet-container"
                        }`}
                      >
                        {attemptRecord ? formatAttemptTime(attemptRecord.started_at, tz) : "10:00 cap"}
                      </span>
                    </div>
                    <span
                      className={`font-label text-label-md ${
                        isUsed
                          ? "text-light-on-surface-variant dark:text-dark-on-surface-variant"
                          : isTeal
                            ? "text-light-on-games-teal-container dark:text-dark-on-games-teal-container"
                            : "text-light-on-games-violet-container dark:text-dark-on-games-violet-container"
                      }`}
                    >
                      {isUsed ? "Used" : "Available"}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </m.section>

        {/* Active / Expired Session Banner & Iframe Stage */}
        {activeSession ? (
          <section className="mb-gutter-xl rounded-card border border-light-games-teal/40 dark:border-dark-games-teal/40 bg-light-surface-container-lowest dark:bg-dark-surface-container-low p-gutter-xl shadow-[0_2px_12px_rgba(0,0,0,0.04)] flex flex-col gap-gutter-lg">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-gutter-lg">
              <div className="flex items-center gap-gutter-lg">
                <div className="relative w-32 h-32 flex items-center justify-center shrink-0">
                  <svg className="w-32 h-32 -rotate-90" viewBox="0 0 144 144" aria-hidden="true">
                    <circle
                      cx="72"
                      cy="72"
                      r="60"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="8"
                      className="text-light-surface-container dark:text-dark-surface-container-high"
                    />
                    <circle
                      cx="72"
                      cy="72"
                      r="60"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="8"
                      strokeLinecap="round"
                      strokeDasharray={C_SESSION}
                      strokeDashoffset={sessionOffset}
                      className="text-light-games-teal dark:text-dark-games-teal"
                    />
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center">
                    <span className="font-mono text-mono-lg tabular-nums text-light-on-surface dark:text-dark-on-surface">
                      {formatMmSs(activeSessionMsRemaining)}
                    </span>
                    <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      left
                    </span>
                  </div>
                </div>

                <div className="flex flex-col gap-gutter-xs">
                  <span className="self-start inline-flex items-center gap-1.5 rounded-full bg-light-games-teal-container text-light-on-games-teal-container dark:bg-dark-games-teal-container dark:text-dark-on-games-teal-container px-gutter-sm py-1 font-label text-label-md">
                    {isActiveOnAnotherDevice ? "Active on another device" : "Active game session"}
                  </span>
                  <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                    {activeGameSelection?.title ?? "Daily Game Session"} · One session only
                  </h2>
                  <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {isActiveOnAnotherDevice
                      ? `Running on ${activeSession.device_label ?? "another device"}. New launches are paused until this 10-minute timer ends.`
                      : "Timer runs continuously on server time across reloads and tabs. Ending early does not restore your consumed attempt."}
                  </p>
                  {activeExternalLostReason ? (
                    <p
                      role="status"
                      data-testid="active-manual-close-warning"
                      className="mt-1 rounded-md border border-light-games-violet/35 dark:border-dark-games-violet/35 bg-light-games-violet-container/45 dark:bg-dark-games-violet-container/45 px-gutter-sm py-gutter-xs font-body text-body-sm text-light-on-games-violet-container dark:text-dark-on-games-violet-container"
                    >
                      {activeExternalLostReason}
                    </p>
                  ) : null}
                </div>
              </div>

              <div className="flex items-center gap-gutter-sm shrink-0">
                <button
                  type="button"
                  disabled={busyAction === "end-early"}
                  onClick={handleEndEarly}
                  className="min-h-[44px] px-gutter-lg rounded-md border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-lg text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container"
                >
                  {busyAction === "end-early" ? "Ending..." : "End session early"}
                </button>
              </div>
            </div>

            {(() => {
              const safeEmbedUrl = toSafeHttpUrl(activeGameSelection?.embed_url);
              if (
                activeSession.launch_mode === "iframe" &&
                safeEmbedUrl &&
                activeSessionMsRemaining > 0
              ) {
                return (
                  <div className="aspect-video w-full rounded-lg overflow-hidden border border-light-outline-variant dark:border-dark-outline-variant bg-dark-surface">
                    <iframe
                      src={safeEmbedUrl}
                      title={activeGameSelection?.title ?? "Daily game"}
                      sandbox="allow-scripts allow-same-origin"
                      referrerPolicy="strict-origin-when-cross-origin"
                      className="w-full h-full border-0"
                    />
                  </div>
                );
              }
              return null;
            })()}
          </section>
        ) : isExpiredState ? (
          <section
            role="note"
            className="mb-gutter-xl rounded-card border border-light-games-violet/35 dark:border-dark-games-violet/35 bg-light-games-violet-container/45 dark:bg-dark-games-violet-container/45 p-gutter-xl flex flex-col gap-gutter-md"
          >
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-gutter-md">
              <div className="flex flex-col gap-gutter-xs">
                <h2 className="font-headline text-headline-md text-light-on-games-violet-container dark:text-dark-on-games-violet-container">
                  Time is up for this attempt
                </h2>
                <p className="font-body text-body-md text-light-on-games-violet-container dark:text-dark-on-games-violet-container">
                  {expiredCloseCopy.body}
                </p>
                {alarmAudioStatus === "blocked" ? (
                  <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Browser audio playback was restricted; check Settings if you want sound alerts.
                  </p>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-gutter-sm shrink-0">
                {isAlarmRinging ? (
                  <button
                    type="button"
                    onClick={handleStopAlarm}
                    className="min-h-[44px] px-gutter-lg rounded-full bg-light-error text-light-on-error dark:bg-dark-error dark:text-dark-on-error font-label text-label-lg"
                  >
                    Stop alarm
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => handleDismissExpired(true)}
                  className="min-h-[44px] px-gutter-lg rounded-full bg-light-games-violet text-light-on-games-violet dark:bg-dark-games-violet dark:text-dark-on-games-violet font-label text-label-lg"
                >
                  Back to Daily games
                </button>
                <button
                  type="button"
                  onClick={() => handleDismissExpired(false)}
                  className="min-h-[44px] px-gutter-md rounded-full font-label text-label-md text-light-on-games-violet-container dark:text-dark-on-games-violet-container underline underline-offset-4"
                >
                  I&apos;ve closed the tab
                </button>
              </div>
            </div>
          </section>
        ) : null}

        {/* Main Workspace: 2 Selected Game Cards + Picker */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-stretch">
          <div className="lg:col-span-8 grid grid-cols-1 md:grid-cols-2 gap-gutter-lg items-stretch">
            {([1, 2] as const).map((slotNum) => {
              const selection = slotNum === 1 ? slot1 : slot2;
              const isTeal = slotNum === 2;
              const launchDisabled =
                !selection ||
                activeSession !== null ||
                attemptsRemaining <= 0 ||
                busyAction === `launch-${selection?.id}`;

              return (
                <article
                  key={slotNum}
                  className="h-full rounded-card border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-low p-gutter-xl shadow-[0_2px_12px_rgba(0,0,0,0.04)] dark:shadow-[0_4px_20px_rgba(0,0,0,0.28)] flex flex-col justify-between gap-gutter-lg"
                >
                  <div className="flex flex-col gap-gutter-md">
                    <header className="flex items-start justify-between gap-gutter-md">
                      <div className="flex flex-col gap-gutter-xs">
                        <span
                          className={`font-label text-label-md ${
                            isTeal
                              ? "text-light-games-teal dark:text-dark-games-teal"
                              : "text-light-games-violet dark:text-dark-games-violet"
                          }`}
                        >
                          Selected game {slotNum}
                        </span>
                        <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                          {selection ? selection.title : windowInfo.isOpen ? "Empty slot" : "Locked for today"}
                        </h2>
                        <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          {selection
                            ? `${selection.provider} · ${
                                selection.launch_mode === "iframe"
                                  ? "Embedded play"
                                  : isCuratedGameHost(selection.url)
                                    ? "External browser tab"
                                    : "External tab · Close manually"
                              }`
                            : windowInfo.isOpen
                              ? "Pick a curated game or paste a game URL before 10:00 AM"
                              : "Selection closed at 10:00 AM"}
                        </p>
                        {selection &&
                        selection.launch_mode === "external_tab" &&
                        !isCuratedGameHost(selection.url) ? (
                          <p
                            data-testid={`custom-manual-close-hint-${slotNum}`}
                            className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
                          >
                            Close the tab manually after 10 minutes — custom links open isolated without a window handle.
                          </p>
                        ) : null}
                      </div>
                      <span
                        className={`inline-flex items-center justify-center w-10 h-10 rounded-lg shrink-0 ${
                          isTeal
                            ? "bg-light-games-teal-container text-light-on-games-teal-container dark:bg-dark-games-teal-container dark:text-dark-on-games-teal-container"
                            : "bg-light-games-violet-container text-light-on-games-violet-container dark:bg-dark-games-violet-container dark:text-dark-on-games-violet-container"
                        }`}
                      >
                        <GamesIcon size={20} />
                      </span>
                    </header>

                    {selection && !windowInfo.isOpen ? (
                      <span className="self-start rounded-sm border border-light-outline-variant dark:border-dark-outline-variant px-2 py-0.5 font-mono text-mono-sm uppercase">
                        SEALED
                      </span>
                    ) : null}
                  </div>

                  <footer className="pt-gutter-lg border-t border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-gutter-sm">
                    {selection ? (
                      <div className="flex flex-col gap-gutter-xs">
                        <button
                          type="button"
                          disabled={launchDisabled || selection.launch_mode === "unsupported"}
                          onClick={() => handleLaunchGame(selection)}
                          className={`w-full min-h-[44px] inline-flex items-center justify-center gap-gutter-sm rounded-md px-gutter-lg py-gutter-sm font-label text-label-lg transition-opacity ${
                            isTeal
                              ? "bg-light-games-teal text-light-on-games-teal dark:bg-dark-games-teal dark:text-dark-on-games-teal"
                              : "bg-light-games-violet text-light-on-games-violet dark:bg-dark-games-violet dark:text-dark-on-games-violet"
                          } disabled:opacity-45 disabled:cursor-not-allowed`}
                        >
                          <span>
                            {busyAction === `launch-${selection.id}` ? "Launching..." : "Play"}
                          </span>
                          <span className="font-mono text-mono-sm opacity-90">
                            · {attemptsRemaining} of 4 left
                          </span>
                        </button>
                        {selection.launch_mode === "unsupported" ? (
                          <p className="font-body text-body-sm text-light-error dark:text-dark-error">
                            {selection.unsupported_reason ?? "Unsupported embed — cannot launch"}
                          </p>
                        ) : activeSession ? (
                          <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            {isActiveOnAnotherDevice
                              ? "Disabled: session active on another device"
                              : "Disabled while current 10-minute session is active"}
                          </p>
                        ) : attemptsRemaining <= 0 ? (
                          <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            Disabled: 0 of 4 daily attempts remaining
                          </p>
                        ) : null}
                      </div>
                    ) : (
                      <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {windowInfo.isOpen
                          ? "Choose a game above to enable Play."
                          : "Selection window closed at 10:00 AM with no game selected."}
                      </p>
                    )}

                    {windowInfo.isOpen ? (
                      <div className="flex items-center gap-gutter-xs">
                        <button
                          type="button"
                          onClick={() => setPickerSlot(slotNum)}
                          className="flex-1 min-h-[40px] rounded-md border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-md text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container"
                        >
                          {selection ? "Replace game" : "Choose game"}
                        </button>
                        {selection ? (
                          <button
                            type="button"
                            disabled={busyAction === `remove-${slotNum}`}
                            onClick={() => handleRemoveGame(slotNum)}
                            className="min-h-[40px] px-gutter-md rounded-md border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-md text-light-error dark:text-dark-error"
                          >
                            Remove
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </footer>
                </article>
              );
            })}
          </div>

          {/* Right Panel: Picker or Session Rules */}
          <aside className="lg:col-span-4 rounded-card border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-low p-gutter-xl shadow-[0_2px_12px_rgba(0,0,0,0.04)] flex flex-col gap-gutter-lg">
            {pickerSlot && windowInfo.isOpen ? (
              <div className="flex flex-col gap-gutter-md">
                <div className="flex items-center justify-between">
                  <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                    Pick for Slot {pickerSlot}
                  </h2>
                  <button
                    type="button"
                    onClick={() => setPickerSlot(null)}
                    className="font-label text-label-md text-light-on-surface-variant"
                  >
                    Done
                  </button>
                </div>

                <div className="flex flex-col gap-gutter-xs">
                  {CURATED_GAME_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => handleSaveGame(pickerSlot, preset.url, preset.title)}
                      className="text-left rounded-lg border border-light-outline-variant dark:border-dark-outline-variant px-gutter-md py-gutter-sm hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container transition-colors flex items-center justify-between gap-2"
                    >
                      <div>
                        <p className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                          {preset.title}
                        </p>
                        <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          {preset.provider} · {preset.subtitle}
                        </p>
                      </div>
                      <ArrowForwardIcon size={16} />
                    </button>
                  ))}
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (pickerSlot) void handleSaveGame(pickerSlot, customUrl, customTitle);
                  }}
                  className="pt-gutter-md border-t border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-gutter-sm"
                >
                  <label htmlFor="custom-game-url" className="font-label text-label-md">
                    Or paste a Poki / game URL
                  </label>
                  <input
                    id="custom-game-url"
                    type="url"
                    value={customUrl}
                    onChange={(e) => setCustomUrl(e.target.value)}
                    placeholder="https://poki.com/en/g/..."
                    className="min-h-[42px] rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-background dark:bg-dark-background px-gutter-sm py-1.5 font-body text-body-sm"
                  />
                  <input
                    type="text"
                    value={customTitle}
                    onChange={(e) => setCustomTitle(e.target.value)}
                    placeholder="Game title (optional)"
                    className="min-h-[42px] rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-background dark:bg-dark-background px-gutter-sm py-1.5 font-body text-body-sm"
                  />
                  <button
                    type="submit"
                    disabled={busyAction !== null || !customUrl.trim()}
                    className="min-h-[42px] rounded-md bg-light-games-violet text-light-on-games-violet dark:bg-dark-games-violet dark:text-dark-on-games-violet font-label text-label-md disabled:opacity-50"
                  >
                    {busyAction?.startsWith("save-") ? "Validating..." : "Save custom game"}
                  </button>
                </form>
              </div>
            ) : (
              <div className="flex flex-col gap-gutter-md">
                <span className="font-label text-label-md text-light-games-violet dark:text-dark-games-violet">
                  Hard enforcement rules
                </span>
                <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                  One session at a time
                </h2>
                <ul className="flex flex-col gap-gutter-sm font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  <li>• 4 shared 10-minute attempts per local calendar day.</li>
                  <li>• Selection locks permanently at 10:00 AM ({tz}).</li>
                  <li>• Blocked popups never consume an attempt.</li>
                  <li>• Leaving early ends the session without restoring attempts.</li>
                </ul>
              </div>
            )}
          </aside>
        </section>
      </div>

      {/* MOBILE LAYOUT (< 768px): Coin-Token Tray + Poster Carousel / Session Ring */}
      <div className="md:hidden flex-1 flex flex-col">
        {activeSession || isExpiredState ? (
          <div className="flex-1 flex flex-col justify-between px-gutter-lg pt-gutter-lg pb-8 gap-gutter-lg text-center items-center">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-light-games-teal-container text-light-on-games-teal-container dark:bg-dark-games-teal-container dark:text-dark-on-games-teal-container px-gutter-md py-1 font-label text-label-md">
              <span>
                {activeSession
                  ? `${activeGameSelection?.title ?? "Game"} · ${
                      isActiveOnAnotherDevice ? "Active elsewhere" : "Live"
                    }`
                  : "Session expired"}
              </span>
            </span>

            <div className="relative w-[248px] h-[248px] flex items-center justify-center">
              <svg className="w-full h-full -rotate-90" viewBox="0 0 248 248" aria-hidden="true">
                <circle
                  cx="124"
                  cy="124"
                  r="108"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="10"
                  className="text-light-surface-container dark:text-dark-surface-container-high"
                />
                <circle
                  cx="124"
                  cy="124"
                  r="108"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="10"
                  strokeLinecap="round"
                  strokeDasharray={C_MOBILE_SESSION}
                  strokeDashoffset={activeSession ? mobileSessionOffset : C_MOBILE_SESSION}
                  className="text-light-games-teal dark:text-dark-games-teal transition-all duration-state-change"
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-1">
                <span className="font-mono text-display-lg tabular-nums text-light-on-surface dark:text-dark-on-surface">
                  {activeSession ? formatMmSs(activeSessionMsRemaining) : "00:00"}
                </span>
                <span className="font-label text-label-md text-light-games-teal dark:text-dark-games-teal">
                  {activeSession ? "Session timer" : "Time is up"}
                </span>
              </div>
            </div>

            {activeSession ? (
              <div className="w-full flex flex-col gap-gutter-sm">
                <h1 className="font-headline text-headline-lg-mobile text-light-on-surface dark:text-dark-on-surface">
                  Only one session at a time.
                </h1>
                {activeExternalLostReason ? (
                  <p
                    role="status"
                    data-testid="active-manual-close-warning-mobile"
                    className="rounded-md border border-light-games-violet/35 dark:border-dark-games-violet/35 bg-light-games-violet-container/45 dark:bg-dark-games-violet-container/45 px-gutter-sm py-gutter-xs font-body text-body-sm text-light-on-games-violet-container dark:text-dark-on-games-violet-container"
                  >
                    {activeExternalLostReason}
                  </p>
                ) : null}
                <button
                  type="button"
                  onClick={handleEndEarly}
                  className="w-full min-h-[48px] rounded-full bg-light-games-violet text-light-on-games-violet font-label text-label-lg"
                >
                  End session early
                </button>
              </div>
            ) : (
              <div className="w-full flex flex-col gap-gutter-sm pb-6">
                <h1 className="font-headline text-headline-lg-mobile text-light-on-surface dark:text-dark-on-surface">
                  {expiredCloseCopy.mobileHeading}
                </h1>
                <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {expiredCloseCopy.body}
                </p>
                {alarmAudioStatus === "blocked" ? (
                  <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Audio alert blocked by browser policy; visual expiry shown instead.
                  </p>
                ) : null}
                {isAlarmRinging ? (
                  <button
                    type="button"
                    onClick={handleStopAlarm}
                    className="w-full min-h-[48px] rounded-full bg-light-error text-light-on-error dark:bg-dark-error dark:text-dark-on-error font-label text-label-lg"
                  >
                    Stop alarm
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => handleDismissExpired(true)}
                  className="relative z-10 w-full min-h-[48px] rounded-full bg-light-games-violet text-light-on-games-violet dark:bg-dark-games-violet dark:text-dark-on-games-violet font-label text-label-lg"
                >
                  Back to Daily games
                </button>
                <button
                  type="button"
                  onClick={() => handleDismissExpired(false)}
                  className="w-full min-h-[44px] rounded-full font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant underline underline-offset-4"
                >
                  I&apos;ve closed the tab
                </button>
              </div>
            )}
          </div>
        ) : (
          <>
            <section className="px-gutter-lg pt-gutter-lg pb-gutter-md flex flex-col gap-gutter-sm">
              <div className="flex items-center justify-between gap-gutter-sm">
                <span className="inline-flex items-center gap-1.5 font-label text-label-md text-light-games-violet dark:text-dark-games-violet">
                  <span className="w-1.5 h-1.5 rounded-full bg-light-games-violet dark:bg-dark-games-violet" aria-hidden="true" />
                  <span>{windowInfo.isOpen ? "Closes at 10:00 AM" : "Selection locked"}</span>
                </span>
                <span className="font-mono text-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {formatCountdownShort(
                    windowInfo.isOpen ? windowInfo.msUntilClose : windowInfo.msUntilNextOpen
                  )}
                </span>
              </div>
              <h1 className="font-display text-display-lg-mobile text-light-on-surface dark:text-dark-on-surface">
                Daily games.
              </h1>
            </section>

            {/* 4 Coin-Style Attempt Tokens */}
            <section
              aria-label="Daily attempt tokens"
              className="px-gutter-lg py-gutter-md border-t border-b border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-gutter-md"
            >
              <div className="flex items-center justify-between gap-gutter-md">
                <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface tabular-nums">
                  {attemptsRemaining} attempt{attemptsRemaining === 1 ? "" : "s"} left
                </span>
                <span className="font-mono text-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  10:00 each
                </span>
              </div>

              <div className="grid grid-cols-4 gap-gutter-md justify-items-center py-gutter-xs">
                {[1, 2, 3, 4].map((num) => {
                  const used = num <= attemptsUsed;
                  const isTeal = num % 2 === 0;
                  return (
                    <div key={num} className="flex flex-col items-center gap-1.5">
                      <div
                        className={`w-16 h-16 rounded-full flex items-center justify-center ${
                          used
                            ? "border border-dashed border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container opacity-55"
                            : isTeal
                              ? "border-2 border-light-games-teal/60 bg-light-games-teal-container dark:bg-dark-games-teal-container shadow-[0_0_20px_rgba(15,118,110,0.20)]"
                              : "border-2 border-light-games-violet/60 bg-light-games-violet-container dark:bg-dark-games-violet-container shadow-[0_0_20px_rgba(109,40,217,0.22)]"
                        }`}
                      >
                        <GamesIcon size={22} filled={!used} />
                      </div>
                      <span
                        className={`font-label text-label-sm ${
                          used
                            ? "text-light-on-surface-variant line-through"
                            : isTeal
                              ? "text-light-games-teal dark:text-dark-games-teal"
                              : "text-light-games-violet dark:text-dark-games-violet"
                        }`}
                      >
                        {used ? "Used" : "Ready"}
                      </span>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Poster Carousel */}
            <section className="pt-gutter-lg pb-gutter-md flex flex-col gap-gutter-sm">
              <div className="px-gutter-lg flex items-center justify-between gap-gutter-md">
                <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Tap tile to select
                </span>
                <span className="font-mono text-mono-sm tabular-nums text-light-games-violet dark:text-dark-games-violet">
                  {selectedMobileSlot} / 2 · {currentMobileSelection?.title ?? "Empty"}
                </span>
              </div>

              <div className="flex gap-gutter-md overflow-x-auto snap-x snap-mandatory px-gutter-lg py-gutter-xs">
                {([1, 2] as const).map((slotNum) => {
                  const sel = slotNum === 1 ? slot1 : slot2;
                  const isSelected = selectedMobileSlot === slotNum;
                  const isTeal = slotNum === 2;
                  return (
                    <button
                      key={slotNum}
                      type="button"
                      onClick={() => {
                        setSelectedMobileSlot(slotNum);
                        if (!sel && windowInfo.isOpen) setPickerSlot(slotNum);
                      }}
                      aria-pressed={isSelected}
                      className={`w-[272px] min-h-[260px] shrink-0 snap-center rounded-card p-gutter-lg text-left flex flex-col justify-between transition-all ${
                        isTeal
                          ? "bg-light-games-teal-container dark:bg-dark-games-teal-container"
                          : "bg-light-games-violet-container dark:bg-dark-games-violet-container"
                      } ${
                        isSelected
                          ? isTeal
                            ? "border-2 border-light-games-teal dark:border-dark-games-teal"
                            : "border-2 border-light-games-violet dark:border-dark-games-violet"
                          : "border border-light-outline-variant dark:border-dark-outline-variant"
                      }`}
                    >
                      <span className="self-start rounded-full bg-light-surface-container-lowest/90 dark:bg-dark-surface-container-low/90 px-gutter-sm py-1 font-label text-label-sm">
                        {sel ? sel.provider : `Slot ${slotNum}`}
                      </span>
                      <div className="flex flex-col gap-1">
                        <h2 className="font-headline text-headline-lg-mobile text-light-on-surface dark:text-dark-on-surface">
                          {sel ? sel.title : windowInfo.isOpen ? "Tap to add a game" : "Locked"}
                        </h2>
                        <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          {sel
                            ? sel.launch_mode === "iframe"
                              ? "Plays inline · 10m cap"
                              : isCuratedGameHost(sel.url)
                                ? "External tab · 10m cap"
                                : "External tab · Close manually"
                            : "Pick before 10:00 AM"}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {errorMsg ? (
              <div
                role="alert"
                className="mx-gutter-lg mb-gutter-sm rounded-lg border border-light-error/30 bg-light-error-container px-gutter-md py-gutter-sm font-body text-body-sm text-light-on-error-container"
              >
                {errorMsg}
              </div>
            ) : null}

            <section className="px-gutter-lg pt-gutter-sm flex flex-col gap-gutter-sm">
              <button
                type="button"
                disabled={
                  !currentMobileSelection ||
                  attemptsRemaining <= 0 ||
                  busyAction !== null ||
                  currentMobileSelection.launch_mode === "unsupported"
                }
                onClick={() => {
                  if (currentMobileSelection) void handleLaunchGame(currentMobileSelection);
                }}
                className="w-full min-h-[48px] inline-flex items-center justify-center gap-gutter-sm rounded-full bg-light-games-violet text-light-on-games-violet dark:bg-dark-games-violet dark:text-dark-on-games-violet font-label text-label-lg disabled:opacity-45"
              >
                <span>
                  {attemptsRemaining <= 0
                    ? "All 4 attempts used"
                    : currentMobileSelection?.launch_mode === "unsupported"
                      ? currentMobileSelection.unsupported_reason ?? "Unsupported game embed"
                      : currentMobileSelection
                        ? `Play ${currentMobileSelection.title} · ${attemptsRemaining} of 4 left`
                        : "Select a game first"}
                </span>
              </button>

              {currentMobileSelection &&
              currentMobileSelection.launch_mode === "external_tab" &&
              !isCuratedGameHost(currentMobileSelection.url) ? (
                <p
                  data-testid="custom-manual-close-hint-mobile"
                  className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant text-center"
                >
                  Close the tab manually after 10 minutes — custom links open isolated without a window handle.
                </p>
              ) : null}

              {windowInfo.isOpen ? (
                <button
                  type="button"
                  onClick={() => setPickerSlot(selectedMobileSlot)}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-gutter-xs rounded-full border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-md"
                >
                  <TuneIcon size={16} />
                  <span>Edit Slot {selectedMobileSlot}</span>
                </button>
              ) : null}
            </section>
          </>
        )}

        <BottomSheet
          open={pickerSlot !== null}
          onOpenChange={(open) => {
            if (!open) setPickerSlot(null);
          }}
          eyebrow={windowInfo.isOpen ? "Before 10:00 AM" : "Locked"}
          title={pickerSlot ? `Choose Slot ${pickerSlot}` : "Pick game"}
        >
          {pickerSlot ? (
            <div className="flex flex-col gap-gutter-md">
              <div className="flex flex-col gap-gutter-xs">
                {CURATED_GAME_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => handleSaveGame(pickerSlot, preset.url, preset.title)}
                    className="text-left rounded-lg border border-light-outline-variant dark:border-dark-outline-variant px-gutter-md py-gutter-sm flex items-center justify-between"
                  >
                    <div>
                      <p className="font-title text-title-md">{preset.title}</p>
                      <p className="font-body text-body-sm text-light-on-surface-variant">
                        {preset.provider}
                      </p>
                    </div>
                    <ArrowForwardIcon size={16} />
                  </button>
                ))}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (pickerSlot) void handleSaveGame(pickerSlot, customUrl, customTitle);
                }}
                className="flex flex-col gap-gutter-sm pt-gutter-sm border-t border-light-outline-variant dark:border-dark-outline-variant"
              >
                <input
                  type="url"
                  value={customUrl}
                  onChange={(e) => setCustomUrl(e.target.value)}
                  placeholder="https://poki.com/en/g/..."
                  className="min-h-[44px] rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-background dark:bg-dark-background px-gutter-md py-2 font-body text-body-md"
                />
                <button
                  type="submit"
                  disabled={!customUrl.trim() || busyAction !== null}
                  className="min-h-[48px] rounded-full bg-light-games-violet text-light-on-games-violet font-label text-label-lg"
                >
                  Save to Slot {pickerSlot}
                </button>
              </form>
            </div>
          ) : null}
        </BottomSheet>

        <BottomSheet
          open={rulesSheetOpen}
          onOpenChange={setRulesSheetOpen}
          title="Game limits"
        >
          <p className="font-body text-body-md text-light-on-surface-variant">
            4 shared 10-minute attempts per day. One active session per account across all devices.
          </p>
        </BottomSheet>
      </div>
    </AppShell>
  );
}
