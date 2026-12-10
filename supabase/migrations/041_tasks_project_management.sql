-- ============================================================================
-- Tasks become a project-management board
--
--   * status beyond a done checkbox  (Not started / Working on it / Stuck / Done)
--   * priority                        (Low / Medium / High / Urgent)
--   * a description body
--   * a checklist of sub-items
--   * MANY assignees per task, not one
--
-- The assignee change is the structural one. tasks.assigned_to is kept for now
-- and simply stops being written: dropping a column the running build still
-- selects would break the live site between applying this and deploying. It is
-- removed in a later migration, once this one has proven out — expand now,
-- contract later. Nothing reads it after the matching deploy, so the two cannot
-- drift into disagreeing about anything that matters.
-- ============================================================================

-- ── 1. New columns on tasks ─────────────────────────────────────────────────
-- priority and description already exist on the live database but appear in no
-- migration — the schema here had drifted from what is actually deployed.
-- priority in particular is lowercase ('medium'), so the columns are added only
-- where missing and the existing values are brought into line below rather than
-- assumed. ADD COLUMN IF NOT EXISTS silently skips a column that is already
-- there, DEFAULT and all, which is exactly how a capitalised CHECK came to be
-- applied to lowercase data.

ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS status      text,
  ADD COLUMN IF NOT EXISTS priority    text,
  ADD COLUMN IF NOT EXISTS description text,
  ADD COLUMN IF NOT EXISTS created_by  uuid REFERENCES public.users(id) ON DELETE SET NULL;

-- Old CHECK constraints come off before the data is touched, not after. The
-- live database already carries a tasks_priority_check that accepts only the
-- lowercase spellings, so normalising 'medium' to 'Medium' is rejected by the
-- constraint still in force while the UPDATE runs.
--
-- Found by name rather than assumed: the drifted constraint happens to share
-- the name Postgres would generate, but a differently named one guarding the
-- same column would be just as fatal and just as invisible from the repo.
DO $$
DECLARE
  con record;
BEGIN
  FOR con IN
    SELECT c.conname
      FROM pg_constraint c
     WHERE c.conrelid = 'public.tasks'::regclass
       AND c.contype = 'c'
       AND (pg_get_constraintdef(c.oid) ILIKE '%priority%'
         OR pg_get_constraintdef(c.oid) ILIKE '%status%')
  LOOP
    EXECUTE format('ALTER TABLE public.tasks DROP CONSTRAINT %I', con.conname);
    RAISE NOTICE 'Dropped pre-existing constraint % on public.tasks', con.conname;
  END LOOP;
END $$;

-- Existing rows first, so the NOT NULLs below cannot fail on them.
UPDATE public.tasks
   SET status = CASE WHEN completed THEN 'Done' ELSE 'Not started' END
 WHERE status IS NULL;

-- Refuse to guess. Known spellings are normalised; anything else stops the
-- migration naming the value, because quietly flattening an unrecognised
-- priority to Medium would lose real information with no trace.
DO $$
DECLARE
  strays text;
BEGIN
  SELECT string_agg(DISTINCT quote_literal(priority), ', ')
    INTO strays
    FROM public.tasks
   WHERE priority IS NOT NULL
     AND lower(btrim(priority)) NOT IN
         ('low', 'medium', 'normal', 'med', 'high', 'urgent', 'critical');

  IF strays IS NOT NULL THEN
    RAISE EXCEPTION
      'tasks.priority holds values this migration does not recognise: %. Map them by hand, then re-run.',
      strays;
  END IF;
END $$;

UPDATE public.tasks
   SET priority = CASE lower(btrim(COALESCE(priority, '')))
                    WHEN 'low'      THEN 'Low'
                    WHEN 'high'     THEN 'High'
                    WHEN 'urgent'   THEN 'Urgent'
                    WHEN 'critical' THEN 'Urgent'
                    ELSE 'Medium'   -- medium / normal / med / NULL
                  END
 WHERE priority IS NULL
    OR priority NOT IN ('Low', 'Medium', 'High', 'Urgent');

ALTER TABLE public.tasks
  ALTER COLUMN status SET DEFAULT 'Not started',
  ALTER COLUMN status SET NOT NULL;

-- The live default was the lowercase 'medium', which every new row would have
-- failed the CHECK on.
ALTER TABLE public.tasks
  ALTER COLUMN priority SET DEFAULT 'Medium',
  ALTER COLUMN priority SET NOT NULL;

ALTER TABLE public.tasks
  ADD CONSTRAINT tasks_status_check
  CHECK (status IN ('Not started', 'Working on it', 'Stuck', 'Done'));

ALTER TABLE public.tasks
  ADD CONSTRAINT tasks_priority_check
  CHECK (priority IN ('Low', 'Medium', 'High', 'Urgent'));


-- ── 2. completed and status must never disagree ─────────────────────────────
-- The dashboard and the task-reminders cron filter on completed. Rather than
-- hunt down every such reader now and hope none is added later, the two are
-- kept in lockstep in the database: whichever one the caller changed wins, and
-- the other follows.

CREATE OR REPLACE FUNCTION public.sync_task_completion()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status IS NOT NULL AND NEW.status = 'Done' THEN
      NEW.completed := true;
    ELSIF COALESCE(NEW.completed, false) THEN
      NEW.status := 'Done';
    ELSE
      NEW.completed := false;
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE: follow whichever field the caller actually moved.
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    NEW.completed := (NEW.status = 'Done');
  ELSIF NEW.completed IS DISTINCT FROM OLD.completed THEN
    NEW.status := CASE WHEN NEW.completed THEN 'Done' ELSE 'Not started' END;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS sync_task_completion ON public.tasks;
CREATE TRIGGER sync_task_completion
  BEFORE INSERT OR UPDATE ON public.tasks
  FOR EACH ROW EXECUTE FUNCTION public.sync_task_completion();


-- ── 3. Many assignees ───────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.task_assignees (
  task_id uuid NOT NULL REFERENCES public.tasks(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (task_id, user_id)
);

CREATE INDEX IF NOT EXISTS task_assignees_user_idx ON public.task_assignees(user_id);

-- Carry the single assignee across. Idempotent, so re-running is harmless.
INSERT INTO public.task_assignees (task_id, user_id)
SELECT t.id, t.assigned_to
  FROM public.tasks t
 WHERE t.assigned_to IS NOT NULL
ON CONFLICT DO NOTHING;


-- ── 4. Checklist items ──────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.task_checklist_items (
  id         uuid DEFAULT uuid_generate_v4() PRIMARY KEY,
  task_id    uuid NOT NULL REFERENCES public.tasks(id) ON DELETE CASCADE,
  content    text NOT NULL,
  done       boolean NOT NULL DEFAULT false,
  position   integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS task_checklist_task_idx
  ON public.task_checklist_items(task_id, position);


-- ── 5. Row level security ───────────────────────────────────────────────────
-- "Reps see own tasks" was `assigned_to = auth.uid()`. With the assignee list
-- in its own table that becomes a lookup — and a task you created but assigned
-- to someone else has to stay visible to you, or you could file work and then
-- lose sight of it.

CREATE OR REPLACE FUNCTION public.can_see_task(task uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    EXISTS (SELECT 1 FROM public.users u
             WHERE u.id = auth.uid() AND u.role IN ('owner', 'vp_operations'))
    OR EXISTS (SELECT 1 FROM public.task_assignees ta
                WHERE ta.task_id = task AND ta.user_id = auth.uid())
    OR EXISTS (SELECT 1 FROM public.tasks t
                WHERE t.id = task AND t.created_by = auth.uid());
$$;

DROP POLICY IF EXISTS "Reps see own tasks" ON public.tasks;
DROP POLICY IF EXISTS "Reps see assigned tasks" ON public.tasks;
DROP POLICY IF EXISTS "Anyone can create a task" ON public.tasks;

-- Separate from the others on purpose: at INSERT time the task has no assignee
-- rows yet, so a membership test would refuse every rep's own new task.
CREATE POLICY "Anyone can create a task" ON public.tasks
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() IS NOT NULL);

CREATE POLICY "Reps see assigned tasks" ON public.tasks
  FOR SELECT TO authenticated
  USING (public.can_see_task(id));

CREATE POLICY "Reps change assigned tasks" ON public.tasks
  FOR UPDATE TO authenticated
  USING (public.can_see_task(id))
  WITH CHECK (public.can_see_task(id));

CREATE POLICY "Reps delete own tasks" ON public.tasks
  FOR DELETE TO authenticated
  USING (public.can_see_task(id));

ALTER TABLE public.task_assignees       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.task_checklist_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Task assignees follow the task" ON public.task_assignees;
CREATE POLICY "Task assignees follow the task" ON public.task_assignees
  FOR ALL TO authenticated
  USING (public.can_see_task(task_id))
  WITH CHECK (public.can_see_task(task_id));

DROP POLICY IF EXISTS "Checklist items follow the task" ON public.task_checklist_items;
CREATE POLICY "Checklist items follow the task" ON public.task_checklist_items
  FOR ALL TO authenticated
  USING (public.can_see_task(task_id))
  WITH CHECK (public.can_see_task(task_id));


-- ── 6. Backfill created_by where it can be inferred ─────────────────────────
-- Not knowable for older rows; the original assignee is the best available
-- guess and keeps those tasks visible to someone.
UPDATE public.tasks
   SET created_by = assigned_to
 WHERE created_by IS NULL AND assigned_to IS NOT NULL;

NOTIFY pgrst, 'reload schema';
