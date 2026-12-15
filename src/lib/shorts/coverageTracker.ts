export type TimeRange = [number, number];

/**
 * Normalizes and coalesces [start, end] playback segments without inflating gaps
 * skipped by seeks or fast-forward jumps.
 */
export function mergePlayedRanges(
  ranges: ReadonlyArray<TimeRange>,
  maxDurationSeconds: number
): TimeRange[] {
  if (!Number.isFinite(maxDurationSeconds) || maxDurationSeconds <= 0) {
    return [];
  }

  const normalized = ranges
    .map(([s, e]): TimeRange => [
      Math.max(0, Math.min(maxDurationSeconds, s)),
      Math.max(0, Math.min(maxDurationSeconds, e)),
    ])
    .filter(([s, e]) => Number.isFinite(s) && Number.isFinite(e) && e > s)
    .sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));

  const merged: TimeRange[] = [];
  for (const [s, e] of normalized) {
    const last = merged[merged.length - 1];
    if (!last || s > last[1] + 0.25) {
      merged.push([Number(s.toFixed(2)), Number(e.toFixed(2))]);
    } else {
      last[1] = Number(Math.max(last[1], e).toFixed(2));
    }
  }
  return merged;
}

export function sumPlayedSeconds(ranges: ReadonlyArray<TimeRange>): number {
  let total = 0;
  for (const [s, e] of ranges) {
    if (e > s) total += e - s;
  }
  return Number(total.toFixed(2));
}

export function computeCoveragePercent(
  ranges: ReadonlyArray<TimeRange>,
  durationSeconds: number
): number {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return 0;
  const covered = sumPlayedSeconds(ranges);
  return Math.min(100, Math.max(0, Math.round((covered / durationSeconds) * 100)));
}

export function formatTimeMmSs(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

/**
 * Stateful tracker that distinguishes real playback from forward/backward seeks.
 */
export class PlaybackCoverageTracker {
  private merged: TimeRange[];
  private pendingDelta: TimeRange[] = [];
  private lastSampleMediaSec: number | null = null;
  private lastSampleWallMs: number | null = null;
  private durationSec: number;

  constructor(initialRanges: ReadonlyArray<TimeRange> = [], durationSec = 0) {
    this.durationSec = Math.max(0, durationSec);
    this.merged =
      this.durationSec > 0 ? mergePlayedRanges(initialRanges, this.durationSec) : [];
  }

  public setDuration(durationSec: number): void {
    if (Number.isFinite(durationSec) && durationSec > 0) {
      this.durationSec = durationSec;
      this.merged = mergePlayedRanges(this.merged, this.durationSec);
    }
  }

  public resetCursor(newMediaSec: number | null = null, wallNowMs = Date.now()): void {
    this.lastSampleMediaSec = newMediaSec;
    this.lastSampleWallMs = newMediaSec !== null ? wallNowMs : null;
  }

  /**
   * Records a continuous playback sample ONLY if time moved forward continuously
   * within plausible elapsed wall time * playbackRate (ignoring jumped seeks).
   */
  public recordSample(
    currentMediaSec: number,
    isPlaying: boolean,
    playbackRate: number,
    wallNowMs = Date.now()
  ): void {
    if (!Number.isFinite(currentMediaSec) || currentMediaSec < 0) return;

    if (!isPlaying) {
      this.lastSampleMediaSec = currentMediaSec;
      this.lastSampleWallMs = wallNowMs;
      return;
    }

    if (this.lastSampleMediaSec !== null && this.lastSampleWallMs !== null) {
      const mediaDelta = currentMediaSec - this.lastSampleMediaSec;
      const wallElapsedSec = Math.max(0.05, (wallNowMs - this.lastSampleWallMs) / 1000);
      const maxContinuousAdvance = Math.max(0.5, wallElapsedSec * Math.max(1, playbackRate) + 1.25);

      if (mediaDelta > 0.05 && mediaDelta <= maxContinuousAdvance) {
        const seg: TimeRange = [this.lastSampleMediaSec, currentMediaSec];
        const cap = Math.max(this.durationSec, currentMediaSec);
        this.merged = mergePlayedRanges([...this.merged, seg], cap);
        this.pendingDelta = mergePlayedRanges([...this.pendingDelta, seg], cap);
      }
      // If mediaDelta > maxContinuousAdvance or < 0, a seek occurred: gap is skipped intentionally.
    }

    this.lastSampleMediaSec = currentMediaSec;
    this.lastSampleWallMs = wallNowMs;
  }

  public getCoveredSeconds(): number {
    return sumPlayedSeconds(this.merged);
  }

  public getCoveragePercent(): number {
    return computeCoveragePercent(this.merged, this.durationSec);
  }

  public flushPendingRanges(): TimeRange[] {
    if (this.pendingDelta.length === 0) return [];
    const copy = this.pendingDelta.map(([s, e]): TimeRange => [s, e]);
    this.pendingDelta = [];
    return copy;
  }
}
