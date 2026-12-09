# SAMADHAN Staging & Production Deployment Guide

## Recommended Architecture
- **Frontend (`client/`):** Vercel, Cloudflare Pages, or Netlify
- **Backend (`server/`):** Render, Railway, Fly.io, AWS ECS, or Google Cloud Run
- **Database & Auth:** Supabase (PostgreSQL + Row Level Security)
- **Shared Rate-Limit Store:** Redis (Upstash, Redis Cloud, or managed ElastiCache)

---

## 1. Build Verification
Run all static checks, tests, and production bundles before deploying:
```bash
npm install
npm run typecheck
npm run lint
npm run test
npm run build
```

---

## 2. Database Setup (Supabase)
Apply all migrations in `supabase/migrations/` in exact numerical order via the Supabase SQL Editor or `supabase db push`:
1. `0001_initial_schema.sql` — Tables, constraints, deduplication indexes, `updated_at` triggers.
2. `0002_rls_policies.sql` — Organization-isolated Row Level Security policies.
3. `0003_seed_categories.sql` — Standard roles, business categories, and discovery sources.
4. `0004_organizations_unique_lower_name.sql` — Additive case-insensitive unique index on `lower(trim(organizations.name))`.
5. `0005_google_places_compliance.sql` — `google_place_references` table storing permitted Place IDs and <=30-day expiring coordinates with RLS policies.
6. `0006_businesses_google_places_guard.sql` — Database trigger preventing direct `google_places` inserts or updates on `public.businesses`.

---

## 3. Rate Limiting Architecture
- **Local Development & Isolated Tests:** Uses `express-rate-limit` default `MemoryStore` (`RATE_LIMIT_STORE=memory`).
- **Multi-Instance Limitation:** `MemoryStore` keeps counters inside each Node.js process. Across *N* backend replicas, clients could consume up to *N × max* requests and counters reset on deploy/restart.
- **Production / Multi-Instance Staging:** Uses `rate-limit-redis` + `redis` (`RATE_LIMIT_STORE=redis` + `REDIS_URL=redis://...` or `rediss://...`).
- **Fail-Safe Guard:** When `NODE_ENV=production`, startup **fails immediately** if `REDIS_URL` is missing unless `ALLOW_IN_MEMORY_RATE_LIMIT=true` is explicitly set for a **single-instance staging** service.

---

## 4. Backend Staging / Production Deployment (`server/`)
- **Build command:**
  ```bash
  npm run build --workspace=shared && npm run build --workspace=server
  ```
- **Start command:**
  ```bash
  npm run start --workspace=server
  ```
- **Health & Readiness Endpoints:**
  - `GET /api/health` — Liveness probe (`status`, `databaseMode`, `rateLimitStore`, `timestamp`).
  - `GET /api/health/ready` — Readiness probe verifying live Supabase database connectivity (`200` ready / `503` degraded).
- **Required Backend Environment Variables (`NODE_ENV=production`):**
  - `PORT=4000` (or platform-injected port)
  - `NODE_ENV=production`
  - `CORS_ORIGIN=https://your-staging-frontend.vercel.app` *(exact origin(s), never `*`)*
  - `TRUST_PROXY=1` *(required behind load balancers/reverse proxies so `req.ip` reflects client IP)*
  - `JWT_SECRET=<at least 32 random chars, 64+ recommended>`
  - `SUPABASE_URL=https://<project-ref>.supabase.co`
  - `SUPABASE_ANON_KEY=<supabase-anon-key>`
  - `SUPABASE_SERVICE_ROLE_KEY=<supabase-service-role-key>` *(backend only)*
  - `REDIS_URL=rediss://...` *(or `ALLOW_IN_MEMORY_RATE_LIMIT=true` for single-instance staging only)*
- **Optional External Provider Variables (Backend Only):**
  - `ENABLE_OSM_DISCOVERY=true` — Enables OpenStreetMap Overpass API display-only discovery previews (`ODbL-1.0`, zero Google Cloud billing required).
  - `OVERPASS_API_URL` — Primary Overpass API interpreter URL (default `https://overpass-api.de/api/interpreter`; for production workloads, configure a dedicated/self-hosted or SLA-backed Overpass endpoint).
  - `OVERPASS_FALLBACK_URL` — Optional secondary Overpass interpreter URL used for at most one fallback attempt if the primary endpoint experiences transient failures, capacity limits, or timeouts.
  - `ENABLE_GOOGLE_PLACES=false` & `GOOGLE_PLACES_API_KEY` — Google Places remains disabled by default; requires `ENABLE_GOOGLE_PLACES=true` and an active Google Cloud Billing account with `GOOGLE_PLACES_API_KEY` to activate live Google Places display-only discovery. Restricted Places data is never copied into CRM tables.
  - `LICENSED_DIRECTORY_BASE_URL` & `LICENSED_DIRECTORY_API_KEY` — Partner commercial directory feed (required if persistent automated directory indexing in AI Business Radar is desired).
  - `OPENAI_API_KEY` & `OPENAI_MODEL` — AI-assisted email copy generation.
  - `EMAIL_PROVIDER=none` *(set `EMAIL_PROVIDER=resend` only when authorized outbound email delivery is ready; never put `RESEND_API_KEY` in Vercel or `VITE_*` variables)*
  - `RESEND_API_KEY=re_...` *(backend only — obtain from Resend dashboard)*
  - `EMAIL_FROM_ADDRESS=outreach@yourdomain.com` *(bare email address only, without `"Name <...>"` wrapper; must belong to a **verified domain** in Resend for live recipients, or use Resend's sandbox sender `onboarding@resend.dev` when testing with `delivered@resend.dev`)*
  - `EMAIL_FROM_NAME=SAMADHAN Outreach` *(display name combined with `EMAIL_FROM_ADDRESS` when building the Resend `From` header)*

---

## 5. Frontend Staging / Production Deployment (`client/`)
- **Build command:**
  ```bash
  npm run build --workspace=shared && npm run build --workspace=client
  ```
- **Output directory:** `client/dist`
- **SPA Rewrite:** Route `/*` → `/index.html` for React Router paths (e.g. `/businesses/:id`, `/leads`).
- **Frontend Environment Variables (Public Only):**
  - `VITE_API_URL=https://your-staging-api.onrender.com/api`
  - `VITE_SUPABASE_URL=https://<project-ref>.supabase.co`
  - `VITE_SUPABASE_ANON_KEY=<supabase-anon-key>`
  - Optional: `VITE_ENABLE_GOOGLE_MAPS=false` (default `false`; set to `true` only when billing is enabled on `VITE_GOOGLE_MAPS_API_KEY`), `VITE_GOOGLE_MAPS_API_KEY`, or `VITE_MAPBOX_ACCESS_TOKEN`

> **Secret Exposure Checklist:** Never place `SUPABASE_SERVICE_ROLE_KEY`, `JWT_SECRET`, `REDIS_URL`, `OPENAI_API_KEY`, `GOOGLE_PLACES_API_KEY`, or `RESEND_API_KEY` in `VITE_*` variables or client code.

---

## 6. Google Cloud API Key & Billing Security Checklist
- **Opt-In Flags & Default Behavior:** Both `ENABLE_GOOGLE_PLACES` (backend) and `VITE_ENABLE_GOOGLE_MAPS` (frontend) default to `false`. Leave both `false` when operating without Google Cloud billing; SAMADHAN will use OpenStreetMap + Leaflet (`InteractiveMap`) automatically and fall back to Leaflet if `window.gm_authFailure` occurs at runtime.
- **Billing Requirement (Only When Explicitly Enabled):** Enabling `VITE_ENABLE_GOOGLE_MAPS=true` or `ENABLE_GOOGLE_PLACES=true` requires an active Google Cloud Billing account on the corresponding Google Cloud project.
- **Browser Key (`VITE_GOOGLE_MAPS_API_KEY`):**
  - Application restriction: **HTTP referrers (websites)** — restrict strictly to production domain(s) (e.g., `https://app.yourdomain.com/*`) and remove `localhost` before production launch.
  - API restriction: **Maps JavaScript API** only (never enable Places API (New) on the browser key).
- **Backend Key (`GOOGLE_PLACES_API_KEY`):**
  - Application restriction: **IP addresses** — restrict strictly to backend server egress IP(s).
  - API restriction: **Places API (New)** only.
- **Quotas & Billing Alerts:**
  - Set daily per-API request quotas (`Places API (New)` and `Maps JavaScript API`) and configure Google Cloud Billing budget alerts (50%, 80%, 100%) to prevent unexpected charges.
