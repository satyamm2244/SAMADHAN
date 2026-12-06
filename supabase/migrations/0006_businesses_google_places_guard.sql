-- ============================================================================
-- SAMADHAN Migration 0006: Database-Level Google Places Storage Guard
-- Prevents direct SQL / PostgREST inserts or updates into public.businesses
-- that reference the google_places source (by source_id or normalized
-- source_name token 'googleplaces'), while preserving all legitimate
-- independent and licensed CRM sources (manual_entry, public_website,
-- public_announcement, licensed_directory).
--
-- Compatible with PostgreSQL 15 / 17 and fully idempotent.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.prevent_google_places_business_storage()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_normalized_source TEXT;
  v_source_key TEXT;
BEGIN
  IF NEW.source_name IS NOT NULL THEN
    v_normalized_source := pg_catalog.regexp_replace(
      pg_catalog.lower(NEW.source_name),
      '[^a-z0-9]',
      '',
      'g'
    );

    IF pg_catalog.strpos(v_normalized_source, 'googleplaces') > 0 THEN
      RAISE EXCEPTION
        'GOOGLE_PLACES_STORAGE_PROHIBITED: Restricted Google Places content cannot be stored in public.businesses (source_name=%).',
        NEW.source_name
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW.source_id IS NOT NULL THEN
    SELECT bs.key
    INTO v_source_key
    FROM public.business_sources bs
    WHERE bs.id = NEW.source_id;

    IF v_source_key = 'google_places' THEN
      RAISE EXCEPTION
        'GOOGLE_PLACES_STORAGE_PROHIBITED: Restricted Google Places content cannot be stored in public.businesses (source_id=%).',
        NEW.source_id
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_google_places_business_storage() FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.prevent_google_places_business_storage() FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION public.prevent_google_places_business_storage() FROM authenticated;
  END IF;
END $$;

DROP TRIGGER IF EXISTS trg_businesses_prevent_google_places ON public.businesses;
CREATE TRIGGER trg_businesses_prevent_google_places
  BEFORE INSERT OR UPDATE ON public.businesses
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_google_places_business_storage();
