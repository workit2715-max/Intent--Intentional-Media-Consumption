-- Phase 15 (Part 1): Remove `cycle_items` from Realtime, add compact `consumed_video_ids` tombstones, & make FK nullable

SET LOCAL lock_timeout = '10s';

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'cycle_items'
  ) THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.cycle_items;
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.consumed_video_ids (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  youtube_video_id text NOT NULL CHECK (youtube_video_id ~ '^[A-Za-z0-9_-]{6,20}$'),
  status text NOT NULL CHECK (status IN ('completed', 'skipped')),
  consumed_at timestamptz NOT NULL DEFAULT public.app_now(),
  PRIMARY KEY (user_id, youtube_video_id)
);

ALTER TABLE public.consumed_video_ids ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.consumed_video_ids FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.consumed_video_ids TO authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'consumed_video_ids'
      AND policyname = 'consumed_video_ids_select_own'
  ) THEN
    CREATE POLICY consumed_video_ids_select_own ON public.consumed_video_ids
      FOR SELECT TO authenticated
      USING (user_id = (SELECT auth.uid()));
  END IF;
END;
$$;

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

INSERT INTO public.consumed_video_ids (user_id, youtube_video_id, status, consumed_at)
SELECT
  c_item.user_id,
  c_item.youtube_video_id,
  CASE WHEN bool_or(c_item.is_completed OR c_item.status = 'completed') THEN 'completed' ELSE 'skipped' END,
  MIN(COALESCE(c_item.completed_at, c_item.skipped_at, public.app_now()))
FROM public.cycle_items c_item
WHERE c_item.is_completed OR c_item.status IN ('completed', 'skipped')
GROUP BY c_item.user_id, c_item.youtube_video_id
ON CONFLICT (user_id, youtube_video_id) DO UPDATE SET
  status = CASE
    WHEN EXCLUDED.status = 'completed' OR public.consumed_video_ids.status = 'completed'
      THEN 'completed'
    ELSE 'skipped'
  END,
  consumed_at = LEAST(public.consumed_video_ids.consumed_at, EXCLUDED.consumed_at);

ALTER TABLE public.cycle_items
  ALTER COLUMN content_item_id DROP NOT NULL;

ALTER TABLE public.cycle_items
  DROP CONSTRAINT IF EXISTS cycle_items_content_item_id_fkey;

ALTER TABLE public.cycle_items
  ADD CONSTRAINT cycle_items_content_item_id_fkey
  FOREIGN KEY (content_item_id)
  REFERENCES public.content_items(id)
  ON DELETE SET NULL;

CREATE OR REPLACE FUNCTION private.sync_consumed_video_id()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.completed_at IS NOT NULL THEN
    INSERT INTO public.consumed_video_ids (user_id, youtube_video_id, status, consumed_at)
    VALUES (NEW.user_id, NEW.youtube_video_id, 'completed', NEW.completed_at)
    ON CONFLICT (user_id, youtube_video_id) DO UPDATE SET
      status = 'completed',
      consumed_at = LEAST(public.consumed_video_ids.consumed_at, EXCLUDED.consumed_at);
  ELSIF NEW.skipped_at IS NOT NULL THEN
    INSERT INTO public.consumed_video_ids (user_id, youtube_video_id, status, consumed_at)
    VALUES (NEW.user_id, NEW.youtube_video_id, 'skipped', NEW.skipped_at)
    ON CONFLICT (user_id, youtube_video_id) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.sync_consumed_video_id() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS sync_consumed_video_id_trg ON public.content_items;
CREATE TRIGGER sync_consumed_video_id_trg
  AFTER INSERT OR UPDATE OF completed_at, skipped_at ON public.content_items
  FOR EACH ROW
  WHEN (NEW.completed_at IS NOT NULL OR NEW.skipped_at IS NOT NULL)
  EXECUTE FUNCTION private.sync_consumed_video_id();
