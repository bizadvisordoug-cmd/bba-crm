-- Per-user light/dark preference.
--
-- Stored on the account rather than in the browser so a rep who works on a
-- phone in the field and a laptop at the desk sets it once.
--
-- Written defensively: this database has columns that no migration in this
-- folder records, so a plain ADD COLUMN IF NOT EXISTS can silently skip an
-- existing column whose type or default is nothing like what the app expects,
-- and the mismatch only surfaces later as a confusing runtime error.

DO $$
DECLARE
  existing_type text;
BEGIN
  SELECT data_type INTO existing_type
    FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'theme';

  IF existing_type IS NULL THEN
    ALTER TABLE public.users ADD COLUMN theme text;
    RAISE NOTICE 'Added public.users.theme';
  ELSIF existing_type NOT IN ('text', 'character varying') THEN
    RAISE EXCEPTION
      'public.users.theme already exists as %, which this migration cannot use. Inspect it before re-running.',
      existing_type;
  ELSE
    RAISE NOTICE 'public.users.theme already exists as %; leaving the column in place', existing_type;
  END IF;
END $$;

-- Normalise anything already there before the constraint goes on, so a stray
-- 'Dark' or '' cannot block the migration.
UPDATE public.users
   SET theme = CASE
     WHEN lower(btrim(coalesce(theme, ''))) = 'light' THEN 'light'
     ELSE 'dark'
   END
 WHERE theme IS NULL OR theme NOT IN ('dark', 'light');

ALTER TABLE public.users ALTER COLUMN theme SET DEFAULT 'dark';
ALTER TABLE public.users ALTER COLUMN theme SET NOT NULL;

-- Drop any older spelling of this constraint before adding ours, so re-running
-- the migration is safe and a stale rule cannot survive underneath.
DO $$
DECLARE con record;
BEGIN
  FOR con IN
    SELECT c.conname FROM pg_constraint c
     WHERE c.conrelid = 'public.users'::regclass AND c.contype = 'c'
       AND pg_get_constraintdef(c.oid) ILIKE '%theme%'
  LOOP
    EXECUTE format('ALTER TABLE public.users DROP CONSTRAINT %I', con.conname);
    RAISE NOTICE 'Dropped pre-existing constraint % on public.users', con.conname;
  END LOOP;
END $$;

ALTER TABLE public.users ADD CONSTRAINT users_theme_check CHECK (theme IN ('dark', 'light'));

NOTIFY pgrst, 'reload schema';

-- Verification: every row should be 'dark' unless somebody has already chosen.
-- SELECT theme, count(*) FROM public.users GROUP BY theme;
