-- ============================================================
-- Migration 038: hide leads by POS system, per user
--
-- Replaces 031, which could not work. RLS policies for the same command are
-- OR'd together, so the permissive policy it added ("Shanon cannot see
-- Stackably leads") could only ever widen access, never narrow it: "Admins see
-- all leads" still returned every row for an owner. A policy that takes access
-- away has to be RESTRICTIVE, which is AND'd with the rest.
--
-- Driven by a column rather than a hardcoded id, so changing who is restricted
-- from what is an UPDATE instead of a migration.
-- ============================================================

DROP POLICY IF EXISTS "Shanon cannot see Stackably leads" ON public.leads;

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS restricted_pos_systems text[] NOT NULL DEFAULT '{}';

COMMENT ON COLUMN public.users.restricted_pos_systems IS
  'POS system names this user may not see leads for. Empty means no restriction.';

-- Read through a SECURITY DEFINER function so the policy does not depend on the
-- user being able to SELECT their own users row. If that read were ever
-- blocked the subquery would return NULL, the restriction would evaluate to
-- "no restriction", and the leads would quietly become visible again.
CREATE OR REPLACE FUNCTION public.current_user_restricted_pos()
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(restricted_pos_systems, '{}') FROM public.users WHERE id = auth.uid()
$$;

GRANT EXECUTE ON FUNCTION public.current_user_restricted_pos() TO authenticated;

-- FOR ALL, so a restricted lead cannot be read, changed or deleted, and a lead
-- cannot be moved onto a restricted POS system either. With no WITH CHECK of
-- its own, Postgres applies USING to both. coalesce keeps a lead whose
-- pos_system is NULL visible: NULL <> ALL (...) would be NULL, not true.
CREATE POLICY "Restricted POS systems are hidden" ON public.leads
  AS RESTRICTIVE
  FOR ALL
  TO authenticated
  USING (
    COALESCE(pos_system, '') <> ALL (COALESCE(public.current_user_restricted_pos(), '{}'::text[]))
  );

-- The same restriction on the catalogue row itself, so a restricted system is
-- not offered in a dropdown, listed in Settings, or manageable by that user.
-- Enforcing it here rather than filtering in each client means a query added
-- later cannot forget it.
CREATE POLICY "Restricted POS systems are hidden" ON public.pos_systems
  AS RESTRICTIVE
  FOR ALL
  TO authenticated
  USING (
    name <> ALL (COALESCE(public.current_user_restricted_pos(), '{}'::text[]))
  );

-- Shanon Boos: no Stackably. Matched by id (from 031) and by name, so a stale
-- id does not make this silently do nothing.
UPDATE public.users
SET    restricted_pos_systems = ARRAY['Stackably']
WHERE  id = 'e128723f-8315-43f1-a67b-c5b9fd309ce1'::uuid
   OR  name ILIKE '%boos%';

-- Check: confirm exactly the intended people are restricted.
--   SELECT id, name, role, restricted_pos_systems FROM public.users
--   WHERE cardinality(restricted_pos_systems) > 0;

NOTIFY pgrst, 'reload schema';
