-- Phase 10: Playback Speed Preference, Played-Range Coverage Anti-Cheat, and Explicit Partial Finish

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS playback_speed numeric(3,2) NOT NULL DEFAULT 1.0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'profiles_playback_speed_check'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_playback_speed_check CHECK (playback_speed BETWEEN 0.25 AND 2.0);
  END IF;
END;
$$;

ALTER TABLE public.cycles
  ADD COLUMN IF NOT EXISTS last_position_at timestamptz NOT NULL DEFAULT public.app_now();

ALTER TABLE public.cycle_items
  ADD COLUMN IF NOT EXISTS played_ranges jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS covered_seconds numeric(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_progress_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'cycle_items_covered_seconds_check'
  ) THEN
    ALTER TABLE public.cycle_items
      ADD CONSTRAINT cycle_items_covered_seconds_check CHECK (covered_seconds >= 0);
  END IF;
END;
$$;

-- Extend update_preferences with optional 8th parameter p_playback_speed
DROP FUNCTION IF EXISTS public.update_preferences(text, integer, integer, text, boolean, boolean, integer);
DROP FUNCTION IF EXISTS private.update_preferences_impl(text, integer, integer, text, boolean, boolean, integer);

CREATE OR REPLACE FUNCTION private.update_preferences_impl(
  p_timezone text DEFAULT NULL,
  p_cycle_limit integer DEFAULT NULL,
  p_cooldown_hours integer DEFAULT NULL,
  p_feed_mode text DEFAULT NULL,
  p_autoplay_next_short boolean DEFAULT NULL,
  p_alarm_enabled boolean DEFAULT NULL,
  p_alarm_volume integer DEFAULT NULL,
  p_playback_speed numeric DEFAULT NULL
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
  v_speed numeric(3,2);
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
  v_speed := ROUND(COALESCE(p_playback_speed, v_profile.playback_speed), 2);

  IF v_alarm_volume < 0 OR v_alarm_volume > 100 THEN
    RAISE EXCEPTION 'alarm_volume must be between 0 and 100' USING ERRCODE = '22023';
  END IF;

  IF v_speed < 0.25 OR v_speed > 2.0 THEN
    RAISE EXCEPTION 'playback_speed must be between 0.25 and 2.0' USING ERRCODE = '22023';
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
    playback_speed = v_speed,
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
      'alarm_volume', v_alarm_volume,
      'playback_speed', v_speed
    )
  );

  RETURN v_profile;
END;
$$;

REVOKE ALL ON FUNCTION private.update_preferences_impl(text, integer, integer, text, boolean, boolean, integer, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.update_preferences_impl(text, integer, integer, text, boolean, boolean, integer, numeric) TO authenticated;

CREATE OR REPLACE FUNCTION public.update_preferences(
  p_timezone text DEFAULT NULL,
  p_cycle_limit integer DEFAULT NULL,
  p_cooldown_hours integer DEFAULT NULL,
  p_feed_mode text DEFAULT NULL,
  p_autoplay_next_short boolean DEFAULT NULL,
  p_alarm_enabled boolean DEFAULT NULL,
  p_alarm_volume integer DEFAULT NULL,
  p_playback_speed numeric DEFAULT NULL
)
RETURNS public.profiles
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT private.update_preferences_impl(
    p_timezone, p_cycle_limit, p_cooldown_hours, p_feed_mode,
    p_autoplay_next_short, p_alarm_enabled, p_alarm_volume, p_playback_speed
  );
$$;

REVOKE ALL ON FUNCTION public.update_preferences(text, integer, integer, text, boolean, boolean, integer, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_preferences(text, integer, integer, text, boolean, boolean, integer, numeric) TO authenticated;

-- Update set_cycle_position_impl to track last_position_at using app_now()
CREATE OR REPLACE FUNCTION private.set_cycle_position_impl(
  p_cycle_id uuid,
  p_position integer
)
RETURNS public.cycles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_cycle public.cycles;
BEGIN
  PERFORM private.ensure_and_lock_profile(v_user_id);

  SELECT * INTO v_cycle
  FROM public.cycles
  WHERE id = p_cycle_id AND user_id = v_user_id AND status = 'active'
  FOR UPDATE;

  IF v_cycle.id IS NULL THEN
    RAISE EXCEPTION 'Active cycle not found' USING ERRCODE = 'P0002';
  END IF;

  IF p_position < 0 OR p_position >= v_cycle.target_count THEN
    RAISE EXCEPTION 'Invalid cycle position' USING ERRCODE = '22023';
  END IF;

  UPDATE public.cycles
  SET
    current_index = p_position,
    last_position_at = public.app_now()
  WHERE id = v_cycle.id
  RETURNING * INTO v_cycle;

  RETURN v_cycle;
END;
$$;

-- Merge array of [start, end] played segments cleanly without inflating jumped gaps
CREATE OR REPLACE FUNCTION private.merge_played_ranges(
  p_existing jsonb,
  p_incoming jsonb,
  p_max_duration numeric
)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_rec record;
  v_merged jsonb := '[]'::jsonb;
  v_cur_start numeric;
  v_cur_end numeric;
  v_has_cur boolean := false;
BEGIN
  FOR v_rec IN
    SELECT
      LEAST(p_max_duration, GREATEST(0.0, (elem ->> 0)::numeric)) AS s,
      LEAST(p_max_duration, GREATEST(0.0, (elem ->> 1)::numeric)) AS e
    FROM (
      SELECT jsonb_array_elements(COALESCE(p_existing, '[]'::jsonb)) AS elem
      UNION ALL
      SELECT jsonb_array_elements(COALESCE(p_incoming, '[]'::jsonb)) AS elem
    ) combined
    WHERE jsonb_typeof(elem) = 'array'
      AND jsonb_array_length(elem) >= 2
      AND (elem ->> 0) ~ '^-?[0-9]+(\.[0-9]+)?$'
      AND (elem ->> 1) ~ '^-?[0-9]+(\.[0-9]+)?$'
      AND (elem ->> 1)::numeric > (elem ->> 0)::numeric
    ORDER BY 1 ASC, 2 ASC
  LOOP
    IF v_rec.e <= v_rec.s THEN
      CONTINUE;
    END IF;

    IF NOT v_has_cur THEN
      v_cur_start := v_rec.s;
      v_cur_end := v_rec.e;
      v_has_cur := true;
    ELSIF v_rec.s <= v_cur_end + 0.25 THEN
      v_cur_end := GREATEST(v_cur_end, v_rec.e);
    ELSE
      v_merged := v_merged || jsonb_build_array(
        jsonb_build_array(ROUND(v_cur_start, 2), ROUND(v_cur_end, 2))
      );
      v_cur_start := v_rec.s;
      v_cur_end := v_rec.e;
    END IF;
  END LOOP;

  IF v_has_cur THEN
    v_merged := v_merged || jsonb_build_array(
      jsonb_build_array(ROUND(v_cur_start, 2), ROUND(v_cur_end, 2))
    );
  END IF;

  RETURN v_merged;
END;
$$;

REVOKE ALL ON FUNCTION private.merge_played_ranges(jsonb, jsonb, numeric) FROM PUBLIC, anon;

CREATE OR REPLACE FUNCTION private.sum_played_ranges_seconds(p_ranges jsonb)
RETURNS numeric
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT COALESCE(
    SUM(GREATEST(0.0, (elem ->> 1)::numeric - (elem ->> 0)::numeric)),
    0.0
  )
  FROM jsonb_array_elements(COALESCE(p_ranges, '[]'::jsonb)) AS elem
  WHERE jsonb_typeof(elem) = 'array'
    AND jsonb_array_length(elem) >= 2;
$$;

REVOKE ALL ON FUNCTION private.sum_played_ranges_seconds(jsonb) FROM PUBLIC, anon;

-- Server-validated range coverage reporting (anti-seek & anti-speed-hack enforcement)
CREATE OR REPLACE FUNCTION private.report_short_progress_impl(
  p_cycle_item_id uuid,
  p_new_ranges jsonb,
  p_duration_seconds numeric,
  p_playback_ended boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_profile public.profiles;
  v_now timestamptz := public.app_now();
  v_item public.cycle_items;
  v_cycle public.cycles;
  v_effective_dur numeric;
  v_merged jsonb;
  v_old_covered numeric;
  v_new_covered numeric;
  v_delta_covered numeric;
  v_ref_ts timestamptz;
  v_elapsed_sec numeric;
  v_max_allowed numeric;
  v_coverage_pct integer;
  v_completed_now boolean := false;
  v_new_completed integer;
  v_next_index integer;
  v_cooldown_until timestamptz := NULL;
BEGIN
  v_profile := private.ensure_and_lock_profile(v_user_id);

  IF p_new_ranges IS NULL OR jsonb_typeof(p_new_ranges) <> 'array' THEN
    RAISE EXCEPTION 'p_new_ranges must be a JSON array of [start, end] pairs' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_item
  FROM public.cycle_items
  WHERE id = p_cycle_item_id AND user_id = v_user_id
  FOR UPDATE;

  IF v_item.id IS NULL THEN
    RAISE EXCEPTION 'Cycle item not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_cycle
  FROM public.cycles
  WHERE id = v_item.cycle_id AND user_id = v_user_id AND status = 'active'
  FOR UPDATE;

  IF v_cycle.id IS NULL THEN
    RAISE EXCEPTION 'Cycle is no longer active' USING ERRCODE = 'P0001';
  END IF;

  v_effective_dur := GREATEST(
    1.0,
    COALESCE(
      NULLIF(v_item.duration_seconds, 0)::numeric,
      NULLIF(p_duration_seconds, 0),
      1.0
    )
  );

  v_old_covered := private.sum_played_ranges_seconds(v_item.played_ranges);
  v_merged := private.merge_played_ranges(v_item.played_ranges, p_new_ranges, v_effective_dur);
  v_new_covered := private.sum_played_ranges_seconds(v_merged);
  v_delta_covered := GREATEST(0.0, v_new_covered - v_old_covered);

  -- Anti-cheat: delta covered media seconds cannot exceed elapsed wall time * 2.0x max rate + 4.0s tolerance
  v_ref_ts := COALESCE(
    v_item.last_progress_at,
    GREATEST(v_cycle.generated_at, LEAST(v_now, v_cycle.last_position_at))
  );
  v_elapsed_sec := GREATEST(0.0, EXTRACT(EPOCH FROM (v_now - v_ref_ts)));
  v_max_allowed := v_elapsed_sec * 2.0 + 4.0;

  IF v_delta_covered > v_max_allowed THEN
    RAISE EXCEPTION 'Impossible playback progress rejected: %s exceeds elapsed %s at 2x rate',
      ROUND(v_delta_covered, 1), ROUND(v_elapsed_sec, 1) USING ERRCODE = 'P0001';
  END IF;

  v_coverage_pct := LEAST(100, GREATEST(0, ROUND((v_new_covered / v_effective_dur) * 100)::integer));

  -- Mark item completed ONLY when real played coverage meets threshold (scrubbing + ended alone never completes)
  IF NOT v_item.is_completed AND v_coverage_pct >= v_profile.watch_threshold_pct THEN
    v_completed_now := true;
    UPDATE public.cycle_items
    SET
      played_ranges = v_merged,
      covered_seconds = ROUND(v_new_covered, 2),
      watch_percent = v_coverage_pct,
      last_progress_at = v_now,
      is_completed = true,
      completed_at = v_now
    WHERE id = v_item.id
    RETURNING * INTO v_item;

    UPDATE public.content_items
    SET completed_at = COALESCE(completed_at, v_now)
    WHERE id = v_item.content_item_id AND user_id = v_user_id;

    INSERT INTO public.consumption_events (user_id, system, event_type, payload)
    VALUES (
      v_user_id,
      'shorts',
      'item_completed',
      jsonb_build_object(
        'cycle_id', v_cycle.id,
        'cycle_item_id', v_item.id,
        'youtube_video_id', v_item.youtube_video_id,
        'covered_seconds', v_item.covered_seconds,
        'duration_seconds', ROUND(v_effective_dur, 2),
        'watch_percent', v_coverage_pct,
        'playback_ended', COALESCE(p_playback_ended, false)
      )
    );
  ELSE
    UPDATE public.cycle_items
    SET
      played_ranges = v_merged,
      covered_seconds = ROUND(v_new_covered, 2),
      watch_percent = CASE WHEN v_item.is_completed THEN 100 ELSE LEAST(99, v_coverage_pct) END,
      last_progress_at = v_now
    WHERE id = v_item.id
    RETURNING * INTO v_item;
  END IF;

  SELECT count(*) INTO v_new_completed
  FROM public.cycle_items
  WHERE cycle_id = v_cycle.id AND is_completed = true;

  SELECT COALESCE(
    (SELECT MIN(position) FROM public.cycle_items WHERE cycle_id = v_cycle.id AND is_completed = false AND position > v_item.position),
    (SELECT MIN(position) FROM public.cycle_items WHERE cycle_id = v_cycle.id AND is_completed = false),
    v_cycle.target_count - 1
  ) INTO v_next_index;

  IF v_new_completed >= v_cycle.target_count THEN
    v_cooldown_until := v_now + make_interval(hours => v_profile.cooldown_hours);

    UPDATE public.cycles
    SET
      completed_count = v_new_completed,
      current_index = v_cycle.target_count - 1,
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
        'completed_count', v_new_completed,
        'target_count', v_cycle.target_count,
        'reason', 'all_completed',
        'cooldown_hours_snapshot', v_profile.cooldown_hours,
        'cooldown_until', v_cooldown_until
      )
    );
  ELSE
    UPDATE public.cycles
    SET completed_count = v_new_completed
    WHERE id = v_cycle.id
    RETURNING * INTO v_cycle;
  END IF;

  RETURN jsonb_build_object(
    'cycle_item_id', v_item.id,
    'covered_seconds', v_item.covered_seconds,
    'duration_seconds', ROUND(v_effective_dur, 2),
    'watch_percent', v_item.watch_percent,
    'played_ranges', v_item.played_ranges,
    'is_completed', v_item.is_completed,
    'completed_now', v_completed_now,
    'cycle_completed', v_cycle.status = 'completed',
    'completed_count', v_new_completed,
    'target_count', v_cycle.target_count,
    'next_index', v_next_index,
    'cooldown_until', v_cooldown_until
  );
END;
$$;

REVOKE ALL ON FUNCTION private.report_short_progress_impl(uuid, jsonb, numeric, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.report_short_progress_impl(uuid, jsonb, numeric, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.report_short_progress(
  p_cycle_item_id uuid,
  p_new_ranges jsonb,
  p_duration_seconds numeric,
  p_playback_ended boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT private.report_short_progress_impl(
    p_cycle_item_id, p_new_ranges, p_duration_seconds, p_playback_ended
  );
$$;

REVOKE ALL ON FUNCTION public.report_short_progress(uuid, jsonb, numeric, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.report_short_progress(uuid, jsonb, numeric, boolean) TO authenticated;

-- Extend finish_shorts_cycle with p_force for user-confirmed partial finish from the last Short
DROP FUNCTION IF EXISTS public.finish_shorts_cycle(uuid);
DROP FUNCTION IF EXISTS private.finish_shorts_cycle_impl(uuid);

CREATE OR REPLACE FUNCTION private.finish_shorts_cycle_impl(
  p_cycle_id uuid,
  p_force boolean DEFAULT false
)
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

  IF v_completed < v_cycle.target_count AND NOT COALESCE(p_force, false) THEN
    v_remaining := v_cycle.target_count - v_completed;
    RAISE EXCEPTION 'Cycle has % incomplete Short%. Confirm partial finish to start cooldown.',
      v_remaining,
      CASE WHEN v_remaining = 1 THEN '' ELSE 's' END
      USING ERRCODE = 'P0001';
  END IF;

  -- Cooldown starts immediately at finish time, snapshotting cooldown_hours; skipped items stay uncompleted in pool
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
      'completed_count', v_completed,
      'target_count', v_cycle.target_count,
      'skipped_count', GREATEST(0, v_cycle.target_count - v_completed),
      'reason', 'user_finished',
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

REVOKE ALL ON FUNCTION private.finish_shorts_cycle_impl(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.finish_shorts_cycle_impl(uuid, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.finish_shorts_cycle(
  p_cycle_id uuid,
  p_force boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT private.finish_shorts_cycle_impl(p_cycle_id, p_force);
$$;

REVOKE ALL ON FUNCTION public.finish_shorts_cycle(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finish_shorts_cycle(uuid, boolean) TO authenticated;
