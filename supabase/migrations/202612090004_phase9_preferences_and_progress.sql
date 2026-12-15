-- Phase 9: Preferences (Playback Autoplay + Game Alarm), Throttled Watch Progress, Idempotent Finish Cycle

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS autoplay_next_short boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS alarm_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS alarm_volume integer NOT NULL DEFAULT 80;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'profiles_alarm_volume_check'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_alarm_volume_check CHECK (alarm_volume BETWEEN 0 AND 100);
  END IF;
END;
$$;

-- Replace 4-arg update_preferences with backwards-compatible 7-arg signature (all params optional DEFAULT NULL)
DROP FUNCTION IF EXISTS public.update_preferences(text, integer, integer, text);
DROP FUNCTION IF EXISTS private.update_preferences_impl(text, integer, integer, text);

CREATE OR REPLACE FUNCTION private.update_preferences_impl(
  p_timezone text DEFAULT NULL,
  p_cycle_limit integer DEFAULT NULL,
  p_cooldown_hours integer DEFAULT NULL,
  p_feed_mode text DEFAULT NULL,
  p_autoplay_next_short boolean DEFAULT NULL,
  p_alarm_enabled boolean DEFAULT NULL,
  p_alarm_volume integer DEFAULT NULL
)
RETURNS public.profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_profile public.profiles;
  v_tz text;
  v_limit integer;
  v_cooldown integer;
  v_mode text;
  v_autoplay boolean;
  v_alarm_enabled boolean;
  v_alarm_volume integer;
BEGIN
  v_profile := private.ensure_and_lock_profile(v_user_id);

  v_tz := COALESCE(NULLIF(btrim(p_timezone), ''), v_profile.timezone);
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = v_tz) THEN
    RAISE EXCEPTION 'Invalid IANA timezone: %', v_tz USING ERRCODE = '22023';
  END IF;

  v_limit := COALESCE(p_cycle_limit, v_profile.cycle_limit);
  IF v_limit < 1 OR v_limit > 20 THEN
    RAISE EXCEPTION 'cycle_limit must be between 1 and 20' USING ERRCODE = '22023';
  END IF;

  v_cooldown := COALESCE(p_cooldown_hours, v_profile.cooldown_hours);
  IF v_cooldown NOT IN (1, 2, 3, 4, 6, 8, 12, 24) THEN
    RAISE EXCEPTION 'cooldown_hours must be one of 1, 2, 3, 4, 6, 8, 12, 24' USING ERRCODE = '22023';
  END IF;

  v_mode := COALESCE(p_feed_mode, v_profile.feed_mode);
  IF v_mode NOT IN ('shorts_only', 'videos_only', 'mixed') THEN
    RAISE EXCEPTION 'Invalid feed_mode: %', v_mode USING ERRCODE = '22023';
  END IF;

  v_autoplay := COALESCE(p_autoplay_next_short, v_profile.autoplay_next_short);
  v_alarm_enabled := COALESCE(p_alarm_enabled, v_profile.alarm_enabled);
  v_alarm_volume := COALESCE(p_alarm_volume, v_profile.alarm_volume);

  IF v_alarm_volume < 0 OR v_alarm_volume > 100 THEN
    RAISE EXCEPTION 'alarm_volume must be between 0 and 100' USING ERRCODE = '22023';
  END IF;

  UPDATE public.profiles
  SET
    timezone = v_tz,
    cycle_limit = v_limit,
    cooldown_hours = v_cooldown,
    feed_mode = v_mode,
    autoplay_next_short = v_autoplay,
    alarm_enabled = v_alarm_enabled,
    alarm_volume = v_alarm_volume,
    updated_at = public.app_now()
  WHERE id = v_user_id
  RETURNING * INTO v_profile;

  INSERT INTO public.consumption_events (user_id, system, event_type, payload)
  VALUES (
    v_user_id,
    'profile',
    'preferences_updated',
    jsonb_build_object(
      'timezone', v_tz,
      'cycle_limit', v_limit,
      'cooldown_hours', v_cooldown,
      'feed_mode', v_mode,
      'autoplay_next_short', v_autoplay,
      'alarm_enabled', v_alarm_enabled,
      'alarm_volume', v_alarm_volume
    )
  );

  RETURN v_profile;
END;
$$;

REVOKE ALL ON FUNCTION private.update_preferences_impl(text, integer, integer, text, boolean, boolean, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.update_preferences_impl(text, integer, integer, text, boolean, boolean, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.update_preferences(
  p_timezone text DEFAULT NULL,
  p_cycle_limit integer DEFAULT NULL,
  p_cooldown_hours integer DEFAULT NULL,
  p_feed_mode text DEFAULT NULL,
  p_autoplay_next_short boolean DEFAULT NULL,
  p_alarm_enabled boolean DEFAULT NULL,
  p_alarm_volume integer DEFAULT NULL
)
RETURNS public.profiles
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT private.update_preferences_impl(
    p_timezone, p_cycle_limit, p_cooldown_hours, p_feed_mode,
    p_autoplay_next_short, p_alarm_enabled, p_alarm_volume
  );
$$;

REVOKE ALL ON FUNCTION public.update_preferences(text, integer, integer, text, boolean, boolean, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_preferences(text, integer, integer, text, boolean, boolean, integer) TO authenticated;

-- Throttled watch progress persistence (never marks completed or finishes cycle)
CREATE OR REPLACE FUNCTION private.save_cycle_item_progress_impl(
  p_cycle_item_id uuid,
  p_watch_percent integer
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_clamped integer := LEAST(99, GREATEST(0, COALESCE(p_watch_percent, 0)));
  v_updated integer;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  UPDATE public.cycle_items ci
  SET watch_percent = GREATEST(ci.watch_percent, v_clamped)
  FROM public.cycles c
  WHERE ci.id = p_cycle_item_id
    AND ci.user_id = v_user_id
    AND ci.is_completed = false
    AND c.id = ci.cycle_id
    AND c.user_id = v_user_id
    AND c.status = 'active'
  RETURNING ci.watch_percent INTO v_updated;

  RETURN COALESCE(v_updated, 0);
END;
$$;

REVOKE ALL ON FUNCTION private.save_cycle_item_progress_impl(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.save_cycle_item_progress_impl(uuid, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.save_cycle_item_progress(
  p_cycle_item_id uuid,
  p_watch_percent integer
)
RETURNS integer
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT private.save_cycle_item_progress_impl(p_cycle_item_id, p_watch_percent);
$$;

REVOKE ALL ON FUNCTION public.save_cycle_item_progress(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_cycle_item_progress(uuid, integer) TO authenticated;

-- Idempotent explicit Finish Cycle check (never auto-completes an unfinished cycle)
CREATE OR REPLACE FUNCTION private.finish_shorts_cycle_impl(p_cycle_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_profile public.profiles;
  v_now timestamptz := public.app_now();
  v_cycle public.cycles;
  v_completed integer;
  v_remaining integer;
  v_cooldown_until timestamptz;
BEGIN
  v_profile := private.ensure_and_lock_profile(v_user_id);

  SELECT * INTO v_cycle
  FROM public.cycles
  WHERE id = p_cycle_id AND user_id = v_user_id
  FOR UPDATE;

  IF v_cycle.id IS NULL THEN
    RAISE EXCEPTION 'Cycle not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_cycle.status = 'completed' THEN
    RETURN jsonb_build_object(
      'cycle_id', v_cycle.id,
      'status', v_cycle.status,
      'completed_count', v_cycle.completed_count,
      'target_count', v_cycle.target_count,
      'cooldown_until', v_cycle.cooldown_until,
      'cooldown_hours_snapshot', v_cycle.cooldown_hours_snapshot,
      'idempotent_replay', true
    );
  END IF;

  SELECT count(*) INTO v_completed
  FROM public.cycle_items
  WHERE cycle_id = v_cycle.id AND is_completed = true;

  IF v_completed < v_cycle.target_count THEN
    v_remaining := v_cycle.target_count - v_completed;
    RAISE EXCEPTION '% Short% still need% to be completed. Go back to finish them.',
      v_remaining,
      CASE WHEN v_remaining = 1 THEN '' ELSE 's' END,
      CASE WHEN v_remaining = 1 THEN 's' ELSE '' END
      USING ERRCODE = 'P0001';
  END IF;

  v_cooldown_until := v_now + make_interval(hours => v_profile.cooldown_hours);

  UPDATE public.cycles
  SET
    completed_count = v_completed,
    status = 'completed',
    completed_at = v_now,
    cooldown_hours_snapshot = v_profile.cooldown_hours,
    cooldown_until = v_cooldown_until
  WHERE id = v_cycle.id
  RETURNING * INTO v_cycle;

  INSERT INTO public.consumption_events (user_id, system, event_type, payload)
  VALUES (
    v_user_id,
    'shorts',
    'cycle_completed',
    jsonb_build_object(
      'cycle_id', v_cycle.id,
      'cooldown_hours_snapshot', v_profile.cooldown_hours,
      'cooldown_until', v_cooldown_until
    )
  );

  RETURN jsonb_build_object(
    'cycle_id', v_cycle.id,
    'status', v_cycle.status,
    'completed_count', v_cycle.completed_count,
    'target_count', v_cycle.target_count,
    'cooldown_until', v_cycle.cooldown_until,
    'cooldown_hours_snapshot', v_cycle.cooldown_hours_snapshot,
    'idempotent_replay', false
  );
END;
$$;

REVOKE ALL ON FUNCTION private.finish_shorts_cycle_impl(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.finish_shorts_cycle_impl(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.finish_shorts_cycle(p_cycle_id uuid)
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT private.finish_shorts_cycle_impl(p_cycle_id);
$$;

REVOKE ALL ON FUNCTION public.finish_shorts_cycle(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finish_shorts_cycle(uuid) TO authenticated;
