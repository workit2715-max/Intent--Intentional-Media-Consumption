/**
 * Client-side Web Audio API alarm scheduler for Games session expiry.
 * Convenience utility only — the Supabase server clock remains the sole authority.
 */

export type AlarmAudioStatus = "idle" | "scheduled" | "blocked" | "disabled";

interface ActiveAudioSchedule {
  context: AudioContext;
  masterGain: GainNode;
  nodes: AudioScheduledSourceNode[];
  cancelled: boolean;
  audibleStartAt?: number;
  audibleEndAt?: number;
}

const ALARM_DURATION_SEC = 20;
const CYCLE_INTERVAL_SEC = 2;

export class GameSessionAlarmController {
  private audioCtx: AudioContext | null = null;
  private activeSchedule: ActiveAudioSchedule | null = null;
  private lastStatus: AlarmAudioStatus = "idle";

  public get status(): AlarmAudioStatus {
    return this.lastStatus;
  }

  /**
   * Must be called synchronously inside a user gesture (e.g. clicking "Play" or "Test sound")
   * so browsers allow creating/resuming AudioContext.
   */
  public unlockFromGesture(): AudioContext | null {
    if (typeof window === "undefined") return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) {
      this.lastStatus = "blocked";
      return null;
    }

    try {
      if (!this.audioCtx || this.audioCtx.state === "closed") {
        this.audioCtx = new AudioCtx();
      }
      if (this.audioCtx.state === "suspended") {
        void this.audioCtx.resume().catch(() => {
          this.lastStatus = "blocked";
        });
      }
      return this.audioCtx;
    } catch {
      this.lastStatus = "blocked";
      return null;
    }
  }

  /**
   * Schedules tones and an expiry trigger callback directly onto audioCtx.currentTime
   * (never relying on setTimeout) for `delayMs` in the future, repeating for ~20 seconds.
   * When audible alarm is disabled/muted, still attaches a zero-gain audio-clock trigger
   * if createConstantSource is available so background tabs can still fire onTrigger on expiry.
   */
  public scheduleAtDelay(
    delayMs: number,
    options: { enabled: boolean; volumePercent: number; onTrigger?: () => boolean | void }
  ): AlarmAudioStatus {
    this.stop();

    const wantAudible = options.enabled && options.volumePercent > 0;
    const ctx = this.audioCtx ?? this.unlockFromGesture();
    if (!ctx) {
      this.lastStatus = wantAudible ? "blocked" : "disabled";
      return this.lastStatus;
    }

    try {
      const gainLevel = wantAudible
        ? Math.min(1, Math.max(0.02, options.volumePercent / 100)) * 0.35
        : 0;
      const masterGain = ctx.createGain();
      masterGain.gain.setValueAtTime(gainLevel, ctx.currentTime);
      masterGain.connect(ctx.destination);

      const startAt = ctx.currentTime + Math.max(0.05, delayMs / 1000);
      const nodes: AudioScheduledSourceNode[] = [];
      const schedule: ActiveAudioSchedule = {
        context: ctx,
        masterGain,
        nodes,
        cancelled: false,
        audibleStartAt: wantAudible ? startAt : undefined,
        audibleEndAt: wantAudible ? startAt + ALARM_DURATION_SEC : undefined,
      };

      let triggered = false;
      const fireTrigger = () => {
        if (triggered || schedule.cancelled) return;
        const outcome = options.onTrigger?.();
        // If onTrigger explicitly returns false (e.g. fired slightly before expires_at due to
        // audio sample-clock drift), do not lock out subsequent nodes from retrying.
        if (outcome !== false) {
          triggered = true;
        }
      };

      // Silent audio-clock marker ending at `startAt` (runs on audio thread even if JS timers throttle).
      if (options.onTrigger && typeof ctx.createConstantSource === "function") {
        try {
          const marker = ctx.createConstantSource();
          const silentGain = ctx.createGain();
          silentGain.gain.setValueAtTime(0, ctx.currentTime);
          marker.offset.setValueAtTime(0, ctx.currentTime);
          marker.connect(silentGain);
          silentGain.connect(ctx.destination);
          marker.onended = fireTrigger;
          marker.start(ctx.currentTime);
          marker.stop(startAt);
          nodes.push(marker);
        } catch {
          // Ignore marker creation failure; fallback below uses scheduled oscillator nodes if enabled.
        }
      }

      if (wantAudible) {
        this.scheduleRepeatingPulses(ctx, masterGain, nodes, startAt);
        const oscNodes = nodes.filter((n) => !("offset" in n));
        if (options.onTrigger) {
          if (oscNodes[0] && !oscNodes[0].onended) {
            oscNodes[0].onended = fireTrigger;
          }
          if (oscNodes[2] && !oscNodes[2].onended) {
            oscNodes[2].onended = fireTrigger;
          }
        }
      }

      this.activeSchedule = nodes.length > 0 ? schedule : null;
      if (!wantAudible) {
        if (!this.activeSchedule) {
          try {
            masterGain.disconnect();
          } catch {
            // Ignore cleanup failure.
          }
        }
        this.lastStatus = "disabled";
        return "disabled";
      }

      this.lastStatus = ctx.state === "suspended" ? "blocked" : "scheduled";
      return this.lastStatus;
    } catch {
      this.lastStatus = wantAudible ? "blocked" : "disabled";
      return this.lastStatus;
    }
  }

  /**
   * Fallback alarm playback when server expiry is confirmed, in case the background
   * AudioContext paused, drifted, or the page reloaded mid-session.
   * No-ops if a scheduled alarm is already audibly ringing on a running context.
   */
  public playAlarmNow(options: { enabled: boolean; volumePercent: number }): AlarmAudioStatus {
    if (!options.enabled || options.volumePercent <= 0) {
      this.stop();
      this.lastStatus = "disabled";
      return "disabled";
    }

    const current = this.activeSchedule;
    if (
      current &&
      !current.cancelled &&
      current.context.state === "running" &&
      typeof current.audibleStartAt === "number" &&
      typeof current.audibleEndAt === "number" &&
      current.context.currentTime >= current.audibleStartAt &&
      current.context.currentTime < current.audibleEndAt
    ) {
      this.lastStatus = "scheduled";
      return "scheduled";
    }

    this.stop();
    const ctx = this.unlockFromGesture();
    if (!ctx) {
      this.lastStatus = "blocked";
      return "blocked";
    }

    try {
      const gainLevel = Math.min(1, Math.max(0.02, options.volumePercent / 100)) * 0.35;
      const masterGain = ctx.createGain();
      masterGain.gain.setValueAtTime(gainLevel, ctx.currentTime);
      masterGain.connect(ctx.destination);

      const startAt = ctx.currentTime + 0.02;
      const nodes: AudioScheduledSourceNode[] = [];
      this.scheduleRepeatingPulses(ctx, masterGain, nodes, startAt);

      this.activeSchedule = {
        context: ctx,
        masterGain,
        nodes,
        cancelled: false,
        audibleStartAt: startAt,
        audibleEndAt: startAt + ALARM_DURATION_SEC,
      };
      this.lastStatus = ctx.state === "suspended" ? "blocked" : "scheduled";
      return this.lastStatus;
    } catch {
      this.lastStatus = "blocked";
      return "blocked";
    }
  }

  private scheduleRepeatingPulses(
    ctx: AudioContext,
    masterGain: GainNode,
    nodes: AudioScheduledSourceNode[],
    startAt: number
  ): void {
    const totalCycles = Math.floor(ALARM_DURATION_SEC / CYCLE_INTERVAL_SEC);
    for (let i = 0; i < totalCycles; i++) {
      const base = startAt + i * CYCLE_INTERVAL_SEC;
      this.schedulePulse(ctx, masterGain, nodes, base, 587.33, 0.16); // D5
      this.schedulePulse(ctx, masterGain, nodes, base + 0.24, 880.0, 0.24); // A5
    }
  }

  /**
   * Plays a brief ~1.4s alarm preview inside a Settings "Test sound" click gesture.
   */
  public playPreview(volumePercent: number): AlarmAudioStatus {
    this.stop();
    const ctx = this.unlockFromGesture();
    if (!ctx) {
      this.lastStatus = "blocked";
      return "blocked";
    }

    try {
      const gainLevel = Math.min(1, Math.max(0.02, volumePercent / 100)) * 0.35;
      const masterGain = ctx.createGain();
      masterGain.gain.setValueAtTime(gainLevel, ctx.currentTime);
      masterGain.connect(ctx.destination);

      const now = ctx.currentTime + 0.02;
      const nodes: AudioScheduledSourceNode[] = [];
      this.schedulePulse(ctx, masterGain, nodes, now, 587.33, 0.16);
      this.schedulePulse(ctx, masterGain, nodes, now + 0.22, 880.0, 0.28);

      this.activeSchedule = { context: ctx, masterGain, nodes, cancelled: false };
      this.lastStatus = "scheduled";
      return "scheduled";
    } catch {
      this.lastStatus = "blocked";
      return "blocked";
    }
  }

  public stop(): void {
    const schedule = this.activeSchedule;
    this.activeSchedule = null;
    if (!schedule) return;
    schedule.cancelled = true;

    for (const node of schedule.nodes) {
      node.onended = null;
      try {
        node.stop();
      } catch {
        // Node may not have started or already finished.
      }
      try {
        node.disconnect();
      } catch {
        // Ignore disconnect cleanup error.
      }
    }
    try {
      schedule.masterGain.disconnect();
    } catch {
      // Ignore disconnect cleanup error.
    }
  }

  private schedulePulse(
    ctx: AudioContext,
    destination: GainNode,
    nodes: AudioScheduledSourceNode[],
    startTime: number,
    frequencyHz: number,
    durationSec: number
  ): void {
    const osc = ctx.createOscillator();
    const env = ctx.createGain();

    osc.type = "sine";
    osc.frequency.setValueAtTime(frequencyHz, startTime);

    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.exponentialRampToValueAtTime(1.0, startTime + 0.02);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

    osc.connect(env);
    env.connect(destination);

    osc.start(startTime);
    osc.stop(startTime + durationSec + 0.02);
    nodes.push(osc);
  }
}

export function triggerExpiryConvenienceFeedback(sessionTitle?: string | null): void {
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    try {
      navigator.vibrate([250, 120, 250, 120, 400]);
    } catch {
      // Ignore if vibration blocked.
    }
  }

  if (
    typeof window !== "undefined" &&
    "Notification" in window &&
    Notification.permission === "granted"
  ) {
    try {
      new Notification("Time is up", {
        body: sessionTitle
          ? `${sessionTitle} reached its 10-minute cap.`
          : "Your 10-minute game attempt ended.",
        tag: "intent-game-session-expired",
      });
    } catch {
      // Ignore notification errors in restricted contexts.
    }
  }
}

export function requestNotificationPermissionOnLaunch(): void {
  if (
    typeof window !== "undefined" &&
    "Notification" in window &&
    Notification.permission === "default"
  ) {
    try {
      void Notification.requestPermission();
    } catch {
      // Ignore permission prompt failures.
    }
  }
}
