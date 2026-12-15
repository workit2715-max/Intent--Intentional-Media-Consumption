"use client";

import * as React from "react";
import Link from "next/link";
import { m, AnimatePresence } from "framer-motion";
import { AppShell } from "@/components/layout/AppShell";
import { BottomSheet } from "@/components/ui/BottomSheet";
import {
  ArrowForwardIcon,
  ChevronRightIcon,
  CloseIcon,
  GamesIcon,
  ShortsIcon,
  TuneIcon,
  VideosIcon,
} from "@/components/ui/Icons";
import {
  stateChangeTransition,
  surfaceEnterTransition,
} from "@/components/providers/MotionProvider";
import { useIntentState } from "@/hooks/useIntentState";
import { buildDashboardViewModel } from "@/lib/intent/viewModels";
import type { IntentState } from "@/types/intent";

type FocusKey = "shorts" | "videos" | "games";

interface DashboardClientProps {
  initialState: IntentState;
  userName: string | null;
  userEmail: string | null;
}

export function DashboardClient({
  initialState,
  userName,
  userEmail,
}: DashboardClientProps) {
  const { state, clock, isRefreshing, refresh } = useIntentState(initialState);
  const [nowMs, setNowMs] = React.useState<number>(() => Date.parse(initialState.server_now));
  const [focusedSystem, setFocusedSystem] = React.useState<FocusKey | null>(null);
  const [sheetSystem, setSheetSystem] = React.useState<FocusKey | null>(null);
  const [desktopModalSystem, setDesktopModalSystem] = React.useState<FocusKey | null>(null);
  const prevStateRef = React.useRef<{
    shortsState: string;
    cooldownIso: string | null;
  }>({
    shortsState: initialState.shorts.state,
    cooldownIso: initialState.shorts.latest_completed_cycle?.cooldown_until ?? null,
  });

  // Calibrated 1-second server-clock tick
  React.useEffect(() => {
    setNowMs(clock.nowMs());
    const id = window.setInterval(() => {
      const current = clock.nowMs();
      setNowMs(current);

      // Refresh authoritative server state right when server cooldown expiry passes
      if (
        prevStateRef.current.shortsState === "COOLDOWN" &&
        prevStateRef.current.cooldownIso &&
        current >= Date.parse(prevStateRef.current.cooldownIso)
      ) {
        prevStateRef.current.shortsState = "READY";
        void refresh();
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [clock, refresh]);

  React.useEffect(() => {
    prevStateRef.current = {
      shortsState: state.shorts.state,
      cooldownIso: state.shorts.latest_completed_cycle?.cooldown_until ?? null,
    };
  }, [state.shorts.state, state.shorts.latest_completed_cycle?.cooldown_until]);

  const vm = React.useMemo(() => buildDashboardViewModel(state, nowMs), [state, nowMs]);

  const activeMobileMeta = React.useMemo(() => {
    const key = focusedSystem ?? "shorts";
    if (key === "videos") return { key, title: "Videos", ...vm.videos };
    if (key === "games") return { key, title: "Games", ...vm.games };
    return { key: "shorts" as const, title: "Shorts", ...vm.shorts };
  }, [focusedSystem, vm]);

  const activeSheetMeta = React.useMemo(() => {
    if (!sheetSystem) return null;
    if (sheetSystem === "videos") {
      return {
        eyebrow: "Daily video window",
        title: "Videos",
        status: vm.videos.sheetStatus,
        limit: vm.videos.sheetLimit,
        cta: "Open Videos",
        href: "/videos" as const,
      };
    }
    if (sheetSystem === "games") {
      return {
        eyebrow: "Daily games budget",
        title: "Games",
        status: vm.games.sheetStatus,
        limit: vm.games.sheetLimit,
        cta: "Open Games",
        href: "/games" as const,
      };
    }
    return {
      eyebrow: "Cycle snapshot",
      title: "Shorts",
      status: vm.shorts.sheetStatus,
      limit: vm.shorts.sheetLimit,
      cta: "Open Shorts",
      href: "/shorts" as const,
    };
  }, [sheetSystem, vm]);

  const activeModalMeta = React.useMemo(() => {
    if (!desktopModalSystem) return null;
    if (desktopModalSystem === "videos") {
      return {
        eyebrow: "Daily videos",
        title: "Daily Videos",
        limit: vm.videos.sheetStatus,
        attempts: vm.videos.sheetLimit,
        cta: vm.videos.ctaLabel,
        href: "/videos" as const,
      };
    }
    if (desktopModalSystem === "games") {
      return {
        eyebrow: "Daily games",
        title: "Daily Games",
        limit: vm.games.sheetStatus,
        attempts: vm.games.sheetLimit,
        cta: vm.games.ctaLabel,
        href: "/games" as const,
      };
    }
    return {
      eyebrow: "Intentional Shorts cycle",
      title: "Shorts",
      limit: vm.shorts.sheetStatus,
      attempts: vm.shorts.sheetLimit,
      cta: vm.shorts.ctaLabel,
      href: "/shorts" as const,
    };
  }, [desktopModalSystem, vm]);

  // Close desktop Limits modal on Escape key press
  React.useEffect(() => {
    if (!desktopModalSystem) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setDesktopModalSystem(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [desktopModalSystem]);

  // SVG Ring circumferences matching Stitch mobile-dashboard
  const C_SHORTS = 2 * Math.PI * 102; // 640.88
  const C_VIDEOS = 2 * Math.PI * 82; // 515.22
  const C_GAMES = 2 * Math.PI * 62; // 389.56

  const shortsOffset = C_SHORTS * (1 - Math.max(0.06, Math.min(1, vm.shorts.progressRatio)));
  const videosOffset = C_VIDEOS * (1 - Math.max(0.06, Math.min(1, vm.videos.progressRatio)));
  const gamesOffset = C_GAMES * (1 - Math.max(0.06, Math.min(1, vm.games.progressRatio)));

  const toggleRing = (key: FocusKey) => {
    setFocusedSystem((prev) => (prev === key ? null : key));
  };

  return (
    <AppShell section="dashboard" userName={userName} userEmail={userEmail}>
      {/* DESKTOP LAYOUT (>= 768px): Editorial 12-col Grid + 3 Bounded Cards */}
      <div className="hidden md:block">
        <m.section
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={surfaceEnterTransition}
          className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg mb-section items-end"
        >
          <div className="lg:col-span-8 flex flex-col gap-gutter-sm">
            <h1 className="font-display text-display-lg-mobile lg:text-display-lg text-light-on-surface dark:text-dark-on-surface text-balance">
              Today’s media budget
            </h1>
            <p className="font-body text-body-lg text-light-on-surface-variant dark:text-dark-on-surface-variant text-pretty max-w-prose">
              Three bounded systems keep daily consumption deliberate. Once a window closes or
              attempts run out, access locks until the next cycle.
            </p>
          </div>

          <div className="lg:col-span-4 flex lg:justify-end min-w-0">
            <div className="inline-flex max-w-full items-center gap-gutter-sm rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-low px-gutter-md py-gutter-xs">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  isRefreshing ? "bg-light-videos dark:bg-dark-videos" : "bg-light-games dark:bg-dark-games"
                }`}
                aria-hidden="true"
              />
              <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums truncate">
                {vm.dateBadge} · {vm.timezone}
              </span>
            </div>
          </div>
        </m.section>

        <section
          aria-label="Media systems"
          className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-stretch"
        >
          {/* CARD 1: SHORTS */}
          <article className="lg:col-span-4 h-full rounded-card border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-low p-gutter-xl shadow-[0_2px_12px_rgba(0,0,0,0.04)] dark:shadow-[0_4px_20px_rgba(0,0,0,0.28)] flex flex-col justify-between gap-gutter-xl">
            <div className="flex flex-col gap-gutter-xl">
              <header className="flex flex-col gap-gutter-md">
                <div className="flex items-center justify-between gap-gutter-md">
                  <div className="inline-flex items-center justify-center w-11 h-11 rounded-md bg-light-shorts-container dark:bg-dark-shorts-container text-light-on-shorts-container dark:text-dark-on-shorts-container">
                    <ShortsIcon size={22} />
                  </div>

                  <span
                    role="status"
                    className="inline-flex items-center gap-gutter-xs rounded-full bg-light-shorts-container text-light-on-shorts-container dark:bg-dark-shorts-container dark:text-dark-on-shorts-container px-gutter-sm py-gutter-xs font-label text-label-md"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-light-shorts dark:bg-dark-shorts" aria-hidden="true" />
                    <span>{vm.shorts.statusLabel}</span>
                  </span>
                </div>

                <div className="flex flex-col gap-gutter-xs">
                  <h2 className="font-headline text-headline-lg-mobile lg:text-headline-lg text-light-on-surface dark:text-dark-on-surface">
                    Shorts
                  </h2>
                  <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant text-pretty">
                    Allowed creators from rolling 24h uploads, bounded at {state.profile.cycle_limit} per cycle.
                  </p>
                </div>
              </header>

              <div className="flex flex-col gap-gutter-lg pt-gutter-lg border-t border-light-outline-variant dark:border-dark-outline-variant">
                <div className="flex flex-col gap-gutter-xs">
                  <div className="flex items-baseline justify-between gap-gutter-sm">
                    <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Cycle progress
                    </span>
                    <span className="font-mono text-mono-md text-light-on-surface dark:text-dark-on-surface tabular-nums">
                      {vm.shorts.progressText}
                    </span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container-high overflow-hidden">
                    <div
                      className="h-full rounded-full bg-light-shorts dark:bg-dark-shorts transition-all duration-state-change ease-state-change"
                      style={{ width: `${Math.round(vm.shorts.progressRatio * 100)}%` }}
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between gap-gutter-sm">
                  <div className="flex flex-col gap-gutter-xs">
                    <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {vm.shorts.metric2Label}
                    </span>
                    <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {vm.shorts.metric2Sublabel}
                    </span>
                  </div>
                  <span className="font-mono text-mono-lg text-light-shorts dark:text-dark-shorts tabular-nums">
                    {vm.shorts.countdownText}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-gutter-sm">
                  <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Allowed creators
                  </span>
                  <div className="flex items-center gap-gutter-sm">
                    <div className="flex items-center gap-gutter-xs" aria-hidden="true">
                      {Array.from({ length: Math.min(4, Math.max(1, vm.shorts.dotsTotal)) }).map(
                        (_, i) => (
                          <span
                            key={i}
                            className={`w-3.5 h-1.5 rounded-full ${
                              i < vm.shorts.dotsFilled
                                ? "bg-light-shorts dark:bg-dark-shorts"
                                : "bg-light-surface-container-high dark:bg-dark-surface-container-highest"
                            }`}
                          />
                        )
                      )}
                    </div>
                    <span className="font-mono text-mono-md text-light-on-surface dark:text-dark-on-surface tabular-nums">
                      {vm.shorts.dotsText}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <footer className="pt-gutter-md border-t border-light-outline-variant dark:border-dark-outline-variant flex items-center gap-gutter-sm">
              <Link
                href="/shorts"
                className="flex-1 inline-flex items-center justify-center gap-gutter-sm rounded-md bg-light-shorts text-light-on-shorts dark:bg-dark-shorts dark:text-dark-on-shorts px-gutter-lg py-gutter-sm font-label text-label-lg transition-opacity duration-state-change ease-state-change hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-shorts dark:focus-visible:ring-dark-shorts"
              >
                <span>{vm.shorts.ctaLabel}</span>
                <ArrowForwardIcon size={18} />
              </Link>
              <button
                type="button"
                onClick={() => setDesktopModalSystem("shorts")}
                aria-label="Inspect Shorts session limits"
                className="inline-flex items-center justify-center w-10 h-10 rounded-md border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container transition-colors"
              >
                <TuneIcon size={18} />
              </button>
            </footer>
          </article>

          {/* CARD 2: DAILY VIDEOS */}
          <article className="lg:col-span-4 h-full rounded-card border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-low p-gutter-xl shadow-[0_2px_12px_rgba(0,0,0,0.04)] dark:shadow-[0_4px_20px_rgba(0,0,0,0.28)] flex flex-col justify-between gap-gutter-xl">
            <div className="flex flex-col gap-gutter-xl">
              <header className="flex flex-col gap-gutter-md">
                <div className="flex items-center justify-between gap-gutter-md">
                  <div className="inline-flex items-center justify-center w-11 h-11 rounded-md bg-light-videos-container dark:bg-dark-videos-container text-light-on-videos-container dark:text-dark-on-videos-container">
                    <VideosIcon size={22} />
                  </div>

                  <span
                    role="status"
                    className="inline-flex items-center gap-gutter-xs rounded-full bg-light-videos-container text-light-on-videos-container dark:bg-dark-videos-container dark:text-dark-on-videos-container px-gutter-sm py-gutter-xs font-label text-label-md"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-light-videos dark:bg-dark-videos" aria-hidden="true" />
                    <span>{vm.videos.statusLabel}</span>
                  </span>
                </div>

                <div className="flex flex-col gap-gutter-xs">
                  <h2 className="font-headline text-headline-lg-mobile lg:text-headline-lg text-light-on-surface dark:text-dark-on-surface">
                    Videos
                  </h2>
                  <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant text-pretty">
                    Up to two deliberate long-form picks chosen before 8:00 AM.
                  </p>
                </div>
              </header>

              <div className="flex flex-col gap-gutter-lg pt-gutter-lg border-t border-light-outline-variant dark:border-dark-outline-variant">
                <div className="flex flex-col gap-gutter-xs">
                  <div className="flex items-baseline justify-between gap-gutter-sm">
                    <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Today’s slots
                    </span>
                    <span className="font-mono text-mono-md text-light-on-surface dark:text-dark-on-surface tabular-nums">
                      {vm.videos.slotsText}
                    </span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container-high overflow-hidden">
                    <div
                      className="h-full rounded-full bg-light-videos dark:bg-dark-videos transition-all duration-state-change ease-state-change"
                      style={{ width: `${Math.round(vm.videos.progressRatio * 100)}%` }}
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between gap-gutter-sm">
                  <div className="flex flex-col gap-gutter-xs">
                    <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Selection window
                    </span>
                    <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {vm.videos.windowSublabel}
                    </span>
                  </div>
                  <span className="font-mono text-mono-lg text-light-videos dark:text-dark-videos tabular-nums">
                    {vm.videos.countdownText}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-gutter-sm">
                  <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Daily cap
                  </span>
                  <div className="flex items-center gap-gutter-sm">
                    <div className="flex items-center gap-gutter-xs" aria-hidden="true">
                      {[1, 2].map((slot) => (
                        <span
                          key={slot}
                          className={`w-4 h-1.5 rounded-full ${
                            slot <= state.videos.selections.length
                              ? "bg-light-videos dark:bg-dark-videos"
                              : "bg-light-surface-container-high dark:bg-dark-surface-container-highest"
                          }`}
                        />
                      ))}
                    </div>
                    <span className="font-mono text-mono-md text-light-on-surface dark:text-dark-on-surface tabular-nums">
                      {state.videos.selections.length} of 2
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <footer className="pt-gutter-md border-t border-light-outline-variant dark:border-dark-outline-variant flex items-center gap-gutter-sm">
              <Link
                href="/videos"
                className="flex-1 inline-flex items-center justify-center gap-gutter-sm rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-low text-light-on-surface dark:text-dark-on-surface px-gutter-lg py-gutter-sm font-label text-label-lg transition-colors duration-state-change ease-state-change hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-videos dark:focus-visible:ring-dark-videos"
              >
                <span>{vm.videos.ctaLabel}</span>
                <ArrowForwardIcon size={18} />
              </Link>
              <button
                type="button"
                onClick={() => setDesktopModalSystem("videos")}
                aria-label="Inspect Daily Videos limits"
                className="inline-flex items-center justify-center w-10 h-10 rounded-md border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container transition-colors"
              >
                <TuneIcon size={18} />
              </button>
            </footer>
          </article>

          {/* CARD 3: DAILY GAMES */}
          <article className="lg:col-span-4 h-full rounded-card border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-low p-gutter-xl shadow-[0_2px_12px_rgba(0,0,0,0.04)] dark:shadow-[0_4px_20px_rgba(0,0,0,0.28)] flex flex-col justify-between gap-gutter-xl">
            <div className="flex flex-col gap-gutter-xl">
              <header className="flex flex-col gap-gutter-md">
                <div className="flex items-center justify-between gap-gutter-md">
                  <div className="inline-flex items-center justify-center w-11 h-11 rounded-md bg-light-games-container dark:bg-dark-games-container text-light-on-games-container dark:text-dark-on-games-container">
                    <GamesIcon size={22} />
                  </div>

                  <span
                    role="status"
                    className="inline-flex items-center gap-gutter-xs rounded-full bg-light-games-container text-light-on-games-container dark:bg-dark-games-container dark:text-dark-on-games-container px-gutter-sm py-gutter-xs font-label text-label-md"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-light-games dark:bg-dark-games" aria-hidden="true" />
                    <span>{vm.games.statusLabel}</span>
                  </span>
                </div>

                <div className="flex flex-col gap-gutter-xs">
                  <h2 className="font-headline text-headline-lg-mobile lg:text-headline-lg text-light-on-surface dark:text-dark-on-surface">
                    Games
                  </h2>
                  <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant text-pretty">
                    Finite puzzle and web play, 10-minute session cap.
                  </p>
                </div>
              </header>

              <div className="flex flex-col gap-gutter-lg pt-gutter-lg border-t border-light-outline-variant dark:border-dark-outline-variant">
                <div className="flex flex-col gap-gutter-xs">
                  <div className="flex items-baseline justify-between gap-gutter-sm">
                    <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      Today’s picks
                    </span>
                    <span className="font-mono text-mono-md text-light-on-surface dark:text-dark-on-surface tabular-nums">
                      {vm.games.slotsText}
                    </span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container-high overflow-hidden">
                    <div
                      className="h-full rounded-full bg-light-games dark:bg-dark-games transition-all duration-state-change ease-state-change"
                      style={{ width: `${Math.round(vm.games.progressRatio * 100)}%` }}
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between gap-gutter-sm">
                  <div className="flex flex-col gap-gutter-xs">
                    <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {state.games.open_session?.status === "active"
                        ? "Active session"
                        : "Selection window"}
                    </span>
                    <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {vm.games.windowSublabel}
                    </span>
                  </div>
                  <span className="font-mono text-mono-lg text-light-games dark:text-dark-games tabular-nums">
                    {vm.games.countdownText}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-gutter-sm">
                  <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Attempts remaining
                  </span>
                  <div className="flex items-center gap-gutter-sm">
                    <div className="flex items-center gap-gutter-xs" aria-hidden="true">
                      {[1, 2, 3, 4].map((idx) => (
                        <span
                          key={idx}
                          className={`w-3 h-1.5 rounded-full ${
                            idx <= vm.games.attemptsRemaining
                              ? "bg-light-games dark:bg-dark-games"
                              : "bg-light-surface-container-high dark:bg-dark-surface-container-highest"
                          }`}
                        />
                      ))}
                    </div>
                    <span className="font-mono text-mono-md text-light-on-surface dark:text-dark-on-surface tabular-nums">
                      {vm.games.attemptsText}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <footer className="pt-gutter-md border-t border-light-outline-variant dark:border-dark-outline-variant flex items-center gap-gutter-sm">
              <Link
                href="/games"
                className="flex-1 inline-flex items-center justify-center gap-gutter-sm rounded-md bg-light-games text-light-on-games dark:bg-dark-games dark:text-dark-on-games px-gutter-lg py-gutter-sm font-label text-label-lg transition-opacity duration-state-change ease-state-change hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-games dark:focus-visible:ring-dark-games"
              >
                <span>{vm.games.ctaLabel}</span>
                <ArrowForwardIcon size={18} />
              </Link>
              <button
                type="button"
                onClick={() => setDesktopModalSystem("games")}
                aria-label="Inspect Daily Games limits"
                className="inline-flex items-center justify-center w-10 h-10 rounded-md border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container transition-colors"
              >
                <TuneIcon size={18} />
              </button>
            </footer>
          </article>
        </section>

        {/* Glassmorphic Desktop Limits Dialog */}
        <AnimatePresence>
          {activeModalMeta ? (
            <m.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="desktop-modal-title"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={stateChangeTransition}
              className="fixed inset-0 z-50 flex items-center justify-center p-gutter-lg bg-light-on-surface/25 dark:bg-dark-surface-dim/60 backdrop-blur-md"
              onClick={() => setDesktopModalSystem(null)}
            >
              <m.div
                initial={{ opacity: 0, scale: 0.97 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.97 }}
                transition={surfaceEnterTransition}
                className="w-full max-w-md rounded-card border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest/95 dark:bg-dark-surface-container-low/95 backdrop-blur-xl p-gutter-xl shadow-[0_12px_40px_rgba(0,0,0,0.12)] dark:shadow-[0_16px_48px_rgba(0,0,0,0.45)] flex flex-col gap-gutter-lg"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-start justify-between gap-gutter-md">
                  <div className="flex flex-col gap-gutter-xs">
                    <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {activeModalMeta.eyebrow}
                    </span>
                    <h2
                      id="desktop-modal-title"
                      className="font-headline text-headline-lg-mobile lg:text-headline-lg text-light-on-surface dark:text-dark-on-surface"
                    >
                      {activeModalMeta.title}
                    </h2>
                  </div>
                  <button
                    type="button"
                    aria-label="Close dialog"
                    onClick={() => setDesktopModalSystem(null)}
                    className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-full border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors"
                  >
                    <CloseIcon size={18} />
                  </button>
                </div>

                <div className="rounded-lg border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low/70 dark:bg-dark-surface-container/70 p-gutter-md flex flex-col gap-gutter-xs">
                  <p className="font-body text-body-md text-light-on-surface dark:text-dark-on-surface">
                    {activeModalMeta.limit}
                  </p>
                  <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {activeModalMeta.attempts}
                  </p>
                </div>

                <div className="flex items-center justify-end gap-gutter-sm">
                  <button
                    type="button"
                    onClick={() => setDesktopModalSystem(null)}
                    className="px-gutter-md py-gutter-sm rounded-md border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface dark:text-dark-on-surface font-label text-label-lg hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container transition-colors"
                  >
                    Close
                  </button>
                  <Link
                    href={activeModalMeta.href}
                    className="px-gutter-lg py-gutter-sm rounded-md bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-lg hover:opacity-90 transition-opacity"
                  >
                    {activeModalMeta.cta}
                  </Link>
                </div>
              </m.div>
            </m.div>
          ) : null}
        </AnimatePresence>
      </div>

      {/* MOBILE LAYOUT (< 768px): Concentric Rings + Full-Bleed Hairline Rows + Vaul Sheet */}
      <div className="md:hidden flex-1 flex flex-col">
        <section className="px-gutter-lg pt-gutter-xl pb-gutter-lg flex flex-col items-center text-center gap-gutter-md">
          <div className="flex flex-col items-center gap-gutter-xs">
            <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums">
              {vm.dateBadge} · {vm.timezone}
            </span>
            <h1 className="font-display text-display-lg-mobile text-light-on-surface dark:text-dark-on-surface">
              Today, intentionally.
            </h1>
          </div>

          <div className="relative w-[240px] h-[240px] flex items-center justify-center my-gutter-xs">
            <svg
              viewBox="0 0 240 240"
              className="w-full h-full -rotate-90"
              role="img"
              aria-label="Daily limits progress rings for Shorts, Videos, and Games"
            >
              <g
                role="button"
                tabIndex={0}
                onClick={() => toggleRing("shorts")}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    toggleRing("shorts");
                  }
                }}
                aria-label={`Focus Shorts ring: ${vm.shorts.mobileCenterValue}`}
                className={`cursor-pointer transition-opacity duration-state-change ease-state-change focus:outline-none ${
                  focusedSystem && focusedSystem !== "shorts" ? "opacity-25" : "opacity-100"
                }`}
              >
                <circle
                  cx="120"
                  cy="120"
                  r="102"
                  fill="none"
                  strokeWidth="12"
                  className="stroke-light-surface-container dark:stroke-dark-surface-container-high"
                />
                <circle
                  cx="120"
                  cy="120"
                  r="102"
                  fill="none"
                  strokeWidth="12"
                  strokeLinecap="round"
                  strokeDasharray={C_SHORTS}
                  strokeDashoffset={shortsOffset}
                  className="stroke-light-shorts-coral dark:stroke-dark-shorts-coral transition-[stroke-dashoffset] duration-surface-enter ease-surface-enter"
                />
              </g>

              <g
                role="button"
                tabIndex={0}
                onClick={() => toggleRing("videos")}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    toggleRing("videos");
                  }
                }}
                aria-label={`Focus Videos ring: ${vm.videos.mobileCenterValue}`}
                className={`cursor-pointer transition-opacity duration-state-change ease-state-change focus:outline-none ${
                  focusedSystem && focusedSystem !== "videos" ? "opacity-25" : "opacity-100"
                }`}
              >
                <circle
                  cx="120"
                  cy="120"
                  r="82"
                  fill="none"
                  strokeWidth="12"
                  className="stroke-light-surface-container dark:stroke-dark-surface-container-high"
                />
                <circle
                  cx="120"
                  cy="120"
                  r="82"
                  fill="none"
                  strokeWidth="12"
                  strokeLinecap="round"
                  strokeDasharray={C_VIDEOS}
                  strokeDashoffset={videosOffset}
                  className="stroke-light-videos-gold dark:stroke-dark-videos-gold transition-[stroke-dashoffset] duration-surface-enter ease-surface-enter"
                />
              </g>

              <g
                role="button"
                tabIndex={0}
                onClick={() => toggleRing("games")}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    toggleRing("games");
                  }
                }}
                aria-label={`Focus Games ring: ${vm.games.mobileCenterValue}`}
                className={`cursor-pointer transition-opacity duration-state-change ease-state-change focus:outline-none ${
                  focusedSystem && focusedSystem !== "games" ? "opacity-25" : "opacity-100"
                }`}
              >
                <circle
                  cx="120"
                  cy="120"
                  r="62"
                  fill="none"
                  strokeWidth="12"
                  className="stroke-light-surface-container dark:stroke-dark-surface-container-high"
                />
                <circle
                  cx="120"
                  cy="120"
                  r="62"
                  fill="none"
                  strokeWidth="12"
                  strokeLinecap="round"
                  strokeDasharray={C_GAMES}
                  strokeDashoffset={gamesOffset}
                  className="stroke-light-games-violet dark:stroke-dark-games-violet transition-[stroke-dashoffset] duration-surface-enter ease-surface-enter"
                />
              </g>
            </svg>

            <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none px-14 gap-0.5">
              <span className="font-mono text-mono-md text-light-on-surface dark:text-dark-on-surface tabular-nums">
                {focusedSystem ? activeMobileMeta.mobileCenterValue : "3 systems"}
              </span>
              <span className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {focusedSystem ? activeMobileMeta.mobileCenterLabel : "Tap a ring"}
              </span>
            </div>
          </div>

          <div className="flex items-center justify-center gap-gutter-sm" role="group" aria-label="Focus system ring">
            {(
              [
                { key: "shorts", label: "Shorts", dotClass: "bg-light-shorts-coral dark:bg-dark-shorts-coral" },
                { key: "videos", label: "Videos", dotClass: "bg-light-videos-gold dark:bg-dark-videos-gold" },
                { key: "games", label: "Games", dotClass: "bg-light-games-violet dark:bg-dark-games-violet" },
              ] as const
            ).map((pill) => {
              const selected = focusedSystem === pill.key;
              return (
                <button
                  key={pill.key}
                  type="button"
                  onClick={() => toggleRing(pill.key)}
                  aria-pressed={selected}
                  className={`min-h-[36px] px-gutter-sm py-gutter-xs rounded-full inline-flex items-center gap-1.5 font-label text-label-md transition-colors ${
                    selected
                      ? "bg-light-surface-container dark:bg-dark-surface-container-high text-light-on-surface dark:text-dark-on-surface"
                      : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
                  }`}
                >
                  <span className={`w-2 h-2 rounded-full ${pill.dotClass}`} aria-hidden="true" />
                  <span>{pill.label}</span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Full-bleed hairline list rows (no stacked cards) */}
        <section
          aria-label="Daily media systems"
          className="border-t border-b border-light-outline-variant dark:border-dark-outline-variant divide-y divide-light-outline-variant dark:divide-dark-outline-variant"
        >
          <button
            type="button"
            onClick={() => setSheetSystem("shorts")}
            className="w-full min-h-[60px] px-gutter-lg py-gutter-md flex items-center justify-between gap-gutter-md text-left transition-colors duration-state-change ease-state-change hover:bg-light-surface-container-low/70 dark:hover:bg-dark-surface-container/60"
          >
            <div className="flex items-center gap-gutter-md min-w-0">
              <span className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-light-shorts-coral-container dark:bg-dark-shorts-coral-container text-light-on-shorts-coral-container dark:text-dark-on-shorts-coral-container shrink-0">
                <ShortsIcon size={18} />
              </span>
              <div className="flex flex-col min-w-0">
                <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                  Shorts
                </span>
                <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums truncate">
                  {vm.shorts.mobileRowSubtitle}
                </span>
              </div>
            </div>
            <ChevronRightIcon size={20} className="text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0" />
          </button>

          <button
            type="button"
            onClick={() => setSheetSystem("videos")}
            className="w-full min-h-[60px] px-gutter-lg py-gutter-md flex items-center justify-between gap-gutter-md text-left transition-colors duration-state-change ease-state-change hover:bg-light-surface-container-low/70 dark:hover:bg-dark-surface-container/60"
          >
            <div className="flex items-center gap-gutter-md min-w-0">
              <span className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-light-videos-gold-container dark:bg-dark-videos-gold-container text-light-on-videos-gold-container dark:text-dark-on-videos-gold-container shrink-0">
                <VideosIcon size={18} />
              </span>
              <div className="flex flex-col min-w-0">
                <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                  Videos
                </span>
                <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums truncate">
                  {vm.videos.mobileRowSubtitle}
                </span>
              </div>
            </div>
            <ChevronRightIcon size={20} className="text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0" />
          </button>

          <button
            type="button"
            onClick={() => setSheetSystem("games")}
            className="w-full min-h-[60px] px-gutter-lg py-gutter-md flex items-center justify-between gap-gutter-md text-left transition-colors duration-state-change ease-state-change hover:bg-light-surface-container-low/70 dark:hover:bg-dark-surface-container/60"
          >
            <div className="flex items-center gap-gutter-md min-w-0">
              <span className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-light-games-violet-container dark:bg-dark-games-violet-container text-light-on-games-violet-container dark:text-dark-on-games-violet-container shrink-0">
                <GamesIcon size={18} />
              </span>
              <div className="flex flex-col min-w-0">
                <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                  Games
                </span>
                <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums truncate">
                  {vm.games.mobileRowSubtitle}
                </span>
              </div>
            </div>
            <ChevronRightIcon size={20} className="text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0" />
          </button>
        </section>

        <section className="px-gutter-lg pt-gutter-lg flex flex-col gap-gutter-sm">
          <Link
            href={activeMobileMeta.href}
            className="w-full min-h-[48px] inline-flex items-center justify-center gap-gutter-sm rounded-full bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary px-gutter-lg py-gutter-sm font-label text-label-lg transition-opacity duration-state-change ease-state-change hover:opacity-90"
          >
            <span>{activeMobileMeta.ctaLabel}</span>
            <ArrowForwardIcon size={18} />
          </Link>

          <button
            type="button"
            onClick={() => setSheetSystem(focusedSystem ?? "shorts")}
            className="w-full min-h-[44px] inline-flex items-center justify-center gap-gutter-xs rounded-full text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface font-label text-label-md transition-colors"
          >
            <TuneIcon size={16} />
            <span>View cycle snapshot &amp; limits</span>
          </button>
        </section>

        <BottomSheet
          open={sheetSystem !== null}
          onOpenChange={(open) => {
            if (!open) setSheetSystem(null);
          }}
          eyebrow={activeSheetMeta?.eyebrow ?? "Cycle snapshot"}
          title={activeSheetMeta?.title ?? "Intent"}
        >
          {activeSheetMeta ? (
            <div className="flex flex-col gap-gutter-md">
              <div className="border-t border-b border-light-outline-variant dark:border-dark-outline-variant divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                <div className="py-gutter-sm flex items-center justify-between gap-gutter-md">
                  <span className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Current status
                  </span>
                  <span className="font-mono text-mono-md text-light-on-surface dark:text-dark-on-surface tabular-nums">
                    {activeSheetMeta.status}
                  </span>
                </div>
                <div className="py-gutter-sm flex items-center justify-between gap-gutter-md">
                  <span className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Hard limit
                  </span>
                  <span className="font-mono text-mono-md text-light-on-surface dark:text-dark-on-surface tabular-nums">
                    {activeSheetMeta.limit}
                  </span>
                </div>
              </div>

              <Link
                href={activeSheetMeta.href}
                onClick={() => setSheetSystem(null)}
                className="w-full min-h-[48px] inline-flex items-center justify-center gap-gutter-sm rounded-full bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary px-gutter-lg py-gutter-sm font-label text-label-lg transition-opacity hover:opacity-90"
              >
                <span>{activeSheetMeta.cta}</span>
                <ArrowForwardIcon size={18} />
              </Link>
            </div>
          ) : null}
        </BottomSheet>
      </div>
    </AppShell>
  );
}
