-- Batch B Security Hardening:
-- 1. Drop legacy complete_cycle_item* and save_cycle_item_progress* functions
-- 2. Enforce https?:// URL format & length constraints on daily_video_selections, daily_game_selections, and creators
-- 3. Validate p_items JSONB payloads strictly inside private.generate_shorts_cycle_impl

-- ============================================================
-- 1. Drop Legacy Shorts Progress/Completion Bypass Functions
-- ============================================================
DROP FUNCTION IF EXISTS public.complete_cycle_item(uuid, integer, boolean);
DROP FUNCTION IF EXISTS private.complete_cycle_item_impl(uuid, integer, boolean);
DROP FUNCTION IF EXISTS public.save_cycle_item_progress(uuid, integer);
DROP FUNCTION IF EXISTS private.save_cycle_item_progress_impl(uuid, integer);

-- ============================================================
-- 2. Table CHECK Constraints (Second Line of Defense)
-- ============================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'daily_video_selections_url_http_check'
  ) THEN
    ALTER TABLE public.daily_video_selections
      ADD CONSTRAINT daily_video_selections_url_http_check
      CHECK (
        length(url) <= 2048
        AND url ~* '^https?://[^/?#@\s]+'
        AND url !~ '[\x00-\x1F\x7F\s]'
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'daily_video_selections_embed_url_http_check'
  ) THEN
    ALTER TABLE public.daily_video_selections
      ADD CONSTRAINT daily_video_selections_embed_url_http_check
      CHECK (
        embed_url IS NULL OR (
          length(embed_url) <= 2048
          AND embed_url ~* '^https?://[^/?#@\s]+'
          AND embed_url !~ '[\x00-\x1F\x7F\s]'
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'daily_video_selections_thumbnail_http_check'
  ) THEN
    ALTER TABLE public.daily_video_selections
      ADD CONSTRAINT daily_video_selections_thumbnail_http_check
      CHECK (
        thumbnail_url IS NULL OR (
          length(thumbnail_url) <= 2048
          AND thumbnail_url ~* '^https?://[^/?#@\s]+'
          AND thumbnail_url !~ '[\x00-\x1F\x7F\s]'
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'daily_game_selections_url_http_check'
  ) THEN
    ALTER TABLE public.daily_game_selections
      ADD CONSTRAINT daily_game_selections_url_http_check
      CHECK (
        length(url) <= 2048
        AND url ~* '^https?://[^/?#@\s]+'
        AND url !~ '[\x00-\x1F\x7F\s]'
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'daily_game_selections_embed_url_http_check'
  ) THEN
    ALTER TABLE public.daily_game_selections
      ADD CONSTRAINT daily_game_selections_embed_url_http_check
      CHECK (
        embed_url IS NULL OR (
          length(embed_url) <= 2048
          AND embed_url ~* '^https?://[^/?#@\s]+'
          AND embed_url !~ '[\x00-\x1F\x7F\s]'
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'creators_avatar_url_http_check'
  ) THEN
    ALTER TABLE public.creators
      ADD CONSTRAINT creators_avatar_url_http_check
      CHECK (
        avatar_url IS NULL OR (
          length(avatar_url) <= 2048
          AND avatar_url ~* '^https?://[^/?#@\s]+'
          AND avatar_url !~ '[\x00-\x1F\x7F\s]'
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'content_items_thumbnail_url_yt_check'
  ) THEN
    ALTER TABLE public.content_items
      ADD CONSTRAINT content_items_thumbnail_url_yt_check
      CHECK (
        thumbnail_url IS NULL OR (
          length(thumbnail_url) <= 1024
          AND thumbnail_url !~ '[\x00-\x1F\x7F\s]'
          AND thumbnail_url ~* '^https://(i\.ytimg\.com|i[0-9]+\.ytimg\.com|img\.youtube\.com|yt3\.ggpht\.com|yt3\.googleusercontent\.com)/[^\s]+$'
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'content_items_duration_max_check'
  ) THEN
    ALTER TABLE public.content_items
      ADD CONSTRAINT content_items_duration_max_check
      CHECK (duration_seconds IS NULL OR (duration_seconds >= 0 AND duration_seconds <= 86400));
  END IF;
END;
$$;

-- ============================================================
-- 3. Harden add_creator_impl, upsert_daily_video_impl, upsert_daily_game_impl
-- ============================================================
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
  v_avatar text := NULLIF(btrim(COALESCE(p_avatar_url, '')), '');
BEGIN
  PERFORM private.ensure_and_lock_profile(v_user_id);

  IF p_channel_id IS NULL OR p_channel_id !~ '^UC[A-Za-z0-9_-]{20,30}$' THEN
    RAISE EXCEPTION 'Invalid YouTube channel ID' USING ERRCODE = '22023';
  END IF;

  IF p_title IS NULL OR length(btrim(p_title)) = 0 OR length(btrim(p_title)) > 300 THEN
    RAISE EXCEPTION 'Creator title must be 1 to 300 characters' USING ERRCODE = '22023';
  END IF;

  IF v_avatar IS NOT NULL AND (
    length(v_avatar) > 2048
    OR v_avatar ~ '[\x00-\x1F\x7F\s]'
    OR v_avatar !~* '^https?://[^/?#@\s]+'
  ) THEN
    RAISE EXCEPTION 'Avatar URL must use http:// or https:// without credentials' USING ERRCODE = '22023';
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
    NULLIF(left(btrim(COALESCE(p_handle, '')), 100), ''),
    v_avatar,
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
  v_url text := btrim(COALESCE(p_url, ''));
  v_embed_url text := NULLIF(btrim(COALESCE(p_embed_url, '')), '');
  v_thumb_url text := NULLIF(btrim(COALESCE(p_thumbnail_url, '')), '');
  v_title text := btrim(COALESCE(p_title, ''));
  v_provider text := btrim(COALESCE(p_provider, ''));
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

  IF length(v_url) = 0 OR length(v_url) > 2048 OR v_url ~ '[\x00-\x1F\x7F\s]' OR v_url !~* '^https?://[^/?#@\s]+' THEN
    RAISE EXCEPTION 'Video URL must use http:// or https:// without credentials' USING ERRCODE = '22023';
  END IF;

  IF v_embed_url IS NOT NULL AND (
    length(v_embed_url) > 2048 OR v_embed_url ~ '[\x00-\x1F\x7F\s]' OR v_embed_url !~* '^https?://[^/?#@\s]+'
  ) THEN
    RAISE EXCEPTION 'Embed URL must use http:// or https:// without credentials' USING ERRCODE = '22023';
  END IF;

  IF v_thumb_url IS NOT NULL AND (
    length(v_thumb_url) > 2048 OR v_thumb_url ~ '[\x00-\x1F\x7F\s]' OR v_thumb_url !~* '^https?://[^/?#@\s]+'
  ) THEN
    RAISE EXCEPTION 'Thumbnail URL must use http:// or https:// without credentials' USING ERRCODE = '22023';
  END IF;

  IF length(v_title) = 0 OR length(v_title) > 300 THEN
    RAISE EXCEPTION 'Video title must be 1 to 300 characters' USING ERRCODE = '22023';
  END IF;

  IF length(v_provider) = 0 OR length(v_provider) > 100 THEN
    RAISE EXCEPTION 'Video provider is required' USING ERRCODE = '22023';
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
    v_user_id, v_today, p_slot_index, v_url, v_embed_url, v_provider,
    v_title, v_thumb_url, p_duration_seconds, p_is_embeddable, p_unsupported_reason,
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
    jsonb_build_object('local_date', v_today, 'slot_index', p_slot_index, 'provider', v_provider, 'url', v_url)
  );

  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION private.upsert_daily_video_impl(integer, text, text, text, text, text, integer, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.upsert_daily_video_impl(integer, text, text, text, text, text, integer, boolean, text) TO authenticated;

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
  v_url text := btrim(COALESCE(p_url, ''));
  v_embed_url text := NULLIF(btrim(COALESCE(p_embed_url, '')), '');
  v_title text := btrim(COALESCE(p_title, ''));
  v_provider text := btrim(COALESCE(p_provider, ''));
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

  IF p_launch_mode NOT IN ('iframe', 'external_tab') THEN
    RAISE EXCEPTION 'Invalid launch mode' USING ERRCODE = '22023';
  END IF;

  IF length(v_url) = 0 OR length(v_url) > 2048 OR v_url ~ '[\x00-\x1F\x7F\s]' OR v_url !~* '^https?://[^/?#@\s]+' THEN
    RAISE EXCEPTION 'Game URL must use http:// or https:// without credentials' USING ERRCODE = '22023';
  END IF;

  IF v_embed_url IS NOT NULL AND (
    length(v_embed_url) > 2048 OR v_embed_url ~ '[\x00-\x1F\x7F\s]' OR v_embed_url !~* '^https?://[^/?#@\s]+'
  ) THEN
    RAISE EXCEPTION 'Game embed URL must use http:// or https:// without credentials' USING ERRCODE = '22023';
  END IF;

  IF length(v_title) = 0 OR length(v_title) > 300 THEN
    RAISE EXCEPTION 'Game title must be 1 to 300 characters' USING ERRCODE = '22023';
  END IF;

  IF length(v_provider) = 0 OR length(v_provider) > 100 THEN
    RAISE EXCEPTION 'Game provider is required' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.daily_game_selections (
    user_id, local_date, slot_index, provider, title, url, embed_url, launch_mode, unsupported_reason,
    created_at, updated_at
  )
  VALUES (
    v_user_id, v_today, p_slot_index, v_provider, v_title, v_url, v_embed_url, p_launch_mode, p_unsupported_reason,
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
    jsonb_build_object('local_date', v_today, 'slot_index', p_slot_index, 'title', v_title, 'provider', v_provider)
  );

  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION private.upsert_daily_game_impl(integer, text, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.upsert_daily_game_impl(integer, text, text, text, text, text, text) TO authenticated;

-- ============================================================
-- 4. Validate p_items JSONB strictly inside private.generate_shorts_cycle_impl
--    (Preserves Phase 12 & Phase 15 consumed_video_ids pool exclusion)
-- ============================================================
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
  v_video_id text;
  v_channel_id text;
  v_classification text;
  v_thumbnail_url text;
  v_duration_raw text;
  v_duration_sec integer;
  v_published_raw text;
  v_published_at timestamptz;
  v_item_title text;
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

  IF p_items IS NOT NULL THEN
    IF jsonb_typeof(p_items) <> 'array' THEN
      RAISE EXCEPTION 'p_items must be a JSON array' USING ERRCODE = '22023';
    END IF;

    IF jsonb_array_length(p_items) > 250 THEN
      RAISE EXCEPTION 'Too many candidate items in p_items' USING ERRCODE = '22023';
    END IF;

    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
      IF jsonb_typeof(v_item) <> 'object' THEN
        RAISE EXCEPTION 'Each p_items entry must be a JSON object' USING ERRCODE = '22023';
      END IF;

      v_video_id := NULLIF(btrim(COALESCE(v_item ->> 'youtube_video_id', '')), '');
      IF v_video_id IS NULL OR v_video_id !~ '^[A-Za-z0-9_-]{6,20}$' THEN
        RAISE EXCEPTION 'Invalid youtube_video_id format' USING ERRCODE = '22023';
      END IF;

      v_channel_id := NULLIF(btrim(COALESCE(v_item ->> 'channel_id', '')), '');
      IF v_channel_id IS NULL OR v_channel_id !~ '^UC[A-Za-z0-9_-]{20,30}$' THEN
        RAISE EXCEPTION 'Invalid channel_id format' USING ERRCODE = '22023';
      END IF;

      v_classification := NULLIF(btrim(COALESCE(v_item ->> 'classification', '')), '');
      IF v_classification IS NULL OR v_classification NOT IN ('verified_short', 'likely_short', 'long_video', 'unknown') THEN
        RAISE EXCEPTION 'Invalid classification value' USING ERRCODE = '22023';
      END IF;

      v_thumbnail_url := NULLIF(btrim(COALESCE(v_item ->> 'thumbnail_url', '')), '');
      IF v_thumbnail_url IS NOT NULL AND (
        length(v_thumbnail_url) > 1024
        OR v_thumbnail_url ~ '[\x00-\x1F\x7F\s]'
        OR v_thumbnail_url !~* '^https://(i\.ytimg\.com|i[0-9]+\.ytimg\.com|img\.youtube\.com|yt3\.ggpht\.com|yt3\.googleusercontent\.com)/[^\s]+$'
      ) THEN
        RAISE EXCEPTION 'Invalid YouTube thumbnail_url' USING ERRCODE = '22023';
      END IF;

      v_duration_raw := NULLIF(btrim(COALESCE(v_item ->> 'duration_seconds', '')), '');
      IF v_duration_raw IS NULL THEN
        v_duration_sec := NULL;
      ELSIF v_duration_raw ~ '^[0-9]{1,6}$' THEN
        v_duration_sec := v_duration_raw::integer;
        IF v_duration_sec < 0 OR v_duration_sec > 86400 THEN
          RAISE EXCEPTION 'duration_seconds must be between 0 and 86400' USING ERRCODE = '22023';
        END IF;
      ELSE
        RAISE EXCEPTION 'duration_seconds must be an integer between 0 and 86400' USING ERRCODE = '22023';
      END IF;

      v_published_raw := NULLIF(btrim(COALESCE(v_item ->> 'published_at', '')), '');
      IF v_published_raw IS NULL THEN
        RAISE EXCEPTION 'published_at is required' USING ERRCODE = '22023';
      END IF;

      BEGIN
        v_published_at := v_published_raw::timestamptz;
      EXCEPTION WHEN OTHERS THEN
        RAISE EXCEPTION 'Invalid published_at timestamp' USING ERRCODE = '22023';
      END;

      v_item_title := left(COALESCE(NULLIF(btrim(COALESCE(v_item ->> 'title', '')), ''), 'Untitled'), 300);

      IF v_published_at >= v_window_start
         AND v_published_at <= v_now + interval '5 minutes'
         AND NOT EXISTS (
           SELECT 1
           FROM public.consumed_video_ids cv
           WHERE cv.user_id = v_user_id
             AND cv.youtube_video_id = v_video_id
         ) THEN
        SELECT * INTO v_creator_row
        FROM public.creators
        WHERE user_id = v_user_id
          AND channel_id = v_channel_id
          AND is_active = true;

        IF v_creator_row.id IS NOT NULL THEN
          INSERT INTO public.content_items (
            user_id, creator_id, youtube_video_id, channel_id, creator_title, creator_handle,
            title, thumbnail_url, duration_seconds, classification, published_at, fetched_at
          )
          VALUES (
            v_user_id,
            v_creator_row.id,
            v_video_id,
            v_creator_row.channel_id,
            v_creator_row.title,
            v_creator_row.handle,
            v_item_title,
            v_thumbnail_url,
            v_duration_sec,
            v_classification,
            v_published_at,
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
