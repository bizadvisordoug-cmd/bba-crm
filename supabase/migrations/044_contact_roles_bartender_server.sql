-- ============================================================
-- Migration 044: Bartender and Server as contact roles
--
-- The role list is enforced by a CHECK constraint rather than by the dropdown,
-- so widening it is a migration rather than a one-line UI change. Run this
-- BEFORE deploying the matching UI: until it is applied the database rejects
-- 'Bartender' and 'Server', and picking one would fail with a constraint error.
--
-- Safe on live data and re-runnable. No existing row changes: every current
-- role is still in the new list.
-- ============================================================

DO $$
DECLARE con record;
BEGIN
  -- Find the role constraint by what it checks rather than by name, in case an
  -- earlier run or a hand edit left it called something else.
  FOR con IN
    SELECT c.conname
      FROM pg_constraint c
     WHERE c.conrelid = 'public.business_contacts'::regclass
       AND c.contype = 'c'
       AND pg_get_constraintdef(c.oid) ILIKE '%role%'
       AND pg_get_constraintdef(c.oid) ILIKE '%Owner%'
  LOOP
    EXECUTE format('ALTER TABLE public.business_contacts DROP CONSTRAINT %I', con.conname);
    RAISE NOTICE 'Dropped % so it can be replaced', con.conname;
  END LOOP;
END $$;

ALTER TABLE public.business_contacts
  ADD CONSTRAINT business_contacts_role_check
  CHECK (role IN ('Owner', 'Manager', 'Partner', 'Hostess', 'Bartender', 'Server', 'Other'));

NOTIFY pgrst, 'reload schema';

-- Nothing should be rejected by the new rule — every existing role is still
-- allowed. This returns no rows if all is well.
SELECT role, count(*) AS rows_now_invalid
  FROM public.business_contacts
 WHERE role NOT IN ('Owner', 'Manager', 'Partner', 'Hostess', 'Bartender', 'Server', 'Other')
 GROUP BY role;
