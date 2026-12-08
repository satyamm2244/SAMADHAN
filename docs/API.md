# SAMADHAN REST API Documentation

Base URL: `http://localhost:4000/api` (or `VITE_API_URL`)

All protected routes require `Authorization: Bearer <token>`. Role and organization isolation are enforced server-side.

---

## Health & Integrations
- `GET /api/health` — Public health check (`status`, `databaseMode`, `timestamp`).
- `GET /api/integrations/status` — Authenticated status of Database, OpenAI, Discovery adapters, Maps, and Email delivery providers.

## Authentication (`/api/auth`)
- `POST /api/auth/register` — Creates a new user and organization (`organization_admin` for new orgs). Returns `{ token, user, organization }`.
- `POST /api/auth/login` — Authenticates email/password and returns `{ token, user }`.
- `GET /api/auth/me` — Returns current authenticated `UserProfile`.

## Dashboard & Analytics
- `GET /api/dashboard` — Organization KPIs, recent discoveries, recent activity, discovery trend, category breakdown.
- `GET /api/analytics` *(super_admin, organization_admin, sales_manager)* — Area/category distributions, conversion funnel, email performance, and field-agent performance.

## Businesses & Discovery (`/api/businesses`)
- `GET /api/businesses` — Multi-filter search (`q`, `countries`, `states`, `cities`, `districts`, `localities`, `categories`, `onlyNew`, `onlyExisting`, `hasEmail`, `notContacted`, `lat`, `lng`, `radiusKm`, `page`, `pageSize`).
- `GET /api/businesses/:id` — Detailed business profile, linked lead, and visit history.
- `POST /api/businesses` — Creates a business record with duplicate detection (normalized name + address/city + 120m proximity).
- `GET /api/businesses/categories` — Lists standard + organization custom categories.
- `POST /api/businesses/categories` — Creates a custom business category for the organization.
- `GET /api/businesses/sources` — Lists configured and available data source attributions.
- `POST /api/businesses/discover/osm` — Runs bounded OpenStreetMap Overpass API discovery (`categories`, `customQuery`, `city`/`centerLat`/`centerLng`/`radiusKm`, or map `bounds`). Returns ephemeral display-only candidates (`persistedToCrm: false`, `license: 'ODbL-1.0'`, `© OpenStreetMap contributors`) with transient duplicate warnings against organization CRM records.
- `GET /api/businesses/export/csv` *(super_admin, organization_admin, sales_manager)* — Exports filtered business records as CSV.

## AI Business Radar (`/api/radar`)
- `GET /api/radar/areas` — Lists monitored zones and source-adapter status.
- `POST /api/radar/areas` *(super_admin, organization_admin, sales_manager)* — Creates a monitored geographical zone.
- `PATCH /api/radar/areas/:id` *(super_admin, organization_admin, sales_manager)* — Activates/pauses a monitored zone.
- `POST /api/radar/areas/:id/run` *(super_admin, organization_admin, sales_manager)* — Executes discovery source adapters with deduplication and emits notifications.
- `GET /api/radar/events` — Lists discovery and opening events.

## Leads Management (`/api/leads`)
- `GET /api/leads` — Lists leads (`field_agent` is scoped to assigned leads only). Supports `status`, `assignedAgentId`, `q`, `sortBy`.
- `POST /api/leads` — Saves a discovered business as a lead.
- `PATCH /api/leads/:id` — Updates status, follow-up date, notes, or assigned agent (reassignment forbidden for `field_agent`).
- `POST /api/leads/bulk` *(super_admin, organization_admin, sales_manager)* — Bulk status or agent assignment update.

## Field Operations (`/api/field-ops`)
- `GET /api/field-ops/agents` — Lists active field agents in the organization.
- `GET /api/field-ops/visits` — Lists visit logs (`field_agent` scoped to own visits).
- `POST /api/field-ops/visits` — Records a visit or installation (`pending`, `on_the_way`, `visited`, `follow_up_required`, `not_interested`, `installation_completed`).
- `PATCH /api/field-ops/visits/:id` — Updates a visit status, notes, or installation reference.

## Route Planning (`/api/routes`)
- `GET /api/routes` — Lists route plans and reports whether automated route optimization is configured.
- `POST /api/routes` — Creates a multi-stop route plan.
- `PATCH /api/routes/:id/stops/:stopId` — Updates visit status for an individual route stop.
- `PATCH /api/routes/:id/reorder` — Reorders stops in a route plan.

## Email Campaigns (`/api/campaigns`) *(super_admin, organization_admin, sales_manager)*
- `GET /api/campaigns` — Lists campaigns.
- `GET /api/campaigns/:id` — Gets campaign details and recipient list.
- `POST /api/campaigns/ai-generate` — Generates subject & body draft via OpenAI (or transparent template fallback when unconfigured).
- `POST /api/campaigns` — Creates a campaign requiring `consentConfirmed: true` and `lawfulSourceNote`; enters `pending_approval`.
- `POST /api/campaigns/:id/approve` — Explicitly approves a campaign.
- `POST /api/campaigns/:id/send` — Dispatches an approved campaign via configured Resend/SES provider (returns `422 EMAIL_PROVIDER_NOT_CONFIGURED` if unconfigured).
- `GET /api/campaigns/unsubscribes/list` & `POST /api/campaigns/unsubscribes` — Manages suppression list.

## Notifications & Admin
- `GET /api/notifications`, `PATCH /api/notifications/:id/read`, `POST /api/notifications/read-all`
- `GET /api/admin/organizations`, `GET /api/admin/members`, `PATCH /api/admin/members/:id`, `GET /api/admin/audit-logs`
