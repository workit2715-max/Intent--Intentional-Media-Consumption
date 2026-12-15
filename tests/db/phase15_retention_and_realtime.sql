-- Phase 15 SQL Test: Retention Pruning + Permanent Repeat Prevention + Realtime Exclusion
-- NEVER run on production! Targets ONLY Intent_test (cnvwbptmznbspwfqcldb).

DO $$
DECLARE
  v_user uuid := '33333333-3333-4333-8333-333333333333';
  v_creator_id uuid;
  v_old_done_id uuid;
  v_old_skip_id uuid;
  v_active_item_id uuid;
  v_active_cycle_id uuid;
  v_active_cycle_item_id uuid;
  v_cycle_ctid_before text;
  v_cycle_ctid_after text;
  v_prune_res jsonb;
  v_gen_res jsonb;
  v_cycle_item_count integer;
  v_rt_has_cycle_items boolean;
BEGIN
  -- 1. Verify cycle_items is excluded from supabase_realtime
  SELECT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'cycle_items'
  ) INTO v_rt_has_cycle_items;
  ASSERT NOT v_rt_has_cycle_items, 'Expected cycle_items to be excluded from supabase_realtime';

  -- Clean isolated test user
  DELETE FROM auth.users WHERE id = v_user;
  INSERT INTO auth.users (id, email, aud, role, created_at, updated_at)
  VALUES (v_user, 'phase15-retention@intent.local', 'authenticated', 'authenticated', now(), now());

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user, 'role', 'authenticated')::text, true);

  INSERT INTO public.creators (user_id, channel_id, handle, title, is_active)
  VALUES (v_user, 'UC1234567890123456789012', '@retentiontest', 'Retention Creator', true)
  RETURNING id INTO v_creator_id;

  -- Seed >7d completed, >7d skipped, >7d active-cycle item, plus 95d old and 5d old events
  INSERT INTO public.content_items (
    user_id, creator_id, youtube_video_id, channel_id, creator_title, title,
    duration_seconds, classification, published_at, fetched_at, completed_at
  )
  VALUES (
    v_user, v_creator_id, 'oldDoneVid01', 'UC1234567890123456789012', 'Retention Creator', 'Old Completed Short',
    30, 'verified_short', now() - interval '10 days', now() - interval '10 days', now() - interval '10 days'
  )
  RETURNING id INTO v_old_done_id;

  INSERT INTO public.content_items (
    user_id, creator_id, youtube_video_id, channel_id, creator_title, title,
    duration_seconds, classification, published_at, fetched_at, skipped_at
  )
  VALUES (
    v_user, v_creator_id, 'oldSkipVid02', 'UC1234567890123456789012', 'Retention Creator', 'Old Skipped Short',
    30, 'verified_short', now() - interval '10 days', now() - interval '10 days', now() - interval '10 days'
  )
  RETURNING id INTO v_old_skip_id;

  INSERT INTO public.content_items (
    user_id, creator_id, youtube_video_id, channel_id, creator_title, title,
    duration_seconds, classification, published_at, fetched_at
  )
  VALUES (
    v_user, v_creator_id, 'activeKeep03', 'UC1234567890123456789012', 'Retention Creator', 'Active Cycle Short',
    30, 'verified_short', now() - interval '10 days', now() - interval '10 days'
  )
  RETURNING id INTO v_active_item_id;

  INSERT INTO public.cycles (user_id, feed_mode, target_count, status, window_start_at)
  VALUES (v_user, 'shorts_only', 1, 'active', now() - interval '24 hours')
  RETURNING id INTO v_active_cycle_id;

  INSERT INTO public.cycle_items (
    cycle_id, user_id, content_item_id, position, youtube_video_id, title,
    creator_title, classification, status
  )
  VALUES (
    v_active_cycle_id, v_user, v_active_item_id, 0, 'activeKeep03', 'Active Cycle Short',
    'Retention Creator', 'verified_short', 'pending'
  )
  RETURNING id INTO v_active_cycle_item_id;

  INSERT INTO public.consumption_events (user_id, system, event_type, occurred_at)
  VALUES
    (v_user, 'shorts', 'old_event_95d', now() - interval '95 days'),
    (v_user, 'shorts', 'recent_event_5d', now() - interval '5 days');

  -- 2. Execute retention sweep
  SELECT public.cron_prune_old_records() INTO v_prune_res;
  ASSERT NOT EXISTS (SELECT 1 FROM public.content_items WHERE id IN (v_old_done_id, v_old_skip_id)),
    'Old completed/skipped content_items (>7d) must be deleted by retention';
  ASSERT EXISTS (SELECT 1 FROM public.content_items WHERE id = v_active_item_id),
    'content_items in an active cycle must NOT be pruned';
  ASSERT NOT EXISTS (SELECT 1 FROM public.consumption_events WHERE user_id = v_user AND event_type = 'old_event_95d'),
    'consumption_events >90d must be trimmed';
  ASSERT EXISTS (SELECT 1 FROM public.consumption_events WHERE user_id = v_user AND event_type = 'recent_event_5d'),
    'Recent consumption_events (<90d) must be retained';
  ASSERT (SELECT count(*) FROM public.consumed_video_ids WHERE user_id = v_user) = 2,
    'Compact consumed_video_ids tombstones must persist for both completed and skipped';

  -- Verify non-completing progress tick does NOT UPDATE public.cycles (zero Realtime WAL broadcast)
  SELECT ctid::text INTO v_cycle_ctid_before FROM public.cycles WHERE id = v_active_cycle_id;
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM public.report_short_progress(v_active_cycle_item_id, '[[0, 2]]'::jsonb, 30, false);
  EXECUTE 'RESET ROLE';
  SELECT ctid::text INTO v_cycle_ctid_after FROM public.cycles WHERE id = v_active_cycle_id;
  ASSERT v_cycle_ctid_after = v_cycle_ctid_before,
    'Non-completing report_short_progress must not emit a no-op UPDATE on public.cycles';

  -- Complete the active cycle cleanly, then try to regenerate with oldDoneVid01 + oldSkipVid02 + 1 fresh video
  UPDATE public.cycles SET status = 'completed', completed_at = now() - interval '5 hours', cooldown_until = now() - interval '2 hours' WHERE id = v_active_cycle_id;

  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT public.generate_shorts_cycle(
    jsonb_build_array(
      jsonb_build_object(
        'youtube_video_id', 'oldDoneVid01',
        'channel_id', 'UC1234567890123456789012',
        'title', 'Re-fetched Completed',
        'classification', 'verified_short',
        'published_at', now() - interval '2 hours'
      ),
      jsonb_build_object(
        'youtube_video_id', 'oldSkipVid02',
        'channel_id', 'UC1234567890123456789012',
        'title', 'Re-fetched Skipped',
        'classification', 'verified_short',
        'published_at', now() - interval '2 hours'
      ),
      jsonb_build_object(
        'youtube_video_id', 'freshNewVid04',
        'channel_id', 'UC1234567890123456789012',
        'title', 'Brand New Eligible Short',
        'classification', 'verified_short',
        'published_at', now() - interval '1 hour'
      )
    ),
    'phase15-retention-reappear-check'
  ) INTO v_gen_res;
  EXECUTE 'RESET ROLE';

  ASSERT (v_gen_res ->> 'available_count')::integer = 1,
    format('Expected ONLY freshNewVid04 to be available (got available_count=%s)', v_gen_res ->> 'available_count');
  SELECT count(*) INTO v_cycle_item_count
  FROM public.cycle_items
  WHERE cycle_id = (v_gen_res ->> 'cycle_id')::uuid
    AND youtube_video_id IN ('oldDoneVid01', 'oldSkipVid02');
  ASSERT v_cycle_item_count = 0, 'Completed or skipped Short reappeared after retention pruning!';

  DELETE FROM auth.users WHERE id = v_user;
END;
$$;
