import { describe, expect, it, vi } from "vitest";
import { ServerClock, formatCountdownHms, formatCountdownShort } from "@/lib/clock";

describe("ServerClock & Countdown Formatting", () => {
  it("calibrates offset using performance.now midpoint and ignores browser Date.now drift", async () => {
    const perfSpy = vi.spyOn(performance, "now");
    perfSpy.mockReturnValueOnce(1000); // constructor
    const clock = new ServerClock(1_700_000_000_000);
    expect(clock.isCalibrated()).toBe(true);

    perfSpy.mockReturnValueOnce(2000);
    expect(clock.nowMs()).toBe(1_700_000_001_000);

    // Simulate network sync with 40ms RTT
    perfSpy.mockReturnValueOnce(3000); // before
    perfSpy.mockReturnValueOnce(3040); // after
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ serverNowMs: 1_700_000_050_020 }),
    });

    await clock.sync(mockFetch as unknown as typeof fetch);
    perfSpy.mockReturnValueOnce(4020);
    expect(clock.nowMs()).toBe(1_700_000_051_020);

    perfSpy.mockRestore();
  });

  it("computes remaining milliseconds accurately and clamps at zero", () => {
    const perfSpy = vi.spyOn(performance, "now").mockReturnValue(500);
    const clock = new ServerClock(1_700_000_000_000);

    const futureIso = new Date(1_700_000_065_000).toISOString();
    expect(clock.msRemaining(futureIso)).toBe(65_000);

    const pastIso = new Date(1_699_999_900_000).toISOString();
    expect(clock.msRemaining(pastIso)).toBe(0);
    expect(clock.msRemaining(null)).toBe(0);

    perfSpy.mockRestore();
  });

  it("formats HH:MM:SS and short human countdowns", () => {
    expect(formatCountdownHms(6138 * 1000)).toBe("01:42:18");
    expect(formatCountdownHms(0)).toBe("00:00:00");
    expect(formatCountdownShort(9660 * 1000)).toBe("2h 41m");
    expect(formatCountdownShort(45 * 1000)).toBe("45s");
  });
});
