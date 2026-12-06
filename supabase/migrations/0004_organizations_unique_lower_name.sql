-- ============================================================================
-- SAMADHAN Additive Migration 0004: Case-Insensitive Unique Organization Name
-- ============================================================================
-- Prevents concurrent signups from creating duplicate organizations with the
-- same name differing only in letter casing or surrounding whitespace.

CREATE UNIQUE INDEX IF NOT EXISTS idx_organizations_lower_name
  ON public.organizations (lower(trim(name)));
