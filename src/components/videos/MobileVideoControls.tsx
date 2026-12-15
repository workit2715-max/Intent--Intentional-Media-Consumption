"use client";

import * as React from "react";
import {
  FullscreenEnterIcon,
  FullscreenExitIcon,
  PauseIcon,
  PlayTriangleIcon,
  VolumeOffIcon,
  VolumeOnIcon,
} from "@/components/ui/Icons";
import type {
  DailyVideoMetrics,
  DailyVideoPlayerHandle,
  DailyVideoPlayerState,
} from "@/components/videos/DailyVideoPlayer";

interface MobileVideoControlsProps {
  playbackState: DailyVideoPlayerState;
  metrics: DailyVideoMetrics;
  playerRef: React.MutableRefObject<DailyVideoPlayerHandle | null>;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
}

function formatMediaTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const rounded = Math.floor(seconds);
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function MobileVideoControls({
  playbackState,
  metrics,
  playerRef,
  isFullscreen,
  onToggleFullscreen,
}: MobileVideoControlsProps) {
  const [draggingValue, setDraggingValue] = React.useState<number | null>(null);
  const draggingRef = React.useRef(false);
  const [speedOpen, setSpeedOpen] = React.useState(false);

  const safeDuration = Math.max(0, metrics.duration);
  const displayTime = draggingValue !== null ? draggingValue : Math.min(metrics.currentTime, safeDuration || metrics.currentTime);
  const playedPct = safeDuration > 0 ? Math.min(100, (displayTime / safeDuration) * 100) : 0;
  const bufferedPct = Math.min(100, Math.max(playedPct, metrics.bufferedFraction * 100));

  const rates = metrics.availableRates.length > 0 ? metrics.availableRates : [1];
  const canSeek = safeDuration > 0;

  return (
    <div
      data-vaul-no-drag
      data-testid="mobile-video-custom-controls"
      className="flex flex-col gap-gutter-xs rounded-lg border border-light-outline-variant dark:border-dark-outline-variant bg-light-videos-cream-bg/95 dark:bg-dark-videos-cream-bg/95 p-gutter-sm touch-auto"
    >
      {/* Draggable seek slider with 44px touch target */}
      <div className="flex flex-col gap-0.5">
        <div className="relative min-h-[44px] flex items-center">
          <div
            aria-hidden="true"
            className="w-full h-2 rounded-full bg-light-videos-amber-tint dark:bg-dark-videos-amber-tint overflow-hidden relative"
          >
            <div
              className="absolute inset-y-0 left-0 bg-light-videos-gold/30 dark:bg-dark-videos-gold/30 rounded-full"
              style={{ width: `${bufferedPct}%` }}
            />
            <div
              className="absolute inset-y-0 left-0 bg-light-videos-gold dark:bg-dark-videos-gold rounded-full"
              style={{ width: `${playedPct}%` }}
            />
          </div>
          <input
            type="range"
            aria-label="Seek video position"
            data-vaul-no-drag
            min={0}
            max={safeDuration > 0 ? safeDuration : 100}
            step={0.5}
            value={safeDuration > 0 ? displayTime : 0}
            disabled={!canSeek}
            onPointerDown={() => {
              draggingRef.current = true;
              setDraggingValue(displayTime);
            }}
            onTouchStart={() => {
              draggingRef.current = true;
              setDraggingValue(displayTime);
            }}
            onChange={(e) => {
              const val = Number(e.target.value);
              if (draggingRef.current) {
                setDraggingValue(val);
              } else {
                setDraggingValue(null);
                playerRef.current?.seekTo(val);
              }
            }}
            onPointerUp={(e) => {
              if (draggingRef.current) {
                draggingRef.current = false;
                const val = draggingValue ?? Number(e.currentTarget.value);
                playerRef.current?.seekTo(val);
                setDraggingValue(null);
              }
            }}
            onTouchEnd={(e) => {
              if (draggingRef.current) {
                draggingRef.current = false;
                const val = draggingValue ?? Number(e.currentTarget.value);
                playerRef.current?.seekTo(val);
                setDraggingValue(null);
              }
            }}
            onPointerCancel={() => {
              draggingRef.current = false;
              setDraggingValue(null);
            }}
            onKeyUp={(e) => {
              if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                draggingRef.current = false;
                playerRef.current?.seekTo(Number((e.target as HTMLInputElement).value));
                setDraggingValue(null);
              }
            }}
            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer touch-pan-x"
          />
        </div>

        <div className="flex items-center justify-between px-1">
          <span
            data-testid="video-current-time"
            className="font-mono text-mono-sm tabular-nums text-light-videos-brown-ink dark:text-dark-videos-brown-ink"
          >
            {formatMediaTime(displayTime)}
          </span>
          <span
            data-testid="video-total-time"
            className="font-mono text-mono-sm tabular-nums text-light-videos-brown-muted dark:text-dark-videos-brown-muted"
          >
            {formatMediaTime(safeDuration)}
          </span>
        </div>
      </div>

      {/* Tactile 44px touch buttons: Play/Pause, -10s, +10s, Mute, Speed, Fullscreen */}
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            aria-pressed={playbackState.status === "playing" || playbackState.status === "buffering"}
            onClick={() => playerRef.current?.togglePlay()}
            className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-full bg-light-videos-gold text-light-on-videos-gold dark:bg-dark-videos-gold dark:text-dark-on-videos-gold px-3.5 font-label text-label-md"
          >
            {playbackState.status === "playing" ? (
              <>
                <PauseIcon size={16} />
                <span>Pause</span>
              </>
            ) : playbackState.status === "buffering" ? (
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
            aria-label="Back 10 seconds"
            onClick={() => playerRef.current?.seekBy(-10)}
            className="min-h-[44px] min-w-[44px] px-2.5 inline-flex items-center justify-center rounded-full border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm text-light-videos-brown-ink dark:text-dark-videos-brown-ink"
          >
            -10s
          </button>

          <button
            type="button"
            aria-label="Forward 10 seconds"
            onClick={() => playerRef.current?.seekBy(10)}
            className="min-h-[44px] min-w-[44px] px-2.5 inline-flex items-center justify-center rounded-full border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm text-light-videos-brown-ink dark:text-dark-videos-brown-ink"
          >
            +10s
          </button>
        </div>

        <div className="flex items-center gap-1.5 relative">
          <button
            type="button"
            aria-label={metrics.isMuted ? "Unmute video" : "Mute video"}
            aria-pressed={metrics.isMuted}
            onClick={() => playerRef.current?.toggleMute()}
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full border border-light-outline-variant dark:border-dark-outline-variant text-light-videos-brown-ink dark:text-dark-videos-brown-ink"
          >
            {metrics.isMuted ? <VolumeOffIcon size={18} /> : <VolumeOnIcon size={18} />}
          </button>

          <div className="relative">
            <button
              type="button"
              aria-label={`Playback speed ${metrics.playbackRate}x`}
              aria-expanded={speedOpen}
              onClick={() => setSpeedOpen((open) => !open)}
              className="min-h-[44px] min-w-[44px] px-2.5 inline-flex items-center justify-center rounded-full border border-light-outline-variant dark:border-dark-outline-variant font-mono text-mono-sm text-light-videos-brown-ink dark:text-dark-videos-brown-ink"
            >
              {metrics.playbackRate}x
            </button>

            {speedOpen ? (
              <div
                role="menu"
                aria-label="Playback speed options"
                className="absolute right-0 bottom-12 z-20 min-w-[84px] rounded-lg border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-low p-1 shadow-lg flex flex-col gap-0.5"
              >
                {rates.map((rate) => {
                  const selected = Math.abs(metrics.playbackRate - rate) < 0.01;
                  return (
                    <button
                      key={rate}
                      type="button"
                      role="menuitemradio"
                      aria-checked={selected}
                      onClick={() => {
                        playerRef.current?.setPlaybackRate(rate);
                        setSpeedOpen(false);
                      }}
                      className={`min-h-[38px] px-3 rounded-md font-mono text-mono-sm text-left transition-colors ${
                        selected
                          ? "bg-light-videos-gold text-light-on-videos-gold dark:bg-dark-videos-gold dark:text-dark-on-videos-gold"
                          : "text-light-videos-brown-ink dark:text-dark-videos-brown-ink hover:bg-light-videos-amber-tint/60 dark:hover:bg-dark-videos-amber-tint/60"
                      }`}
                    >
                      {rate}x
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>

          <button
            type="button"
            aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
            aria-pressed={isFullscreen}
            onClick={onToggleFullscreen}
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full border border-light-outline-variant dark:border-dark-outline-variant text-light-videos-brown-ink dark:text-dark-videos-brown-ink"
          >
            {isFullscreen ? <FullscreenExitIcon size={18} /> : <FullscreenEnterIcon size={18} />}
          </button>
        </div>
      </div>
    </div>
  );
}
