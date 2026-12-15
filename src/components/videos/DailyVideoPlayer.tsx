"use client";

import * as React from "react";
import {
  mapYoutubePlayerErrorReason,
  resolveVideoPlaybackSpec,
  type VideoPlaybackSpec,
} from "@/lib/videos/embedConfig";
import { loadYouTubeIframeApi, type YTPlayerInstance } from "@/lib/youtube/iframeApi";
import type { DailyVideoSelection } from "@/types/intent";

export type DailyVideoPlayerStatus =
  | "idle"
  | "ready"
  | "buffering"
  | "playing"
  | "paused"
  | "ended"
  | "unsupported";

export interface DailyVideoPlayerState {
  status: DailyVideoPlayerStatus;
  errorCode?: number;
  unsupportedReason?: string;
}

export interface DailyVideoMetrics {
  currentTime: number;
  duration: number;
  bufferedFraction: number;
  isMuted: boolean;
  playbackRate: number;
  availableRates: number[];
}

export interface DailyVideoPlayerHandle {
  play: () => void;
  pause: () => void;
  togglePlay: () => void;
  seekTo: (seconds: number) => void;
  seekBy: (deltaSeconds: number) => void;
  toggleMute: () => void;
  setPlaybackRate: (rate: number) => void;
  tryNativeVideoFullscreen: () => boolean;
  destroy: () => void;
}

interface DailyVideoPlayerProps {
  selection: DailyVideoSelection;
  autoplayOnMount?: boolean;
  /** "custom" passes controls=0 to YouTube so our 44px touch bar renders with zero UI collision. */
  controlsMode?: "youtube" | "custom";
  /** Prevents hidden CSS breakpoints from mounting duplicate YouTube players. */
  active?: boolean;
  playerRef?: React.MutableRefObject<DailyVideoPlayerHandle | null>;
  onPlaybackChange?: (next: DailyVideoPlayerState) => void;
  onMetricsChange?: (metrics: DailyVideoMetrics) => void;
}

const DEFAULT_METRICS: DailyVideoMetrics = {
  currentTime: 0,
  duration: 0,
  bufferedFraction: 0,
  isMuted: false,
  playbackRate: 1,
  availableRates: [1],
};

export function DailyVideoPlayer({
  selection,
  autoplayOnMount = false,
  controlsMode = "youtube",
  active = true,
  playerRef,
  onPlaybackChange,
  onMetricsChange,
}: DailyVideoPlayerProps) {
  const spec = React.useMemo<VideoPlaybackSpec>(
    () =>
      resolveVideoPlaybackSpec({
        url: selection.url,
        embed_url: selection.embed_url,
        provider: selection.provider,
        is_embeddable: selection.is_embeddable,
        unsupported_reason: selection.unsupported_reason,
      }),
    [
      selection.embed_url,
      selection.is_embeddable,
      selection.provider,
      selection.unsupported_reason,
      selection.url,
    ]
  );

  const hostRef = React.useRef<HTMLDivElement | null>(null);
  const videoElRef = React.useRef<HTMLVideoElement | null>(null);
  const ytPlayerRef = React.useRef<YTPlayerInstance | null>(null);
  const statusRef = React.useRef<DailyVideoPlayerStatus>(
    spec.kind === "unsupported" ? "unsupported" : "idle"
  );
  const metricsRef = React.useRef<DailyVideoMetrics>({ ...DEFAULT_METRICS });
  const wantPlayRef = React.useRef<boolean>(autoplayOnMount);
  const callbacksRef = React.useRef({ onPlaybackChange, onMetricsChange });
  callbacksRef.current = { onPlaybackChange, onMetricsChange };

  const [runtimeUnsupported, setRuntimeUnsupported] = React.useState<{
    code?: number;
    reason: string;
  } | null>(() =>
    spec.kind === "unsupported"
      ? { reason: spec.unsupportedReason ?? "Embedded playback is not supported for this link." }
      : null
  );

  const setAndNotifyState = React.useCallback((next: DailyVideoPlayerState) => {
    statusRef.current = next.status;
    callbacksRef.current.onPlaybackChange?.(next);
  }, []);

  const emitMetrics = React.useCallback((patch: Partial<DailyVideoMetrics>) => {
    metricsRef.current = { ...metricsRef.current, ...patch };
    callbacksRef.current.onMetricsChange?.(metricsRef.current);
  }, []);

  React.useEffect(() => {
    wantPlayRef.current = autoplayOnMount;
    metricsRef.current = { ...DEFAULT_METRICS };
    callbacksRef.current.onMetricsChange?.(metricsRef.current);
    if (spec.kind === "unsupported") {
      const reason = spec.unsupportedReason ?? "Embedded playback is unsupported for this video.";
      setRuntimeUnsupported({ reason });
      setAndNotifyState({ status: "unsupported", unsupportedReason: reason });
      return;
    }
    setRuntimeUnsupported(null);
    setAndNotifyState({ status: "idle" });
  }, [autoplayOnMount, selection.id, setAndNotifyState, spec.kind, spec.unsupportedReason]);

  React.useEffect(() => {
    if (!active || spec.kind !== "youtube" || !spec.youtubeVideoId || !spec.embedSrc) {
      return;
    }

    const host = hostRef.current;
    if (!host) return;

    let cancelled = false;
    let localPlayer: YTPlayerInstance | null = null;
    let pollTimer: number | null = null;

    host.innerHTML = "";

    const iframeUrl = new URL(spec.embedSrc);
    iframeUrl.searchParams.set("autoplay", autoplayOnMount ? "1" : "0");
    iframeUrl.searchParams.set("playsinline", "1");
    iframeUrl.searchParams.set("rel", "0");
    iframeUrl.searchParams.set("enablejsapi", "1");
    iframeUrl.searchParams.set("controls", controlsMode === "custom" ? "0" : "1");
    if (controlsMode === "custom") {
      iframeUrl.searchParams.set("modestbranding", "1");
    }
    iframeUrl.searchParams.set("origin", window.location.origin);

    const prebuiltIframe = document.createElement("iframe");
    prebuiltIframe.title = selection.title;
    prebuiltIframe.className = "w-full h-full rounded-lg border-0 bg-dark-surface pointer-events-auto touch-auto";
    prebuiltIframe.setAttribute("allow", spec.allow);
    prebuiltIframe.setAttribute("sandbox", spec.sandbox);
    prebuiltIframe.setAttribute("referrerpolicy", spec.referrerPolicy);
    prebuiltIframe.referrerPolicy = spec.referrerPolicy;
    prebuiltIframe.allowFullscreen = true;
    prebuiltIframe.src = iframeUrl.toString();
    host.appendChild(prebuiltIframe);

    const readYtSnapshot = (player: YTPlayerInstance) => {
      try {
        const cur = Number(player.getCurrentTime?.() ?? 0);
        const dur = Number(player.getDuration?.() ?? 0);
        const frac = Number(player.getVideoLoadedFraction?.() ?? 0);
        const muted = Boolean(player.isMuted?.());
        const rate = Number(player.getPlaybackRate?.() ?? 1);
        emitMetrics({
          currentTime: Number.isFinite(cur) && cur >= 0 ? cur : metricsRef.current.currentTime,
          duration: Number.isFinite(dur) && dur > 0 ? dur : metricsRef.current.duration,
          bufferedFraction: Number.isFinite(frac) ? Math.max(0, Math.min(1, frac)) : 0,
          isMuted: muted,
          playbackRate: Number.isFinite(rate) && rate > 0 ? rate : metricsRef.current.playbackRate,
        });
      } catch {
        // Player may be mid-swap
      }
    };

    const destroyPlayer = () => {
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
        pollTimer = null;
      }
      try {
        localPlayer?.stopVideo?.();
      } catch {
        // Ignore teardown race
      }
      try {
        localPlayer?.destroy();
      } catch {
        // Ignore teardown race
      }
      localPlayer = null;
      ytPlayerRef.current = null;
      if (host) {
        host.innerHTML = "";
      }
    };

    void loadYouTubeIframeApi()
      .then((YT) => {
        if (cancelled || !hostRef.current) return;

        localPlayer = new YT.Player(prebuiltIframe as unknown as HTMLElement, {
          events: {
            onReady: (event) => {
              if (cancelled) {
                try {
                  event.target.destroy();
                } catch {
                  // Ignore
                }
                return;
              }
              ytPlayerRef.current = event.target;

              let availableRates: number[] = [1];
              try {
                const rawRates = event.target.getAvailablePlaybackRates?.() ?? [];
                if (rawRates.length > 0) availableRates = rawRates;
              } catch {
                availableRates = [1];
              }
              emitMetrics({ availableRates });
              readYtSnapshot(event.target);

              if (pollTimer !== null) window.clearInterval(pollTimer);
              pollTimer = window.setInterval(() => {
                if (!cancelled && ytPlayerRef.current) {
                  readYtSnapshot(ytPlayerRef.current);
                }
              }, 250);

              setAndNotifyState({ status: "ready" });

              if (wantPlayRef.current) {
                try {
                  event.target.unMute();
                } catch {
                  // Ignore mute state error
                }
                try {
                  event.target.playVideo();
                } catch {
                  // If blocked by browser policy without gesture, user can tap Play again
                }
              }
            },
            onStateChange: (event) => {
              if (cancelled) return;
              readYtSnapshot(event.target);
              if (event.data === 1) {
                wantPlayRef.current = false;
                setAndNotifyState({ status: "playing" });
              } else if (event.data === 2) {
                setAndNotifyState({ status: "paused" });
              } else if (event.data === 0) {
                setAndNotifyState({ status: "ended" });
              } else if (event.data === 3) {
                setAndNotifyState({ status: "buffering" });
              }
            },
            onPlaybackRateChange: (event) => {
              if (cancelled) return;
              const rate = Number(event?.data ?? 1);
              if (Number.isFinite(rate) && rate > 0) {
                emitMetrics({ playbackRate: rate });
              }
            },
            onError: (event) => {
              if (cancelled) return;
              const code = Number(event?.data ?? 0);
              const reason = mapYoutubePlayerErrorReason(code);
              destroyPlayer();
              setRuntimeUnsupported({ code, reason });
              setAndNotifyState({
                status: "unsupported",
                errorCode: code,
                unsupportedReason: reason,
              });
            },
          },
        });
      })
      .catch(() => {
        if (!cancelled) {
          setAndNotifyState({ status: "ready" });
        }
      });

    return () => {
      cancelled = true;
      destroyPlayer();
    };
  }, [
    active,
    autoplayOnMount,
    controlsMode,
    emitMetrics,
    selection.id,
    selection.title,
    setAndNotifyState,
    spec.allow,
    spec.embedSrc,
    spec.kind,
    spec.referrerPolicy,
    spec.sandbox,
    spec.youtubeVideoId,
  ]);

  React.useImperativeHandle(
    playerRef,
    () => ({
      play: () => {
        if (runtimeUnsupported) return;
        wantPlayRef.current = true;
        if (statusRef.current !== "playing") {
          setAndNotifyState({ status: "buffering" });
        }
        if (spec.kind === "direct_media") {
          void videoElRef.current?.play().catch(() => {});
          return;
        }
        const player = ytPlayerRef.current;
        if (!player) return;
        try {
          player.unMute();
          emitMetrics({ isMuted: false });
        } catch {
          // Ignore
        }
        try {
          player.playVideo();
        } catch {
          // Ignore
        }
      },
      pause: () => {
        wantPlayRef.current = false;
        if (statusRef.current === "buffering") {
          setAndNotifyState({ status: "paused" });
        }
        if (spec.kind === "direct_media") {
          videoElRef.current?.pause();
          return;
        }
        try {
          ytPlayerRef.current?.pauseVideo();
        } catch {
          // Ignore
        }
      },
      togglePlay: () => {
        if (runtimeUnsupported) return;
        if (spec.kind === "direct_media") {
          const el = videoElRef.current;
          if (!el) return;
          if (el.paused) {
            setAndNotifyState({ status: "buffering" });
            void el.play().catch(() => {});
          } else {
            el.pause();
          }
          return;
        }
        const isCurrentlyPlaying = statusRef.current === "playing";
        const player = ytPlayerRef.current;
        if (isCurrentlyPlaying) {
          wantPlayRef.current = false;
          try {
            player?.pauseVideo();
          } catch {
            // Ignore
          }
        } else {
          wantPlayRef.current = true;
          setAndNotifyState({ status: "buffering" });
          if (!player) return;
          try {
            player.unMute();
            emitMetrics({ isMuted: false });
          } catch {
            // Ignore
          }
          try {
            player.playVideo();
          } catch {
            // Ignore
          }
        }
      },
      seekTo: (seconds: number) => {
        if (runtimeUnsupported) return;
        const dur = metricsRef.current.duration;
        const clamped =
          dur > 0 ? Math.max(0, Math.min(dur, seconds)) : Math.max(0, seconds);
        emitMetrics({ currentTime: clamped });

        if (spec.kind === "direct_media" && videoElRef.current) {
          videoElRef.current.currentTime = clamped;
          return;
        }
        try {
          ytPlayerRef.current?.seekTo(clamped, true);
        } catch {
          // Ignore
        }
      },
      seekBy: (deltaSeconds: number) => {
        if (runtimeUnsupported) return;
        const player = ytPlayerRef.current;
        let cur = metricsRef.current.currentTime;
        let dur = metricsRef.current.duration;

        if (spec.kind === "direct_media" && videoElRef.current) {
          cur = videoElRef.current.currentTime;
          dur = videoElRef.current.duration || dur;
          const next = dur > 0 ? Math.max(0, Math.min(dur, cur + deltaSeconds)) : Math.max(0, cur + deltaSeconds);
          videoElRef.current.currentTime = next;
          emitMetrics({ currentTime: next });
          return;
        }

        if (player) {
          try {
            const pCur = player.getCurrentTime?.();
            const pDur = player.getDuration?.();
            if (Number.isFinite(pCur)) cur = pCur;
            if (Number.isFinite(pDur) && pDur > 0) dur = pDur;
          } catch {
            // Ignore
          }
        }
        const next = dur > 0 ? Math.max(0, Math.min(dur, cur + deltaSeconds)) : Math.max(0, cur + deltaSeconds);
        emitMetrics({ currentTime: next });
        try {
          player?.seekTo(next, true);
        } catch {
          // Ignore
        }
      },
      toggleMute: () => {
        if (runtimeUnsupported) return;
        if (spec.kind === "direct_media" && videoElRef.current) {
          videoElRef.current.muted = !videoElRef.current.muted;
          emitMetrics({ isMuted: videoElRef.current.muted });
          return;
        }
        const player = ytPlayerRef.current;
        if (!player) return;
        try {
          const currentlyMuted = player.isMuted?.() ?? metricsRef.current.isMuted;
          if (currentlyMuted) {
            player.unMute();
            emitMetrics({ isMuted: false });
          } else {
            player.mute();
            emitMetrics({ isMuted: true });
          }
        } catch {
          // Ignore
        }
      },
      setPlaybackRate: (rate: number) => {
        if (runtimeUnsupported) return;
        if (spec.kind === "direct_media" && videoElRef.current) {
          videoElRef.current.playbackRate = rate;
          emitMetrics({ playbackRate: rate });
          return;
        }
        try {
          ytPlayerRef.current?.setPlaybackRate(rate);
          emitMetrics({ playbackRate: rate });
        } catch {
          // Ignore
        }
      },
      tryNativeVideoFullscreen: () => {
        const el = videoElRef.current as
          | (HTMLVideoElement & { webkitEnterFullscreen?: () => void })
          | null;
        if (el && typeof el.webkitEnterFullscreen === "function") {
          try {
            el.webkitEnterFullscreen();
            return true;
          } catch {
            return false;
          }
        }
        return false;
      },
      destroy: () => {
        wantPlayRef.current = false;
        try {
          ytPlayerRef.current?.stopVideo?.();
        } catch {
          // Ignore
        }
        try {
          ytPlayerRef.current?.destroy();
        } catch {
          // Ignore
        }
        ytPlayerRef.current = null;
        if (hostRef.current) {
          hostRef.current.innerHTML = "";
        }
        if (videoElRef.current) {
          videoElRef.current.pause();
        }
      },
    }),
    [emitMetrics, runtimeUnsupported, setAndNotifyState, spec.kind]
  );

  if (!active) {
    return null;
  }

  if (runtimeUnsupported || spec.kind === "unsupported") {
    return (
      <div
        role="status"
        data-testid="video-unsupported-fallback"
        data-vaul-no-drag
        className="w-full h-full rounded-lg border border-light-videos-gold/40 dark:border-dark-videos-gold/40 bg-light-videos-amber-tint/70 dark:bg-dark-videos-amber-tint/60 p-gutter-md flex flex-col items-center justify-center text-center gap-gutter-sm"
      >
        <p className="font-title text-title-md text-light-videos-brown-ink dark:text-dark-videos-brown-ink">
          Unsupported embed
        </p>
        <p className="font-body text-body-sm text-light-videos-brown-muted dark:text-dark-videos-brown-muted max-w-[36ch]">
          {runtimeUnsupported?.reason ??
            spec.unsupportedReason ??
            "This video cannot play inside Intent."}
        </p>
        <a
          href={spec.openUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="min-h-[44px] inline-flex items-center justify-center rounded-full bg-light-videos-gold text-light-on-videos-gold dark:bg-dark-videos-gold dark:text-dark-on-videos-gold px-gutter-lg py-gutter-xs font-label text-label-md transition-opacity hover:opacity-90"
        >
          {spec.openButtonLabel}
        </a>
      </div>
    );
  }

  if (spec.kind === "direct_media" && spec.embedSrc) {
    return (
      <div data-vaul-no-drag className="w-full h-full pointer-events-auto touch-auto">
        <video
          ref={videoElRef}
          src={spec.embedSrc}
          controls={controlsMode !== "custom"}
          playsInline
          autoPlay={autoplayOnMount}
          onLoadedMetadata={(e) => {
            const v = e.currentTarget;
            emitMetrics({
              duration: Number.isFinite(v.duration) ? v.duration : 0,
              availableRates: [0.5, 0.75, 1, 1.25, 1.5, 2],
              isMuted: v.muted,
              playbackRate: v.playbackRate,
            });
          }}
          onTimeUpdate={(e) => {
            const v = e.currentTarget;
            emitMetrics({ currentTime: v.currentTime });
          }}
          onPlay={() => setAndNotifyState({ status: "playing" })}
          onPause={() => setAndNotifyState({ status: "paused" })}
          onEnded={() => setAndNotifyState({ status: "ended" })}
          onError={() => {
            const reason = "Direct video stream failed to load or decode.";
            setRuntimeUnsupported({ reason });
            setAndNotifyState({ status: "unsupported", unsupportedReason: reason });
          }}
          className="w-full h-full rounded-lg bg-dark-surface object-contain"
        />
      </div>
    );
  }

  if (spec.kind === "provider_iframe" && spec.embedSrc) {
    return (
      <div data-vaul-no-drag className="w-full h-full pointer-events-auto touch-auto">
        <iframe
          src={spec.embedSrc}
          title={selection.title}
          sandbox={spec.sandbox}
          allow={spec.allow}
          referrerPolicy={spec.referrerPolicy}
          allowFullScreen
          className="w-full h-full rounded-lg border-0 bg-dark-surface pointer-events-auto touch-auto"
        />
      </div>
    );
  }

  return (
    <div
      ref={hostRef}
      data-vaul-no-drag
      data-testid="youtube-video-player-host"
      className="w-full h-full rounded-lg overflow-hidden bg-dark-surface pointer-events-auto touch-auto"
    />
  );
}
