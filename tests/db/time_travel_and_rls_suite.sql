-- TEST-ONLY SQL VERIFICATION SUITE
-- NEVER run on production! Targets ONLY a Supabase test branch or dedicated test project.
-- Wraps tests in a ROLLBACK transaction (after verifying constraints/RPCs/RLS) or cleans up test users.

-- Usage on test branch/project:
-- Temporarily replaces public.app_now() to read a session GUC `app.test_now` when set,
-- runs assertions for RLS, timezones (Asia/Kolkata, America/New_York DST, Europe/London),
-- window cutoffs, cooldown immutability, 2-phase game launch, 10m expiry, and Shorts rolling 24h.

CREATE OR REPLACE FUNCTION public.app_now()
RETURNS timestamptz
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT COALESCE(
    NULLIF(pg_catalog.current_setting('app.test_now', true), '')::timestamptz,
    pg_catalog.now()
  );
$$;

DO $$
DECLARE
  v_user_a uuid := '11111111-1111-4111-8111-111111111111';
  v_user_b uuid := '22222222-2222-4222-8222-222222222222';
  v_creator_id uuid;
  v_res jsonb;
  v_cycle_id uuid;
  v_item_id uuid;
  v_game1_id uuid;
  v_game2_id uuid;
  v_sess_id uuid;
  v_count integer;
  v_caught boolean;
BEGIN
  -- Seed two isolated test users in auth.users
  DELETE FROM auth.users WHERE id IN (v_user_a, v_user_b);
  INSERT INTO auth.users (id, email, aud, role, created_at, updated_at)
  VALUES
    (v_user_a, 'test-a@intent.local', 'authenticated', 'authenticated', now(), now()),
    (v_user_b, 'test-b@intent.local', 'authenticated', 'authenticated', now(), now());

  -- Impersonate User A at 2026-07-15 07:59:50 Asia/Kolkata (= 02:29:50Z)
  PERFORM set_config('app.test_now', '2026-07-15T02:29:50Z', true);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_a, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  -- Verify Batch B dropped legacy bypass functions & rejects unsafe URLs / p_items payloads
  ASSERT to_regprocedure('public.complete_cycle_item(uuid, integer, boolean)') IS NULL,
    'Legacy complete_cycle_item must be dropped';
  ASSERT to_regprocedure('public.save_cycle_item_progress(uuid, integer)') IS NULL,
    'Legacy save_cycle_item_progress must be dropped';

  -- Reject non-http(s) URLs in upsert_daily_video while window is open
  v_caught := false;
  BEGIN
    PERFORM public.upsert_daily_video(2, 'javascript:alert(1)', 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ', 'YouTube', 'XSS Vid', NULL, 300, true, NULL);
  EXCEPTION WHEN OTHERS THEN
    v_caught := true;
  END;
  ASSERT v_caught, 'Expected javascript: URL in upsert_daily_video to be rejected';

  -- Video window open before 08:00 Asia/Kolkata
  PERFORM public.upsert_daily_video(1, 'https://youtube.com/watch?v=dQw4w9WgXcQ', 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ', 'YouTube', 'Video 1', NULL, 300, true, NULL);

  -- Advance to 08:00:00 Asia/Kolkata (= 02:30:00Z) -> Video window closed
  PERFORM set_config('app.test_now', '2026-07-15T02:30:00Z', true);
  v_caught := false;
  BEGIN
    PERFORM public.upsert_daily_video(2, 'https://youtube.com/watch?v=abcdefghijk', 'https://www.youtube-nocookie.com/embed/abcdefghijk', 'YouTube', 'Video 2', NULL, 300, true, NULL);
  EXCEPTION WHEN OTHERS THEN
    v_caught := true;
  END;
  ASSERT v_caught, 'Expected video selection at 08:00:00 Asia/Kolkata to be rejected';

  -- Delete video after close must also fail
  v_caught := false;
  BEGIN
    PERFORM public.delete_daily_video(1);
  EXCEPTION WHEN OTHERS THEN
    v_caught := true;
  END;
  ASSERT v_caught, 'Expected delete_daily_video after 08:00:00 to be rejected';

  -- Games window still open at 09:59:50 Asia/Kolkata (= 04:29:50Z)
  PERFORM set_config('app.test_now', '2026-07-15T04:29:50Z', true);
  v_caught := false;
  BEGIN
    PERFORM public.upsert_daily_game(1, 'Custom', 'XSS Game', 'javascript:alert(1)', NULL, 'external_tab', NULL);
  EXCEPTION WHEN OTHERS THEN
    v_caught := true;
  END;
  ASSERT v_caught, 'Expected javascript: URL in upsert_daily_game to be rejected';

  SELECT id INTO v_game1_id FROM public.upsert_daily_game(1, 'NYT', 'Connections', 'https://example.com/connections', NULL, 'external_tab', NULL);
  SELECT id INTO v_game2_id FROM public.upsert_daily_game(2, 'Poki', 'Knotwords', 'https://example.com/knotwords', NULL, 'external_tab', NULL);

  -- Advance to 10:00:00 Asia/Kolkata (= 04:30:00Z) -> Games selection window frozen
  PERFORM set_config('app.test_now', '2026-07-15T04:30:00Z', true);
  v_caught := false;
  BEGIN
    PERFORM public.delete_daily_game(1);
  EXCEPTION WHEN OTHERS THEN
    v_caught := true;
  END;
  ASSERT v_caught, 'Expected delete_daily_game at 10:00:00 Asia/Kolkata to be rejected';

  -- Test DST timezone (America/New_York on 2026-07-15 EDT UTC-4: 07:59:00 local = 11:59:00Z)
  PERFORM public.update_preferences('America/New_York', 5, 3, 'shorts_only');
  PERFORM set_config('app.test_now', '2026-07-15T11:59:00Z', true);
  PERFORM public.upsert_daily_video(2, 'https://vimeo.com/123456', 'https://player.vimeo.com/video/123456', 'Vimeo', 'Video NY', NULL, 200, true, NULL);
  PERFORM set_config('app.test_now', '2026-07-15T12:00:00Z', true);
  v_caught := false;
  BEGIN
    PERFORM public.delete_daily_video(2);
  EXCEPTION WHEN OTHERS THEN
    v_caught := true;
  END;
  ASSERT v_caught, 'Expected America/New_York DST video window close at 08:00 EDT (12:00Z)';

  -- Test Europe/London BST (UTC+1 on 2026-07-15: 09:59 local = 08:59Z, 10:00 local = 09:00Z)
  PERFORM public.update_preferences('Europe/London', 5, 3, 'shorts_only');
  PERFORM set_config('app.test_now', '2026-07-15T09:00:00Z', true);
  v_caught := false;
  BEGIN
    PERFORM public.upsert_daily_game(1, 'NYT', 'Connections', 'https://example.com/c', NULL, 'external_tab', NULL);
  EXCEPTION WHEN OTHERS THEN
    v_caught := true;
  END;
  ASSERT v_caught, 'Expected Europe/London BST game window close at 10:00 BST (09:00Z)';

  -- Switch back to Asia/Kolkata & test 2-phase game launch, cancel, 10m expiry, 4 attempts
  PERFORM public.update_preferences('Asia/Kolkata', 2, 3, 'shorts_only');
  PERFORM set_config('app.test_now', '2026-07-15T04:30:00Z', true);

  -- Cancel pending launch must NOT consume an attempt
  SELECT id INTO v_sess_id FROM public.begin_game_launch(v_game1_id, 'Desktop');
  PERFORM public.cancel_pending_game_launch(v_sess_id, 'popup_blocked');
  SELECT count(*) INTO v_count FROM public.game_attempts WHERE user_id = v_user_a;
  ASSERT v_count = 0, 'Cancelled pending launch must not consume attempt';

  -- Confirm launch consumes attempt 1 and blocks concurrent session
  SELECT id INTO v_sess_id FROM public.begin_game_launch(v_game1_id, 'Desktop');
  PERFORM public.confirm_game_launch(v_sess_id);

  v_caught := false;
  BEGIN
    PERFORM public.begin_game_launch(v_game2_id, 'Phone');
  EXCEPTION WHEN OTHERS THEN
    v_caught := true;
  END;
  ASSERT v_caught, 'Expected second concurrent game session to be rejected';

  -- Advance 10 minutes -> session expires lazily, attempt 1 remains used
  PERFORM set_config('app.test_now', '2026-07-15T04:40:00Z', true);
  v_res := public.get_intent_state();
  ASSERT (v_res -> 'games' ->> 'attempts_remaining')::int = 3, 'Expected 3 attempts remaining after 1st attempt expired';
  ASSERT jsonb_typeof(v_res -> 'games' -> 'open_session') = 'null', 'Expected no open session after 10:00 expiry';

  -- Use remaining 3 attempts across game 2 and game 1, including early end (no refund)
  FOR i IN 2..4 LOOP
    SELECT id INTO v_sess_id FROM public.begin_game_launch(CASE WHEN i % 2 = 0 THEN v_game2_id ELSE v_game1_id END, 'Desktop');
    PERFORM public.confirm_game_launch(v_sess_id);
    PERFORM public.end_game_session(v_sess_id);
  END LOOP;

  -- 5th attempt must be rejected
  v_caught := false;
  BEGIN
    PERFORM public.begin_game_launch(v_game1_id, 'Desktop');
  EXCEPTION WHEN OTHERS THEN
    v_caught := true;
  END;
  ASSERT v_caught, 'Expected 5th daily game attempt to be rejected';

  -- Verify Shorts rolling 24h, fewer-than-limit, threshold, cooldown snapshot immutability, & carry-over
  SELECT id INTO v_creator_id FROM public.add_creator('UC_test_creator_00000001', 'Test Creator', '@testcreator', NULL);

  -- Reject invalid p_items payloads in generate_shorts_cycle (bad video ID, non-YT thumbnail, bad duration, bad classification)
  v_caught := false;
  BEGIN
    PERFORM public.generate_shorts_cycle(
      jsonb_build_array(jsonb_build_object('channel_id', 'UC_test_creator_00000001', 'youtube_video_id', '../bad', 'title', 'Bad ID', 'duration_seconds', 30, 'classification', 'verified_short', 'published_at', '2026-07-15T03:40:00Z')),
      'bad-vid-id'
    );
  EXCEPTION WHEN OTHERS THEN v_caught := true; END;
  ASSERT v_caught, 'Expected invalid youtube_video_id in p_items to be rejected';

  v_caught := false;
  BEGIN
    PERFORM public.generate_shorts_cycle(
      jsonb_build_array(jsonb_build_object('channel_id', 'UC_test_creator_00000001', 'youtube_video_id', 'vid_thumb_bad1', 'title', 'Bad Thumb', 'thumbnail_url', 'https://evil.example/img.png', 'duration_seconds', 30, 'classification', 'verified_short', 'published_at', '2026-07-15T03:40:00Z')),
      'bad-thumb-host'
    );
  EXCEPTION WHEN OTHERS THEN v_caught := true; END;
  ASSERT v_caught, 'Expected non-YouTube thumbnail_url in p_items to be rejected';

  v_caught := false;
  BEGIN
    PERFORM public.generate_shorts_cycle(
      jsonb_build_array(jsonb_build_object('channel_id', 'UC_test_creator_00000001', 'youtube_video_id', 'vid_dur_bad01', 'title', 'Bad Dur', 'duration_seconds', -5, 'classification', 'verified_short', 'published_at', '2026-07-15T03:40:00Z')),
      'bad-dur-neg'
    );
  EXCEPTION WHEN OTHERS THEN v_caught := true; END;
  ASSERT v_caught, 'Expected negative duration_seconds in p_items to be rejected';

  v_caught := false;
  BEGIN
    PERFORM public.generate_shorts_cycle(
      jsonb_build_array(jsonb_build_object('channel_id', 'UC_test_creator_00000001', 'youtube_video_id', 'vid_cls_bad01', 'title', 'Bad Class', 'duration_seconds', 30, 'classification', 'forged_mode', 'published_at', '2026-07-15T03:40:00Z')),
      'bad-class'
    );
  EXCEPTION WHEN OTHERS THEN v_caught := true; END;
  ASSERT v_caught, 'Expected invalid classification in p_items to be rejected';

  -- Item 1: 23h59m ago (eligible); Item 2: 24h01m ago (ineligible); Item 3: 1h ago (eligible)
  v_res := public.generate_shorts_cycle(
    jsonb_build_array(
      jsonb_build_object('channel_id', 'UC_test_creator_00000001', 'youtube_video_id', 'vid_eligible_1', 'title', 'Short 1', 'thumbnail_url', 'https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg', 'duration_seconds', 30, 'classification', 'verified_short', 'published_at', '2026-07-14T04:41:00Z'),
      jsonb_build_object('channel_id', 'UC_test_creator_00000001', 'youtube_video_id', 'vid_expired_0', 'title', 'Expired Short', 'duration_seconds', 30, 'classification', 'verified_short', 'published_at', '2026-07-14T04:39:00Z'),
      jsonb_build_object('channel_id', 'UC_test_creator_00000001', 'youtube_video_id', 'vid_eligible_2', 'title', 'Short 2', 'duration_seconds', 40, 'classification', 'likely_short', 'published_at', '2026-07-15T03:40:00Z')
    ),
    'idem-key-1'
  );
  ASSERT (v_res ->> 'created')::boolean = true, 'Expected cycle created';
  ASSERT (v_res ->> 'target_count')::int = 2, 'Expected 2 eligible items (excluded 24h01m item)';
  v_cycle_id := (v_res ->> 'cycle_id')::uuid;

  -- Complete both items via real report_short_progress (<80% & velocity anti-cheat enforced)
  -- Note ORDER BY published_at DESC puts vid_eligible_2 (40s) at position 0 and vid_eligible_1 (30s) at position 1
  SELECT id INTO v_item_id FROM public.cycle_items WHERE cycle_id = v_cycle_id AND position = 0;
  v_caught := false;
  BEGIN
    PERFORM public.report_short_progress(v_item_id, '[[0, 25]]'::jsonb, 40, false);
  EXCEPTION WHEN OTHERS THEN
    v_caught := true;
  END;
  ASSERT v_caught, 'Expected impossible playback speed progress (>2x + 4s) to be rejected';

  PERFORM set_config('app.test_now', '2026-07-15T04:40:20Z', true);
  v_res := public.report_short_progress(v_item_id, '[[0, 20]]'::jsonb, 40, false);
  ASSERT (v_res ->> 'is_completed')::boolean = false, 'Expected 50% coverage (20/40 <80%) to remain incomplete';

  PERFORM set_config('app.test_now', '2026-07-15T04:40:38Z', true);
  v_res := public.report_short_progress(v_item_id, '[[20, 35]]'::jsonb, 40, false);
  ASSERT (v_res ->> 'is_completed')::boolean = true, 'Expected 88% coverage (35/40 >=80%) to mark item completed';

  SELECT id INTO v_item_id FROM public.cycle_items WHERE cycle_id = v_cycle_id AND position = 1;
  PERFORM set_config('app.test_now', '2026-07-15T04:41:15Z', true);
  v_res := public.report_short_progress(v_item_id, '[[0, 30]]'::jsonb, 30, true);
  ASSERT (v_res ->> 'cycle_completed')::boolean = true, 'Expected 2nd item 100% coverage (30/30) to complete cycle';

  -- Cooldown started for 3h (until 07:40:00Z). Changing cooldown_hours to 1h must NOT alter running cooldown.
  PERFORM public.update_preferences('Asia/Kolkata', 2, 1, 'shorts_only');
  PERFORM set_config('app.test_now', '2026-07-15T06:00:00Z', true); -- 1h20m later
  v_caught := false;
  BEGIN
    PERFORM public.generate_shorts_cycle('[]'::jsonb, 'idem-key-2');
  EXCEPTION WHEN OTHERS THEN
    v_caught := true;
  END;
  ASSERT v_caught, 'Expected generate during snapshotted 3h cooldown to fail even after changing preference to 1h';

  -- Advance past 3h cooldown (+10h later -> READY state)
  PERFORM set_config('app.test_now', '2026-07-15T14:40:00Z', true);
  v_res := public.get_intent_state();
  ASSERT (v_res -> 'shorts' ->> 'state') = 'READY', 'Expected READY state after cooldown expiry';

  -- Zero new eligible items -> no cycle created, no cooldown started
  v_res := public.generate_shorts_cycle('[]'::jsonb, 'idem-key-empty');
  ASSERT (v_res ->> 'created')::boolean = false, 'Expected zero eligible items not to create cycle';

  -- RLS Isolation check: impersonate User B and verify User B sees 0 rows of User A
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_b, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_count FROM public.creators WHERE user_id = v_user_a;
  ASSERT v_count = 0, 'RLS failed: User B read User A creators';
  SELECT count(*) INTO v_count FROM public.cycles WHERE user_id = v_user_a;
  ASSERT v_count = 0, 'RLS failed: User B read User A cycles';
  SELECT count(*) INTO v_count FROM public.daily_video_selections WHERE user_id = v_user_a;
  ASSERT v_count = 0, 'RLS failed: User B read User A videos';
  SELECT count(*) INTO v_count FROM public.game_attempts WHERE user_id = v_user_a;
  ASSERT v_count = 0, 'RLS failed: User B read User A game attempts';

  -- Cleanup
  EXECUTE 'RESET ROLE';
  DELETE FROM auth.users WHERE id IN (v_user_a, v_user_b);
END;
$$;
