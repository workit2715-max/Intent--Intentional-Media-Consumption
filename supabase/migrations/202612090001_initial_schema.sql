-- Phase 2: Initial Schema, RLS Policies, Indexes & Realtime Publication
-- Enforce all limits, windows, and cross-user isolation in Postgres.

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_cron;

-- Non-exposed schema for internal helpers
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;

-- Authoritative UTC server clock.
-- Production strictly uses pg_catalog.now(); never trust client timestamps.
CREATE OR REPLACE FUNCTION public.app_now()
RETURNS timestamptz
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT pg_catalog.now();
$$;

REVOKE ALL ON FUNCTION public.app_now() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_now() TO authenticated, service_role;

-- Timezone-aware local date and time helpers
CREATE OR REPLACE FUNCTION public.local_today(p_tz text)
RETURNS date
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT (public.app_now() AT TIME ZONE p_tz)::date;
$$;

CREATE OR REPLACE FUNCTION public.local_time_now(p_tz text)
RETURNS time
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT (public.app_now() AT TIME ZONE p_tz)::time;
$$;

REVOKE ALL ON FUNCTION public.local_today(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.local_time_now(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.local_today(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.local_time_now(text) TO authenticated, service_role;

-- 1. Profiles
CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name text,
  email text,
  timezone text NOT NULL DEFAULT 'Asia/Kolkata',
  cycle_limit integer NOT NULL DEFAULT 10 CHECK (cycle_limit BETWEEN 1 AND 20),
  cooldown_hours integer NOT NULL DEFAULT 3 CHECK (cooldown_hours IN (1, 2, 3, 4, 6, 8, 12, 24)),
  feed_mode text NOT NULL DEFAULT 'shorts_only' CHECK (feed_mode IN ('shorts_only', 'videos_only', 'mixed')),
  watch_threshold_pct integer NOT NULL DEFAULT 80 CHECK (watch_threshold_pct BETWEEN 50 AND 100),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

-- 2. Allowed Creators (Change A)
CREATE TABLE public.creators (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  channel_id text NOT NULL CHECK (channel_id ~ '^UC[A-Za-z0-9_-]{20,30}$'),
  handle text,
  title text NOT NULL,
  avatar_url text,
  is_active boolean NOT NULL DEFAULT true,
  added_at timestamptz NOT NULL DEFAULT public.app_now(),
  CONSTRAINT creators_user_channel_unique UNIQUE (user_id, channel_id)
);

CREATE INDEX creators_user_active_idx ON public.creators (user_id, is_active);

-- 3. Content Items Pool (rolling 24h eligibility + completion tracking)
CREATE TABLE public.content_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  creator_id uuid REFERENCES public.creators(id) ON DELETE SET NULL,
  youtube_video_id text NOT NULL CHECK (youtube_video_id ~ '^[A-Za-z0-9_-]{6,20}$'),
  channel_id text NOT NULL,
  creator_title text NOT NULL,
  creator_handle text,
  title text NOT NULL,
  thumbnail_url text,
  duration_seconds integer CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
  classification text NOT NULL CHECK (classification IN ('verified_short', 'likely_short', 'long_video', 'unknown')),
  published_at timestamptz NOT NULL,
  fetched_at timestamptz NOT NULL DEFAULT public.app_now(),
  completed_at timestamptz,
  CONSTRAINT content_items_user_video_unique UNIQUE (user_id, youtube_video_id)
);

CREATE INDEX content_items_user_published_idx ON public.content_items (user_id, published_at DESC);
CREATE INDEX content_items_creator_id_idx ON public.content_items (creator_id);

-- 4. Shorts Cycles (Change B: manual generation, one active per user, fixed cooldown)
CREATE TABLE public.cycles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  feed_mode text NOT NULL CHECK (feed_mode IN ('shorts_only', 'videos_only', 'mixed')),
  target_count integer NOT NULL CHECK (target_count BETWEEN 1 AND 20),
  completed_count integer NOT NULL DEFAULT 0 CHECK (completed_count >= 0 AND completed_count <= target_count),
  current_index integer NOT NULL DEFAULT 0 CHECK (current_index >= 0),
  status text NOT NULL CHECK (status IN ('active', 'completed')),
  window_start_at timestamptz NOT NULL,
  generated_at timestamptz NOT NULL DEFAULT public.app_now(),
  completed_at timestamptz,
  cooldown_hours_snapshot integer CHECK (cooldown_hours_snapshot IS NULL OR cooldown_hours_snapshot IN (1, 2, 3, 4, 6, 8, 12, 24)),
  cooldown_until timestamptz,
  idempotency_key text
);

CREATE UNIQUE INDEX cycles_one_active_per_user_idx
  ON public.cycles (user_id)
  WHERE status = 'active';

CREATE UNIQUE INDEX cycles_user_idempotency_idx
  ON public.cycles (user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX cycles_user_completed_idx ON public.cycles (user_id, completed_at DESC);

-- 5. Cycle Items (immutable ordered snapshot)
CREATE TABLE public.cycle_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cycle_id uuid NOT NULL REFERENCES public.cycles(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  content_item_id uuid NOT NULL REFERENCES public.content_items(id) ON DELETE CASCADE,
  position integer NOT NULL CHECK (position >= 0),
  youtube_video_id text NOT NULL,
  title text NOT NULL,
  creator_title text NOT NULL,
  creator_handle text,
  thumbnail_url text,
  duration_seconds integer,
  classification text NOT NULL CHECK (classification IN ('verified_short', 'likely_short', 'long_video', 'unknown')),
  is_completed boolean NOT NULL DEFAULT false,
  completed_at timestamptz,
  watch_percent integer NOT NULL DEFAULT 0 CHECK (watch_percent BETWEEN 0 AND 100),
  CONSTRAINT cycle_items_cycle_position_unique UNIQUE (cycle_id, position),
  CONSTRAINT cycle_items_cycle_content_unique UNIQUE (cycle_id, content_item_id)
);

CREATE INDEX cycle_items_user_id_idx ON public.cycle_items (user_id);
CREATE INDEX cycle_items_content_item_id_idx ON public.cycle_items (content_item_id);

-- 6. Daily Video Selections (00:00 - 08:00 local window, max 2)
CREATE TABLE public.daily_video_selections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  local_date date NOT NULL,
  slot_index integer NOT NULL CHECK (slot_index IN (1, 2)),
  url text NOT NULL,
  embed_url text,
  provider text NOT NULL,
  title text NOT NULL,
  thumbnail_url text,
  duration_seconds integer,
  is_embeddable boolean NOT NULL DEFAULT true,
  unsupported_reason text,
  created_at timestamptz NOT NULL DEFAULT public.app_now(),
  updated_at timestamptz NOT NULL DEFAULT public.app_now(),
  CONSTRAINT daily_video_selections_slot_unique UNIQUE (user_id, local_date, slot_index)
);

CREATE INDEX daily_video_selections_user_date_idx ON public.daily_video_selections (user_id, local_date);

-- 7. Daily Game Selections (00:00 - 10:00 local window, max 2)
CREATE TABLE public.daily_game_selections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  local_date date NOT NULL,
  slot_index integer NOT NULL CHECK (slot_index IN (1, 2)),
  provider text NOT NULL,
  title text NOT NULL,
  url text NOT NULL,
  embed_url text,
  launch_mode text NOT NULL CHECK (launch_mode IN ('iframe', 'external_tab', 'unsupported')),
  unsupported_reason text,
  created_at timestamptz NOT NULL DEFAULT public.app_now(),
  updated_at timestamptz NOT NULL DEFAULT public.app_now(),
  CONSTRAINT daily_game_selections_slot_unique UNIQUE (user_id, local_date, slot_index)
);

CREATE INDEX daily_game_selections_user_date_idx ON public.daily_game_selections (user_id, local_date);

-- 8. Game Sessions (one pending or active session per user across all devices)
CREATE TABLE public.game_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  selection_id uuid NOT NULL REFERENCES public.daily_game_selections(id) ON DELETE CASCADE,
  local_date date NOT NULL,
  device_label text,
  launch_mode text NOT NULL CHECK (launch_mode IN ('iframe', 'external_tab')),
  status text NOT NULL CHECK (status IN ('pending', 'active', 'ended', 'expired', 'failed')),
  pending_expires_at timestamptz NOT NULL,
  started_at timestamptz,
  expires_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT public.app_now()
);

CREATE UNIQUE INDEX game_sessions_one_open_per_user_idx
  ON public.game_sessions (user_id)
  WHERE status IN ('pending', 'active');

CREATE INDEX game_sessions_user_date_idx ON public.game_sessions (user_id, local_date);
CREATE INDEX game_sessions_selection_id_idx ON public.game_sessions (selection_id);
CREATE INDEX game_sessions_open_expiry_idx
  ON public.game_sessions (status, expires_at, pending_expires_at)
  WHERE status IN ('pending', 'active');

-- 9. Game Attempts (4 total attempts per local calendar day across both games)
CREATE TABLE public.game_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  session_id uuid NOT NULL UNIQUE REFERENCES public.game_sessions(id) ON DELETE CASCADE,
  selection_id uuid NOT NULL REFERENCES public.daily_game_selections(id) ON DELETE CASCADE,
  local_date date NOT NULL,
  attempt_number integer NOT NULL CHECK (attempt_number BETWEEN 1 AND 4),
  started_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  CONSTRAINT game_attempts_user_date_num_unique UNIQUE (user_id, local_date, attempt_number)
);

CREATE INDEX game_attempts_user_date_idx ON public.game_attempts (user_id, local_date);
CREATE INDEX game_attempts_selection_id_idx ON public.game_attempts (selection_id);

-- 10. Append-only Audit Log
CREATE TABLE public.consumption_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  system text NOT NULL CHECK (system IN ('auth', 'profile', 'shorts', 'videos', 'games')),
  event_type text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  occurred_at timestamptz NOT NULL DEFAULT public.app_now()
);

CREATE INDEX consumption_events_user_occurred_idx ON public.consumption_events (user_id, occurred_at DESC);

-- Enable Row Level Security on every table
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.creators ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.content_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cycles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cycle_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_video_selections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_game_selections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.game_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.game_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.consumption_events ENABLE ROW LEVEL SECURITY;

-- Restrict direct table privileges: authenticated users may only SELECT their own rows;
-- ALL mutations must go through SECURITY DEFINER RPC functions.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA public TO anon, authenticated;

GRANT SELECT ON
  public.profiles,
  public.creators,
  public.content_items,
  public.cycles,
  public.cycle_items,
  public.daily_video_selections,
  public.daily_game_selections,
  public.game_sessions,
  public.game_attempts,
  public.consumption_events
TO authenticated;

-- Per-user SELECT RLS policies using (SELECT auth.uid()) for optimal query plans
CREATE POLICY profiles_select_own ON public.profiles
  FOR SELECT TO authenticated USING (id = (SELECT auth.uid()));

CREATE POLICY creators_select_own ON public.creators
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));

CREATE POLICY content_items_select_own ON public.content_items
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));

CREATE POLICY cycles_select_own ON public.cycles
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));

CREATE POLICY cycle_items_select_own ON public.cycle_items
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));

CREATE POLICY daily_video_selections_select_own ON public.daily_video_selections
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));

CREATE POLICY daily_game_selections_select_own ON public.daily_game_selections
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));

CREATE POLICY game_sessions_select_own ON public.game_sessions
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));

CREATE POLICY game_attempts_select_own ON public.game_attempts
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));

CREATE POLICY consumption_events_select_own ON public.consumption_events
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));

-- Auto-create profile when a user signs up
CREATE OR REPLACE FUNCTION private.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, display_name)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(
      NULLIF(NEW.raw_user_meta_data ->> 'full_name', ''),
      NULLIF(NEW.raw_user_meta_data ->> 'name', ''),
      split_part(COALESCE(NEW.email, ''), '@', 1)
    )
  )
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.consumption_events (user_id, system, event_type, payload)
  VALUES (
    NEW.id,
    'auth',
    'account_created',
    jsonb_build_object('email', NEW.email)
  );

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.handle_new_user() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION private.handle_new_user();

-- Enable Supabase Realtime on live-synced user tables
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE
      public.profiles,
      public.creators,
      public.cycles,
      public.cycle_items,
      public.daily_video_selections,
      public.daily_game_selections,
      public.game_sessions,
      public.game_attempts;
  END IF;
END;
$$;
