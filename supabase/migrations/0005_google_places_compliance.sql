-- ============================================================================
-- SAMADHAN Google Places API Compliance Migration
-- Stores ONLY permitted Google Place IDs (indefinite) and temporary
-- coordinates capped at <= 30 consecutive calendar days.
-- Restricted Google Places fields (names, addresses, phones, websites,
-- reviews, ratings, photos) are NEVER copied into this table.
-- ============================================================================

-- Ensure public.businesses supports a composite (organization_id, id)
-- foreign key target without modifying or deleting any existing rows.
CREATE UNIQUE INDEX IF NOT EXISTS idx_businesses_org_id_id
  ON public.businesses (organization_id, id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.businesses'::regclass
      AND conname = 'uq_businesses_org_id_id'
  ) THEN
    ALTER TABLE public.businesses
      ADD CONSTRAINT uq_businesses_org_id_id
      UNIQUE USING INDEX idx_businesses_org_id_id;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.google_place_references (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  place_id TEXT NOT NULL,
  cached_latitude DOUBLE PRECISION CHECK (
    cached_latitude IS NULL OR (cached_latitude >= -90 AND cached_latitude <= 90)
  ),
  cached_longitude DOUBLE PRECISION CHECK (
    cached_longitude IS NULL OR (cached_longitude >= -180 AND cached_longitude <= 180)
  ),
  coordinates_cached_at TIMESTAMPTZ,
  coordinates_expires_at TIMESTAMPTZ,
  linked_business_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id, place_id),
  CONSTRAINT chk_google_place_id_nonempty CHECK (
    char_length(btrim(place_id, E' \t\r\n')) > 0
  ),
  CONSTRAINT chk_google_place_coord_ttl_30d CHECK (
    (
      cached_latitude IS NULL
      AND cached_longitude IS NULL
      AND coordinates_cached_at IS NULL
      AND coordinates_expires_at IS NULL
    )
    OR (
      cached_latitude IS NOT NULL
      AND cached_longitude IS NOT NULL
      AND coordinates_cached_at IS NOT NULL
      AND coordinates_expires_at IS NOT NULL
      AND coordinates_expires_at >= coordinates_cached_at
      AND coordinates_expires_at <= coordinates_cached_at + INTERVAL '30 days'
    )
  ),
  -- PostgreSQL 15+ column-list ON DELETE SET NULL preserves NOT NULL organization_id
  -- while clearing linked_business_id if the linked business row is deleted.
  CONSTRAINT fk_google_place_refs_same_org_business
    FOREIGN KEY (organization_id, linked_business_id)
    REFERENCES public.businesses (organization_id, id)
    ON DELETE SET NULL (linked_business_id)
);

CREATE INDEX IF NOT EXISTS idx_google_place_refs_expiry
  ON public.google_place_references (organization_id, coordinates_expires_at)
  WHERE coordinates_expires_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_google_place_refs_linked_biz
  ON public.google_place_references (organization_id, linked_business_id)
  WHERE linked_business_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_google_place_refs_updated ON public.google_place_references;
CREATE TRIGGER trg_google_place_refs_updated
  BEFORE UPDATE ON public.google_place_references
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.google_place_references ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "google_place_refs_org_isolation" ON public.google_place_references;
CREATE POLICY "google_place_refs_org_isolation" ON public.google_place_references
  FOR ALL USING (public.is_org_member(auth.uid(), organization_id))
  WITH CHECK (public.is_org_member(auth.uid(), organization_id));
