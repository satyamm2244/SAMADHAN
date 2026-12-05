# SAMADHAN Production Deployment Guide

## Recommended Architecture
- **Frontend (`client/`):** Vercel, Cloudflare Pages, or Netlify
- **Backend (`server/`):** Render, Railway, Fly.io, AWS ECS, or Google Cloud Run
- **Database & Auth:** Supabase (PostgreSQL + Row Level Security)

---

## 1. Build Verification
Before deploying, ensure the full workspace builds cleanly:
```bash
npm install
npm run build
```

## 2. Deploy Database (Supabase)
1. Create a Supabase project.
2. Apply `supabase/migrations/0001_initial_schema.sql`, `0002_rls_policies.sql`, and `0003_seed_categories.sql`.
3. Verify RLS policies are active across all tenant tables.

## 3. Deploy Backend (`server/`)
- Build command: `npm run build --workspace=shared && npm run build --workspace=server`
- Start command: `npm run start --workspace=server`
- Required environment variables:
  - `NODE_ENV=production`
  - `PORT=4000`
  - `CORS_ORIGIN=https://your-frontend-domain.vercel.app`
  - `JWT_SECRET=<strong-64-char-random-secret>`
  - `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
  - Optional: `OPENAI_API_KEY`, `GOOGLE_PLACES_API_KEY`, `EMAIL_PROVIDER`, `RESEND_API_KEY`

## 4. Deploy Frontend (`client/`)
- Root directory or build command: `npm run build --workspace=shared && npm run build --workspace=client`
- Output directory: `client/dist`
- Configure SPA rewrite (`/* -> /index.html`) for React Router deep links (e.g. `/businesses/:id`).
- Environment variables:
  - `VITE_API_URL=https://your-api-domain.com/api`
  - `VITE_SUPABASE_URL` & `VITE_SUPABASE_ANON_KEY`
