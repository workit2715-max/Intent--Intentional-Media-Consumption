-- Phase 15 (Part 2): Consumed ID pool exclusion, Shared Raw YouTube Cache, & Daily pg_cron Retention Sweep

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
         AND (v_item ->> 'published_at')::timestamptz <= v_now + interval '5 minutes'
         AND NOT EXISTS (
           SELECT 1
           FROM public.consumed_video_ids cv
           WHERE cv.user_id = v_user_id
             AND cv.youtube_video_id = v_item ->> 'youtube_video_id'
         ) THEN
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

  SELECT count(*) INTO v_available_count
  FROM public.content_items ci
  JOIN public.creators c ON c.id = ci.creator_id AND c.is_active = true
  WHERE ci.user_id = v_user_id
    AND ci.completed_at IS NULL
    AND ci.skipped_at IS NULL
    AND ci.published_at >= v_window_start
    AND NOT EXISTS (
      SELECT 1
      FROM public.consumed_video_ids cv
      WHERE cv.user_id = v_user_id
        AND cv.youtube_video_id = ci.youtube_video_id
    )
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
      AND NOT EXISTS (
        SELECT 1
        FROM public.consumed_video_ids cv
        WHERE cv.user_id = v_user_id
          AND cv.youtube_video_id = ci.youtube_video_id
      )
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

CREATE TABLE IF NOT EXISTS private.youtube_channel_cache (
  channel_id text PRIMARY KEY CHECK (channel_id ~ '^UC[A-Za-z0-9_-]{20,30}$'),
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  cached_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

CREATE OR REPLACE FUNCTION private.get_cached_channel_uploads_impl(
  p_channel_ids text[],
  p_max_age_seconds integer DEFAULT 600
)
RETURNS TABLE (
  channel_id text,
  items jsonb,
  cached_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_ttl_sec integer := LEAST(3600, GREATEST(60, COALESCE(p_max_age_seconds, 600)));
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT c.channel_id, c.items, c.cached_at
  FROM private.youtube_channel_cache c
  WHERE c.channel_id = ANY(COALESCE(p_channel_ids, ARRAY[]::text[]))
    AND c.cached_at >= pg_catalog.now() - make_interval(secs => v_ttl_sec);
END;
$$;

REVOKE ALL ON FUNCTION private.get_cached_channel_uploads_impl(text[], integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.get_cached_channel_uploads_impl(text[], integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_cached_channel_uploads(
  p_channel_ids text[],
  p_max_age_seconds integer DEFAULT 600
)
RETURNS TABLE (
  channel_id text,
  items jsonb,
  cached_at timestamptz
)
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT channel_id, items, cached_at
  FROM private.get_cached_channel_uploads_impl(p_channel_ids, p_max_age_seconds);
$$;

REVOKE ALL ON FUNCTION public.get_cached_channel_uploads(text[], integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_cached_channel_uploads(text[], integer) TO authenticated;

CREATE OR REPLACE FUNCTION private.set_cached_channel_uploads_impl(
  p_channel_id text,
  p_items jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  IF p_channel_id IS NULL OR p_channel_id !~ '^UC[A-Za-z0-9_-]{20,30}$' THEN
    RAISE EXCEPTION 'Invalid channel_id' USING ERRCODE = '22023';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) > 250 THEN
    RAISE EXCEPTION 'Invalid cache payload' USING ERRCODE = '22023';
  END IF;

  INSERT INTO private.youtube_channel_cache (channel_id, items, cached_at)
  VALUES (p_channel_id, p_items, pg_catalog.now())
  ON CONFLICT (channel_id) DO UPDATE SET
    items = EXCLUDED.items,
    cached_at = EXCLUDED.cached_at;
END;
$$;

REVOKE ALL ON FUNCTION private.set_cached_channel_uploads_impl(text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.set_cached_channel_uploads_impl(text, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_cached_channel_uploads(
  p_channel_id text,
  p_items jsonb
)
RETURNS void
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT private.set_cached_channel_uploads_impl(p_channel_id, p_items);
$$;

REVOKE ALL ON FUNCTION public.set_cached_channel_uploads(text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_cached_channel_uploads(text, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.cron_prune_old_records()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_now timestamptz := public.app_now();
  v_pruned_items integer := 0;
  v_pruned_events integer := 0;
  v_pruned_cache integer := 0;
BEGIN
  INSERT INTO public.consumed_video_ids (user_id, youtube_video_id, status, consumed_at)
  SELECT
    ci.user_id,
    ci.youtube_video_id,
    CASE WHEN ci.completed_at IS NOT NULL THEN 'completed' ELSE 'skipped' END,
    COALESCE(ci.completed_at, ci.skipped_at, ci.fetched_at)
  FROM public.content_items ci
  WHERE ci.completed_at IS NOT NULL OR ci.skipped_at IS NOT NULL
  ON CONFLICT (user_id, youtube_video_id) DO UPDATE SET
    status = CASE
      WHEN EXCLUDED.status = 'completed' OR public.consumed_video_ids.status = 'completed'
        THEN 'completed'
      ELSE 'skipped'
    END,
    consumed_at = LEAST(public.consumed_video_ids.consumed_at, EXCLUDED.consumed_at);

  DELETE FROM public.content_items ci
  WHERE ci.published_at < v_now - interval '7 days'
    AND ci.fetched_at < v_now - interval '7 days'
    AND NOT EXISTS (
      SELECT 1
      FROM public.cycle_items it
      JOIN public.cycles c ON c.id = it.cycle_id
      WHERE it.content_item_id = ci.id
        AND c.status = 'active'
    );
  GET DIAGNOSTICS v_pruned_items = ROW_COUNT;

  DELETE FROM public.consumption_events
  WHERE occurred_at < v_now - interval '90 days';
  GET DIAGNOSTICS v_pruned_events = ROW_COUNT;

  DELETE FROM private.youtube_channel_cache
  WHERE cached_at < pg_catalog.now() - interval '1 day';
  GET DIAGNOSTICS v_pruned_cache = ROW_COUNT;

  RETURN jsonb_build_object(
    'pruned_content_items', v_pruned_items,
    'pruned_consumption_events', v_pruned_events,
    'pruned_channel_cache', v_pruned_cache,
    'ran_at', v_now
  );
END;
$$;

REVOKE ALL ON FUNCTION public.cron_prune_old_records() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cron_prune_old_records() TO service_role;

DO $$
DECLARE
  v_job record;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    FOR v_job IN SELECT jobid FROM cron.job WHERE jobname = 'intent-prune-old-records' LOOP
      PERFORM cron.unschedule(v_job.jobid);
    END LOOP;
    PERFORM cron.schedule(
      'intent-prune-old-records',
      '15 3 * * *',
      'SELECT public.cron_prune_old_records();'
    );
  END IF;
END;
$$;
