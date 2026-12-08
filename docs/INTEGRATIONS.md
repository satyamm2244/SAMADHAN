# SAMADHAN Integration Configuration Guide

SAMADHAN uses a modular adapter architecture so external providers can be connected via environment variables without rewriting application logic. When an integration is not configured, the UI and API explicitly display a setup state instead of simulating external actions.

---

## 1. Supabase (PostgreSQL & Auth)
Set these variables in `.env`:
```env
SUPABASE_URL=https://your-project-ref.supabase.co
SUPABASE_ANON_KEY=your-anon-key
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key
VITE_SUPABASE_URL=https://your-project-ref.supabase.co
VITE_SUPABASE_ANON_KEY=your-anon-key
```
Apply migrations in `supabase/migrations/` in numerical order (`0001`, `0002`, `0003`, `0004`, `0005`).

## 2. OpenAI (AI Email Copy Generation)
Set on the backend only:
```env
OPENAI_API_KEY=sk-...
OPENAI_MODEL=gpt-4o-mini
```
When omitted, `/api/campaigns/ai-generate` falls back to a deterministic editable template and clearly reports `aiProviderConfigured: false`.

## 3. Business Discovery Sources
### OpenStreetMap (Overpass API — Display-Only Preview)
Enabled by default with zero paid cloud billing:
```env
ENABLE_OSM_DISCOVERY=true
OVERPASS_API_URL=https://overpass-api.de/api/interpreter
OVERPASS_FALLBACK_URL=
OSM_USER_AGENT=SAMADHAN-Discovery/1.0 (+https://samadhan.local)
OSM_MAX_RADIUS_KM=15
OSM_CACHE_TTL_MS=900000
OSM_RATE_LIMIT_WINDOW_MS=60000
OSM_RATE_LIMIT_MAX=12
```
**ODbL-1.0 & Overpass Policy Rules:**
- OpenStreetMap results are returned **ephemerally as temporary display-only previews** (`persistedToCrm: false`) with `© OpenStreetMap contributors` attribution and direct links to `openstreetmap.org`.
- OSM-derived names, addresses, contacts, coordinates, and OSM identifiers are **never** copied into permanent CRM tables or `google_place_references`. Creating a CRM record requires independent field/website verification.
- Coverage in OSM is community-contributed and non-exhaustive.
- Radius searches convert to tight bounding boxes for Overpass speed and enforce server-side Haversine distance filtering; requests use TTL caching, request coalescing, per-user/org rate limiting, and at most one controlled attempt against `OVERPASS_FALLBACK_URL` (if explicitly configured).

### Google Places API (New — Disabled by Default)
```env
ENABLE_GOOGLE_PLACES=false
GOOGLE_PLACES_API_KEY=
```
Google Places remains disabled unless `ENABLE_GOOGLE_PLACES=true` and a valid `GOOGLE_PLACES_API_KEY` are explicitly configured.
**Google Maps Platform Policy & Retention Rules:**
- Restricted Google Places content (business names, addresses, phone numbers, websites) is returned **ephemerally for live display** with `Powered by Google` attribution and is **never** permanently copied into the Supabase CRM `businesses` table or exported in CSV downloads.
- Only Google **Place IDs** (`external_place_id` / `google_place_references.place_id`) may be retained indefinitely.
- Coordinates returned from Google Places may be temporarily cached for **up to 30 consecutive calendar days** (`google_place_references.coordinates_expires_at`) and are automatically purged on expiry.
- Google Places markers must only render on Google Maps JS (never on non-Google OpenStreetMap/Leaflet fallbacks).
- **Long-Term Persistent Discovery Requirement:** Automated bulk/CRM business directory indexing and CSV export of third-party directory data require configuring a **Licensed Commercial Directory** (`LICENSED_DIRECTORY_BASE_URL` + `LICENSED_DIRECTORY_API_KEY`) or entering independently verified records (`manual_entry`, `public_website`, `public_announcement`).

### Licensed Commercial Directory Partner
```env
LICENSED_DIRECTORY_BASE_URL=https://api.partner-directory.example
LICENSED_DIRECTORY_API_KEY=your-partner-token
```

## 4. Maps & Route Optimization
By default, SAMADHAN renders real interactive maps via OpenStreetMap + Leaflet (`0` keys required) and launches Google Maps turn-by-turn directions via official deep links.
Optional provider keys (Google Maps JS requires both `VITE_ENABLE_GOOGLE_MAPS=true` and billing enabled on `VITE_GOOGLE_MAPS_API_KEY`; if `window.gm_authFailure` triggers, the UI automatically switches back to OpenStreetMap + Leaflet):
```env
VITE_ENABLE_GOOGLE_MAPS=false
VITE_GOOGLE_MAPS_API_KEY=
VITE_MAPBOX_ACCESS_TOKEN=
ROUTES_OPTIMIZATION_PROVIDER=none
```
If `ROUTES_OPTIMIZATION_PROVIDER=none`, multi-stop routes operate in manual stop sequence and clearly disclose this limitation.

## 5. Email Delivery (Resend or Amazon SES)
### Option A: Resend
```env
EMAIL_PROVIDER=resend
EMAIL_FROM_ADDRESS=outreach@yourdomain.com
EMAIL_FROM_NAME=SAMADHAN Outreach
RESEND_API_KEY=re_...
```
### Option B: Amazon SES
```env
EMAIL_PROVIDER=ses
EMAIL_FROM_ADDRESS=outreach@yourdomain.com
AWS_REGION=ap-south-1
AWS_ACCESS_KEY_ID=...
AWS_SECRET_ACCESS_KEY=...
```
Note: SAMADHAN enforces explicit campaign approval and consent confirmation before any email dispatch is permitted.
