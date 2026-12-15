"use client";

import * as React from "react";
import { PlaybackCoverageTracker, type TimeRange } from "@/lib/shorts/coverageTracker";
import { loadYouTubeIframeApi, type YTPlayerInstance } from "@/lib/youtube/iframeApi";

export interface YoutubeShortsPlayerControls {
  togglePlay: () => void;
  toggleMute: () => void;
  seekBy: (deltaSeconds: number) => void;
  seekTo: (targetSeconds: number) => void;
  setPlaybackRate: (rate: number) => void;
}

interface YoutubeShortsPlayerProps {
  itemKey: string;
  videoId: string;
  title: string;
  fallbackDurationSeconds: number | null;
  initialPlayedRanges?: TimeRange[];
  initialPlaybackRate: number;
  autoplayEnabled: boolean;
  startMuted: boolean;
  nextThumbnailUrl?: string | null;
  onProgressUi: (telemetry: {
    currentTime: number;
    duration: number;
    bufferedFraction: number;
    coveragePercent: number;
    coveredSeconds: number;
  }) => void;
  onReportProgress: (
    newRanges: TimeRange[],
    durationSeconds: number,
    playbackEnded: boolean
  ) => void;
  onAvailableRatesChange: (rates: number[], activeRate: number) => void;
  onPlaybackStateChange: (state: {
    isPlaying: boolean;
    isMuted: boolean;
    autoplayBlocked: boolean;
  }) => void;
  onSwipeNext?: () => void;
  onSwipePrev?: () => void;
  controlsRef?: React.MutableRefObject<YoutubeShortsPlayerControls | null>;
}

export function YoutubeShortsPlayer({
  itemKey,
  videoId,
  title,
  fallbackDurationSeconds,
  initialPlayedRanges = [],
  initialPlaybackRate,
  autoplayEnabled,
  startMuted,
  nextThumbnailUrl,
  onProgressUi,
  onReportProgress,
  onAvailableRatesChange,
  onPlaybackStateChange,
  onSwipeNext,
  onSwipePrev,
  controlsRef,
}: YoutubeShortsPlayerProps) {
  const hostRef = React.useRef<HTMLDivElement | null>(null);
  const playerRef = React.useRef<YTPlayerInstance | null>(null);
  const initialPlayedRangesRef = React.useRef<TimeRange[]>(initialPlayedRanges);
  initialPlayedRangesRef.current = initialPlayedRanges;
  const trackerRef = React.useRef<PlaybackCoverageTracker>(
    new PlaybackCoverageTracker(initialPlayedRanges, fallbackDurationSeconds ?? 0)
  );
  const mutedRef = React.useRef(startMuted);
  const playingRef = React.useRef(false);
  const rateRef = React.useRef(initialPlaybackRate || 1);
  const currentTimeRef = React.useRef(0);
  const durationRef = React.useRef(Math.max(1, fallbackDurationSeconds ?? 30));
  const bufferedRef = React.useRef(0);
  const userPlayOverrideRef = React.useRef<boolean | null>(null);
  const lastReportWallRef = React.useRef(0);

  // Gesture + stacked seek ripple state
  const singleTapTimerRef = React.useRef<number | null>(null);
  const rippleResetTimerRef = React.useRef<number | null>(null);
  const lastTapTouchRef = React.useRef<{ time: number; side: "left" | "right" | "center" }>({
    time: 0,
    side: "center",
  });
  const touchStartPosRef = React.useRef<{ x: number; y: number } | null>(null);
  const [seekRipple, setSeekRipple] = React.useState<{
    side: "left" | "right";
    seconds: number;
    seq: number;
  } | null>(null);

  const callbacksRef = React.useRef({
    onProgressUi,
    onReportProgress,
    onAvailableRatesChange,
    onPlaybackStateChange,
    onSwipeNext,
    onSwipePrev,
  });
  callbacksRef.current = {
    onProgressUi,
    onReportProgress,
    onAvailableRatesChange,
    onPlaybackStateChange,
    onSwipeNext,
    onSwipePrev,
  };

  // Preload ONLY the next Short's thumbnail URL
  React.useEffect(() => {
    if (!nextThumbnailUrl) return;
    const link = document.createElement("link");
    link.rel = "preload";
    link.as = "image";
    link.href = nextThumbnailUrl;
    link.setAttribute("data-intent-next-thumb", "true");
    document.head.appendChild(link);
    return () => {
      link.remove();
    };
  }, [nextThumbnailUrl]);

  const flushTrackerToServer = React.useCallback((playbackEnded = false) => {
    const pending = trackerRef.current.flushPendingRanges();
    if (pending.length > 0 || playbackEnded) {
      callbacksRef.current.onReportProgress(
        pending,
        durationRef.current,
        playbackEnded
      );
      lastReportWallRef.current = Date.now();
    }
  }, []);

  const performSeek = React.useCallback((targetSeconds: number) => {
    const dur = Math.max(1, durationRef.current);
    const bounded = Math.max(0, Math.min(dur, targetSeconds));
    currentTimeRef.current = bounded;
    // Reset continuous playback cursor so jumped gap NEVER counts toward coverage
    trackerRef.current.resetCursor(bounded, Date.now());

    const p = playerRef.current;
    if (p) {
      try {
        p.seekTo(bounded, true);
      } catch {
        // Ignore seek failure if player not yet ready
      }
    }

    callbacksRef.current.onProgressUi({
      currentTime: bounded,
      duration: dur,
      bufferedFraction: bufferedRef.current,
      coveragePercent: trackerRef.current.getCoveragePercent(),
      coveredSeconds: trackerRef.current.getCoveredSeconds(),
    });
  }, []);

  const performTogglePlay = React.useCallback(() => {
    const nextPlaying = !playingRef.current;
    playingRef.current = nextPlaying;
    userPlayOverrideRef.current = nextPlaying;
    const p = playerRef.current;
    if (p) {
      if (nextPlaying) {
        p.playVideo();
      } else {
        p.pauseVideo();
        flushTrackerToServer(false);
      }
    }
    callbacksRef.current.onPlaybackStateChange({
      isPlaying: nextPlaying,
      isMuted: mutedRef.current,
      autoplayBlocked: false,
    });
  }, [flushTrackerToServer]);

  const triggerZoneDoubleSeek = React.useCallback(
    (side: "left" | "right") => {
      const delta = side === "left" ? -10 : 10;
      performSeek(currentTimeRef.current + delta);

      setSeekRipple((prev) => {
        const stacked =
          prev && prev.side === side ? prev.seconds + delta : delta;
        return {
          side,
          seconds: stacked,
          seq: (prev?.seq ?? 0) + 1,
        };
      });

      if (rippleResetTimerRef.current !== null) {
        window.clearTimeout(rippleResetTimerRef.current);
      }
      rippleResetTimerRef.current = window.setTimeout(() => {
        setSeekRipple(null);
      }, 900);
    },
    [performSeek]
  );

  React.useEffect(() => {
    trackerRef.current = new PlaybackCoverageTracker(
      initialPlayedRangesRef.current,
      fallbackDurationSeconds ?? 30
    );
    mutedRef.current = startMuted;
    playingRef.current = false;
    userPlayOverrideRef.current = null;
    currentTimeRef.current = 0;
    durationRef.current = Math.max(1, fallbackDurationSeconds ?? 30);
    bufferedRef.current = 0;
    lastReportWallRef.current = Date.now();
    rateRef.current = initialPlaybackRate || 1;
    setSeekRipple(null);

    const host = hostRef.current;
    if (!host) return;

    let cancelled = false;
    let pollTimer: number | null = null;
    let blockCheckTimer: number | null = null;
    let localPlayer: YTPlayerInstance | null = null;

    host.innerHTML = "";

    const embedParams = new URLSearchParams({
      autoplay: autoplayEnabled ? "1" : "0",
      playsinline: "1",
      rel: "0",
      modestbranding: "1",
      controls: "0",
      disablekb: "1",
      fs: "0",
      iv_load_policy: "3",
      enablejsapi: "1",
      mute: startMuted ? "1" : "0",
      origin: window.location.origin,
    });

    const prebuiltIframe = document.createElement("iframe");
    prebuiltIframe.title = title;
    prebuiltIframe.className = "w-full h-full border-0";
    prebuiltIframe.setAttribute(
      "allow",
      "autoplay; encrypted-media; picture-in-picture; compute-pressure"
    );
    prebuiltIframe.setAttribute(
      "sandbox",
      "allow-scripts allow-same-origin allow-presentation"
    );
    prebuiltIframe.referrerPolicy = "strict-origin-when-cross-origin";
    prebuiltIframe.src = `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?${embedParams.toString()}`;
    host.appendChild(prebuiltIframe);

    const configureIframeAttributes = () => {
      const iframe = host.querySelector("iframe");
      if (!iframe) return;
      iframe.setAttribute("title", title);
      iframe.setAttribute(
        "allow",
        "autoplay; encrypted-media; picture-in-picture; compute-pressure"
      );
      iframe.setAttribute(
        "sandbox",
        "allow-scripts allow-same-origin allow-presentation"
      );
      iframe.className = "w-full h-full border-0";
    };

    const startPolling = (player: YTPlayerInstance) => {
      if (pollTimer !== null) window.clearInterval(pollTimer);
      pollTimer = window.setInterval(() => {
        if (cancelled) return;
        try {
          const rawDur = player.getDuration();
          if (rawDur && Number.isFinite(rawDur) && rawDur > 0) {
            durationRef.current = rawDur;
            trackerRef.current.setDuration(rawDur);
          }
            const cur = player.getCurrentTime();
            const frac = player.getVideoLoadedFraction?.() ?? 0;

            // Keep external Mute/Unmute state synced with clicks inside YouTube's own controls
            try {
              const ytMuted = typeof player.isMuted === "function" ? Boolean(player.isMuted()) : mutedRef.current;
              const ytState = typeof player.getPlayerState === "function" ? player.getPlayerState() : -1;
              const ytPlaying = ytState === 1 || (playingRef.current && ytState === 3);
              if (ytMuted !== mutedRef.current || (ytState === 1 && !playingRef.current) || (ytState === 2 && playingRef.current)) {
                mutedRef.current = ytMuted;
                if (ytState === 1) playingRef.current = true;
                else if (ytState === 2 || ytState === 0) playingRef.current = false;
                callbacksRef.current.onPlaybackStateChange({
                  isPlaying: ytPlaying,
                  isMuted: ytMuted,
                  autoplayBlocked: false,
                });
              }
            } catch {
              // Ignore API timing quirks
            }

            if (Number.isFinite(cur) && cur >= 0) {
            currentTimeRef.current = cur;
            bufferedRef.current = Math.min(1, Math.max(0, frac));
            trackerRef.current.recordSample(
              cur,
              playingRef.current,
              rateRef.current,
              Date.now()
            );

            callbacksRef.current.onProgressUi({
              currentTime: cur,
              duration: durationRef.current,
              bufferedFraction: bufferedRef.current,
              coveragePercent: trackerRef.current.getCoveragePercent(),
              coveredSeconds: trackerRef.current.getCoveredSeconds(),
            });

            if (Date.now() - lastReportWallRef.current >= 2500) {
              flushTrackerToServer(false);
            }
          }
        } catch {
          // Player may be torn down during clip swap.
        }
      }, 250);
    };

    void loadYouTubeIframeApi()
      .then((YT) => {
        if (cancelled || !hostRef.current) return;

        localPlayer = new YT.Player(prebuiltIframe as unknown as HTMLElement, {
          events: {
            onReady: (event) => {
              if (cancelled) {
                event.target.destroy();
                return;
              }
              playerRef.current = event.target;
              configureIframeAttributes();

              // Discover actual rates supported by YouTube Player API
              let rates: number[] = [];
              try {
                rates = event.target.getAvailablePlaybackRates?.() ?? [];
              } catch {
                rates = [];
              }
              const validRates = rates.length > 0 ? rates : [1];
              let activeRate = validRates.includes(rateRef.current)
                ? rateRef.current
                : validRates.includes(1)
                  ? 1
                  : validRates[0]!;
              try {
                event.target.setPlaybackRate(activeRate);
              } catch {
                activeRate = 1;
              }
              rateRef.current = activeRate;
              callbacksRef.current.onAvailableRatesChange(validRates, activeRate);

              if (mutedRef.current) {
                event.target.mute();
              } else {
                event.target.unMute();
              }

              const shouldAutoplayNow =
                userPlayOverrideRef.current !== null
                  ? userPlayOverrideRef.current
                  : autoplayEnabled;

              if (shouldAutoplayNow) {
                event.target.playVideo();
                blockCheckTimer = window.setTimeout(() => {
                  if (cancelled) return;
                  try {
                    const pState = event.target.getPlayerState();
                    if (pState !== 1 && pState !== 3) {
                      if (!mutedRef.current) {
                        event.target.mute();
                        mutedRef.current = true;
                        event.target.playVideo();
                      }
                      const afterRetry = event.target.getPlayerState();
                      const isBlocked = afterRetry !== 1 && afterRetry !== 3;
                      playingRef.current = !isBlocked;
                      callbacksRef.current.onPlaybackStateChange({
                        isPlaying: playingRef.current,
                        isMuted: mutedRef.current,
                        autoplayBlocked: isBlocked,
                      });
                    }
                  } catch {
                    // Ignore timing error
                  }
                }, 1400);
              } else {
                playingRef.current = false;
                callbacksRef.current.onPlaybackStateChange({
                  isPlaying: false,
                  isMuted: mutedRef.current,
                  autoplayBlocked: false,
                });
              }

              startPolling(event.target);
            },
            onPlaybackRateChange: (event) => {
              if (cancelled) return;
              if (typeof event.data === "number" && event.data > 0) {
                rateRef.current = event.data;
              }
            },
            onStateChange: (event) => {
              if (cancelled) return;
              if (event.data === 1) {
                playingRef.current = true;
                mutedRef.current = event.target.isMuted();
                trackerRef.current.resetCursor(event.target.getCurrentTime(), Date.now());
                callbacksRef.current.onPlaybackStateChange({
                  isPlaying: true,
                  isMuted: mutedRef.current,
                  autoplayBlocked: false,
                });
              } else if (event.data === 2) {
                playingRef.current = false;
                flushTrackerToServer(false);
                callbacksRef.current.onPlaybackStateChange({
                  isPlaying: false,
                  isMuted: mutedRef.current,
                  autoplayBlocked: false,
                });
              } else if (event.data === 0) {
                playingRef.current = false;
                flushTrackerToServer(true);
                callbacksRef.current.onPlaybackStateChange({
                  isPlaying: false,
                  isMuted: mutedRef.current,
                  autoplayBlocked: false,
                });
              }
            },
          },
        });

        configureIframeAttributes();
      })
      .catch(() => {
        if (!cancelled) {
          callbacksRef.current.onAvailableRatesChange([0.5, 1, 1.25, 1.5, 2], rateRef.current);
          callbacksRef.current.onPlaybackStateChange({
            isPlaying: false,
            isMuted: startMuted,
            autoplayBlocked: true,
          });
        }
      });

    if (controlsRef) {
      controlsRef.current = {
        togglePlay: performTogglePlay,
        toggleMute: () => {
          const p = playerRef.current;
          const curMuted =
            p && typeof p.isMuted === "function"
              ? (() => {
                  try {
                    return Boolean(p.isMuted());
                  } catch {
                    return mutedRef.current;
                  }
                })()
              : mutedRef.current;
          const nextMuted = !curMuted;
          mutedRef.current = nextMuted;
          if (p) {
            if (nextMuted) p.mute();
            else p.unMute();
          }
          callbacksRef.current.onPlaybackStateChange({
            isPlaying: playingRef.current,
            isMuted: nextMuted,
            autoplayBlocked: false,
          });
        },
        seekBy: (delta) => {
          performSeek(currentTimeRef.current + delta);
          const side: "left" | "right" = delta < 0 ? "left" : "right";
          setSeekRipple((prev) => ({
            side,
            seconds: prev && prev.side === side ? prev.seconds + delta : delta,
            seq: (prev?.seq ?? 0) + 1,
          }));
          if (rippleResetTimerRef.current !== null) {
            window.clearTimeout(rippleResetTimerRef.current);
          }
          rippleResetTimerRef.current = window.setTimeout(() => {
            setSeekRipple(null);
          }, 900);
        },
        seekTo: (targetSec) => performSeek(targetSec),
        setPlaybackRate: (rate) => {
          rateRef.current = rate;
          const p = playerRef.current;
          if (p) {
            try {
              p.setPlaybackRate(rate);
            } catch {
              // Ignore unsupported rate call
            }
          }
        },
      };
    }

    return () => {
      cancelled = true;
      if (pollTimer !== null) window.clearInterval(pollTimer);
      if (blockCheckTimer !== null) window.clearTimeout(blockCheckTimer);
      if (singleTapTimerRef.current !== null) window.clearTimeout(singleTapTimerRef.current);
      if (rippleResetTimerRef.current !== null) window.clearTimeout(rippleResetTimerRef.current);
      if (playerRef.current) {
        try {
          playerRef.current.destroy();
        } catch {
          // Ignore teardown errors
        }
        playerRef.current = null;
      } else if (localPlayer) {
        try {
          localPlayer.destroy();
        } catch {
          // Ignore teardown errors
        }
      }
      host.innerHTML = "";
      if (controlsRef) {
        controlsRef.current = null;
      }
    };
  }, [
    itemKey,
    videoId,
    title,
    fallbackDurationSeconds,
    initialPlaybackRate,
    autoplayEnabled,
    startMuted,
    controlsRef,
    flushTrackerToServer,
    performSeek,
    performTogglePlay,
  ]);

  const classifySide = (clientX: number, rect: DOMRect): "left" | "right" | "center" => {
    const rel = clientX - rect.left;
    if (rel < rect.width / 3) return "left";
    if (rel > (rect.width * 2) / 3) return "right";
    return "center";
  };

  return (
    <div
      data-testid="shorts-player-surface"
      className="relative w-full h-full bg-dark-surface overflow-hidden"
      style={
        {
          "--yt-safe-top": "56px",
          "--yt-safe-right": "64px",
          "--yt-safe-bottom": "108px",
          "--yt-safe-left": "0px",
        } as React.CSSProperties
      }
    >
      <div
        data-testid="shorts-yt-container"
        ref={hostRef}
        className="w-full h-full bg-dark-surface"
      />

      {/* Safe Middle-Zone Gesture Layer: leaves YouTube's top bar (logo/mute/menu), right rail (like/share), and bottom strip (title/progress bar) directly clickable */}
      <div
        data-testid="shorts-gesture-layer"
        style={{
          top: "var(--yt-safe-top, 56px)",
          right: "var(--yt-safe-right, 64px)",
          bottom: "var(--yt-safe-bottom, 108px)",
          left: "var(--yt-safe-left, 0px)",
        }}
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const side = classifySide(e.clientX, rect);
          if (e.detail >= 2) {
            if (singleTapTimerRef.current !== null) {
              window.clearTimeout(singleTapTimerRef.current);
              singleTapTimerRef.current = null;
            }
            return;
          }
          if (singleTapTimerRef.current !== null) {
            window.clearTimeout(singleTapTimerRef.current);
          }
          singleTapTimerRef.current = window.setTimeout(() => {
            singleTapTimerRef.current = null;
            performTogglePlay();
          }, 220);
          lastTapTouchRef.current = { time: Date.now(), side };
        }}
        onDoubleClick={(e) => {
          if (singleTapTimerRef.current !== null) {
            window.clearTimeout(singleTapTimerRef.current);
            singleTapTimerRef.current = null;
          }
          const side = classifySide(e.clientX, e.currentTarget.getBoundingClientRect());
          if (side === "left" || side === "right") {
            triggerZoneDoubleSeek(side);
          } else {
            performTogglePlay();
          }
        }}
        onTouchStart={(e) => {
          const touch = e.touches[0];
          if (touch) {
            touchStartPosRef.current = { x: touch.clientX, y: touch.clientY };
          }
        }}
        onTouchEnd={(e) => {
          const touch = e.changedTouches[0];
          if (!touch) return;

          if (touchStartPosRef.current) {
            const dx = touch.clientX - touchStartPosRef.current.x;
            const dy = touch.clientY - touchStartPosRef.current.y;
            touchStartPosRef.current = null;
            if (Math.abs(dy) > 56 && Math.abs(dy) > Math.abs(dx) * 1.5) {
              if (dy < 0) callbacksRef.current.onSwipeNext?.();
              else callbacksRef.current.onSwipePrev?.();
              return;
            }
          }

          const rect = e.currentTarget.getBoundingClientRect();
          const side = classifySide(touch.clientX, rect);
          const now = Date.now();
          if (
            (side === "left" || side === "right") &&
            lastTapTouchRef.current.side === side &&
            now - lastTapTouchRef.current.time < 320
          ) {
            if (singleTapTimerRef.current !== null) {
              window.clearTimeout(singleTapTimerRef.current);
              singleTapTimerRef.current = null;
            }
            lastTapTouchRef.current = { time: 0, side: "center" };
            triggerZoneDoubleSeek(side);
            return;
          }
          lastTapTouchRef.current = { time: now, side };
        }}
        className="absolute z-10 cursor-pointer bg-transparent select-none"
      />

      {/* Seek Ripple Overlay (only visible briefly during double-tap seek) */}
      {seekRipple ? (
        <div
          key={seekRipple.seq}
          data-testid="shorts-seek-ripple"
          className={`pointer-events-none absolute top-1/2 -translate-y-1/2 z-20 px-4 py-2 rounded-full bg-dark-surface/80 backdrop-blur-md text-dark-on-surface font-mono text-mono-md tabular-nums shadow-lg transition-opacity duration-state-change ${
            seekRipple.side === "left" ? "left-5" : "right-5"
          }`}
        >
          {seekRipple.seconds > 0 ? `+${seekRipple.seconds}s` : `${seekRipple.seconds}s`}
        </div>
      ) : null}
    </div>
  );
}
