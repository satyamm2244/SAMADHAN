import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { invokeApp } from './helpers/invokeApp.js';

function makeTestApp() {
  return createApp({
    storeOptions: { persistPath: null },
    disableRateLimit: true,
    config: {
      port: 0,
      nodeEnv: 'test',
      corsOrigins: ['http://localhost:5173'],
      trustProxy: false,
      jwtSecret: 'test-jwt-secret-samadhan',
      rateLimitWindowMs: 60000,
      rateLimitMax: 1000,
      rateLimitStore: 'memory',
      redisUrl: '',
      allowInMemoryRateLimit: false,
      supabaseUrl: '',
      supabaseAnonKey: '',
      supabaseServiceRoleKey: '',
      openaiApiKey: '',
      openaiModel: 'gpt-4o-mini',
      googlePlacesApiKey: '',
      licensedDirectoryApiKey: '',
      licensedDirectoryBaseUrl: '',
      emailProvider: 'none',
      emailFromAddress: '',
      emailFromName: 'SAMADHAN',
      resendApiKey: '',
      awsRegion: '',
      awsAccessKeyId: '',
      awsSecretAccessKey: '',
      googleMapsApiKey: '',
      mapboxAccessToken: '',
      routesOptimizationProvider: 'none',
    },
  });
}

describe('Authentication, RBAC & Multi-Tenant Organization Isolation', () => {
  it('rejects unauthenticated requests to protected endpoints', async () => {
    const { app } = makeTestApp();
    const res = await invokeApp(app, 'GET', '/api/businesses');
    expect(res.status).toBe(401);
  });

  it('prevents cross-organization access to private business & lead records', async () => {
    const { app } = makeTestApp();

    const apexLogin = await invokeApp(app, 'POST', '/api/auth/login', {
      body: { email: 'orgadmin@apexpay.in', password: 'Samadhan@2026' },
    });
    expect(apexLogin.status).toBe(200);
    const apexToken = apexLogin.body.token as string;

    const meridianLogin = await invokeApp(app, 'POST', '/api/auth/login', {
      body: { email: 'lead@meridian.in', password: 'Samadhan@2026' },
    });
    expect(meridianLogin.status).toBe(200);
    const meridianToken = meridianLogin.body.token as string;

    // Meridian cannot read Apex business biz_1
    const crossRead = await invokeApp(app, 'GET', '/api/businesses/biz_1', {
      headers: { Authorization: `Bearer ${meridianToken}` },
    });
    expect(crossRead.status).toBe(404);

    // Apex cannot see Meridian's business in search
    const apexList = await invokeApp(app, 'GET', '/api/businesses?q=Lajpat', {
      headers: { Authorization: `Bearer ${apexToken}` },
    });
    expect(apexList.status).toBe(200);
    expect(apexList.body.items).toHaveLength(0);
  });

  it('enforces field agent role restrictions on backend endpoints', async () => {
    const { app } = makeTestApp();

    const agentLogin = await invokeApp(app, 'POST', '/api/auth/login', {
      body: { email: 'agent@apexpay.in', password: 'Samadhan@2026' },
    });
    expect(agentLogin.status).toBe(200);
    const agentToken = agentLogin.body.token as string;
    const auth = { Authorization: `Bearer ${agentToken}` };

    // Field agent cannot access campaigns or analytics
    const campaignsRes = await invokeApp(app, 'GET', '/api/campaigns', { headers: auth });
    expect(campaignsRes.status).toBe(403);

    const analyticsRes = await invokeApp(app, 'GET', '/api/analytics', { headers: auth });
    expect(analyticsRes.status).toBe(403);

    // Field agent cannot create radar monitored areas
    const radarRes = await invokeApp(app, 'POST', '/api/radar/areas', {
      headers: auth,
      body: {
        name: 'Unauthorized Zone',
        country: 'India',
        state: 'Karnataka',
        city: 'Bengaluru',
        radiusKm: 5,
      },
    });
    expect(radarRes.status).toBe(403);

    // Field agent only sees leads assigned to themselves (not Priya's leads)
    const leadsRes = await invokeApp(app, 'GET', '/api/leads', { headers: auth });
    expect(leadsRes.status).toBe(200);
    for (const lead of leadsRes.body.leads) {
      expect(lead.assignedAgentId).toBe('usr_agent_1');
    }

    // Field agent cannot reassign a lead to another agent
    const reassignRes = await invokeApp(app, 'PATCH', '/api/leads/lead_2', {
      headers: auth,
      body: { assignedAgentId: 'usr_agent_2' },
    });
    expect(reassignRes.status).toBe(403);
  });

  it('prevents duplicate business creation with normalized name & address matching', async () => {
    const { app } = makeTestApp();
    const login = await invokeApp(app, 'POST', '/api/auth/login', {
      body: { email: 'orgadmin@apexpay.in', password: 'Samadhan@2026' },
    });
    const token = login.body.token as string;

    const first = await invokeApp(app, 'POST', '/api/businesses', {
      headers: { Authorization: `Bearer ${token}` },
      body: {
        name: 'Nandini Fresh Mart & Kirana',
        category: 'Grocery & Kirana Stores',
        address: '412, 100 Feet Road, Indiranagar',
        city: 'Bengaluru',
        state: 'Karnataka',
        country: 'India',
      },
    });
    expect(first.status).toBe(200);
    expect(first.body.duplicatePrevented).toBe(true);
  });

  it('blocks public signup takeover of an existing organization', async () => {
    const { app } = makeTestApp();
    const res = await invokeApp(app, 'POST', '/api/auth/register', {
      body: {
        email: 'attacker@evil.example',
        password: 'Password123!',
        fullName: 'Attacker',
        organizationName: 'Apex Pay Solutions',
      },
    });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ORGANIZATION_ALREADY_EXISTS');
  });

  it('rejects tampered JWT tokens and prevents admin self-deactivation', async () => {
    const { app } = makeTestApp();
    const tampered = await invokeApp(app, 'GET', '/api/businesses', {
      headers: { Authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c3Jfc3VwZXJfMSJ9.invalidsig' },
    });
    expect(tampered.status).toBe(401);

    const login = await invokeApp(app, 'POST', '/api/auth/login', {
      body: { email: 'orgadmin@apexpay.in', password: 'Samadhan@2026' },
    });
    const token = login.body.token as string;
    const selfDeactivate = await invokeApp(app, 'PATCH', '/api/admin/members/usr_org_admin_1', {
      headers: { Authorization: `Bearer ${token}` },
      body: { isActive: false },
    });
    expect(selfDeactivate.status).toBe(400);
    expect(selfDeactivate.body.code).toBe('FORBIDDEN_SELF_DEACTIVATION');
  });

  it('neutralizes CSV formula injection prefixes during business export', async () => {
    const { app } = makeTestApp();
    const login = await invokeApp(app, 'POST', '/api/auth/login', {
      body: { email: 'orgadmin@apexpay.in', password: 'Samadhan@2026' },
    });
    const token = login.body.token as string;

    await invokeApp(app, 'POST', '/api/businesses', {
      headers: { Authorization: `Bearer ${token}` },
      body: {
        name: '=HYPERLINK("http://evil.example","Click")',
        category: 'Retail Shops',
        address: '10 MG Road',
        city: 'Bengaluru',
        state: 'Karnataka',
        country: 'India',
      },
    });

    const csvRes = await invokeApp(app, 'GET', '/api/businesses/export/csv', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(csvRes.status).toBe(200);
    expect(csvRes.text).toContain('"\'=HYPERLINK(');
  });
});
