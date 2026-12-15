-- Phase 12: Explicit Shorts Skip Consumes Item, Tri-State Status (pending | completed | skipped), & Pool Exclusion

-- 1. Extend content_items, cycle_items, and cycles
ALTER TABLE public.content_items
  ADD COLUMN IF NOT EXISTS skipped_at timestamptz;

ALTER TABLE public.cycle_items
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS skipped_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'cycle_items_status_check'
  ) THEN
    ALTER TABLE public.cycle_items
      ADD CONSTRAINT cycle_items_status_check CHECK (status IN ('pending', 'completed', 'skipped'));
  END IF;
END;
$$;

ALTER TABLE public.cycles
  ADD COLUMN IF NOT EXISTS skipped_count integer NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'cycles_skipped_count_check'
  ) THEN
    ALTER TABLE public.cycles
      ADD CONSTRAINT cycles_skipped_count_check CHECK (skipped_count >= 0);
  END IF;
END;
$$;

-- 2. Backfill existing records unambiguously:
--    - Already completed items -> status = 'completed'
--    - Ended cycles' uncompleted items that had watch/coverage progress or were reached (position <= current_index) -> 'skipped'
UPDATE public.cycle_items
SET status = 'completed'
WHERE is_completed = true
  AND status <> 'completed';

UPDATE public.cycle_items ci
SET
  status = 'skipped',
  skipped_at = COALESCE(ci.skipped_at, ci.last_progress_at, c.completed_at, c.generated_at)
FROM public.cycles c
WHERE c.id = ci.cycle_id
  AND c.status <> 'active'
  AND ci.is_completed = false
  AND ci.status = 'pending'
  AND (
    ci.watch_percent > 0
    OR ci.covered_seconds > 0
    OR ci.last_progress_at IS NOT NULL
    OR ci.position <= c.current_index
  );

UPDATE public.content_items ct
SET skipped_at = COALESCE(ct.skipped_at, agg.first_skipped_at)
FROM (
  SELECT content_item_id, MIN(skipped_at) AS first_skipped_at
  FROM public.cycle_items
  WHERE status = 'skipped' AND skipped_at IS NOT NULL
  GROUP BY content_item_id
) agg
WHERE ct.id = agg.content_item_id
  AND ct.completed_at IS NULL
  AND ct.skipped_at IS NULL;

UPDATE public.cycles c
SET
  completed_count = agg.c_cnt,
  skipped_count = agg.s_cnt
FROM (
  SELECT
    cycle_id,
    COUNT(*) FILTER (WHERE status = 'completed')::integer AS c_cnt,
    COUNT(*) FILTER (WHERE status = 'skipped')::integer AS s_cnt
  FROM public.cycle_items
  GROUP BY cycle_id
) agg
WHERE c.id = agg.cycle_id;

-- 3. Exclude skipped_at IS NOT NULL in private.generate_shorts_cycle_impl & keep SECURITY INVOKER wrapper
CREATE OR REPLACE FUNCTION private.generate_shorts_cycle_impl(
  p_items jsonb,
  p_idempotency_key text DEFAULT NULL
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
  v_window_start timestamptz := v_now - interval '24 hours';
  v_existing public.cycles;
  v_latest_completed public.cycles;
  v_active_creator_count integer;
  v_item jsonb;
  v_creator_row public.creators;
  v_available_count integer := 0;
  v_target_count integer := 0;
  v_cycle_id uuid;
  v_pos integer := 0;
  v_rec RECORD;
BEGIN
  v_profile := private.ensure_and_lock_profile(v_user_id);

  IF p_idempotency_key IS NOT NULL THEN
    SELECT * INTO v_existing
    FROM public.cycles
    WHERE user_id = v_user_id AND idempotency_key = p_idempotency_key;

    IF v_existing.id IS NOT NULL THEN
      RETURN jsonb_build_object(
        'created', false,
        'idempotent_replay', true,
        'cycle_id', v_existing.id,
        'target_count', v_existing.target_count,
        'window_start_at', v_existing.window_start_at,
        'generated_at', v_existing.generated_at
      );
    END IF;
  END IF;

  SELECT * INTO v_existing
  FROM public.cycles
  WHERE user_id = v_user_id AND status = 'active'
  FOR UPDATE;

  IF v_existing.id IS NOT NULL THEN
    RAISE EXCEPTION 'An active cycle is already in progress' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_latest_completed
  FROM public.cycles
  WHERE user_id = v_user_id AND status = 'completed'
  ORDER BY completed_at DESC NULLS LAST
  LIMIT 1;

  IF v_latest_completed.id IS NOT NULL AND v_latest_completed.cooldown_until > v_now THEN
    RAISE EXCEPTION 'Cooldown active until %', v_latest_completed.cooldown_until USING ERRCODE = 'P0001';
  END IF;

  SELECT count(*) INTO v_active_creator_count
  FROM public.creators
  WHERE user_id = v_user_id AND is_active = true;

  IF v_active_creator_count = 0 THEN
    RAISE EXCEPTION 'Add at least one active creator before generating a cycle' USING ERRCODE = 'P0001';
  END IF;

  IF p_items IS NOT NULL AND jsonb_typeof(p_items) = 'array' THEN
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
      IF (v_item ->> 'published_at')::timestamptz >= v_window_start
         AND (v_item ->> 'published_at')::timestamptz <= v_now + interval '5 minutes' THEN
        SELECT * INTO v_creator_row
        FROM public.creators
        WHERE user_id = v_user_id
          AND channel_id = v_item ->> 'channel_id'
          AND is_active = true;

        IF v_creator_row.id IS NOT NULL THEN
          INSERT INTO public.content_items (
            user_id, creator_id, youtube_video_id, channel_id, creator_title, creator_handle,
            title, thumbnail_url, duration_seconds, classification, published_at, fetched_at
          )
          VALUES (
            v_user_id,
            v_creator_row.id,
            v_item ->> 'youtube_video_id',
            v_creator_row.channel_id,
            v_creator_row.title,
            v_creator_row.handle,
            COALESCE(NULLIF(v_item ->> 'title', ''), 'Untitled'),
            v_item ->> 'thumbnail_url',
            NULLIF(v_item ->> 'duration_seconds', '')::integer,
            COALESCE(v_item ->> 'classification', 'unknown'),
            (v_item ->> 'published_at')::timestamptz,
            v_now
          )
          ON CONFLICT (user_id, youtube_video_id) DO UPDATE SET
            creator_id = EXCLUDED.creator_id,
            creator_title = EXCLUDED.creator_title,
            creator_handle = EXCLUDED.creator_handle,
            title = EXCLUDED.title,
            thumbnail_url = COALESCE(EXCLUDED.thumbnail_url, public.content_items.thumbnail_url),
            duration_seconds = COALESCE(EXCLUDED.duration_seconds, public.content_items.duration_seconds),
            classification = EXCLUDED.classification,
            fetched_at = v_now;
        END IF;
      END IF;
    END LOOP;
  END IF;

  -- Pool excludes any item completed OR explicitly skipped, ever
  SELECT count(*) INTO v_available_count
  FROM public.content_items ci
  JOIN public.creators c ON c.id = ci.creator_id AND c.is_active = true
  WHERE ci.user_id = v_user_id
    AND ci.completed_at IS NULL
    AND ci.skipped_at IS NULL
    AND ci.published_at >= v_window_start
    AND (
      (v_profile.feed_mode = 'shorts_only' AND ci.classification IN ('verified_short', 'likely_short', 'unknown'))
      OR (v_profile.feed_mode = 'videos_only' AND ci.classification = 'long_video')
      OR (v_profile.feed_mode = 'mixed')
    );

  IF v_available_count = 0 THEN
    INSERT INTO public.consumption_events (user_id, system, event_type, payload)
    VALUES (
      v_user_id,
      'shorts',
      'cycle_generate_empty',
      jsonb_build_object('window_start_at', v_window_start, 'generated_at', v_now, 'feed_mode', v_profile.feed_mode)
    );

    RETURN jsonb_build_object(
      'created', false,
      'available_count', 0,
      'target_count', 0,
      'window_start_at', v_window_start,
      'generated_at', v_now,
      'feed_mode', v_profile.feed_mode
    );
  END IF;

  v_target_count := LEAST(v_profile.cycle_limit, v_available_count);

  INSERT INTO public.cycles (
    user_id, feed_mode, target_count, completed_count, skipped_count, current_index,
    status, window_start_at, generated_at, idempotency_key
  )
  VALUES (
    v_user_id, v_profile.feed_mode, v_target_count, 0, 0, 0,
    'active', v_window_start, v_now, p_idempotency_key
  )
  RETURNING id INTO v_cycle_id;

  FOR v_rec IN
    SELECT ci.*
    FROM public.content_items ci
    JOIN public.creators c ON c.id = ci.creator_id AND c.is_active = true
    WHERE ci.user_id = v_user_id
      AND ci.completed_at IS NULL
      AND ci.skipped_at IS NULL
      AND ci.published_at >= v_window_start
      AND (
        (v_profile.feed_mode = 'shorts_only' AND ci.classification IN ('verified_short', 'likely_short', 'unknown'))
        OR (v_profile.feed_mode = 'videos_only' AND ci.classification = 'long_video')
        OR (v_profile.feed_mode = 'mixed')
      )
    ORDER BY ci.published_at DESC, ci.id ASC
    LIMIT v_target_count
  LOOP
    INSERT INTO public.cycle_items (
      cycle_id, user_id, content_item_id, position,
      youtube_video_id, title, creator_title, creator_handle,
      thumbnail_url, duration_seconds, classification, status
    )
    VALUES (
      v_cycle_id, v_user_id, v_rec.id, v_pos,
      v_rec.youtube_video_id, v_rec.title, v_rec.creator_title, v_rec.creator_handle,
      v_rec.thumbnail_url, v_rec.duration_seconds, v_rec.classification, 'pending'
    );
    v_pos := v_pos + 1;
  END LOOP;

  INSERT INTO public.consumption_events (user_id, system, event_type, payload)
  VALUES (
    v_user_id,
    'shorts',
    'cycle_generated',
    jsonb_build_object(
      'cycle_id', v_cycle_id,
      'target_count', v_target_count,
      'available_count', v_available_count,
      'feed_mode', v_profile.feed_mode,
      'window_start_at', v_window_start
    )
  );

  RETURN jsonb_build_object(
    'created', true,
    'cycle_id', v_cycle_id,
    'target_count', v_target_count,
    'available_count', v_available_count,
    'window_start_at', v_window_start,
    'generated_at', v_now,
    'feed_mode', v_profile.feed_mode
  );
END;
$$;

REVOKE ALL ON FUNCTION private.generate_shorts_cycle_impl(jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.generate_shorts_cycle_impl(jsonb, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.generate_shorts_cycle(
  p_items jsonb,
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT private.generate_shorts_cycle_impl(p_items, p_idempotency_key);
$$;

REVOKE ALL ON FUNCTION public.generate_shorts_cycle(jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.generate_shorts_cycle(jsonb, text) TO authenticated;

-- 4. New idempotent skip_short(p_cycle_id, p_cycle_item_id) RPC
CREATE OR REPLACE FUNCTION private.skip_short_impl(
  p_cycle_id uuid,
  p_cycle_item_id uuid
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
  v_item public.cycle_items;
  v_completed integer;
  v_skipped integer;
  v_resolved integer;
  v_next_index integer;
  v_cooldown_until timestamptz := NULL;
BEGIN
  v_profile := private.ensure_and_lock_profile(v_user_id);

  SELECT * INTO v_cycle
  FROM public.cycles
  WHERE id = p_cycle_id AND user_id = v_user_id
  FOR UPDATE;

  IF v_cycle.id IS NULL THEN
    RAISE EXCEPTION 'Cycle not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_item
  FROM public.cycle_items
  WHERE id = p_cycle_item_id
    AND cycle_id = p_cycle_id
    AND user_id = v_user_id
  FOR UPDATE;

  IF v_item.id IS NULL THEN
    RAISE EXCEPTION 'Cycle item not found in cycle' USING ERRCODE = 'P0002';
  END IF;

  IF v_item.is_completed OR v_item.status = 'completed' THEN
    RAISE EXCEPTION 'Already completed Short cannot be skipped' USING ERRCODE = 'P0001';
  END IF;

  -- Idempotent replay if already skipped (e.g. double-click or parallel Next calls for the same item)
  IF v_item.status = 'skipped' THEN
    RETURN jsonb_build_object(
      'cycle_id', v_cycle.id,
      'cycle_item_id', v_item.id,
      'status', v_item.status,
      'cycle_completed', v_cycle.status = 'completed',
      'completed_count', v_cycle.completed_count,
      'skipped_count', v_cycle.skipped_count,
      'resolved_count', v_cycle.completed_count + v_cycle.skipped_count,
      'target_count', v_cycle.target_count,
      'current_index', v_cycle.current_index,
      'cooldown_until', v_cycle.cooldown_until,
      'idempotent_replay', true
    );
  END IF;

  IF v_cycle.status <> 'active' THEN
    RAISE EXCEPTION 'Cycle is no longer active' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.cycle_items
  SET
    status = 'skipped',
    skipped_at = v_now
  WHERE id = v_item.id
  RETURNING * INTO v_item;

  UPDATE public.content_items
  SET skipped_at = COALESCE(skipped_at, v_now)
  WHERE id = v_item.content_item_id
    AND user_id = v_user_id
    AND completed_at IS NULL;

  INSERT INTO public.consumption_events (user_id, system, event_type, payload)
  VALUES (
    v_user_id,
    'shorts',
    'user_skipped',
    jsonb_build_object(
      'cycle_id', v_cycle.id,
      'cycle_item_id', v_item.id,
      'youtube_video_id', v_item.youtube_video_id,
      'watched_seconds', ROUND(COALESCE(v_item.covered_seconds, 0), 2),
      'watch_percent', COALESCE(v_item.watch_percent, 0)
    )
  );

  SELECT
    COUNT(*) FILTER (WHERE status = 'completed')::integer,
    COUNT(*) FILTER (WHERE status = 'skipped')::integer
  INTO v_completed, v_skipped
  FROM public.cycle_items
  WHERE cycle_id = v_cycle.id;

  v_resolved := v_completed + v_skipped;

  SELECT COALESCE(
    (SELECT MIN(position) FROM public.cycle_items WHERE cycle_id = v_cycle.id AND status = 'pending' AND position > v_item.position),
    (SELECT MIN(position) FROM public.cycle_items WHERE cycle_id = v_cycle.id AND status = 'pending'),
    GREATEST(0, v_cycle.target_count - 1)
  ) INTO v_next_index;

  IF v_resolved >= v_cycle.target_count THEN
    v_cooldown_until := v_now + make_interval(hours => v_profile.cooldown_hours);

    UPDATE public.cycles
    SET
      completed_count = v_completed,
      skipped_count = v_skipped,
      current_index = LEAST(v_cycle.target_count - 1, GREATEST(0, v_item.position)),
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
        'skipped_count', v_skipped,
        'resolved_count', v_resolved,
        'target_count', v_cycle.target_count,
        'reason', 'all_resolved',
        'cooldown_hours_snapshot', v_profile.cooldown_hours,
        'cooldown_until', v_cooldown_until
      )
    );
  ELSE
    UPDATE public.cycles
    SET
      completed_count = v_completed,
      skipped_count = v_skipped,
      current_index = v_next_index,
      last_position_at = v_now
    WHERE id = v_cycle.id
    RETURNING * INTO v_cycle;
  END IF;

  RETURN jsonb_build_object(
    'cycle_id', v_cycle.id,
    'cycle_item_id', v_item.id,
    'status', v_item.status,
    'cycle_completed', v_cycle.status = 'completed',
    'completed_count', v_completed,
    'skipped_count', v_skipped,
    'resolved_count', v_resolved,
    'target_count', v_cycle.target_count,
    'current_index', v_cycle.current_index,
    'cooldown_until', v_cooldown_until,
    'idempotent_replay', false
  );
END;
$$;

REVOKE ALL ON FUNCTION private.skip_short_impl(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.skip_short_impl(uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.skip_short(
  p_cycle_id uuid,
  p_cycle_item_id uuid
)
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT private.skip_short_impl(p_cycle_id, p_cycle_item_id);
$$;

REVOKE ALL ON FUNCTION public.skip_short(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.skip_short(uuid, uuid) TO authenticated;

-- 5. Update report_short_progress_impl so watching a skipped item via Prev upgrades skipped -> completed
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
    UPDATE public.cycles
    SET
      completed_count = v_new_completed,
      skipped_count = v_new_skipped
    WHERE id = v_cycle.id
    RETURNING * INTO v_cycle;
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

-- 6. Update private.complete_cycle_item_impl & keep SECURITY INVOKER wrapper
CREATE OR REPLACE FUNCTION private.complete_cycle_item_impl(
  p_cycle_item_id uuid,
  p_watch_percent integer DEFAULT 0,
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
  v_new_completed integer;
  v_new_skipped integer;
  v_new_resolved integer;
  v_cooldown_until timestamptz := NULL;
  v_next_index integer;
BEGIN
  v_profile := private.ensure_and_lock_profile(v_user_id);

  IF NOT p_playback_ended AND COALESCE(p_watch_percent, 0) < v_profile.watch_threshold_pct THEN
    RAISE EXCEPTION 'Watch threshold (% percent) not reached', v_profile.watch_threshold_pct USING ERRCODE = 'P0001';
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

  IF NOT v_item.is_completed THEN
    UPDATE public.cycle_items
    SET
      status = 'completed',
      is_completed = true,
      completed_at = v_now,
      skipped_at = NULL,
      watch_percent = GREATEST(watch_percent, LEAST(100, GREATEST(0, COALESCE(p_watch_percent, 100))))
    WHERE id = v_item.id;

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
        'watch_percent', p_watch_percent,
        'playback_ended', p_playback_ended
      )
    );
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
    WHERE id = v_cycle.id;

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
    UPDATE public.cycles
    SET
      completed_count = v_new_completed,
      skipped_count = v_new_skipped,
      current_index = v_next_index
    WHERE id = v_cycle.id;
  END IF;

  RETURN jsonb_build_object(
    'cycle_completed', v_new_resolved >= v_cycle.target_count,
    'completed_count', v_new_completed,
    'skipped_count', v_new_skipped,
    'resolved_count', v_new_resolved,
    'target_count', v_cycle.target_count,
    'next_index', v_next_index,
    'cooldown_until', v_cooldown_until
  );
END;
$$;

REVOKE ALL ON FUNCTION private.complete_cycle_item_impl(uuid, integer, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.complete_cycle_item_impl(uuid, integer, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.complete_cycle_item(
  p_cycle_item_id uuid,
  p_watch_percent integer DEFAULT 0,
  p_playback_ended boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT private.complete_cycle_item_impl(p_cycle_item_id, p_watch_percent, p_playback_ended);
$$;

REVOKE ALL ON FUNCTION public.complete_cycle_item(uuid, integer, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_cycle_item(uuid, integer, boolean) TO authenticated;

-- 7. Update finish_shorts_cycle_impl:
--    Only the currently viewed pending item becomes skipped; never-opened pending items stay in the pool!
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
  v_current_item public.cycle_items;
  v_completed integer;
  v_skipped integer;
  v_resolved integer;
  v_unreached integer;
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
      'skipped_count', v_cycle.skipped_count,
      'resolved_count', v_cycle.completed_count + v_cycle.skipped_count,
      'target_count', v_cycle.target_count,
      'cooldown_until', v_cycle.cooldown_until,
      'cooldown_hours_snapshot', v_cycle.cooldown_hours_snapshot,
      'idempotent_replay', true
    );
  END IF;

  SELECT
    COUNT(*) FILTER (WHERE status = 'completed')::integer,
    COUNT(*) FILTER (WHERE status = 'skipped')::integer
  INTO v_completed, v_skipped
  FROM public.cycle_items
  WHERE cycle_id = v_cycle.id;

  v_resolved := v_completed + v_skipped;

  IF v_resolved < v_cycle.target_count AND NOT COALESCE(p_force, false) THEN
    v_remaining := v_cycle.target_count - v_resolved;
    RAISE EXCEPTION 'Cycle has % unresolved Short%. Confirm finish to start cooldown.',
      v_remaining,
      CASE WHEN v_remaining = 1 THEN '' ELSE 's' END
      USING ERRCODE = 'P0001';
  END IF;

  -- If user is currently viewing an unresolved item, mark ONLY that item as skipped.
  -- Any never-opened pending items stay pending and remain eligible in content_items within 24h.
  SELECT * INTO v_current_item
  FROM public.cycle_items
  WHERE cycle_id = v_cycle.id
    AND user_id = v_user_id
    AND position = v_cycle.current_index
  FOR UPDATE;

  IF v_current_item.id IS NOT NULL
     AND v_current_item.status = 'pending'
     AND NOT v_current_item.is_completed THEN
    UPDATE public.cycle_items
    SET
      status = 'skipped',
      skipped_at = v_now
    WHERE id = v_current_item.id
    RETURNING * INTO v_current_item;

    UPDATE public.content_items
    SET skipped_at = COALESCE(skipped_at, v_now)
    WHERE id = v_current_item.content_item_id
      AND user_id = v_user_id
      AND completed_at IS NULL;

    INSERT INTO public.consumption_events (user_id, system, event_type, payload)
    VALUES (
      v_user_id,
      'shorts',
      'user_skipped',
      jsonb_build_object(
        'cycle_id', v_cycle.id,
        'cycle_item_id', v_current_item.id,
        'youtube_video_id', v_current_item.youtube_video_id,
        'watched_seconds', ROUND(COALESCE(v_current_item.covered_seconds, 0), 2),
        'watch_percent', COALESCE(v_current_item.watch_percent, 0),
        'via', 'finish_while_viewing'
      )
    );
  END IF;

  SELECT
    COUNT(*) FILTER (WHERE status = 'completed')::integer,
    COUNT(*) FILTER (WHERE status = 'skipped')::integer
  INTO v_completed, v_skipped
  FROM public.cycle_items
  WHERE cycle_id = v_cycle.id;

  v_resolved := v_completed + v_skipped;
  v_unreached := GREATEST(0, v_cycle.target_count - v_resolved);

  v_cooldown_until := v_now + make_interval(hours => v_profile.cooldown_hours);

  UPDATE public.cycles
  SET
    completed_count = v_completed,
    skipped_count = v_skipped,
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
      'skipped_count', v_skipped,
      'resolved_count', v_resolved,
      'unreached_returned_count', v_unreached,
      'target_count', v_cycle.target_count,
      'reason', 'user_finished',
      'cooldown_hours_snapshot', v_profile.cooldown_hours,
      'cooldown_until', v_cooldown_until
    )
  );

  RETURN jsonb_build_object(
    'cycle_id', v_cycle.id,
    'status', v_cycle.status,
    'completed_count', v_cycle.completed_count,
    'skipped_count', v_cycle.skipped_count,
    'resolved_count', v_resolved,
    'unreached_returned_count', v_unreached,
    'target_count', v_cycle.target_count,
    'cooldown_until', v_cycle.cooldown_until,
    'cooldown_hours_snapshot', v_cycle.cooldown_hours_snapshot,
    'idempotent_replay', false
  );
END;
$$;
