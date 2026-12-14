-- Migration: Mark a medication as critical and record its drug class. Additive; re-runnable.
-- File: SparkyFitnessServer/db/migrations/20261214120000_add_medication_critical_and_drug_class.sql
--
-- Both are set by the user (or an import) per medication; nothing in the code
-- holds a list of drugs or classes. The safety flags read them: missed doses are
-- reported only for medications marked critical, and two active medications with
-- the same class are reported as a possible duplicate. medications keeps its
-- existing RLS policy, so no policy change is needed.
--
-- Rollback (run by hand):
--   ALTER TABLE public.medications
--     DROP COLUMN IF EXISTS is_critical,
--     DROP COLUMN IF EXISTS drug_class;
--   DELETE FROM system.schema_migrations
--     WHERE name = '20261214120000_add_medication_critical_and_drug_class.sql';

ALTER TABLE public.medications
  ADD COLUMN IF NOT EXISTS is_critical BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS drug_class TEXT
    CHECK (char_length(drug_class) <= 120);

COMMENT ON COLUMN public.medications.is_critical IS 'Missing a dose matters enough to report it. Set by the user. Default false.';
COMMENT ON COLUMN public.medications.drug_class IS 'Drug class as the user or an import names it, compared case-insensitively. Optional.';
