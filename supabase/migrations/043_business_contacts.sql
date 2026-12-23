-- ============================================================
-- Migration 043: Multiple contacts per business
--
-- Until now a business had exactly one person attached to it:
-- businesses.owner_id. Reps deal with more than the owner — a manager who
-- actually signs for the terminal, a partner, whoever is on the host stand at
-- 4pm — so a business now carries a list of contacts, each with a role.
--
-- businesses.owner_id is deliberately left in place. The People page, the lead
-- form and the CRM list all read it, and this migration is additive: the owner
-- is backfilled as a contact rather than moved out of that column.
-- ============================================================

-- ── 1. The join table ────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.business_contacts (
  id          uuid DEFAULT uuid_generate_v4() PRIMARY KEY,
  business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  person_id   uuid NOT NULL REFERENCES public.people(id)     ON DELETE CASCADE,
  role        text NOT NULL DEFAULT 'Owner',
  -- Only set when role = 'Other': "Bartender", "Head chef". Keeps the role
  -- list short without boxing a rep in.
  role_other  text,
  is_primary  boolean NOT NULL DEFAULT false,
  created_at  timestamptz DEFAULT now(),

  -- One row per person per business. A person who is both owner and manager
  -- picks the more useful of the two rather than appearing twice.
  CONSTRAINT business_contacts_unique_person UNIQUE (business_id, person_id),

  CONSTRAINT business_contacts_role_check
    CHECK (role IN ('Owner', 'Manager', 'Partner', 'Hostess', 'Other')),

  -- A free-text label only means anything against 'Other'. Without this,
  -- "Manager / Head chef" rows would accumulate and the role column would stop
  -- being something you can filter or group on.
  CONSTRAINT business_contacts_other_label_check
    CHECK (role = 'Other' OR role_other IS NULL)
);

CREATE INDEX IF NOT EXISTS business_contacts_business_idx ON public.business_contacts(business_id);
CREATE INDEX IF NOT EXISTS business_contacts_person_idx   ON public.business_contacts(person_id);

-- At most one primary contact per business. A partial unique index rather than
-- a constraint, so the rule applies only to the rows claiming to be primary.
CREATE UNIQUE INDEX IF NOT EXISTS business_contacts_one_primary_idx
  ON public.business_contacts(business_id)
  WHERE is_primary;

-- ── 2. RLS ───────────────────────────────────────────────────────────────────

ALTER TABLE public.business_contacts ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'business_contacts' AND policyname = 'Authenticated users can read business contacts') THEN
    CREATE POLICY "Authenticated users can read business contacts" ON public.business_contacts
      FOR SELECT TO authenticated USING (true);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'business_contacts' AND policyname = 'Authenticated users can insert business contacts') THEN
    CREATE POLICY "Authenticated users can insert business contacts" ON public.business_contacts
      FOR INSERT TO authenticated WITH CHECK (true);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'business_contacts' AND policyname = 'Authenticated users can update business contacts') THEN
    CREATE POLICY "Authenticated users can update business contacts" ON public.business_contacts
      FOR UPDATE TO authenticated USING (true) WITH CHECK (true);
  END IF;

  -- Deliberately looser than businesses and people, where deleting is
  -- admin-only. Removing a contact here unlinks a person from a business; the
  -- person record itself survives untouched. A rep who adds the wrong contact
  -- should be able to take it off again without finding an admin.
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'business_contacts' AND policyname = 'Authenticated users can delete business contacts') THEN
    CREATE POLICY "Authenticated users can delete business contacts" ON public.business_contacts
      FOR DELETE TO authenticated USING (true);
  END IF;
END $$;

-- ── 3. Backfill the existing owners ──────────────────────────────────────────
-- Every business that already names an owner gets that person as its primary
-- Owner contact, so no business arrives at the new UI looking empty.

INSERT INTO public.business_contacts (business_id, person_id, role, is_primary)
SELECT b.id, b.owner_id, 'Owner', true
  FROM public.businesses b
 WHERE b.owner_id IS NOT NULL
ON CONFLICT (business_id, person_id) DO NOTHING;

NOTIFY pgrst, 'reload schema';

-- What landed:
SELECT role, count(*) AS contacts FROM public.business_contacts GROUP BY role ORDER BY role;
