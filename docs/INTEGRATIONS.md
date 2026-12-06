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
### Google Places API (New — Display-Only Live Discovery)
```env
GOOGLE_PLACES_API_KEY=AIza...
```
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
Optional provider keys:
```env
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
