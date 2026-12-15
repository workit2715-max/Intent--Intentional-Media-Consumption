export type FeedMode = "shorts_only" | "videos_only" | "mixed";
export type ShortsStateKind = "NO_CYCLE" | "ACTIVE" | "COOLDOWN" | "READY";
export type ContentClassification =
  | "verified_short"
  | "likely_short"
  | "long_video"
  | "unknown";
export type GameLaunchMode = "iframe" | "external_tab" | "unsupported";
export type GameSessionStatus = "pending" | "active" | "ended" | "expired" | "failed";

export interface UserProfile {
  id: string;
  display_name: string | null;
  email: string | null;
  timezone: string;
  cycle_limit: number;
  cooldown_hours: number;
  feed_mode: FeedMode;
  watch_threshold_pct: number;
  autoplay_next_short?: boolean;
  alarm_enabled?: boolean;
  alarm_volume?: number;
  playback_speed?: number;
  created_at: string;
  updated_at: string;
}

export interface Creator {
  id: string;
  user_id: string;
  channel_id: string;
  handle: string | null;
  title: string;
  avatar_url: string | null;
  is_active: boolean;
  added_at: string;
}

export interface Cycle {
  id: string;
  user_id: string;
  feed_mode: FeedMode;
  target_count: number;
  completed_count: number;
  skipped_count?: number;
  current_index: number;
  status: "active" | "completed";
  window_start_at: string;
  generated_at: string;
  completed_at: string | null;
  cooldown_hours_snapshot: number | null;
  cooldown_until: string | null;
}

export interface CycleItem {
  id: string;
  cycle_id: string;
  user_id: string;
  content_item_id: string;
  position: number;
  youtube_video_id: string;
  title: string;
  creator_title: string;
  creator_handle: string | null;
  thumbnail_url: string | null;
  duration_seconds: number | null;
  classification: ContentClassification;
  status?: "pending" | "completed" | "skipped";
  is_completed: boolean;
  completed_at: string | null;
  skipped_at?: string | null;
  watch_percent: number;
  covered_seconds?: number;
  played_ranges?: Array<[number, number]>;
}

export interface DailyVideoSelection {
  id: string;
  user_id: string;
  local_date: string;
  slot_index: 1 | 2;
  url: string;
  embed_url: string | null;
  provider: string;
  title: string;
  thumbnail_url: string | null;
  duration_seconds: number | null;
  is_embeddable: boolean;
  unsupported_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface DailyGameSelection {
  id: string;
  user_id: string;
  local_date: string;
  slot_index: 1 | 2;
  provider: string;
  title: string;
  url: string;
  embed_url: string | null;
  launch_mode: GameLaunchMode;
  unsupported_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface GameSession {
  id: string;
  user_id: string;
  selection_id: string;
  local_date: string;
  device_label: string | null;
  launch_mode: "iframe" | "external_tab";
  status: GameSessionStatus;
  pending_expires_at: string;
  started_at: string | null;
  expires_at: string | null;
  ended_at: string | null;
  created_at: string;
}

export interface GameAttempt {
  id: string;
  user_id: string;
  session_id: string;
  selection_id: string;
  local_date: string;
  attempt_number: number;
  started_at: string;
  expires_at: string;
}

export interface IntentState {
  server_now: string;
  local_date: string;
  local_time: string;
  profile: UserProfile;
  shorts: {
    state: ShortsStateKind;
    active_creator_count: number;
    creators: Creator[];
    active_cycle: Cycle | null;
    cycle_items: CycleItem[];
    latest_completed_cycle: Cycle | null;
  };
  videos: {
    window_open: boolean;
    closes_at_local: string;
    selections: DailyVideoSelection[];
  };
  games: {
    window_open: boolean;
    closes_at_local: string;
    attempts_used: number;
    attempts_remaining: number;
    selections: DailyGameSelection[];
    attempts: GameAttempt[];
    open_session: GameSession | null;
    latest_session: GameSession | null;
  };
}
