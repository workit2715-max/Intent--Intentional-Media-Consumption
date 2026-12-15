/**
 * Client-side server-calibrated clock.
 *
 * Computes countdowns as (server_expiry - estimated_server_now) where
 * estimated_server_now = performance.now() + calibratedOffsetMs.
 * Never trusts Date.now() directly after calibration, surviving browser clock
 * tampering, tab sleep, and backgrounding when paired with focus resync.
 */

export interface ClockSample {
  serverNowMs: number;
  perfNowBeforeMs: number;
  perfNowAfterMs: number;
}

export class ServerClock {
  private offsetMs: number;
  private calibrated: boolean;

  constructor(initialServerNowMs?: number) {
    if (typeof initialServerNowMs === "number" && Number.isFinite(initialServerNowMs)) {
      this.offsetMs = initialServerNowMs - this.perfNow();
      this.calibrated = true;
    } else {
      this.offsetMs = Date.now() - this.perfNow();
      this.calibrated = false;
    }
  }

  private perfNow(): number {
    return typeof performance !== "undefined" ? performance.now() : Date.now();
  }

  applySample(sample: ClockSample): void {
    const rtt = Math.max(0, sample.perfNowAfterMs - sample.perfNowBeforeMs);
    const midpointPerf = sample.perfNowBeforeMs + rtt / 2;
    this.offsetMs = sample.serverNowMs - midpointPerf;
    this.calibrated = true;
  }

  setServerNow(serverNowMs: number): void {
    if (Number.isFinite(serverNowMs)) {
      this.offsetMs = serverNowMs - this.perfNow();
      this.calibrated = true;
    }
  }

  async sync(fetchImpl: typeof fetch = fetch): Promise<number> {
    const before = this.perfNow();
    const res = await fetchImpl("/api/time", { cache: "no-store" });
    const after = this.perfNow();
    if (!res.ok) {
      throw new Error(`Failed to sync server clock (${res.status})`);
    }
    const data = (await res.json()) as { serverNowMs: number };
    this.applySample({
      serverNowMs: data.serverNowMs,
      perfNowBeforeMs: before,
      perfNowAfterMs: after,
    });
    return this.nowMs();
  }

  isCalibrated(): boolean {
    return this.calibrated;
  }

  nowMs(): number {
    return Math.round(this.perfNow() + this.offsetMs);
  }

  msRemaining(serverExpiryIso: string | null | undefined): number {
    if (!serverExpiryIso) return 0;
    const expiryMs = Date.parse(serverExpiryIso);
    if (!Number.isFinite(expiryMs)) return 0;
    return Math.max(0, expiryMs - this.nowMs());
  }
}

export function formatCountdownHms(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds].map((v) => String(v).padStart(2, "0")).join(":");
}

export function formatCountdownShort(ms: number): string {
  const totalMinutes = Math.max(0, Math.ceil(ms / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  if (totalSeconds < 60) {
    return `${totalSeconds}s`;
  }
  return `${minutes}m`;
}

export type SharedClockTickReason =
  | "interval"
  | "visibilitychange"
  | "focus"
  | "pageshow"
  | "online";

type ClockTickSubscriber = {
  clock: ServerClock;
  listener: (nowMs: number, reason: SharedClockTickReason) => void;
};

const sharedTickSubscribers = new Set<ClockTickSubscriber>();
let sharedIntervalId: number | null = null;
let sharedEventsBound = false;

function dispatchSharedClockTick(reason: SharedClockTickReason): void {
  for (const sub of [...sharedTickSubscribers]) {
    sub.listener(sub.clock.nowMs(), reason);
  }
}

function handleSharedVisibilityChange(): void {
  if (typeof document !== "undefined" && document.visibilityState === "visible") {
    dispatchSharedClockTick("visibilitychange");
  }
}

function handleSharedFocus(): void {
  dispatchSharedClockTick("focus");
}

function handleSharedPageShow(): void {
  dispatchSharedClockTick("pageshow");
}

function handleSharedOnline(): void {
  dispatchSharedClockTick("online");
}

function ensureSharedTickerStarted(): void {
  if (typeof window === "undefined") return;
  if (sharedIntervalId === null) {
    sharedIntervalId = window.setInterval(() => {
      dispatchSharedClockTick("interval");
    }, 1000);
  }
  if (!sharedEventsBound) {
    sharedEventsBound = true;
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleSharedVisibilityChange);
    }
    window.addEventListener("focus", handleSharedFocus);
    window.addEventListener("pageshow", handleSharedPageShow);
    window.addEventListener("online", handleSharedOnline);
  }
}

function cleanupSharedTickerIfIdle(): void {
  if (sharedTickSubscribers.size > 0 || typeof window === "undefined") return;
  if (sharedIntervalId !== null) {
    window.clearInterval(sharedIntervalId);
    sharedIntervalId = null;
  }
  if (sharedEventsBound) {
    sharedEventsBound = false;
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", handleSharedVisibilityChange);
    }
    window.removeEventListener("focus", handleSharedFocus);
    window.removeEventListener("pageshow", handleSharedPageShow);
    window.removeEventListener("online", handleSharedOnline);
  }
}

/**
 * Subscribes to a singleton shared 1s ticker plus visibilitychange, focus,
 * pageshow, and online wakeups so timers & session expiry checks recover immediately
 * when background tabs are resumed or focused.
 */
export function subscribeSharedClock(
  clock: ServerClock,
  listener: (nowMs: number, reason: SharedClockTickReason) => void
): () => void {
  const entry: ClockTickSubscriber = { clock, listener };
  sharedTickSubscribers.add(entry);
  ensureSharedTickerStarted();

  return () => {
    sharedTickSubscribers.delete(entry);
    cleanupSharedTickerIfIdle();
  };
}
