-- ============================================================================
-- Visit logging (check-ins)
--
-- A visit is a note, not a new kind of record. lead_notes already has a
-- 'site_visit' type, already appears in the drawer's timeline, and already
-- carries RLS policies that have been correct in production since migration
-- 018. Adding four nullable columns to it means check-ins inherit all of that
-- instead of needing a parallel table, a second set of policies, and merge
-- logic in the UI to show one history.
-- ============================================================================

ALTER TABLE public.lead_notes
  ADD COLUMN IF NOT EXISTS visit_lat        numeric(10,7),
  ADD COLUMN IF NOT EXISTS visit_lng        numeric(10,7),
  ADD COLUMN IF NOT EXISTS visit_accuracy_m numeric(8,1),
  ADD COLUMN IF NOT EXISTS outcome          text;

-- Dispositions for a merchant-services door knock. Nullable, because only a
-- check-in sets one — an ordinary typed note has no outcome.
ALTER TABLE public.lead_notes
  DROP CONSTRAINT IF EXISTS lead_notes_outcome_check;

ALTER TABLE public.lead_notes
  ADD CONSTRAINT lead_notes_outcome_check CHECK (
    outcome IS NULL OR outcome IN (
      'spoke_with_owner',
      'owner_unavailable',
      'left_material',
      'not_interested',
      'callback_requested',
      'appointment_set',
      'closed_won',
      'business_closed'
    )
  );

-- A half-written coordinate is worse than none: it would place a pin on the
-- equator rather than fail loudly.
ALTER TABLE public.lead_notes
  DROP CONSTRAINT IF EXISTS lead_notes_visit_coords_check;

ALTER TABLE public.lead_notes
  ADD CONSTRAINT lead_notes_visit_coords_check CHECK (
    (visit_lat IS NULL) = (visit_lng IS NULL)
  );

-- The rep-activity views read "visits by this user, newest first".
CREATE INDEX IF NOT EXISTS lead_notes_visits_idx
  ON public.lead_notes (user_id, created_at DESC)
  WHERE note_type = 'site_visit';


-- ── Logging a visit is contacting the lead ──────────────────────────────────
-- Kept in the database rather than in each caller: the check-in modal and the
-- map's quick-add both create visits, and a third caller later would otherwise
-- have to remember. Bumping leads.updated_at is deliberate — it is what the
-- pipeline-reminders cron reads for staleness, and a lead visited today is not
-- stale.
--
-- SECURITY DEFINER because the invoking rep may hold select-but-not-update on
-- the row under some policy combinations; the function only ever moves
-- last_contacted forward, on the lead the note already points at.
CREATE OR REPLACE FUNCTION public.touch_lead_on_visit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.note_type <> 'site_visit' THEN
    RETURN NEW;
  END IF;

  UPDATE public.leads
     SET last_contacted = GREATEST(
           COALESCE(last_contacted, DATE '0001-01-01'),
           (NEW.created_at AT TIME ZONE 'UTC')::date
         )
   WHERE id = NEW.lead_id;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS touch_lead_on_visit ON public.lead_notes;

CREATE TRIGGER touch_lead_on_visit
  AFTER INSERT ON public.lead_notes
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_lead_on_visit();


-- ── 'Canvassing' as a lead source ───────────────────────────────────────────
-- A lead created by walking up to the door is not a cold call, and labelling it
-- one would quietly corrupt the only report that could answer "is canvassing
-- worth the windshield time?". Mirrors migration 030's pattern.
ALTER TABLE public.leads
  DROP CONSTRAINT IF EXISTS leads_lead_source_check;

ALTER TABLE public.leads
  ADD CONSTRAINT leads_lead_source_check CHECK (
    lead_source = ANY (ARRAY[
      'Referral'::text,
      'Cold Call'::text,
      'Cold Email'::text,
      'Trade Show'::text,
      'Canvassing'::text,
      'Other'::text
    ])
  );
