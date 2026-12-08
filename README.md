# SAMADHAN

**Every Business. Every Opportunity. One Platform.**

SAMADHAN is a commercial, industry-independent AI-powered universal business discovery, monitoring, lead generation, ethical email outreach, and field-sales operations platform.

---

## Key Modules

1. **Dashboard** — Executive operational metrics, discovery velocity, category breakdown, recent discoveries, and team activity. Clearly labels demonstration sample data vs live connected records.
2. **Business Discovery** — Multi-select geographical filters (country, state, city, district, locality, custom radius), universal & custom business categories, new/existing/email/uncontacted filters, split map + list view on desktop, mobile map/list toggle, CSV export, and coverage disclosure.
3. **Business Profile** — Verified business attributes, source attribution, discovery & verification timestamps, contact verification status, lead conversion, agent assignment, call/email/website/Google Maps directions actions, and visit history.
4. **AI Business Radar** — Source-adapter architecture (`GooglePlacesAdapter`, `LicensedDirectoryAdapter`, `PublicOpeningAdapter`) with normalized name/address/proximity deduplication and clear differentiation between *Newly Listed Online*, *Opening Announced*, *Confirmed Physically Open*, and *Existing Updated*.
5. **Leads Management** — Full pipeline lifecycle (`new` through `installation_completed`), search, sort, filters, notes, follow-up dates, agent assignment, and bulk updates.
6. **Email Campaigns** — AI-assisted subject/body drafting (OpenAI backend integration or transparent template fallback), live personalization preview, lawful sourcing & consent confirmation, mandatory explicit approval gate, Resend/SES provider adapters, and unsubscribe suppression registry.
7. **Field Operations** — Mobile-first agent workspace with assigned territories, optional real GPS proximity sorting, post-visit notes, and installation reference tracking.
8. **Navigation & Route Planning** — Multi-stop route builder, real GPS permission handling (never fabricates fake coordinates), numbered interactive map pins, manual stop reordering with transparent optimization limitations, and one-tap Google Maps `GET DIRECTIONS`.
9. **Notifications & Analytics** — In-app alert stream and database-backed funnel, area, category, email, and agent performance metrics.
10. **Role-Based Access Control (RBAC)** — `super_admin`, `organization_admin`, `sales_manager`, and `field_agent` with strict server-side authorization and multi-tenant organization isolation.

---

## Technology Stack

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS 4, Framer Motion, React Router, Lucide React, Leaflet (with Google Maps / Mapbox config support)
- **Backend:** Node.js, Express 5, TypeScript, Zod, Helmet, CORS, Express Rate Limit
- **Shared Package:** `@samadhan/shared` (TypeScript domain types, constants, Zod validation schemas)
- **Database & Auth:** PostgreSQL + Supabase Auth & Row Level Security (migrations in `supabase/migrations/`), with zero-config local persistent sandbox fallback for local development & automated testing
- **AI / Discovery / Email:** OpenAI API, Google Places API (New Text Search), Resend / Amazon SES adapters

---

## Installation & Quick Start

### Prerequisites
- Node.js 20+ (tested on Node v24.19.0)
- npm 10+

### 1. Install Dependencies
```bash
npm install
```

### 2. Environment Setup & Development Modes (`local_sandbox` vs `supabase`)
Copy `.env.example` to `.env` (and `client/.env.example` to `client/.env`) and adjust values for your local environment:
```bash
cp .env.example .env
cp client/.env.example client/.env
```
SAMADHAN selects its database repository automatically in `server/src/app.ts` based on the root `.env` Supabase settings:
- **`local_sandbox` mode (`LocalJsonRepository` -> `server/.data/samadhan-store.json`)**: Activated whenever `SUPABASE_URL` or `SUPABASE_SERVICE_ROLE_KEY` is empty in root `.env` (and `NODE_ENV` is not `production`). Ideal for zero-config local development and testing without touching any remote database.
- **`supabase` mode (`SupabasePostgresRepository`)**: Activated whenever root `.env` sets both `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (plus `SUPABASE_ANON_KEY` for password login). When active, authentication runs against Supabase Auth rather than `local_sandbox` seed data.

> **Security Note:** Never commit `.env` or `client/.env`, never expose credentials in logs or PRs, never modify production environment variables from local dev workflows, and never place secret backend keys (`SUPABASE_SERVICE_ROLE_KEY`, `OPENAI_API_KEY`, `RESEND_API_KEY`, `GOOGLE_PLACES_API_KEY`, `AWS_SECRET_ACCESS_KEY`) in `VITE_*` frontend variables.

### 3. Build Shared Types & Start Development Servers
```bash
npm run build --workspace=shared
npm run dev
```
- Web Client: `http://localhost:5173`
- Express API: `http://localhost:4000`

### `local_sandbox` Demonstration Accounts (Password: `Samadhan@2026`)
These seeded accounts exist **only** in `local_sandbox` mode (`server/src/db/seedData.ts`). They are **not** pre-provisioned in Supabase unless you create them separately:
| Role | Email |
| :--- | :--- |
| Organization Admin | `orgadmin@apexpay.in` |
| Sales Manager | `manager@apexpay.in` |
| Field Agent | `agent@apexpay.in` |
| Super Admin | `admin@samadhan.app` |

---

## Database Setup (Supabase / PostgreSQL)

SQL migrations are located in `supabase/migrations/`:
1. `0001_initial_schema.sql` — Creates all 21 relational tables, UUID primary keys, foreign keys, check constraints, duplicate prevention unique indexes, and `updated_at` triggers.
2. `0002_rls_policies.sql` — Enables Row Level Security (RLS) and enforces organization-level tenant isolation and role permissions.
3. `0003_seed_categories.sql` — Seeds standard roles, business categories, and discovery sources.

Run them in order via the Supabase CLI (`supabase db push`) or the Supabase SQL Editor.

---

## Testing & Verification

```bash
# TypeScript checks across shared, server, and client
npm run typecheck

# ESLint checks
npm run lint

# Automated backend RBAC, workflow & frontend tests
npm run test

# Production build
npm run build
```

---

## Additional Documentation
- [API Documentation](docs/API.md)
- [Integration Configuration Guide](docs/INTEGRATIONS.md)
- [Deployment Guide](docs/DEPLOYMENT.md)
