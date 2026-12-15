-- Phase 2: Resolve Supabase Security Advisor findings (0028 & 0029)
-- 1. Move SECURITY DEFINER RPC bodies into the non-exposed `private` schema.
-- 2. Replace `public` RPCs with SECURITY INVOKER thin wrappers delegating to `private.*_impl`.
-- 3. Revoke EXECUTE from PUBLIC and anon across all public & private functions.

GRANT USAGE ON SCHEMA private TO authenticated;

-- Revoke public/anon/authenticated access on Supabase event-trigger helper
REVOKE ALL ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cron_sweep_expired_game_sessions() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_now() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.app_now() TO authenticated;
REVOKE ALL ON FUNCTION public.local_today(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.local_today(text) TO authenticated;
REVOKE ALL ON FUNCTION public.local_time_now(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.local_time_now(text) TO authenticated;

-- 1. update_preferences
CREATE OR REPLACE FUNCTION private.update_preferences_impl(
  p_timezone text DEFAULT NULL,
  p_cycle_limit integer DEFAULT NULL,
  p_cooldown_hours integer DEFAULT NULL,
  p_feed_mode text DEFAULT NULL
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

  UPDATE public.profiles
  SET
    timezone = v_tz,
    cycle_limit = v_limit,
    cooldown_hours = v_cooldown,
    feed_mode = v_mode,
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
      'feed_mode', v_mode
    )
  );

  RETURN v_profile;
END;
$$;

REVOKE ALL ON FUNCTION private.update_preferences_impl(text, integer, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.update_preferences_impl(text, integer, integer, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.update_preferences(
  p_timezone text DEFAULT NULL,
  p_cycle_limit integer DEFAULT NULL,
  p_cooldown_hours integer DEFAULT NULL,
  p_feed_mode text DEFAULT NULL
)
RETURNS public.profiles
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT private.update_preferences_impl(p_timezone, p_cycle_limit, p_cooldown_hours, p_feed_mode);
$$;

REVOKE ALL ON FUNCTION public.update_preferences(text, integer, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_preferences(text, integer, integer, text) TO authenticated;

-- 2. add_creator
CREATE OR REPLACE FUNCTION private.add_creator_impl(
  p_channel_id text,
  p_title text,
  p_handle text DEFAULT NULL,
  p_avatar_url text DEFAULT NULL
)
RETURNS public.creators
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_creator public.creators;
BEGIN
  PERFORM private.ensure_and_lock_profile(v_user_id);

  IF p_channel_id IS NULL OR p_channel_id !~ '^UC[A-Za-z0-9_-]{20,30}$' THEN
    RAISE EXCEPTION 'Invalid YouTube channel ID' USING ERRCODE = '22023';
  END IF;

  IF p_title IS NULL OR length(btrim(p_title)) = 0 THEN
    RAISE EXCEPTION 'Creator title is required' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.creators
    WHERE user_id = v_user_id AND channel_id = p_channel_id
  ) THEN
    RAISE EXCEPTION 'Creator is already in your allowed list' USING ERRCODE = '23505';
  END IF;

  INSERT INTO public.creators (user_id, channel_id, title, handle, avatar_url, is_active, added_at)
  VALUES (
    v_user_id,
    p_channel_id,
    btrim(p_title),
    NULLIF(btrim(COALESCE(p_handle, '')), ''),
    NULLIF(btrim(COALESCE(p_avatar_url, '')), ''),
    true,
    public.app_now()
  )
  RETURNING * INTO v_creator;

  INSERT INTO public.consumption_events (user_id, system, event_type, payload)
  VALUES (
    v_user_id,
    'shorts',
    'creator_added',
    jsonb_build_object('creator_id', v_creator.id, 'channel_id', v_creator.channel_id, 'title', v_creator.title)
  );

  RETURN v_creator;
END;
$$;

REVOKE ALL ON FUNCTION private.add_creator_impl(text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.add_creator_impl(text, text, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.add_creator(
  p_channel_id text,
  p_title text,
  p_handle text DEFAULT NULL,
  p_avatar_url text DEFAULT NULL
)
RETURNS public.creators
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT private.add_creator_impl(p_channel_id, p_title, p_handle, p_avatar_url);
$$;

REVOKE ALL ON FUNCTION public.add_creator(text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_creator(text, text, text, text) TO authenticated;

-- 3. toggle_creator_active
CREATE OR REPLACE FUNCTION private.toggle_creator_active_impl(
  p_creator_id uuid,
  p_is_active boolean
)
RETURNS public.creators
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_creator public.creators;
BEGIN
  PERFORM private.ensure_and_lock_profile(v_user_id);

  UPDATE public.creators
  SET is_active = p_is_active
  WHERE id = p_creator_id AND user_id = v_user_id
  RETURNING * INTO v_creator;

  IF v_creator.id IS NULL THEN
    RAISE EXCEPTION 'Creator not found' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.consumption_events (user_id, system, event_type, payload)
  VALUES (
    v_user_id,
    'shorts',
    'creator_toggled',
    jsonb_build_object('creator_id', v_creator.id, 'is_active', p_is_active)
  );

  RETURN v_creator;
END;
$$;

REVOKE ALL ON FUNCTION private.toggle_creator_active_impl(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.toggle_creator_active_impl(uuid, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.toggle_creator_active(
  p_creator_id uuid,
  p_is_active boolean
)
RETURNS public.creators
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT private.toggle_creator_active_impl(p_creator_id, p_is_active);
$$;

REVOKE ALL ON FUNCTION public.toggle_creator_active(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.toggle_creator_active(uuid, boolean) TO authenticated;

-- 4. remove_creator
CREATE OR REPLACE FUNCTION private.remove_creator_impl(p_creator_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_deleted public.creators;
BEGIN
  PERFORM private.ensure_and_lock_profile(v_user_id);

  DELETE FROM public.creators
  WHERE id = p_creator_id AND user_id = v_user_id
  RETURNING * INTO v_deleted;

  IF v_deleted.id IS NULL THEN
    RAISE EXCEPTION 'Creator not found' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.consumption_events (user_id, system, event_type, payload)
  VALUES (
    v_user_id,
    'shorts',
    'creator_removed',
    jsonb_build_object('creator_id', v_deleted.id, 'channel_id', v_deleted.channel_id)
  );

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION private.remove_creator_impl(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.remove_creator_impl(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.remove_creator(p_creator_id uuid)
RETURNS boolean
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT private.remove_creator_impl(p_creator_id);
$$;

REVOKE ALL ON FUNCTION public.remove_creator(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_creator(uuid) TO authenticated;

-- 5. generate_shorts_cycle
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

  SELECT count(*) INTO v_available_count
  FROM public.content_items ci
  JOIN public.creators c ON c.id = ci.creator_id AND c.is_active = true
  WHERE ci.user_id = v_user_id
    AND ci.completed_at IS NULL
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
    user_id, feed_mode, target_count, completed_count, current_index,
    status, window_start_at, generated_at, idempotency_key
  )
  VALUES (
    v_user_id, v_profile.feed_mode, v_target_count, 0, 0,
    'active', v_window_start, v_now, p_idempotency_key
  )
  RETURNING id INTO v_cycle_id;

  FOR v_rec IN
    SELECT ci.*
    FROM public.content_items ci
    JOIN public.creators c ON c.id = ci.creator_id AND c.is_active = true
    WHERE ci.user_id = v_user_id
      AND ci.completed_at IS NULL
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
      thumbnail_url, duration_seconds, classification
    )
    VALUES (
      v_cycle_id, v_user_id, v_rec.id, v_pos,
      v_rec.youtube_video_id, v_rec.title, v_rec.creator_title, v_rec.creator_handle,
      v_rec.thumbnail_url, v_rec.duration_seconds, v_rec.classification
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

-- 6. set_cycle_position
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
  SET current_index = p_position
  WHERE id = v_cycle.id
  RETURNING * INTO v_cycle;

  RETURN v_cycle;
END;
$$;

REVOKE ALL ON FUNCTION private.set_cycle_position_impl(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.set_cycle_position_impl(uuid, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_cycle_position(
  p_cycle_id uuid,
  p_position integer
)
RETURNS public.cycles
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT private.set_cycle_position_impl(p_cycle_id, p_position);
$$;

REVOKE ALL ON FUNCTION public.set_cycle_position(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_cycle_position(uuid, integer) TO authenticated;

-- 7. complete_cycle_item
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
      is_completed = true,
      completed_at = v_now,
      watch_percent = GREATEST(watch_percent, LEAST(100, GREATEST(0, COALESCE(p_watch_percent, 100))))
    WHERE id = v_item.id;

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
        'watch_percent', p_watch_percent,
        'playback_ended', p_playback_ended
      )
    );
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
        'cooldown_hours_snapshot', v_profile.cooldown_hours,
        'cooldown_until', v_cooldown_until
      )
    );
  ELSE
    UPDATE public.cycles
    SET
      completed_count = v_new_completed,
      current_index = v_next_index
    WHERE id = v_cycle.id
    RETURNING * INTO v_cycle;
  END IF;

  RETURN jsonb_build_object(
    'cycle_id', v_cycle.id,
    'status', v_cycle.status,
    'completed_count', v_cycle.completed_count,
    'target_count', v_cycle.target_count,
    'current_index', v_cycle.current_index,
    'cooldown_until', v_cycle.cooldown_until,
    'cooldown_hours_snapshot', v_cycle.cooldown_hours_snapshot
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

-- 8. upsert_daily_video
CREATE OR REPLACE FUNCTION private.upsert_daily_video_impl(
  p_slot_index integer,
  p_url text,
  p_embed_url text,
  p_provider text,
  p_title text,
  p_thumbnail_url text DEFAULT NULL,
  p_duration_seconds integer DEFAULT NULL,
  p_is_embeddable boolean DEFAULT true,
  p_unsupported_reason text DEFAULT NULL
)
RETURNS public.daily_video_selections
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_profile public.profiles;
  v_today date;
  v_local_time time;
  v_row public.daily_video_selections;
BEGIN
  v_profile := private.ensure_and_lock_profile(v_user_id);
  v_today := public.local_today(v_profile.timezone);
  v_local_time := public.local_time_now(v_profile.timezone);

  IF v_local_time >= time '08:00:00' THEN
    RAISE EXCEPTION 'Daily video selection window closed at 08:00 AM (%)', v_profile.timezone USING ERRCODE = 'P0001';
  END IF;

  IF p_slot_index NOT IN (1, 2) THEN
    RAISE EXCEPTION 'slot_index must be 1 or 2' USING ERRCODE = '22023';
  END IF;

  IF NOT p_is_embeddable THEN
    RAISE EXCEPTION '%', COALESCE(NULLIF(p_unsupported_reason, ''), 'This video provider or URL does not permit embedded playback') USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.daily_video_selections (
    user_id, local_date, slot_index, url, embed_url, provider,
    title, thumbnail_url, duration_seconds, is_embeddable, unsupported_reason,
    created_at, updated_at
  )
  VALUES (
    v_user_id, v_today, p_slot_index, p_url, p_embed_url, p_provider,
    p_title, p_thumbnail_url, p_duration_seconds, p_is_embeddable, p_unsupported_reason,
    public.app_now(), public.app_now()
  )
  ON CONFLICT (user_id, local_date, slot_index) DO UPDATE SET
    url = EXCLUDED.url,
    embed_url = EXCLUDED.embed_url,
    provider = EXCLUDED.provider,
    title = EXCLUDED.title,
    thumbnail_url = EXCLUDED.thumbnail_url,
    duration_seconds = EXCLUDED.duration_seconds,
    is_embeddable = EXCLUDED.is_embeddable,
    unsupported_reason = EXCLUDED.unsupported_reason,
    updated_at = public.app_now()
  RETURNING * INTO v_row;

  INSERT INTO public.consumption_events (user_id, system, event_type, payload)
  VALUES (
    v_user_id,
    'videos',
    'video_selected',
    jsonb_build_object('local_date', v_today, 'slot_index', p_slot_index, 'provider', p_provider, 'url', p_url)
  );

  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION private.upsert_daily_video_impl(integer, text, text, text, text, text, integer, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.upsert_daily_video_impl(integer, text, text, text, text, text, integer, boolean, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.upsert_daily_video(
  p_slot_index integer,
  p_url text,
  p_embed_url text,
  p_provider text,
  p_title text,
  p_thumbnail_url text DEFAULT NULL,
  p_duration_seconds integer DEFAULT NULL,
  p_is_embeddable boolean DEFAULT true,
  p_unsupported_reason text DEFAULT NULL
)
RETURNS public.daily_video_selections
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT private.upsert_daily_video_impl(
    p_slot_index, p_url, p_embed_url, p_provider, p_title,
    p_thumbnail_url, p_duration_seconds, p_is_embeddable, p_unsupported_reason
  );
$$;

REVOKE ALL ON FUNCTION public.upsert_daily_video(integer, text, text, text, text, text, integer, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_daily_video(integer, text, text, text, text, text, integer, boolean, text) TO authenticated;

-- 9. delete_daily_video
CREATE OR REPLACE FUNCTION private.delete_daily_video_impl(p_slot_index integer)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_profile public.profiles;
  v_today date;
  v_local_time time;
  v_deleted public.daily_video_selections;
BEGIN
  v_profile := private.ensure_and_lock_profile(v_user_id);
  v_today := public.local_today(v_profile.timezone);
  v_local_time := public.local_time_now(v_profile.timezone);

  IF v_local_time >= time '08:00:00' THEN
    RAISE EXCEPTION 'Daily video selection window closed at 08:00 AM (%)', v_profile.timezone USING ERRCODE = 'P0001';
  END IF;

  DELETE FROM public.daily_video_selections
  WHERE user_id = v_user_id AND local_date = v_today AND slot_index = p_slot_index
  RETURNING * INTO v_deleted;

  IF v_deleted.id IS NOT NULL THEN
    INSERT INTO public.consumption_events (user_id, system, event_type, payload)
    VALUES (
      v_user_id,
      'videos',
      'video_removed',
      jsonb_build_object('local_date', v_today, 'slot_index', p_slot_index)
    );
  END IF;

  RETURN v_deleted.id IS NOT NULL;
END;
$$;

REVOKE ALL ON FUNCTION private.delete_daily_video_impl(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.delete_daily_video_impl(integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.delete_daily_video(p_slot_index integer)
RETURNS boolean
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT private.delete_daily_video_impl(p_slot_index);
$$;

REVOKE ALL ON FUNCTION public.delete_daily_video(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_daily_video(integer) TO authenticated;

-- 10. upsert_daily_game
CREATE OR REPLACE FUNCTION private.upsert_daily_game_impl(
  p_slot_index integer,
  p_provider text,
  p_title text,
  p_url text,
  p_embed_url text DEFAULT NULL,
  p_launch_mode text DEFAULT 'external_tab',
  p_unsupported_reason text DEFAULT NULL
)
RETURNS public.daily_game_selections
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_profile public.profiles;
  v_today date;
  v_local_time time;
  v_row public.daily_game_selections;
BEGIN
  v_profile := private.ensure_and_lock_profile(v_user_id);
  v_today := public.local_today(v_profile.timezone);
  v_local_time := public.local_time_now(v_profile.timezone);

  IF v_local_time >= time '10:00:00' THEN
    RAISE EXCEPTION 'Daily game selection window closed at 10:00 AM (%)', v_profile.timezone USING ERRCODE = 'P0001';
  END IF;

  IF p_slot_index NOT IN (1, 2) THEN
    RAISE EXCEPTION 'slot_index must be 1 or 2' USING ERRCODE = '22023';
  END IF;

  IF p_launch_mode = 'unsupported' THEN
    RAISE EXCEPTION '%', COALESCE(NULLIF(p_unsupported_reason, ''), 'Game URL is unsupported') USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.daily_game_selections (
    user_id, local_date, slot_index, provider, title, url, embed_url, launch_mode, unsupported_reason,
    created_at, updated_at
  )
  VALUES (
    v_user_id, v_today, p_slot_index, p_provider, p_title, p_url, p_embed_url, p_launch_mode, p_unsupported_reason,
    public.app_now(), public.app_now()
  )
  ON CONFLICT (user_id, local_date, slot_index) DO UPDATE SET
    provider = EXCLUDED.provider,
    title = EXCLUDED.title,
    url = EXCLUDED.url,
    embed_url = EXCLUDED.embed_url,
    launch_mode = EXCLUDED.launch_mode,
    unsupported_reason = EXCLUDED.unsupported_reason,
    updated_at = public.app_now()
  RETURNING * INTO v_row;

  INSERT INTO public.consumption_events (user_id, system, event_type, payload)
  VALUES (
    v_user_id,
    'games',
    'game_selected',
    jsonb_build_object('local_date', v_today, 'slot_index', p_slot_index, 'title', p_title, 'provider', p_provider)
  );

  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION private.upsert_daily_game_impl(integer, text, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.upsert_daily_game_impl(integer, text, text, text, text, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.upsert_daily_game(
  p_slot_index integer,
  p_provider text,
  p_title text,
  p_url text,
  p_embed_url text DEFAULT NULL,
  p_launch_mode text DEFAULT 'external_tab',
  p_unsupported_reason text DEFAULT NULL
)
RETURNS public.daily_game_selections
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT private.upsert_daily_game_impl(
    p_slot_index, p_provider, p_title, p_url, p_embed_url, p_launch_mode, p_unsupported_reason
  );
$$;

REVOKE ALL ON FUNCTION public.upsert_daily_game(integer, text, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_daily_game(integer, text, text, text, text, text, text) TO authenticated;

-- 11. delete_daily_game
CREATE OR REPLACE FUNCTION private.delete_daily_game_impl(p_slot_index integer)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_profile public.profiles;
  v_today date;
  v_local_time time;
  v_deleted public.daily_game_selections;
BEGIN
  v_profile := private.ensure_and_lock_profile(v_user_id);
  v_today := public.local_today(v_profile.timezone);
  v_local_time := public.local_time_now(v_profile.timezone);

  IF v_local_time >= time '10:00:00' THEN
    RAISE EXCEPTION 'Daily game selection window closed at 10:00 AM (%)', v_profile.timezone USING ERRCODE = 'P0001';
  END IF;

  DELETE FROM public.daily_game_selections
  WHERE user_id = v_user_id AND local_date = v_today AND slot_index = p_slot_index
  RETURNING * INTO v_deleted;

  IF v_deleted.id IS NOT NULL THEN
    INSERT INTO public.consumption_events (user_id, system, event_type, payload)
    VALUES (
      v_user_id,
      'games',
      'game_removed',
      jsonb_build_object('local_date', v_today, 'slot_index', p_slot_index)
    );
  END IF;

  RETURN v_deleted.id IS NOT NULL;
END;
$$;

REVOKE ALL ON FUNCTION private.delete_daily_game_impl(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.delete_daily_game_impl(integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.delete_daily_game(p_slot_index integer)
RETURNS boolean
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT private.delete_daily_game_impl(p_slot_index);
$$;

REVOKE ALL ON FUNCTION public.delete_daily_game(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_daily_game(integer) TO authenticated;

-- 12. begin_game_launch
CREATE OR REPLACE FUNCTION private.begin_game_launch_impl(
  p_selection_id uuid,
  p_device_label text DEFAULT NULL
)
RETURNS public.game_sessions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_profile public.profiles;
  v_now timestamptz := public.app_now();
  v_today date;
  v_selection public.daily_game_selections;
  v_attempts_used integer;
  v_open_session public.game_sessions;
  v_session public.game_sessions;
BEGIN
  v_profile := private.ensure_and_lock_profile(v_user_id);
  PERFORM private.sweep_expired_game_sessions_internal(v_user_id);

  v_today := public.local_today(v_profile.timezone);

  SELECT * INTO v_selection
  FROM public.daily_game_selections
  WHERE id = p_selection_id AND user_id = v_user_id AND local_date = v_today;

  IF v_selection.id IS NULL THEN
    RAISE EXCEPTION 'Selected game not found for today' USING ERRCODE = 'P0002';
  END IF;

  IF v_selection.launch_mode = 'unsupported' THEN
    RAISE EXCEPTION '%', COALESCE(v_selection.unsupported_reason, 'Game is unsupported') USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_open_session
  FROM public.game_sessions
  WHERE user_id = v_user_id AND status IN ('pending', 'active')
  FOR UPDATE;

  IF v_open_session.id IS NOT NULL THEN
    RAISE EXCEPTION 'Another game session is already % on %', v_open_session.status, COALESCE(v_open_session.device_label, 'another device') USING ERRCODE = 'P0001';
  END IF;

  SELECT count(*) INTO v_attempts_used
  FROM public.game_attempts
  WHERE user_id = v_user_id AND local_date = v_today;

  IF v_attempts_used >= 4 THEN
    RAISE EXCEPTION 'All 4 daily game attempts have been used today' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO public.game_sessions (
    user_id, selection_id, local_date, device_label, launch_mode,
    status, pending_expires_at, created_at
  )
  VALUES (
    v_user_id, v_selection.id, v_today, NULLIF(btrim(COALESCE(p_device_label, '')), ''),
    v_selection.launch_mode, 'pending', v_now + interval '30 seconds', v_now
  )
  RETURNING * INTO v_session;

  INSERT INTO public.consumption_events (user_id, system, event_type, payload)
  VALUES (
    v_user_id,
    'games',
    'launch_begun',
    jsonb_build_object('session_id', v_session.id, 'selection_id', v_selection.id, 'launch_mode', v_selection.launch_mode)
  );

  RETURN v_session;
END;
$$;

REVOKE ALL ON FUNCTION private.begin_game_launch_impl(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.begin_game_launch_impl(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.begin_game_launch(
  p_selection_id uuid,
  p_device_label text DEFAULT NULL
)
RETURNS public.game_sessions
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT private.begin_game_launch_impl(p_selection_id, p_device_label);
$$;

REVOKE ALL ON FUNCTION public.begin_game_launch(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.begin_game_launch(uuid, text) TO authenticated;

-- 13. confirm_game_launch
CREATE OR REPLACE FUNCTION private.confirm_game_launch_impl(p_session_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_profile public.profiles;
  v_now timestamptz := public.app_now();
  v_today date;
  v_session public.game_sessions;
  v_attempts_used integer;
  v_attempt_num integer;
  v_expires_at timestamptz;
  v_attempt public.game_attempts;
BEGIN
  v_profile := private.ensure_and_lock_profile(v_user_id);
  PERFORM private.sweep_expired_game_sessions_internal(v_user_id);

  v_today := public.local_today(v_profile.timezone);

  SELECT * INTO v_session
  FROM public.game_sessions
  WHERE id = p_session_id AND user_id = v_user_id
  FOR UPDATE;

  IF v_session.id IS NULL THEN
    RAISE EXCEPTION 'Pending game session not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_session.status <> 'pending' THEN
    RAISE EXCEPTION 'Game session cannot be confirmed from status %', v_session.status USING ERRCODE = 'P0001';
  END IF;

  IF v_session.pending_expires_at <= v_now THEN
    UPDATE public.game_sessions SET status = 'failed', ended_at = v_now WHERE id = v_session.id;
    RAISE EXCEPTION 'Pending game launch timed out before opening' USING ERRCODE = 'P0001';
  END IF;

  SELECT count(*) INTO v_attempts_used
  FROM public.game_attempts
  WHERE user_id = v_user_id AND local_date = v_today;

  IF v_attempts_used >= 4 THEN
    UPDATE public.game_sessions SET status = 'failed', ended_at = v_now WHERE id = v_session.id;
    RAISE EXCEPTION 'All 4 daily game attempts have been used today' USING ERRCODE = 'P0001';
  END IF;

  v_attempt_num := v_attempts_used + 1;
  v_expires_at := v_now + interval '10 minutes';

  UPDATE public.game_sessions
  SET
    status = 'active',
    started_at = v_now,
    expires_at = v_expires_at
  WHERE id = v_session.id
  RETURNING * INTO v_session;

  INSERT INTO public.game_attempts (
    user_id, session_id, selection_id, local_date, attempt_number, started_at, expires_at
  )
  VALUES (
    v_user_id, v_session.id, v_session.selection_id, v_today, v_attempt_num, v_now, v_expires_at
  )
  RETURNING * INTO v_attempt;

  INSERT INTO public.consumption_events (user_id, system, event_type, payload)
  VALUES (
    v_user_id,
    'games',
    'attempt_consumed',
    jsonb_build_object(
      'session_id', v_session.id,
      'attempt_id', v_attempt.id,
      'attempt_number', v_attempt_num,
      'started_at', v_now,
      'expires_at', v_expires_at
    )
  );

  RETURN jsonb_build_object(
    'session', to_jsonb(v_session),
    'attempt', to_jsonb(v_attempt)
  );
END;
$$;

REVOKE ALL ON FUNCTION private.confirm_game_launch_impl(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.confirm_game_launch_impl(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.confirm_game_launch(p_session_id uuid)
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT private.confirm_game_launch_impl(p_session_id);
$$;

REVOKE ALL ON FUNCTION public.confirm_game_launch(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_game_launch(uuid) TO authenticated;

-- 14. cancel_pending_game_launch
CREATE OR REPLACE FUNCTION private.cancel_pending_game_launch_impl(
  p_session_id uuid,
  p_reason text DEFAULT 'launch_failed'
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_now timestamptz := public.app_now();
  v_session public.game_sessions;
BEGIN
  PERFORM private.ensure_and_lock_profile(v_user_id);

  UPDATE public.game_sessions
  SET status = 'failed', ended_at = v_now
  WHERE id = p_session_id AND user_id = v_user_id AND status = 'pending'
  RETURNING * INTO v_session;

  IF v_session.id IS NOT NULL THEN
    INSERT INTO public.consumption_events (user_id, system, event_type, payload)
    VALUES (
      v_user_id,
      'games',
      'launch_cancelled_no_attempt',
      jsonb_build_object('session_id', v_session.id, 'reason', COALESCE(p_reason, 'launch_failed'))
    );
    RETURN true;
  END IF;

  RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION private.cancel_pending_game_launch_impl(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.cancel_pending_game_launch_impl(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.cancel_pending_game_launch(
  p_session_id uuid,
  p_reason text DEFAULT 'launch_failed'
)
RETURNS boolean
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT private.cancel_pending_game_launch_impl(p_session_id, p_reason);
$$;

REVOKE ALL ON FUNCTION public.cancel_pending_game_launch(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_pending_game_launch(uuid, text) TO authenticated;

-- 15. end_game_session
CREATE OR REPLACE FUNCTION private.end_game_session_impl(p_session_id uuid)
RETURNS public.game_sessions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_now timestamptz := public.app_now();
  v_session public.game_sessions;
BEGIN
  PERFORM private.ensure_and_lock_profile(v_user_id);
  PERFORM private.sweep_expired_game_sessions_internal(v_user_id);

  SELECT * INTO v_session
  FROM public.game_sessions
  WHERE id = p_session_id AND user_id = v_user_id
  FOR UPDATE;

  IF v_session.id IS NULL THEN
    RAISE EXCEPTION 'Game session not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_session.status = 'active' THEN
    UPDATE public.game_sessions
    SET status = 'ended', ended_at = v_now
    WHERE id = v_session.id
    RETURNING * INTO v_session;

    INSERT INTO public.consumption_events (user_id, system, event_type, payload)
    VALUES (
      v_user_id,
      'games',
      'session_ended_early',
      jsonb_build_object('session_id', v_session.id, 'ended_at', v_now)
    );
  END IF;

  RETURN v_session;
END;
$$;

REVOKE ALL ON FUNCTION private.end_game_session_impl(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.end_game_session_impl(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.end_game_session(p_session_id uuid)
RETURNS public.game_sessions
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT private.end_game_session_impl(p_session_id);
$$;

REVOKE ALL ON FUNCTION public.end_game_session(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.end_game_session(uuid) TO authenticated;

-- 16. get_intent_state
CREATE OR REPLACE FUNCTION private.get_intent_state_impl()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_profile public.profiles;
  v_now timestamptz;
  v_today date;
  v_local_time time;
  v_active_cycle public.cycles;
  v_latest_completed_cycle public.cycles;
  v_cycle_items jsonb;
  v_creators jsonb;
  v_videos jsonb;
  v_games jsonb;
  v_attempts jsonb;
  v_open_session public.game_sessions;
  v_latest_session public.game_sessions;
  v_shorts_status text;
  v_active_creator_count integer;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = v_user_id;
  IF v_profile.id IS NULL THEN
    v_profile := private.ensure_and_lock_profile(v_user_id);
  END IF;
  PERFORM private.sweep_expired_game_sessions_internal(v_user_id);

  v_now := public.app_now();
  v_today := public.local_today(v_profile.timezone);
  v_local_time := public.local_time_now(v_profile.timezone);

  SELECT COALESCE(jsonb_agg(to_jsonb(c) ORDER BY c.added_at DESC), '[]'::jsonb)
  INTO v_creators
  FROM public.creators c
  WHERE c.user_id = v_user_id;

  SELECT count(*) INTO v_active_creator_count
  FROM public.creators
  WHERE user_id = v_user_id AND is_active = true;

  SELECT * INTO v_active_cycle
  FROM public.cycles
  WHERE user_id = v_user_id AND status = 'active'
  LIMIT 1;

  SELECT * INTO v_latest_completed_cycle
  FROM public.cycles
  WHERE user_id = v_user_id AND status = 'completed'
  ORDER BY completed_at DESC NULLS LAST
  LIMIT 1;

  IF v_active_cycle.id IS NOT NULL THEN
    v_shorts_status := 'ACTIVE';
    SELECT COALESCE(jsonb_agg(to_jsonb(ci) ORDER BY ci.position ASC), '[]'::jsonb)
    INTO v_cycle_items
    FROM public.cycle_items ci
    WHERE ci.cycle_id = v_active_cycle.id;
  ELSIF v_latest_completed_cycle.id IS NOT NULL AND v_latest_completed_cycle.cooldown_until > v_now THEN
    v_shorts_status := 'COOLDOWN';
    v_cycle_items := '[]'::jsonb;
  ELSIF v_latest_completed_cycle.id IS NOT NULL THEN
    v_shorts_status := 'READY';
    v_cycle_items := '[]'::jsonb;
  ELSE
    v_shorts_status := 'NO_CYCLE';
    v_cycle_items := '[]'::jsonb;
  END IF;

  SELECT COALESCE(jsonb_agg(to_jsonb(v) ORDER BY v.slot_index ASC), '[]'::jsonb)
  INTO v_videos
  FROM public.daily_video_selections v
  WHERE v.user_id = v_user_id AND v.local_date = v_today;

  SELECT COALESCE(jsonb_agg(to_jsonb(g) ORDER BY g.slot_index ASC), '[]'::jsonb)
  INTO v_games
  FROM public.daily_game_selections g
  WHERE g.user_id = v_user_id AND g.local_date = v_today;

  SELECT COALESCE(jsonb_agg(to_jsonb(a) ORDER BY a.attempt_number ASC), '[]'::jsonb)
  INTO v_attempts
  FROM public.game_attempts a
  WHERE a.user_id = v_user_id AND a.local_date = v_today;

  SELECT * INTO v_open_session
  FROM public.game_sessions
  WHERE user_id = v_user_id AND status IN ('pending', 'active')
  ORDER BY created_at DESC
  LIMIT 1;

  SELECT * INTO v_latest_session
  FROM public.game_sessions
  WHERE user_id = v_user_id AND local_date = v_today
  ORDER BY created_at DESC
  LIMIT 1;

  RETURN jsonb_build_object(
    'server_now', v_now,
    'local_date', v_today,
    'local_time', to_char(v_local_time, 'HH24:MI:SS'),
    'profile', to_jsonb(v_profile),
    'shorts', jsonb_build_object(
      'state', v_shorts_status,
      'active_creator_count', v_active_creator_count,
      'creators', v_creators,
      'active_cycle', CASE WHEN v_active_cycle.id IS NOT NULL THEN to_jsonb(v_active_cycle) ELSE NULL END,
      'cycle_items', v_cycle_items,
      'latest_completed_cycle', CASE WHEN v_latest_completed_cycle.id IS NOT NULL THEN to_jsonb(v_latest_completed_cycle) ELSE NULL END
    ),
    'videos', jsonb_build_object(
      'window_open', v_local_time < time '08:00:00',
      'closes_at_local', '08:00:00',
      'selections', v_videos
    ),
    'games', jsonb_build_object(
      'window_open', v_local_time < time '10:00:00',
      'closes_at_local', '10:00:00',
      'attempts_used', jsonb_array_length(v_attempts),
      'attempts_remaining', GREATEST(0, 4 - jsonb_array_length(v_attempts)),
      'selections', v_games,
      'attempts', v_attempts,
      'open_session', CASE WHEN v_open_session.id IS NOT NULL THEN to_jsonb(v_open_session) ELSE NULL END,
      'latest_session', CASE WHEN v_latest_session.id IS NOT NULL THEN to_jsonb(v_latest_session) ELSE NULL END
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION private.get_intent_state_impl() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.get_intent_state_impl() TO authenticated;

CREATE OR REPLACE FUNCTION public.get_intent_state()
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT private.get_intent_state_impl();
$$;

REVOKE ALL ON FUNCTION public.get_intent_state() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_intent_state() TO authenticated;
