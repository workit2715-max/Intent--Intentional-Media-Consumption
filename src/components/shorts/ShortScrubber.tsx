"use client";

import * as React from "react";
import { formatTimeMmSs } from "@/lib/shorts/coverageTracker";

interface ShortScrubberProps {
  currentTime: number;
  duration: number;
  bufferedFraction: number;
  onSeekCommit: (seconds: number) => void;
}

export function ShortScrubber({
  currentTime,
  duration,
  bufferedFraction,
  onSeekCommit,
}: ShortScrubberProps) {
  const trackRef = React.useRef<HTMLDivElement | null>(null);
  const [draggingTime, setDraggingTime] = React.useState<number | null>(null);

  const safeDuration = Math.max(1, duration);
  const activeTime = draggingTime !== null ? draggingTime : currentTime;
  const playedPct = Math.min(100, Math.max(0, (activeTime / safeDuration) * 100));
  const bufferedPct = Math.min(100, Math.max(playedPct, bufferedFraction * 100));

  const computeTimeFromClientX = (clientX: number): number => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return activeTime;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return ratio * safeDuration;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraggingTime(computeTimeFromClientX(e.clientX));
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingTime === null) return;
    setDraggingTime(computeTimeFromClientX(e.clientX));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingTime === null) return;
    const finalSec = computeTimeFromClientX(e.clientX);
    setDraggingTime(null);
    onSeekCommit(finalSec);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
      e.preventDefault();
      onSeekCommit(Math.max(0, activeTime - 5));
    } else if (e.key === "ArrowRight" || e.key === "ArrowUp") {
      e.preventDefault();
      onSeekCommit(Math.min(safeDuration, activeTime + 5));
    }
  };

  return (
    <div className="w-full flex items-center gap-2.5 min-w-0">
      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-label="Seek video position"
        aria-valuemin={0}
        aria-valuemax={Math.round(safeDuration)}
        aria-valuenow={Math.round(activeTime)}
        aria-valuetext={`${formatTimeMmSs(activeTime)} of ${formatTimeMmSs(duration)}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={() => setDraggingTime(null)}
        onKeyDown={handleKeyDown}
        className="relative flex-1 min-h-[44px] flex items-center cursor-pointer touch-none select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-shorts-coral dark:focus-visible:ring-dark-shorts-coral rounded-sm"
      >
        {draggingTime !== null ? (
          <div
            style={{ left: `${playedPct}%` }}
            className="absolute -top-6 -translate-x-1/2 rounded-sm bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary px-1.5 py-0.5 font-mono text-mono-sm tabular-nums pointer-events-none shadow-sm"
          >
            {formatTimeMmSs(draggingTime)}
          </div>
        ) : null}

        <div className="relative w-full h-1.5 rounded-full bg-light-surface-container-highest dark:bg-dark-surface-container-highest overflow-hidden">
          <div
            style={{ width: `${bufferedPct}%` }}
            className="absolute inset-y-0 left-0 bg-light-on-surface/20 dark:bg-dark-on-surface/25"
          />
          <div
            style={{ width: `${playedPct}%` }}
            className="absolute inset-y-0 left-0 bg-light-shorts-coral dark:bg-dark-shorts-coral"
          />
        </div>

        <span
          style={{ left: `${playedPct}%` }}
          className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-3.5 h-3.5 rounded-full bg-light-shorts-coral dark:bg-dark-shorts-coral shadow-sm pointer-events-none"
        />
      </div>

      <span className="font-mono text-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0">
        {formatTimeMmSs(activeTime)} / {formatTimeMmSs(duration)}
      </span>
    </div>
  );
}
