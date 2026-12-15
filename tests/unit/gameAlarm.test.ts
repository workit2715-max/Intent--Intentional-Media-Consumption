import { afterEach, describe, expect, it, vi } from "vitest";
import { GameSessionAlarmController } from "@/lib/audio/gameAlarm";

describe("GameSessionAlarmController", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function installMockAudioContext(initialTime = 12.5) {
    const startedAt: number[] = [];
    const stoppedAt: number[] = [];
    const oscStopSpies: ReturnType<typeof vi.fn>[] = [];

    class MockAudioContext {
      state = "running";
      currentTime = initialTime;
      destination = {};

      resume = vi.fn().mockResolvedValue(undefined);
      createGain() {
        return {
          gain: {
            setValueAtTime: vi.fn(),
            exponentialRampToValueAtTime: vi.fn(),
          },
          connect: vi.fn(),
          disconnect: vi.fn(),
        };
      }
      createOscillator() {
        const stopSpy = vi.fn((t?: number) => {
          if (typeof t === "number") stoppedAt.push(t);
        });
        oscStopSpies.push(stopSpy);
        return {
          type: "sine",
          frequency: { setValueAtTime: vi.fn() },
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: vi.fn((t?: number) => {
            if (typeof t === "number") startedAt.push(t);
          }),
          stop: stopSpy,
        };
      }
    }

    vi.stubGlobal("window", {
      AudioContext: MockAudioContext,
    });

    return { startedAt, stoppedAt, oscStopSpies };
  }

  it("schedules ~20s repeating tones directly on audioCtx.currentTime instead of setTimeout", () => {
    const { startedAt, oscStopSpies } = installMockAudioContext(10.0);
    const controller = new GameSessionAlarmController();
    const ctx = controller.unlockFromGesture();
    expect(ctx).not.toBeNull();

    const status = controller.scheduleAtDelay(600_000, {
      enabled: true,
      volumePercent: 75,
    });

    expect(status).toBe("scheduled");
    // 10 cycles (0..18s every 2s) x 2 tones per cycle = 20 oscillators
    expect(startedAt.length).toBe(20);
    // Scheduled around 10.0 + 600s = 610.0s
    expect(startedAt[0]).toBeCloseTo(610.0, 2);
    expect(startedAt[1]).toBeCloseTo(610.24, 2);
    expect(startedAt[18]).toBeCloseTo(628.0, 2);

    // Calling stop immediately halts active oscillator nodes
    controller.stop();
    expect(oscStopSpies[0]).toHaveBeenCalledTimes(2); // 1 initial schedule stop(end), 1 immediate stop()
  });

  it("skips scheduling when alarm is disabled or volume is 0", () => {
    const { startedAt } = installMockAudioContext(5.0);
    const controller = new GameSessionAlarmController();

    expect(controller.scheduleAtDelay(5000, { enabled: false, volumePercent: 80 })).toBe(
      "disabled"
    );
    expect(controller.scheduleAtDelay(5000, { enabled: true, volumePercent: 0 })).toBe("disabled");
    expect(startedAt.length).toBe(0);
  });

  it("plays a brief preview chime for Settings Test sound button", () => {
    const { startedAt } = installMockAudioContext(2.0);
    const controller = new GameSessionAlarmController();

    expect(controller.playPreview(60)).toBe("scheduled");
    expect(startedAt.length).toBe(2);
    expect(startedAt[0]).toBeCloseTo(2.02, 2);
  });

  it("fires onTrigger via audio-clock onended at expiry and suppresses callback when stopped early", () => {
    const createdOscs: Array<{ onended: (() => void) | null }> = [];
    const createdMarkers: Array<{ onended: (() => void) | null; stop: ReturnType<typeof vi.fn> }> = [];

    class AudioCtxWithTrigger {
      state = "running";
      currentTime = 5.0;
      destination = {};
      resume = vi.fn().mockResolvedValue(undefined);
      createGain() {
        return {
          gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
          connect: vi.fn(),
          disconnect: vi.fn(),
        };
      }
      createConstantSource() {
        const node = {
          offset: { setValueAtTime: vi.fn() },
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
          onended: null as (() => void) | null,
        };
        createdMarkers.push(node);
        return node;
      }
      createOscillator() {
        const node = {
          type: "sine",
          frequency: { setValueAtTime: vi.fn() },
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
          onended: null as (() => void) | null,
        };
        createdOscs.push(node);
        return node;
      }
    }

    vi.stubGlobal("window", { AudioContext: AudioCtxWithTrigger });
    const controller = new GameSessionAlarmController();
    const onTrigger = vi.fn();

    expect(
      controller.scheduleAtDelay(5000, { enabled: true, volumePercent: 80, onTrigger })
    ).toBe("scheduled");
    expect(createdMarkers.length).toBe(1);

    // Trigger at scheduled marker expiry fires once
    createdMarkers[0]!.onended?.();
    createdOscs[0]!.onended?.();
    expect(onTrigger).toHaveBeenCalledTimes(1);

    // Scheduling again and calling stop() suppresses onTrigger
    const onCancelledTrigger = vi.fn();
    controller.scheduleAtDelay(5000, {
      enabled: false,
      volumePercent: 0,
      onTrigger: onCancelledTrigger,
    });
    expect(controller.status).toBe("disabled");
    expect(createdMarkers.length).toBe(2);
    const leakedCallback = createdMarkers[1]!.onended;
    controller.stop();
    leakedCallback?.();
    expect(onCancelledTrigger).not.toHaveBeenCalled();
  });

  it("retries onTrigger via subsequent oscillator nodes if ConstantSourceNode fires early (returns false), and supports playAlarmNow fallback", () => {
    const createdOscs: Array<{ onended: (() => void) | null; startedAt?: number }> = [];
    const createdMarkers: Array<{ onended: (() => void) | null }> = [];
    let ctxTime = 10.0;

    class DriftAudioContext {
      state = "running";
      get currentTime() {
        return ctxTime;
      }
      destination = {};
      resume = vi.fn().mockResolvedValue(undefined);
      createGain() {
        return {
          gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
          connect: vi.fn(),
          disconnect: vi.fn(),
        };
      }
      createConstantSource() {
        const node = {
          offset: { setValueAtTime: vi.fn() },
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
          onended: null as (() => void) | null,
        };
        createdMarkers.push(node);
        return node;
      }
      createOscillator() {
        const node: {
          type: string;
          frequency: { setValueAtTime: ReturnType<typeof vi.fn> };
          connect: ReturnType<typeof vi.fn>;
          disconnect: ReturnType<typeof vi.fn>;
          start: (t?: number) => void;
          stop: ReturnType<typeof vi.fn>;
          onended: (() => void) | null;
          startedAt?: number;
        } = {
          type: "sine",
          frequency: { setValueAtTime: vi.fn() },
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: (t?: number) => {
            node.startedAt = t;
          },
          stop: vi.fn(),
          onended: null,
        };
        createdOscs.push(node);
        return node;
      }
    }

    vi.stubGlobal("window", { AudioContext: DriftAudioContext });
    const controller = new GameSessionAlarmController();
    let ready = false;
    const onTrigger = vi.fn(() => ready);

    controller.scheduleAtDelay(5000, { enabled: true, volumePercent: 80, onTrigger });

    // Marker wakes 10ms early -> returns false -> must NOT lock out oscillator retries
    createdMarkers[0]!.onended?.();
    expect(onTrigger).toHaveBeenCalledTimes(1);

    // First oscillator retries after expires_at passes -> returns true -> locks out osc[2]
    ready = true;
    createdOscs[0]!.onended?.();
    createdOscs[2]!.onended?.();
    expect(onTrigger).toHaveBeenCalledTimes(2);

    // playAlarmNow skips restarting if scheduled alarm is already ringing right now (10 + 5 = 15..35)
    ctxTime = 16.0;
    const countBefore = createdOscs.length;
    expect(controller.playAlarmNow({ enabled: true, volumePercent: 80 })).toBe("scheduled");
    expect(createdOscs.length).toBe(countBefore);

    // playAlarmNow schedules immediate tones if context paused/drifted (currentTime < audibleStartAt)
    ctxTime = 11.0;
    expect(controller.playAlarmNow({ enabled: true, volumePercent: 80 })).toBe("scheduled");
    expect(createdOscs.length).toBe(countBefore + 20);
    expect(createdOscs[countBefore]!.startedAt).toBeCloseTo(11.02, 2);
  });
});
