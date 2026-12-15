-- Phase 15 (Part 3): Prevent no-op UPDATE on public.cycles during non-completing progress ticks
-- Keeps progress ticks from broadcasting over supabase_realtime (only real count/position/status changes emit WAL updates).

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
  v_new_skipped integer;
  v_new_resolved integer;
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

  IF NOT v_item.is_completed AND v_coverage_pct >= v_profile.watch_threshold_pct THEN
    v_completed_now := true;
    UPDATE public.cycle_items
    SET
      played_ranges = v_merged,
      covered_seconds = ROUND(v_new_covered, 2),
      watch_percent = v_coverage_pct,
      last_progress_at = v_now,
      status = 'completed',
      is_completed = true,
      completed_at = v_now,
      skipped_at = NULL
    WHERE id = v_item.id
    RETURNING * INTO v_item;

    UPDATE public.content_items
    SET
      completed_at = COALESCE(completed_at, v_now),
      skipped_at = NULL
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

  SELECT
    COUNT(*) FILTER (WHERE status = 'completed')::integer,
    COUNT(*) FILTER (WHERE status = 'skipped')::integer
  INTO v_new_completed, v_new_skipped
  FROM public.cycle_items
  WHERE cycle_id = v_cycle.id;

  v_new_resolved := v_new_completed + v_new_skipped;

  SELECT COALESCE(
    (SELECT MIN(position) FROM public.cycle_items WHERE cycle_id = v_cycle.id AND status = 'pending' AND position > v_item.position),
    (SELECT MIN(position) FROM public.cycle_items WHERE cycle_id = v_cycle.id AND status = 'pending'),
    v_cycle.target_count - 1
  ) INTO v_next_index;

  IF v_new_resolved >= v_cycle.target_count THEN
    v_cooldown_until := v_now + make_interval(hours => v_profile.cooldown_hours);

    UPDATE public.cycles
    SET
      completed_count = v_new_completed,
      skipped_count = v_new_skipped,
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
        'skipped_count', v_new_skipped,
        'resolved_count', v_new_resolved,
        'target_count', v_cycle.target_count,
        'reason', 'all_resolved',
        'cooldown_hours_snapshot', v_profile.cooldown_hours,
        'cooldown_until', v_cooldown_until
      )
    );
  ELSE
    -- Only update public.cycles (which is in supabase_realtime) when counts actually change
    IF v_cycle.completed_count IS DISTINCT FROM v_new_completed
       OR v_cycle.skipped_count IS DISTINCT FROM v_new_skipped THEN
      UPDATE public.cycles
      SET
        completed_count = v_new_completed,
        skipped_count = v_new_skipped
      WHERE id = v_cycle.id
        AND (
          completed_count IS DISTINCT FROM v_new_completed
          OR skipped_count IS DISTINCT FROM v_new_skipped
        )
      RETURNING * INTO v_cycle;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'cycle_item_id', v_item.id,
    'status', v_item.status,
    'covered_seconds', v_item.covered_seconds,
    'duration_seconds', ROUND(v_effective_dur, 2),
    'watch_percent', v_item.watch_percent,
    'played_ranges', v_item.played_ranges,
    'is_completed', v_item.is_completed,
    'completed_now', v_completed_now,
    'cycle_completed', v_cycle.status = 'completed',
    'completed_count', v_new_completed,
    'skipped_count', v_new_skipped,
    'resolved_count', v_new_resolved,
    'target_count', v_cycle.target_count,
    'next_index', v_next_index,
    'cooldown_until', v_cooldown_until
  );
END;
$$;

REVOKE ALL ON FUNCTION private.report_short_progress_impl(uuid, jsonb, numeric, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.report_short_progress_impl(uuid, jsonb, numeric, boolean) TO authenticated;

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

  IF v_cycle.current_index IS DISTINCT FROM p_position THEN
    UPDATE public.cycles
    SET
      current_index = p_position,
      last_position_at = public.app_now()
    WHERE id = v_cycle.id
      AND current_index IS DISTINCT FROM p_position
    RETURNING * INTO v_cycle;
  END IF;

  RETURN v_cycle;
END;
$$;

REVOKE ALL ON FUNCTION private.set_cycle_position_impl(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.set_cycle_position_impl(uuid, integer) TO authenticated;
