"use client";

import * as React from "react";
import { m } from "framer-motion";
import { AppShell } from "@/components/layout/AppShell";
import { BottomSheet } from "@/components/ui/BottomSheet";
import {
  BellIcon,
  ChevronRightIcon,
  PlayTriangleIcon,
} from "@/components/ui/Icons";
import { surfaceEnterTransition } from "@/components/providers/MotionProvider";
import { useIntentState } from "@/hooks/useIntentState";
import { GameSessionAlarmController } from "@/lib/audio/gameAlarm";
import { createClient } from "@/lib/supabase/client";
import type { IntentState } from "@/types/intent";

interface SettingsClientProps {
  initialState: IntentState;
  userName: string | null;
  userEmail: string | null;
}

const TIMEZONE_OPTIONS: ReadonlyArray<{ value: string; label: string; offsetHint: string }> = [
  { value: "Asia/Kolkata", label: "Asia/Kolkata", offsetHint: "IST · UTC+05:30" },
  { value: "America/New_York", label: "America/New_York", offsetHint: "ET · UTC-05:00 / -04:00" },
  { value: "America/Los_Angeles", label: "America/Los_Angeles", offsetHint: "PT · UTC-08:00 / -07:00" },
  { value: "Europe/London", label: "Europe/London", offsetHint: "UK · UTC+00:00 / +01:00" },
  { value: "Europe/Berlin", label: "Europe/Berlin", offsetHint: "CET · UTC+01:00 / +02:00" },
  { value: "Asia/Tokyo", label: "Asia/Tokyo", offsetHint: "JST · UTC+09:00" },
  { value: "Australia/Sydney", label: "Australia/Sydney", offsetHint: "AEST · UTC+10:00 / +11:00" },
  { value: "UTC", label: "UTC", offsetHint: "Coordinated Universal Time" },
];

const COOLDOWN_CHOICES = [1, 2, 3, 4, 6, 8, 12, 24] as const;
const PLAYBACK_SPEED_CHOICES = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

export function SettingsClient({
  initialState,
  userName,
  userEmail,
}: SettingsClientProps) {
  const supabaseRef = React.useRef<ReturnType<typeof createClient> | null>(null);
  if (!supabaseRef.current) {
    supabaseRef.current = createClient();
  }

  const { state, refresh } = useIntentState(initialState);
  const [timezone, setTimezone] = React.useState(state.profile.timezone);
  const [cycleLimit, setCycleLimit] = React.useState(state.profile.cycle_limit);
  const [cooldownHours, setCooldownHours] = React.useState(state.profile.cooldown_hours);
  const [autoplayNextShort, setAutoplayNextShort] = React.useState(
    state.profile.autoplay_next_short ?? true
  );
  const [alarmEnabled, setAlarmEnabled] = React.useState(
    state.profile.alarm_enabled ?? true
  );
  const [alarmVolume, setAlarmVolume] = React.useState(
    state.profile.alarm_volume ?? 80
  );
  const [playbackSpeed, setPlaybackSpeed] = React.useState(
    Number(state.profile.playback_speed ?? 1)
  );
  const [saving, setSaving] = React.useState(false);
  const [statusMessage, setStatusMessage] = React.useState<string | null>(null);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [testSoundStatus, setTestSoundStatus] = React.useState<string | null>(null);
  const [tzSheetOpen, setTzSheetOpen] = React.useState(false);
  const [isDesktopViewport, setIsDesktopViewport] = React.useState<boolean | null>(null);

  const alarmPreviewRef = React.useRef<GameSessionAlarmController | null>(null);
  if (!alarmPreviewRef.current) {
    alarmPreviewRef.current = new GameSessionAlarmController();
  }

  React.useEffect(() => {
    if (typeof window.matchMedia !== "function") {
      setIsDesktopViewport(true);
      return;
    }
    const mq = window.matchMedia("(min-width: 768px)");
    const update = () => setIsDesktopViewport(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => {
      mq.removeEventListener("change", update);
      alarmPreviewRef.current?.stop();
    };
  }, []);

  React.useEffect(() => {
    setTimezone(state.profile.timezone);
    setCycleLimit(state.profile.cycle_limit);
    setCooldownHours(state.profile.cooldown_hours);
    setAutoplayNextShort(state.profile.autoplay_next_short ?? true);
    setAlarmEnabled(state.profile.alarm_enabled ?? true);
    setAlarmVolume(state.profile.alarm_volume ?? 80);
    setPlaybackSpeed(Number(state.profile.playback_speed ?? 1));
  }, [
    state.profile.timezone,
    state.profile.cycle_limit,
    state.profile.cooldown_hours,
    state.profile.autoplay_next_short,
    state.profile.alarm_enabled,
    state.profile.alarm_volume,
    state.profile.playback_speed,
  ]);

  const persistExtendedPreference = async (patch: {
    p_autoplay_next_short?: boolean;
    p_alarm_enabled?: boolean;
    p_alarm_volume?: number;
    p_playback_speed?: number;
  }) => {
    if (!supabaseRef.current) return;
    setErrorMessage(null);
    try {
      const { error } = await supabaseRef.current.rpc("update_preferences", patch);
      if (error) {
        setErrorMessage(error.message);
        return;
      }
      await refresh();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not save setting.");
    }
  };

  const handleTestSound = () => {
    const status = alarmPreviewRef.current?.playPreview(alarmEnabled ? alarmVolume : 80);
    if (status === "scheduled") {
      setTestSoundStatus(`Playing preview at ${alarmVolume}% volume.`);
    } else {
      setTestSoundStatus("Audio preview was blocked by browser sound policy.");
    }
  };

  const handleSave = async () => {
    if (!supabaseRef.current) return;
    setSaving(true);
    setStatusMessage(null);
    setErrorMessage(null);

    const serverAutoplay = state.profile.autoplay_next_short ?? true;
    const serverAlarmEnabled = state.profile.alarm_enabled ?? true;
    const serverAlarmVolume = state.profile.alarm_volume ?? 80;
    const serverPlaybackSpeed = Number(state.profile.playback_speed ?? 1);
    const extendedChanged =
      autoplayNextShort !== serverAutoplay ||
      alarmEnabled !== serverAlarmEnabled ||
      alarmVolume !== serverAlarmVolume ||
      playbackSpeed !== serverPlaybackSpeed;

    try {
      const payload: Record<string, unknown> = {
        p_timezone: timezone,
        p_cycle_limit: cycleLimit,
        p_cooldown_hours: cooldownHours,
      };
      if (extendedChanged) {
        payload.p_autoplay_next_short = autoplayNextShort;
        payload.p_alarm_enabled = alarmEnabled;
        payload.p_alarm_volume = alarmVolume;
        payload.p_playback_speed = playbackSpeed;
      }

      const { error } = await supabaseRef.current.rpc("update_preferences", payload);

      if (error) {
        setErrorMessage(error.message);
        return;
      }

      setStatusMessage(
        "Preferences saved. Cooldown changes apply to your next completed cycle."
      );
      await refresh();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not save preferences.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <AppShell section="settings" userName={userName} userEmail={userEmail}>
      {/* DESKTOP LAYOUT (>= 768px) */}
      {isDesktopViewport !== false ? (
      <div className="hidden md:block">
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg mb-gutter-xl items-end">
          <div className="lg:col-span-8 flex flex-col gap-gutter-sm">
            <h1 className="font-display text-display-lg-mobile lg:text-display-lg text-light-on-surface dark:text-dark-on-surface text-balance">
              Settings
            </h1>
            <p className="font-body text-body-lg text-light-on-surface-variant dark:text-dark-on-surface-variant text-pretty max-w-prose">
              Configure your local reset timezone, cycle capacity, and cooldown cadence.
            </p>
          </div>
          <div className="lg:col-span-4 flex lg:justify-end">
            <form action="/auth/signout" method="post">
              <button
                type="submit"
                className="min-h-[40px] px-gutter-md rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-low font-label text-label-md text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container transition-colors"
              >
                Sign out
              </button>
            </form>
          </div>
        </section>

        {errorMessage ? (
          <div
            role="alert"
            className="mb-gutter-lg rounded-lg border border-light-error/30 bg-light-error-container px-gutter-lg py-gutter-md font-body text-body-md text-light-on-error-container"
          >
            {errorMessage}
          </div>
        ) : null}

        {statusMessage ? (
          <div
            role="status"
            className="mb-gutter-lg rounded-lg border border-light-games/30 bg-light-games-container px-gutter-lg py-gutter-md font-body text-body-md text-light-on-games-container"
          >
            {statusMessage}
          </div>
        ) : null}

        <section className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-start">
          {/* Left Column (5 cols): Timezone Card */}
          <m.article
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={surfaceEnterTransition}
            className="lg:col-span-5 rounded-card border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-low p-gutter-xl shadow-[0_2px_12px_rgba(0,0,0,0.04)] dark:shadow-[0_4px_20px_rgba(0,0,0,0.28)] flex flex-col gap-gutter-lg"
          >
            <header className="flex flex-col gap-gutter-xs">
              <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                Local timezone
              </h2>
              <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant text-pretty">
                Daily selection windows (8:00 AM Videos, 10:00 AM Games) and midnight resets follow
                this clock.
              </p>
            </header>

            <div className="flex flex-col gap-gutter-sm">
              <label
                htmlFor="timezone-select"
                className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface"
              >
                Timezone
              </label>
              <select
                id="timezone-select"
                name="timezone"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="w-full min-h-[44px] rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container px-gutter-md py-gutter-sm font-body text-body-md text-light-on-surface dark:text-dark-on-surface focus:border-light-primary dark:focus:border-dark-primary focus:outline-none focus:ring-2 focus:ring-light-primary/20"
              >
                {TIMEZONE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label} ({opt.offsetHint})
                  </option>
                ))}
              </select>
            </div>

            <div className="rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container p-gutter-md flex items-center justify-between gap-gutter-md">
              <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Active zone
              </span>
              <span className="font-mono text-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface">
                {timezone}
              </span>
            </div>
          </m.article>

          {/* Right Column (7 cols): Cycle Limit & Cooldown */}
          <m.article
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={surfaceEnterTransition}
            className="lg:col-span-7 rounded-card border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-low p-gutter-xl shadow-[0_2px_12px_rgba(0,0,0,0.04)] dark:shadow-[0_4px_20px_rgba(0,0,0,0.28)] flex flex-col gap-gutter-xl"
          >
            <header className="flex flex-col gap-gutter-xs">
              <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                Cycle limits &amp; cooldown
              </h2>
              <p className="font-body text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant text-pretty">
                Define how many items make up a Shorts cycle and how long the rest period lasts
                afterward. Active cycles and active cooldowns are never altered mid-flight.
              </p>
            </header>

            <div className="flex flex-col gap-gutter-md">
              <div className="flex items-baseline justify-between gap-gutter-md">
                <label
                  htmlFor="cycle-limit-slider"
                  className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface"
                >
                  Cycle limit
                </label>
                <div className="flex items-baseline gap-gutter-xs">
                  <span className="font-mono text-mono-lg tabular-nums text-light-on-surface dark:text-dark-on-surface">
                    {cycleLimit}
                  </span>
                  <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    items per cycle
                  </span>
                </div>
              </div>

              <div className="flex flex-col gap-gutter-xs">
                <input
                  id="cycle-limit-slider"
                  type="range"
                  min={1}
                  max={20}
                  value={cycleLimit}
                  onChange={(e) => setCycleLimit(Number(e.target.value))}
                  aria-label="Cycle limit"
                  className="w-full accent-light-primary dark:accent-dark-primary cursor-pointer"
                />
                <div className="flex items-center justify-between font-mono text-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  <span>1</span>
                  <span>10 (default)</span>
                  <span>20</span>
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-gutter-md pt-gutter-lg border-t border-light-outline-variant dark:border-dark-outline-variant">
              <div className="flex items-baseline justify-between gap-gutter-md">
                <span className="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">
                  Cooldown duration
                </span>
                <span className="font-mono text-mono-md tabular-nums text-light-on-surface dark:text-dark-on-surface">
                  {cooldownHours}h
                </span>
              </div>

              <div role="group" aria-label="Cooldown duration" className="grid grid-cols-4 sm:grid-cols-8 gap-gutter-xs">
                {COOLDOWN_CHOICES.map((hrs) => {
                  const selected = cooldownHours === hrs;
                  return (
                    <button
                      key={hrs}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setCooldownHours(hrs)}
                      className={`min-h-[42px] rounded-md border font-mono text-mono-md tabular-nums transition-colors ${
                        selected
                          ? "border-light-primary bg-light-primary text-light-on-primary dark:border-dark-primary dark:bg-dark-primary dark:text-dark-on-primary"
                          : "border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container-high"
                      }`}
                    >
                      {hrs}h
                    </button>
                  );
                })}
              </div>
            </div>

            <footer className="pt-gutter-lg border-t border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-gutter-md">
              <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Synced across every signed-in device.
              </span>
              <button
                type="button"
                disabled={saving}
                onClick={handleSave}
                className="min-h-[44px] px-gutter-xl rounded-full bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-lg hover:opacity-90 disabled:opacity-60 transition-opacity"
              >
                {saving ? "Saving..." : "Save preferences"}
              </button>
            </footer>
          </m.article>
        </section>

        {/* Playback + Alarm Sections (Unified Stitch Primary Ink/Brand Accent) */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-start mt-gutter-lg">
          {/* Playback Preferences Card */}
          <m.article
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={surfaceEnterTransition}
            className="lg:col-span-6 rounded-card border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-low p-gutter-xl shadow-[0_2px_12px_rgba(0,0,0,0.04)] dark:shadow-[0_4px_20px_rgba(0,0,0,0.28)] flex flex-col gap-gutter-lg"
          >
            <header className="flex items-center gap-2.5">
              <PlayTriangleIcon
                size={20}
                className="text-light-primary dark:text-dark-primary"
              />
              <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                Playback
              </h2>
            </header>

            <div className="pt-gutter-md border-t border-light-outline-variant dark:border-dark-outline-variant min-h-[60px] flex items-center justify-between gap-gutter-lg">
              <div className="flex flex-col gap-1 min-w-0">
                <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                  Autoplay next Short
                </span>
                <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Begin playing each Short automatically when it loads.
                </p>
              </div>

              <button
                type="button"
                role="switch"
                aria-label="Autoplay next Short"
                aria-checked={autoplayNextShort}
                onClick={() => {
                  const next = !autoplayNextShort;
                  setAutoplayNextShort(next);
                  void persistExtendedPreference({ p_autoplay_next_short: next });
                }}
                className={`relative inline-flex h-8 w-14 shrink-0 cursor-pointer items-center rounded-full p-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary ${
                  autoplayNextShort
                    ? "bg-light-primary dark:bg-dark-primary"
                    : "bg-light-outline-variant dark:bg-dark-surface-container-highest"
                }`}
              >
                <span
                  className={`inline-block h-6 w-6 transform rounded-full transition-transform ${
                    autoplayNextShort
                      ? "translate-x-6 bg-light-on-primary dark:bg-dark-on-primary"
                      : "translate-x-0 bg-light-surface-bright dark:bg-dark-on-surface"
                  }`}
                />
              </button>
            </div>

            <div className="pt-gutter-md border-t border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-3">
              <div className="flex items-center justify-between gap-gutter-md">
                <div className="flex flex-col gap-0.5 min-w-0">
                  <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                    Playback speed
                  </span>
                  <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    Presentation speed applied to Shorts playback (never alters completion limits).
                  </span>
                </div>
                <span className="font-mono text-mono-md tabular-nums text-light-on-surface dark:text-dark-on-surface shrink-0">
                  {playbackSpeed}x
                </span>
              </div>

              <div role="group" aria-label="Playback speed" className="grid grid-cols-6 gap-gutter-xs">
                {PLAYBACK_SPEED_CHOICES.map((spd) => {
                  const selected = Math.abs(playbackSpeed - spd) < 0.01;
                  return (
                    <button
                      key={spd}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => {
                        setPlaybackSpeed(spd);
                        void persistExtendedPreference({ p_playback_speed: spd });
                      }}
                      className={`min-h-[44px] rounded-md border font-mono text-mono-sm tabular-nums transition-colors ${
                        selected
                          ? "border-light-primary bg-light-primary text-light-on-primary dark:border-dark-primary dark:bg-dark-primary dark:text-dark-on-primary"
                          : "border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container-high"
                      }`}
                    >
                      {spd}x
                    </button>
                  );
                })}
              </div>
            </div>
          </m.article>

          {/* Games Expiry Alarm Card */}
          <m.article
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={surfaceEnterTransition}
            className="lg:col-span-6 rounded-card border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-low p-gutter-xl shadow-[0_2px_12px_rgba(0,0,0,0.04)] dark:shadow-[0_4px_20px_rgba(0,0,0,0.28)] flex flex-col gap-gutter-lg"
          >
            <header className="flex items-center gap-2.5">
              <BellIcon
                size={20}
                className="text-light-primary dark:text-dark-primary"
              />
              <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
                Alarm
              </h2>
            </header>

            <div className="pt-gutter-md border-t border-light-outline-variant dark:border-dark-outline-variant min-h-[60px] flex items-center justify-between gap-gutter-lg">
              <div className="flex flex-col gap-1 min-w-0">
                <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                  Time&apos;s up alarm
                </span>
                <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Play Web Audio tone when a 10-minute Daily game session expires.
                </p>
              </div>

              <button
                type="button"
                role="switch"
                aria-label="Time's up alarm"
                aria-checked={alarmEnabled}
                onClick={() => {
                  const next = !alarmEnabled;
                  setAlarmEnabled(next);
                  void persistExtendedPreference({ p_alarm_enabled: next });
                }}
                className={`relative inline-flex h-8 w-14 shrink-0 cursor-pointer items-center rounded-full p-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary ${
                  alarmEnabled
                    ? "bg-light-primary dark:bg-dark-primary"
                    : "bg-light-outline-variant dark:bg-dark-surface-container-highest"
                }`}
              >
                <span
                  className={`inline-block h-6 w-6 transform rounded-full transition-transform ${
                    alarmEnabled
                      ? "translate-x-6 bg-light-on-primary dark:bg-dark-on-primary"
                      : "translate-x-0 bg-light-surface-bright dark:bg-dark-on-surface"
                  }`}
                />
              </button>
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="alarm-volume-desktop"
                  className="font-label text-label-md text-light-on-surface dark:text-dark-on-surface"
                >
                  Alarm volume
                </label>
                <span className="font-mono text-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {alarmVolume}%
                </span>
              </div>
              <input
                id="alarm-volume-desktop"
                type="range"
                min={0}
                max={100}
                value={alarmVolume}
                onChange={(e) => {
                  const vol = Number(e.target.value);
                  setAlarmVolume(vol);
                  void persistExtendedPreference({ p_alarm_volume: vol });
                }}
                aria-label="Alarm volume"
                className="w-full accent-light-primary dark:accent-dark-primary cursor-pointer"
              />
            </div>

            <div className="flex items-center justify-between gap-gutter-md">
              <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {testSoundStatus ?? "Audio alarm is a convenience only; server expiry stays strict."}
              </span>
              <button
                type="button"
                onClick={handleTestSound}
                className="min-h-[44px] px-gutter-lg rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container font-label text-label-md text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container shrink-0"
              >
                Test sound
              </button>
            </div>
          </m.article>
        </section>
      </div>
      ) : null}

      {/* MOBILE LAYOUT (< 768px): Native Grouped List + Timezone Sheet + Stepper + Chips + Playback/Alarm */}
      {isDesktopViewport === false ? (
      <div className="md:hidden flex-1 flex flex-col">
        <section className="px-gutter-lg pt-gutter-xl pb-gutter-lg flex items-end justify-between gap-gutter-md">
          <div className="flex flex-col gap-gutter-xs">
            <span className="font-label text-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              Preferences
            </span>
            <h1 className="font-display text-display-lg-mobile text-light-on-surface dark:text-dark-on-surface">
              Settings.
            </h1>
          </div>
          <form action="/auth/signout" method="post">
            <button
              type="submit"
              className="min-h-[36px] px-gutter-sm rounded-full border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-md"
            >
              Sign out
            </button>
          </form>
        </section>

        <section
          aria-label="Cycle and timezone settings"
          className="border-t border-b border-light-outline-variant dark:border-dark-outline-variant divide-y divide-light-outline-variant dark:divide-dark-outline-variant"
        >
          <button
            type="button"
            onClick={() => setTzSheetOpen(true)}
            className="w-full px-gutter-lg py-gutter-lg flex items-center justify-between gap-gutter-md text-left hover:bg-light-surface-container-low/60 dark:hover:bg-dark-surface-container/50"
          >
            <div className="flex flex-col gap-1 min-w-0">
              <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                Timezone
              </span>
              <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Daily windows and midnight resets follow this clock.
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="font-mono text-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface">
                {timezone}
              </span>
              <ChevronRightIcon size={20} className="text-light-on-surface-variant" />
            </div>
          </button>

          <div className="px-gutter-lg py-gutter-lg flex items-center justify-between gap-gutter-md">
            <div className="flex flex-col gap-1 min-w-0">
              <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                Cycle limit
              </span>
              <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                Shorts watched before cooldown begins.
              </span>
            </div>

            <div className="inline-flex items-center gap-2 shrink-0" role="group" aria-label="Cycle limit stepper">
              <button
                type="button"
                aria-label="Decrease cycle limit"
                onClick={() => setCycleLimit((v) => Math.max(1, v - 1))}
                className="w-11 h-11 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container font-mono text-title-lg"
              >
                -
              </button>
              <span className="font-mono text-mono-lg tabular-nums w-8 text-center">
                {cycleLimit}
              </span>
              <button
                type="button"
                aria-label="Increase cycle limit"
                onClick={() => setCycleLimit((v) => Math.min(20, v + 1))}
                className="w-11 h-11 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container font-mono text-title-lg"
              >
                +
              </button>
            </div>
          </div>

          <div className="py-gutter-lg flex flex-col gap-gutter-md">
            <div className="px-gutter-lg flex items-baseline justify-between gap-gutter-md">
              <div className="flex flex-col gap-1 min-w-0">
                <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                  Cooldown
                </span>
                <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Rest period after each completed cycle.
                </span>
              </div>
              <span className="font-mono text-mono-md tabular-nums shrink-0">{cooldownHours}h</span>
            </div>

            <div role="group" aria-label="Cooldown duration" className="flex items-center gap-gutter-sm overflow-x-auto snap-x snap-mandatory scroll-px-gutter-lg px-gutter-lg pr-8 no-scrollbar">
              {COOLDOWN_CHOICES.map((hrs) => {
                const selected = cooldownHours === hrs;
                return (
                  <button
                    key={hrs}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setCooldownHours(hrs)}
                    className={`snap-start min-h-[44px] min-w-[56px] px-gutter-md rounded-full border font-mono text-mono-md tabular-nums shrink-0 transition-colors ${
                      selected
                        ? "border-light-primary bg-light-primary text-light-on-primary dark:border-dark-primary dark:bg-dark-primary dark:text-dark-on-primary"
                        : "border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant"
                    }`}
                  >
                    {hrs}h
                  </button>
                );
              })}
              <span className="w-2 shrink-0" aria-hidden="true" />
            </div>
          </div>

          {/* Mobile Playback (Unified Primary Accent) */}
          <div className="px-gutter-lg py-gutter-lg flex flex-col gap-4">
            <div className="flex items-center gap-2">
              <PlayTriangleIcon size={18} className="text-light-primary dark:text-dark-primary" />
              <h2 className="font-headline text-title-md text-light-on-surface dark:text-dark-on-surface">
                Playback
              </h2>
            </div>

            <div className="min-h-[52px] flex items-center justify-between gap-gutter-md">
              <div className="flex flex-col gap-0.5 min-w-0">
                <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                  Autoplay next Short
                </span>
                <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Begin playing each Short automatically when it loads.
                </span>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Autoplay next Short"
                aria-checked={autoplayNextShort}
                onClick={() => {
                  const next = !autoplayNextShort;
                  setAutoplayNextShort(next);
                  void persistExtendedPreference({ p_autoplay_next_short: next });
                }}
                className={`relative inline-flex h-8 w-14 shrink-0 cursor-pointer items-center rounded-full p-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary ${
                  autoplayNextShort
                    ? "bg-light-primary dark:bg-dark-primary"
                    : "bg-light-outline-variant dark:bg-dark-surface-container-highest"
                }`}
              >
                <span
                  className={`inline-block h-6 w-6 transform rounded-full transition-transform ${
                    autoplayNextShort
                      ? "translate-x-6 bg-light-on-primary dark:bg-dark-on-primary"
                      : "translate-x-0 bg-light-surface-bright dark:bg-dark-on-surface"
                  }`}
                />
              </button>
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                  Playback speed
                </span>
                <span className="font-mono text-mono-sm tabular-nums text-light-on-surface dark:text-dark-on-surface">
                  {playbackSpeed}x
                </span>
              </div>
              <div role="group" aria-label="Playback speed" className="flex items-center gap-gutter-xs overflow-x-auto snap-x snap-mandatory pr-4 no-scrollbar">
                {PLAYBACK_SPEED_CHOICES.map((spd) => {
                  const selected = Math.abs(playbackSpeed - spd) < 0.01;
                  return (
                    <button
                      key={spd}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => {
                        setPlaybackSpeed(spd);
                        void persistExtendedPreference({ p_playback_speed: spd });
                      }}
                      className={`snap-start min-h-[44px] min-w-[52px] px-3 rounded-full border font-mono text-mono-sm tabular-nums shrink-0 transition-colors ${
                        selected
                          ? "border-light-primary bg-light-primary text-light-on-primary dark:border-dark-primary dark:bg-dark-primary dark:text-dark-on-primary"
                          : "border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant"
                      }`}
                    >
                      {spd}x
                    </button>
                  );
                })}
                <span className="w-2 shrink-0" aria-hidden="true" />
              </div>
            </div>
          </div>

          {/* Mobile Alarm (Unified Primary Accent) */}
          <div className="px-gutter-lg py-gutter-lg flex flex-col gap-4">
            <div className="flex items-center gap-2">
              <BellIcon size={18} className="text-light-primary dark:text-dark-primary" />
              <h2 className="font-headline text-title-md text-light-on-surface dark:text-dark-on-surface">
                Alarm
              </h2>
            </div>

            <div className="min-h-[52px] flex items-center justify-between gap-gutter-md">
              <div className="flex flex-col gap-0.5 min-w-0">
                <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                  Time&apos;s up alarm
                </span>
                <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  Alert sound when 10-minute session expires.
                </span>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Time's up alarm"
                aria-checked={alarmEnabled}
                onClick={() => {
                  const next = !alarmEnabled;
                  setAlarmEnabled(next);
                  void persistExtendedPreference({ p_alarm_enabled: next });
                }}
                className={`relative inline-flex h-8 w-14 shrink-0 cursor-pointer items-center rounded-full p-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary ${
                  alarmEnabled
                    ? "bg-light-primary dark:bg-dark-primary"
                    : "bg-light-outline-variant dark:bg-dark-surface-container-highest"
                }`}
              >
                <span
                  className={`inline-block h-6 w-6 transform rounded-full transition-transform ${
                    alarmEnabled
                      ? "translate-x-6 bg-light-on-primary dark:bg-dark-on-primary"
                      : "translate-x-0 bg-light-surface-bright dark:bg-dark-on-surface"
                  }`}
                />
              </button>
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <label htmlFor="alarm-volume-mobile" className="font-label text-label-md">
                  Alarm volume
                </label>
                <span className="font-mono text-mono-sm tabular-nums">{alarmVolume}%</span>
              </div>
              <input
                id="alarm-volume-mobile"
                type="range"
                min={0}
                max={100}
                value={alarmVolume}
                onChange={(e) => {
                  const vol = Number(e.target.value);
                  setAlarmVolume(vol);
                  void persistExtendedPreference({ p_alarm_volume: vol });
                }}
                aria-label="Alarm volume"
                className="w-full accent-light-primary dark:accent-dark-primary"
              />
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {testSoundStatus ?? "Server stays strict authority."}
              </span>
              <button
                type="button"
                onClick={handleTestSound}
                className="min-h-[44px] px-4 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container font-label text-label-md text-light-on-surface dark:text-dark-on-surface shrink-0"
              >
                Test sound
              </button>
            </div>
          </div>
        </section>

        <section className="px-gutter-lg pt-gutter-lg flex flex-col gap-gutter-md">
          {errorMessage ? (
            <p role="alert" className="font-body text-body-sm text-light-error text-center">
              {errorMessage}
            </p>
          ) : (
            <p className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant text-center">
              {statusMessage ?? "Changes apply to your next cycle."}
            </p>
          )}

          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="w-full min-h-[48px] inline-flex items-center justify-center rounded-full bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-lg"
          >
            {saving ? "Saving..." : "Save preferences"}
          </button>
        </section>

        <BottomSheet
          open={tzSheetOpen}
          onOpenChange={setTzSheetOpen}
          eyebrow="Local clock"
          title="Select timezone"
        >
          <div className="border-t border-b border-light-outline-variant dark:border-dark-outline-variant divide-y divide-light-outline-variant dark:divide-dark-outline-variant max-h-[340px] overflow-y-auto">
            {TIMEZONE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  setTimezone(opt.value);
                  setTzSheetOpen(false);
                }}
                className="w-full min-h-[52px] py-gutter-sm flex items-center justify-between gap-gutter-md text-left"
              >
                <div className="flex flex-col">
                  <span className="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">
                    {opt.label}
                  </span>
                  <span className="font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {opt.offsetHint}
                  </span>
                </div>
                {timezone === opt.value ? (
                  <span className="font-label text-label-md text-light-primary dark:text-dark-primary">
                    Selected
                  </span>
                ) : null}
              </button>
            ))}
          </div>
        </BottomSheet>
      </div>
      ) : null}
    </AppShell>
  );
}
