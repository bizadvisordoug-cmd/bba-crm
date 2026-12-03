-- ============================================================
-- Migration 039: a user cannot lift their own POS restriction
--
-- 038 hides restricted leads through RESTRICTIVE policies driven by
-- users.restricted_pos_systems. But "Users can update own profile" (001) is
-- an UPDATE policy with no column list and no WITH CHECK, and RLS in Postgres
-- is row-level only: it cannot say "this row, but not this column". So the
-- restricted user could simply write their own row and empty the array —
-- no UI needed, one PostgREST call does it.
--
-- A BEFORE UPDATE trigger is the right layer, because it sees OLD and NEW.
-- A policy cannot compare them, and revoking the column would also block the
-- admin screens that legitimately set it.
-- ============================================================

CREATE OR REPLACE FUNCTION public.guard_self_pos_restriction()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- No auth.uid() means the service role: cron jobs and server-side admin
  -- routes. Those are trusted and must keep working.
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF auth.uid() = NEW.id
     AND NEW.restricted_pos_systems IS DISTINCT FROM OLD.restricted_pos_systems
  THEN
    RAISE EXCEPTION 'You cannot change your own POS system restrictions'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_self_pos_restriction ON public.users;

CREATE TRIGGER guard_self_pos_restriction
  BEFORE UPDATE ON public.users
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_self_pos_restriction();

-- Check: returns one row naming the trigger if it is in place.
--   SELECT tgname FROM pg_trigger
--   WHERE tgrelid = 'public.users'::regclass AND NOT tgisinternal;

NOTIFY pgrst, 'reload schema';
