-- ============================================================
-- Migration 045: "Previous Client" as a lead status
--
-- leads.status allowed Prospect / Active Client / Inactive. A merchant who
-- left is not the same as one who never processed: Inactive was carrying both,
-- and a former client is the best win-back list there is.
--
-- The status list is a CHECK constraint, so widening it is a migration rather
-- than a one-line UI change. Run this BEFORE deploying the matching UI: until
-- it is applied the database rejects 'Previous Client' and saving would fail.
--
-- Safe on live data and re-runnable. No existing row changes: every current
-- status is still in the new list, and the default stays 'Prospect'.
-- ============================================================

DO $$
DECLARE con record;
BEGIN
  -- Find the status constraint by what it checks rather than by name. The live
  -- schema has drifted from these migrations before, so the name in 001 is not
  -- something to rely on.
  FOR con IN
    SELECT c.conname
      FROM pg_constraint c
     WHERE c.conrelid = 'public.leads'::regclass
       AND c.contype = 'c'
       AND pg_get_constraintdef(c.oid) ILIKE '%status%'
       AND pg_get_constraintdef(c.oid) ILIKE '%Prospect%'
  LOOP
    EXECUTE format('ALTER TABLE public.leads DROP CONSTRAINT %I', con.conname);
    RAISE NOTICE 'Dropped % so it can be replaced', con.conname;
  END LOOP;
END $$;

ALTER TABLE public.leads
  ADD CONSTRAINT leads_status_check
  CHECK (status IN ('Prospect', 'Active Client', 'Previous Client', 'Inactive'));

NOTIFY pgrst, 'reload schema';

-- What you have now. Nothing should be rejected by the new rule: every row
-- here should be one of the four allowed values.
SELECT status, count(*) AS leads
  FROM public.leads
 GROUP BY status
 ORDER BY status;
