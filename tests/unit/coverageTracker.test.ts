import { describe, expect, it } from "vitest";
import {
  PlaybackCoverageTracker,
  computeCoveragePercent,
  mergePlayedRanges,
  sumPlayedSeconds,
} from "@/lib/shorts/coverageTracker";

describe("PlaybackCoverageTracker (80% real playback integrity)", () => {
  it("merges contiguous ranges cleanly and never double-counts rewatches", () => {
    const merged = mergePlayedRanges(
      [
        [0, 10],
        [4, 12],
        [12.1, 18],
        [25, 30],
      ],
      30
    );
    expect(merged).toEqual([
      [0, 18],
      [25, 30],
    ]);
    expect(sumPlayedSeconds(merged)).toBe(23);
    expect(computeCoveragePercent(merged, 30)).toBe(77);
  });

  it("ignores forward seeks and scrubbing to 90%", () => {
    const tracker = new PlaybackCoverageTracker([], 30);

    // Watch 0 -> 2s at 1x over 2s wall time
    tracker.recordSample(0, true, 1, 1000);
    tracker.recordSample(2, true, 1, 3000);

    // Scrub straight from 2s -> 27s (90% position): jump must NOT count 2..27!
    tracker.recordSample(27, true, 1, 3500);
    // Watch final 27 -> 29s over 2s wall time
    tracker.recordSample(29, true, 1, 5500);

    expect(tracker.getCoveredSeconds()).toBeCloseTo(4, 1);
    expect(tracker.getCoveragePercent()).toBe(13); // 4/30 = 13%, NOT 97%!
  });

  it("counts 2x playback coverage accurately when elapsed wall time supports 2x rate", () => {
    const tracker = new PlaybackCoverageTracker([], 20);
    let wall = 1000;
    tracker.recordSample(0, true, 2, wall);
    // 8 wall seconds at 2x speed = 16 media seconds = 80% coverage!
    for (let step = 1; step <= 8; step++) {
      wall += 1000;
      tracker.recordSample(step * 2, true, 2, wall);
    }

    expect(tracker.getCoveredSeconds()).toBe(16);
    expect(tracker.getCoveragePercent()).toBe(80);
    expect(tracker.flushPendingRanges()).toEqual([[0, 16]]);
  });
});
