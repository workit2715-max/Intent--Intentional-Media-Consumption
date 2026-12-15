import { formatCountdownHms, formatCountdownShort } from "@/lib/clock";
import type { IntentState } from "@/types/intent";

export interface ZonedClockParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekdayShort: string;
  monthShort: string;
  isoDate: string;
}

const VALID_FALLBACK_TZ = "Asia/Kolkata";

export function normalizeTimezone(tz: string | null | undefined): string {
  const candidate = (tz ?? "").trim() || VALID_FALLBACK_TZ;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: candidate });
    return candidate;
  } catch {
    return VALID_FALLBACK_TZ;
  }
}

export function getZonedClockParts(nowMs: number, timeZone: string): ZonedClockParts {
  const tz = normalizeTimezone(timeZone);
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parts = dtf.formatToParts(new Date(nowMs));
  const map = new Map<string, string>();
  for (const p of parts) {
    if (p.type !== "literal") map.set(p.type, p.value);
  }

  const labelParts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    weekday: "short",
    month: "short",
  }).formatToParts(new Date(nowMs));
  const labelMap = new Map<string, string>();
  for (const p of labelParts) {
    if (p.type !== "literal") labelMap.set(p.type, p.value);
  }

  const year = Number(map.get("year") ?? "1970");
  const month = Number(map.get("month") ?? "1");
  const day = Number(map.get("day") ?? "1");
  const rawHour = Number(map.get("hour") ?? "0");
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(map.get("minute") ?? "0");
  const second = Number(map.get("second") ?? "0");

  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    weekdayShort: labelMap.get("weekday") ?? "",
    monthShort: labelMap.get("month") ?? "",
    isoDate: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
  };
}

/**
 * Returns the approximate UTC epoch ms for a local calendar date/time in `timeZone`,
 * accurately accounting for DST offsets on that date.
 */
function zonedLocalToUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  timeZone: string
): number {
  const tz = normalizeTimezone(timeZone);
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, second);
  const zonedAtGuess = getZonedClockParts(utcGuess, tz);
  const zonedAsUtc = Date.UTC(
    zonedAtGuess.year,
    zonedAtGuess.month - 1,
    zonedAtGuess.day,
    zonedAtGuess.hour,
    zonedAtGuess.minute,
    zonedAtGuess.second
  );
  let refined = utcGuess + (utcGuess - zonedAsUtc);
  // Second pass handles 1-hour DST jump boundaries cleanly
  const zonedSecond = getZonedClockParts(refined, tz);
  const secondAsUtc = Date.UTC(
    zonedSecond.year,
    zonedSecond.month - 1,
    zonedSecond.day,
    zonedSecond.hour,
    zonedSecond.minute,
    zonedSecond.second
  );
  refined = refined + (utcGuess - secondAsUtc);
  return refined;
}

export interface WindowStatus {
  isOpen: boolean;
  msUntilClose: number;
  msUntilNextOpen: number;
  closesAtLabel: string;
}

export function computeDailyWindowStatus(
  nowMs: number,
  timeZone: string,
  closeHour: number
): WindowStatus {
  const parts = getZonedClockParts(nowMs, timeZone);
  const closeUtcMs = zonedLocalToUtcMs(
    parts.year,
    parts.month,
    parts.day,
    closeHour,
    0,
    0,
    timeZone
  );
  const isOpen = nowMs < closeUtcMs;
  const tomorrow = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + 1));
  const nextMidnightUtcMs = zonedLocalToUtcMs(
    tomorrow.getUTCFullYear(),
    tomorrow.getUTCMonth() + 1,
    tomorrow.getUTCDate(),
    0,
    0,
    0,
    timeZone
  );

  return {
    isOpen,
    msUntilClose: isOpen ? Math.max(0, closeUtcMs - nowMs) : 0,
    msUntilNextOpen: isOpen ? 0 : Math.max(0, nextMidnightUtcMs - nowMs),
    closesAtLabel: `${closeHour === 12 ? 12 : closeHour % 12}:00 AM`,
  };
}

export function formatHeaderDateBadge(nowMs: number, timeZone: string): string {
  const parts = getZonedClockParts(nowMs, timeZone);
  return `${parts.weekdayShort}, ${parts.monthShort} ${parts.day}`;
}

export interface DashboardViewModel {
  dateBadge: string;
  timezone: string;
  shorts: {
    statusLabel: string;
    progressRatio: number;
    progressText: string;
    metric2Label: string;
    metric2Sublabel: string;
    countdownText: string;
    dotsFilled: number;
    dotsTotal: number;
    dotsText: string;
    ctaLabel: string;
    mobileRowSubtitle: string;
    mobileCenterValue: string;
    mobileCenterLabel: string;
    sheetStatus: string;
    sheetLimit: string;
    href: "/shorts";
  };
  videos: {
    isOpen: boolean;
    statusLabel: string;
    progressRatio: number;
    slotsText: string;
    windowSublabel: string;
    countdownText: string;
    ctaLabel: string;
    mobileRowSubtitle: string;
    mobileCenterValue: string;
    mobileCenterLabel: string;
    sheetStatus: string;
    sheetLimit: string;
    href: "/videos";
  };
  games: {
    isOpen: boolean;
    statusLabel: string;
    progressRatio: number;
    slotsText: string;
    windowSublabel: string;
    countdownText: string;
    attemptsRemaining: number;
    attemptsUsed: number;
    attemptsText: string;
    ctaLabel: string;
    mobileRowSubtitle: string;
    mobileCenterValue: string;
    mobileCenterLabel: string;
    sheetStatus: string;
    sheetLimit: string;
    href: "/games";
  };
}

export function buildDashboardViewModel(
  state: IntentState,
  nowMs: number
): DashboardViewModel {
  const tz = normalizeTimezone(state.profile.timezone);
  const dateBadge = formatHeaderDateBadge(nowMs, tz);

  // Shorts view model (truthful live state + Change B cooldown expiry accuracy)
  const rawCooldownIso = state.shorts.latest_completed_cycle?.cooldown_until ?? null;
  const cooldownMsRemaining = rawCooldownIso
    ? Math.max(0, Date.parse(rawCooldownIso) - nowMs)
    : 0;

  let effectiveShortsState = state.shorts.state;
  if (effectiveShortsState === "COOLDOWN" && cooldownMsRemaining <= 0) {
    effectiveShortsState = "READY";
  }

  let shortsStatusLabel = "Ready";
  let shortsProgressRatio = 0;
  let shortsProgressText = `0 / ${state.profile.cycle_limit} clips`;
  let shortsMetric2Label = "Feed generation";
  let shortsMetric2Sublabel = "Manual Generate Now";
  let shortsCountdownText = "Ready";
  let shortsCtaLabel = "Generate cycle";
  let shortsMobileSubtitle = `${state.shorts.active_creator_count} active creator${state.shorts.active_creator_count === 1 ? "" : "s"} · ready`;
  let shortsMobileCenterValue = "Ready";
  let shortsMobileCenterLabel = "Generate Shorts";
  let shortsSheetStatus = "Ready for manual generation";

  if (effectiveShortsState === "NO_CYCLE") {
    shortsStatusLabel = state.shorts.active_creator_count > 0 ? "Ready" : "Setup needed";
    shortsProgressRatio = 0;
    shortsProgressText = `0 / ${state.profile.cycle_limit} clips`;
    shortsMetric2Label = "Allowed creators";
    shortsMetric2Sublabel =
      state.shorts.active_creator_count > 0
        ? "Waiting for first cycle"
        : "Add creator to begin";
    shortsCountdownText = `${state.shorts.active_creator_count} active`;
    shortsCtaLabel = state.shorts.active_creator_count > 0 ? "Generate cycle" : "Add creators";
    shortsMobileSubtitle =
      state.shorts.active_creator_count > 0
        ? "No cycle active · tap to generate"
        : "Add your first creator to start";
    shortsMobileCenterValue =
      state.shorts.active_creator_count > 0 ? "Ready" : "0 creators";
    shortsMobileCenterLabel = "Shorts cycle";
    shortsSheetStatus =
      state.shorts.active_creator_count > 0
        ? `${state.shorts.active_creator_count} active creators ready`
        : "No active creators added";
  } else if (effectiveShortsState === "ACTIVE" && state.shorts.active_cycle) {
    const completed = state.shorts.active_cycle.completed_count;
    const skipped = state.shorts.active_cycle.skipped_count ?? 0;
    const resolved = completed + skipped;
    const target = Math.max(1, state.shorts.active_cycle.target_count);
    shortsStatusLabel = "Cycle active";
    shortsProgressRatio = Math.min(1, resolved / target);
    shortsProgressText = `${resolved} / ${target} done`;
    shortsMetric2Label = "Saved position";
    shortsMetric2Sublabel = `${completed} watched · ${skipped} skipped`;
    shortsCountdownText = `#${state.shorts.active_cycle.current_index + 1} of ${target}`;
    shortsCtaLabel = "Resume Shorts";
    shortsMobileSubtitle = `${resolved} of ${target} done · ${completed} watched · ${skipped} skipped`;
    shortsMobileCenterValue = `${resolved} / ${target}`;
    shortsMobileCenterLabel = "Shorts cycle";
    shortsSheetStatus = `${resolved} of ${target} done (${completed} watched · ${skipped} skipped)`;
  } else if (effectiveShortsState === "COOLDOWN") {
    const completedCycle = state.shorts.latest_completed_cycle;
    const hrs = completedCycle?.cooldown_hours_snapshot ?? state.profile.cooldown_hours;
    const doneCompleted = completedCycle?.completed_count ?? 0;
    const doneSkipped = completedCycle?.skipped_count ?? 0;
    const doneResolved = doneCompleted + doneSkipped;
    shortsStatusLabel = "Cooldown";
    shortsProgressRatio = 1;
    shortsProgressText = completedCycle
      ? `${doneResolved} / ${completedCycle.target_count} done`
      : "Cycle finished";
    shortsMetric2Label = "Cooldown timer";
    shortsMetric2Sublabel = `${hrs}h pause · ${doneCompleted} watched · ${doneSkipped} skipped`;
    shortsCountdownText = formatCountdownHms(cooldownMsRemaining);
    shortsCtaLabel = "View cooldown";
    shortsMobileSubtitle = `Cooldown · ${formatCountdownShort(cooldownMsRemaining)} left`;
    shortsMobileCenterValue = formatCountdownShort(cooldownMsRemaining);
    shortsMobileCenterLabel = "Shorts cooldown";
    shortsSheetStatus = `Cooling down (${formatCountdownShort(cooldownMsRemaining)} left)`;
  }

  // Videos view model (00:00 - 08:00 AM local, max 2)
  const videosWindow = computeDailyWindowStatus(nowMs, tz, 8);
  const videoCount = state.videos.selections.length;
  const videosProgressRatio = videosWindow.isOpen
    ? Math.max(0.08, Math.min(1, videosWindow.msUntilClose / (8 * 3600 * 1000)))
    : videoCount / 2;

  // Games view model (00:00 - 10:00 AM local, max 2, 4 shared 10m attempts)
  const gamesWindow = computeDailyWindowStatus(nowMs, tz, 10);
  const gameCount = state.games.selections.length;
  const attemptsRemaining = state.games.attempts_remaining;
  const attemptsUsed = state.games.attempts_used;
  const openSession = state.games.open_session;
  const openSessionMs =
    openSession?.status === "active" && openSession.expires_at
      ? Math.max(0, Date.parse(openSession.expires_at) - nowMs)
      : 0;

  return {
    dateBadge,
    timezone: tz,
    shorts: {
      statusLabel: shortsStatusLabel,
      progressRatio: shortsProgressRatio,
      progressText: shortsProgressText,
      metric2Label: shortsMetric2Label,
      metric2Sublabel: shortsMetric2Sublabel,
      countdownText: shortsCountdownText,
      dotsFilled: state.shorts.active_creator_count,
      dotsTotal: Math.max(1, state.shorts.creators.length),
      dotsText: `${state.shorts.active_creator_count} active`,
      ctaLabel: shortsCtaLabel,
      mobileRowSubtitle: shortsMobileSubtitle,
      mobileCenterValue: shortsMobileCenterValue,
      mobileCenterLabel: shortsMobileCenterLabel,
      sheetStatus: shortsSheetStatus,
      sheetLimit: `${state.profile.cycle_limit} clips max · ${state.profile.cooldown_hours}h cooldown`,
      href: "/shorts",
    },
    videos: {
      isOpen: videosWindow.isOpen,
      statusLabel: videosWindow.isOpen ? "Window open" : "Frozen",
      progressRatio: videosProgressRatio,
      slotsText: `${videoCount} / 2 picked`,
      windowSublabel: videosWindow.isOpen
        ? "Closes at 8:00 AM"
        : "Opens at 12:00 AM",
      countdownText: formatCountdownHms(
        videosWindow.isOpen ? videosWindow.msUntilClose : videosWindow.msUntilNextOpen
      ),
      ctaLabel: videosWindow.isOpen
        ? videoCount < 2
          ? "Pick daily videos"
          : "Manage today's videos"
        : videoCount > 0
          ? "Watch today's videos"
          : "View locked window",
      mobileRowSubtitle: videosWindow.isOpen
        ? `Choose by 8 AM · ${formatCountdownShort(videosWindow.msUntilClose)} left`
        : `${videoCount} of 2 picked · frozen`,
      mobileCenterValue: videosWindow.isOpen
        ? formatCountdownShort(videosWindow.msUntilClose)
        : `${videoCount} / 2`,
      mobileCenterLabel: videosWindow.isOpen ? "Choose by 8 AM" : "Videos frozen",
      sheetStatus: `${videoCount} of 2 slots filled`,
      sheetLimit: videosWindow.isOpen ? "Selection closes at 8:00 AM" : "Selection locked until midnight",
      href: "/videos",
    },
    games: {
      isOpen: gamesWindow.isOpen,
      statusLabel:
        openSession?.status === "active" && openSessionMs > 0
          ? "Session active"
          : gamesWindow.isOpen
            ? "Window open"
            : "Selection locked",
      progressRatio: attemptsRemaining / 4,
      slotsText: `${gameCount} / 2 picked`,
      windowSublabel:
        openSession?.status === "active" && openSessionMs > 0
          ? "10-minute session timer"
          : gamesWindow.isOpen
            ? "Closes at 10:00 AM"
            : "Selection opens 12:00 AM",
      countdownText:
        openSession?.status === "active" && openSessionMs > 0
          ? formatCountdownHms(openSessionMs)
          : formatCountdownHms(
              gamesWindow.isOpen ? gamesWindow.msUntilClose : gamesWindow.msUntilNextOpen
            ),
      attemptsRemaining,
      attemptsUsed,
      attemptsText: `${attemptsRemaining} of 4`,
      ctaLabel:
        openSession?.status === "active" && openSessionMs > 0
          ? "Resume session"
          : "Open Games",
      mobileRowSubtitle:
        openSession?.status === "active" && openSessionMs > 0
          ? `Active session · ${formatCountdownShort(openSessionMs)} left`
          : `${attemptsRemaining} attempts left`,
      mobileCenterValue: `${attemptsRemaining} left`,
      mobileCenterLabel: "Daily attempts",
      sheetStatus: `${attemptsRemaining} of 4 attempts left (${gameCount}/2 selected)`,
      sheetLimit: "10:00 session cap · selection locks 10 AM",
      href: "/games",
    },
  };
}
