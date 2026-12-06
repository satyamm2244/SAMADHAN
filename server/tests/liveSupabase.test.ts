import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { invokeApp } from './helpers/invokeApp.js';

const runLive = process.env.RUN_LIVE_SUPABASE_TESTS === 'true';

describe.skipIf(!runLive)('Live Supabase PostgreSQL CRUD & Organization Isolation', () => {
  it('verifies full PostgreSQL CRUD, Supabase Auth, API isolation, and direct Postgres RLS', async () => {
    const config = loadConfig();
    expect(config.supabaseUrl).toBeTruthy();
    expect(config.supabaseAnonKey).toBeTruthy();
    expect(config.supabaseServiceRoleKey).toBeTruthy();

    const { app, repository, supabaseAdmin } = createApp({
      config: { ...config, emailProvider: 'none' },
      disableRateLimit: true,
    });
    expect(repository.mode).toBe('supabase');
    expect(supabaseAdmin).not.toBeNull();

    const suffix = crypto.randomUUID().slice(0, 8);
    const emailA = `audit.orga.${suffix}@samadhan-test.example.com`;
    const emailB = `audit.orgb.${suffix}@samadhan-test.example.com`;
    const password = `AuditPass!${suffix}99`;
    const orgNameA = `Audit Org Alpha ${suffix}`;
    const orgNameB = `Audit Org Beta ${suffix}`;

    let userIdA: string | null = null;
    let userIdB: string | null = null;
    let orgIdA: string | null = null;
    let orgIdB: string | null = null;

    try {
      // Clean up any leftover audit test organizations/users from an aborted run
      const { data: staleOrgs } = await supabaseAdmin!
        .from('organizations')
        .select('id')
        .ilike('name', 'Audit Org %');
      for (const o of staleOrgs ?? []) {
        await supabaseAdmin!.from('organizations').delete().eq('id', (o as { id: string }).id);
      }
      const { data: staleProfs } = await supabaseAdmin!
        .from('profiles')
        .select('id')
        .ilike('email', '%@samadhan-test.example.com');
      for (const p of staleProfs ?? []) {
        const pid = (p as { id: string }).id;
        await supabaseAdmin!.from('profiles').delete().eq('id', pid);
        await supabaseAdmin!.auth.admin.deleteUser(pid);
      }

      console.info('[LiveSupabaseTest] Registering Org A and Org B...');
      // 1. Register Org A & Org B in real Supabase Auth + PostgreSQL
      const regA = await invokeApp(app, 'POST', '/api/auth/register', {
        body: {
          email: emailA,
          password,
          fullName: 'Audit Admin Alpha',
          organizationName: orgNameA,
        },
      });
      expect(regA.status).toBe(201);
      userIdA = regA.body.user.id as string;
      orgIdA = regA.body.organization.id as string;
      expect(regA.body.user.role).toBe('organization_admin');

      const regB = await invokeApp(app, 'POST', '/api/auth/register', {
        body: {
          email: emailB,
          password,
          fullName: 'Audit Admin Beta',
          organizationName: orgNameB,
        },
      });
      expect(regB.status).toBe(201);
      userIdB = regB.body.user.id as string;
      orgIdB = regB.body.organization.id as string;

      // Duplicate org signup takeover attempt must fail with 409
      const dupOrg = await invokeApp(app, 'POST', '/api/auth/register', {
        body: {
          email: `attacker.${suffix}@samadhan-test.example.com`,
          password,
          fullName: 'Attacker',
          organizationName: orgNameA,
        },
      });
      expect(dupOrg.status).toBe(409);

      // 2. Login via Supabase Auth and verify /api/auth/me
      const loginA = await invokeApp(app, 'POST', '/api/auth/login', {
        body: { email: emailA, password },
      });
      expect(loginA.status).toBe(200);
      const tokenA = loginA.body.token as string;
      const authA = { Authorization: `Bearer ${tokenA}` };

      const loginB = await invokeApp(app, 'POST', '/api/auth/login', {
        body: { email: emailB, password },
      });
      expect(loginB.status).toBe(200);
      const tokenB = loginB.body.token as string;
      const authB = { Authorization: `Bearer ${tokenB}` };

      const meA = await invokeApp(app, 'GET', '/api/auth/me', { headers: authA });
      expect(meA.status).toBe(200);
      expect(meA.body.user.organizationId).toBe(orgIdA);

      // 3. Categories & Businesses CRUD + Deduplication
      const catRes = await invokeApp(app, 'POST', '/api/businesses/categories', {
        headers: authA,
        body: { name: `Solar Retail ${suffix}` },
      });
      expect(catRes.status).toBe(201);

      const biz1Res = await invokeApp(app, 'POST', '/api/businesses', {
        headers: authA,
        body: {
          name: `Surya Solar Mart ${suffix}`,
          category: `Solar Retail ${suffix}`,
          isCustomCategory: true,
          address: `101 MG Road ${suffix}`,
          locality: 'MG Road',
          city: 'Bengaluru',
          state: 'Karnataka',
          country: 'India',
          latitude: 12.9756,
          longitude: 77.6066,
          coordinatesVerified: true,
          email: `surya.${suffix}@example.in`,
        },
      });
      expect(biz1Res.status).toBe(201);
      const biz1Id = biz1Res.body.business.id as string;

      const biz2Res = await invokeApp(app, 'POST', '/api/businesses', {
        headers: authA,
        body: {
          name: `Kaveri Electronics ${suffix}`,
          category: 'Electronics Stores',
          address: `202 Church Street ${suffix}`,
          city: 'Bengaluru',
          state: 'Karnataka',
          country: 'India',
          latitude: 12.974,
          longitude: 77.609,
          coordinatesVerified: true,
        },
      });
      expect(biz2Res.status).toBe(201);
      const biz2Id = biz2Res.body.business.id as string;

      // Duplicate business prevention in PostgreSQL
      const dupBizRes = await invokeApp(app, 'POST', '/api/businesses', {
        headers: authA,
        body: {
          name: `Surya Solar Mart ${suffix}`,
          category: `Solar Retail ${suffix}`,
          address: `101 MG Road ${suffix}`,
          city: 'Bengaluru',
          state: 'Karnataka',
          country: 'India',
        },
      });
      expect(dupBizRes.status).toBe(200);
      expect(dupBizRes.body.duplicatePrevented).toBe(true);

      const searchA = await invokeApp(
        app,
        'GET',
        `/api/businesses?q=${encodeURIComponent(suffix)}`,
        { headers: authA },
      );
      expect(searchA.status).toBe(200);
      expect(searchA.body.items).toHaveLength(2);

      // 4. Radar Area CRUD
      const areaRes = await invokeApp(app, 'POST', '/api/radar/areas', {
        headers: authA,
        body: {
          name: `MG Road Watch ${suffix}`,
          country: 'India',
          state: 'Karnataka',
          city: 'Bengaluru',
          radiusKm: 5,
          categories: ['Electronics Stores'],
          includeAllCategories: false,
          frequency: 'daily',
        },
      });
      expect(areaRes.status).toBe(201);
      const areaId = areaRes.body.area.id as string;

      const toggleArea = await invokeApp(app, 'PATCH', `/api/radar/areas/${areaId}`, {
        headers: authA,
        body: { isActive: false },
      });
      expect(toggleArea.status).toBe(200);
      expect(toggleArea.body.area.isActive).toBe(false);

      // 5. Leads & Visits CRUD
      const leadRes = await invokeApp(app, 'POST', '/api/leads', {
        headers: authA,
        body: { businessId: biz1Id, status: 'new', note: 'Initial PG lead note' },
      });
      expect(leadRes.status).toBe(201);
      const leadId = leadRes.body.lead.id as string;

      const updLead = await invokeApp(app, 'PATCH', `/api/leads/${leadId}`, {
        headers: authA,
        body: { status: 'interested', note: 'Owner requested follow-up' },
      });
      expect(updLead.status).toBe(200);
      expect(updLead.body.lead.status).toBe('interested');
      expect(updLead.body.lead.notes).toHaveLength(2);

      const visitRes = await invokeApp(app, 'POST', '/api/field-ops/visits', {
        headers: authA,
        body: {
          leadId,
          status: 'installation_completed',
          installationReference: `QR-PG-${suffix}`,
          notes: 'Live DB installation recorded',
        },
      });
      expect(visitRes.status).toBe(201);
      const visitId = visitRes.body.visit.id as string;

      const updVisit = await invokeApp(app, 'PATCH', `/api/field-ops/visits/${visitId}`, {
        headers: authA,
        body: { notes: 'Updated visit note' },
      });
      expect(updVisit.status).toBe(200);
      expect(updVisit.body.visit.notes).toBe('Updated visit note');

      // 6. Route Plan & Stop Reordering (two-pass unique constraint safety)
      const routeRes = await invokeApp(app, 'POST', '/api/routes', {
        headers: authA,
        body: {
          name: `PG Route ${suffix}`,
          plannedDate: '2026-12-06',
          businessIds: [biz1Id, biz2Id],
        },
      });
      expect(routeRes.status).toBe(201);
      const planId = routeRes.body.plan.id as string;
      const stopIds = (routeRes.body.plan.stops as Array<{ id: string }>).map((s) => s.id);
      expect(stopIds).toHaveLength(2);

      const reorderRes = await invokeApp(app, 'PATCH', `/api/routes/${planId}/reorder`, {
        headers: authA,
        body: { stopIds: [stopIds[1], stopIds[0]] },
      });
      expect(reorderRes.status).toBe(200);
      expect(reorderRes.body.plan.stops[0].id).toBe(stopIds[1]);
      expect(reorderRes.body.plan.stops[0].stopOrder).toBe(1);

      // 7. Campaign Creation & Approval Gate (NO real emails sent)
      const campRes = await invokeApp(app, 'POST', '/api/campaigns', {
        headers: authA,
        body: {
          name: `PG Campaign ${suffix}`,
          subject: 'Hello {{business_name}}',
          bodyTemplate: 'Intro for {{business_name}} opt out {{unsubscribe_url}}',
          targetCategories: [`Solar Retail ${suffix}`],
          targetCities: ['Bengaluru'],
          consentConfirmed: true,
          lawfulSourceNote: 'Audit test public business email',
        },
      });
      expect(campRes.status).toBe(201);
      const campId = campRes.body.campaign.id as string;
      expect(campRes.body.campaign.recipientCount).toBe(1);

      const approveRes = await invokeApp(app, 'POST', `/api/campaigns/${campId}/approve`, {
        headers: authA,
      });
      expect(approveRes.status).toBe(200);
      expect(approveRes.body.campaign.status).toBe('approved');

      // Ensure send does NOT dispatch when emailProvider='none'
      const blockedSend = await invokeApp(app, 'POST', `/api/campaigns/${campId}/send`, {
        headers: authA,
      });
      expect(blockedSend.status).toBe(422);

      // 8. Dashboard & Analytics computed from live PostgreSQL
      const dashRes = await invokeApp(app, 'GET', '/api/dashboard', { headers: authA });
      expect(dashRes.status).toBe(200);
      expect(dashRes.body.metrics.totalBusinesses).toBe(2);
      expect(dashRes.body.metrics.installationsCompleted).toBe(1);

      const analyticsRes = await invokeApp(app, 'GET', '/api/analytics', { headers: authA });
      expect(analyticsRes.status).toBe(200);
      expect(analyticsRes.body.funnel.discovered).toBe(2);
      expect(analyticsRes.body.funnel.installationsCompleted).toBe(1);

      // 9. API-Level Cross-Organization Isolation (Org B cannot access Org A)
      const crossBiz = await invokeApp(app, 'GET', `/api/businesses/${biz1Id}`, {
        headers: authB,
      });
      expect(crossBiz.status).toBe(404);

      const crossLeads = await invokeApp(app, 'GET', '/api/leads', { headers: authB });
      expect(crossLeads.status).toBe(200);
      expect(crossLeads.body.leads).toHaveLength(0);

      const crossCamp = await invokeApp(app, 'GET', `/api/campaigns/${campId}`, {
        headers: authB,
      });
      expect(crossCamp.status).toBe(404);

      // 10. Direct PostgreSQL RLS Isolation Check using Supabase Anon Key + User JWTs
      const clientA = createClient(config.supabaseUrl, config.supabaseAnonKey, {
        global: { headers: { Authorization: `Bearer ${tokenA}` } },
        auth: { autoRefreshToken: false, persistSession: false },
      });
      const clientB = createClient(config.supabaseUrl, config.supabaseAnonKey, {
        global: { headers: { Authorization: `Bearer ${tokenB}` } },
        auth: { autoRefreshToken: false, persistSession: false },
      });

      const rlsOwnBiz = await clientA.from('businesses').select('id').eq('id', biz1Id);
      expect(rlsOwnBiz.error).toBeNull();
      expect(rlsOwnBiz.data).toHaveLength(1);

      const rlsCrossBiz = await clientB.from('businesses').select('id').eq('id', biz1Id);
      expect(rlsCrossBiz.error).toBeNull();
      expect(rlsCrossBiz.data).toHaveLength(0);

      const rlsCrossLead = await clientB.from('leads').select('id').eq('id', leadId);
      expect(rlsCrossLead.error).toBeNull();
      expect(rlsCrossLead.data).toHaveLength(0);
    } finally {
      // Clean up ONLY the isolated test records created during this run
      if (supabaseAdmin) {
        if (orgIdA) await supabaseAdmin.from('organizations').delete().eq('id', orgIdA);
        if (orgIdB) await supabaseAdmin.from('organizations').delete().eq('id', orgIdB);
        if (userIdA) {
          await supabaseAdmin.from('profiles').delete().eq('id', userIdA);
          await supabaseAdmin.auth.admin.deleteUser(userIdA);
        }
        if (userIdB) {
          await supabaseAdmin.from('profiles').delete().eq('id', userIdB);
          await supabaseAdmin.auth.admin.deleteUser(userIdB);
        }
      }
    }
  }, 180000);
});
