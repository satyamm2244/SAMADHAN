import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { invokeApp } from './helpers/invokeApp.js';

function makeWorkflowApp() {
  return createApp({
    storeOptions: { persistPath: null },
    disableRateLimit: true,
    config: {
      port: 0,
      nodeEnv: 'test',
      corsOrigins: ['http://localhost:5173'],
      trustProxy: false,
      jwtSecret: 'test-jwt-secret-samadhan-workflows',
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

describe('SAMADHAN End-to-End Commercial Workflows (1-12)', () => {
  it('executes complete discovery -> lead -> field visit -> campaign approval -> analytics lifecycle', async () => {
    const { app } = makeWorkflowApp();

    // 1. User signs up and logs in
    const signupRes = await invokeApp(app, 'POST', '/api/auth/register', {
      body: {
        email: 'founder@newmerchant.in',
        password: 'Password123!',
        fullName: 'Siddharth Joshi',
        organizationName: 'New Merchant Network',
      },
    });
    expect(signupRes.status).toBe(201);
    expect(signupRes.body.user.role).toBe('organization_admin');

    const loginRes = await invokeApp(app, 'POST', '/api/auth/login', {
      body: {
        email: 'orgadmin@apexpay.in',
        password: 'Samadhan@2026',
      },
    });
    expect(loginRes.status).toBe(200);
    const adminAuth = { Authorization: `Bearer ${loginRes.body.token as string}` };

    // 2 & 3. User selects geographical area, adds custom category, and searches
    const customCatRes = await invokeApp(app, 'POST', '/api/businesses/categories', {
      headers: adminAuth,
      body: { name: 'EV Charging Hubs' },
    });
    expect(customCatRes.status).toBe(201);

    const newBizRes = await invokeApp(app, 'POST', '/api/businesses', {
      headers: adminAuth,
      body: {
        name: 'GreenGrid EV & Cafe Point',
        category: 'EV Charging Hubs',
        isCustomCategory: true,
        address: '77, 12th Main, Indiranagar',
        locality: 'Indiranagar',
        city: 'Bengaluru',
        state: 'Karnataka',
        country: 'India',
        latitude: 12.9718,
        longitude: 77.6412,
        coordinatesVerified: true,
        email: 'hello@greengridev.example.in',
      },
    });
    expect(newBizRes.status).toBe(201);
    const bizId = newBizRes.body.business.id as string;

    const searchRes = await invokeApp(
      app,
      'GET',
      '/api/businesses?cities=Bengaluru&categories=EV%20Charging%20Hubs',
      { headers: adminAuth },
    );
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.items).toHaveLength(1);
    expect(searchRes.body.items[0].id).toBe(bizId);

    // 4. User views business detail
    const detailRes = await invokeApp(app, 'GET', `/api/businesses/${bizId}`, {
      headers: adminAuth,
    });
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.business.coordinatesVerified).toBe(true);

    // 5. User saves business as a lead
    const saveLeadRes = await invokeApp(app, 'POST', '/api/leads', {
      headers: adminAuth,
      body: { businessId: bizId, status: 'new' },
    });
    expect(saveLeadRes.status).toBe(201);
    const leadId = saveLeadRes.body.lead.id as string;

    // 6. User assigns lead to field agent Rohan (usr_agent_1)
    const assignRes = await invokeApp(app, 'PATCH', `/api/leads/${leadId}`, {
      headers: adminAuth,
      body: { assignedAgentId: 'usr_agent_1', status: 'visit_scheduled' },
    });
    expect(assignRes.status).toBe(200);
    expect(assignRes.body.lead.assignedAgentName).toBe('Rohan Sharma');

    // 7. Agent logs in and views assigned lead
    const agentLogin = await invokeApp(app, 'POST', '/api/auth/login', {
      body: {
        email: 'agent@apexpay.in',
        password: 'Samadhan@2026',
      },
    });
    const agentAuth = { Authorization: `Bearer ${agentLogin.body.token as string}` };

    const agentLeadsRes = await invokeApp(app, 'GET', '/api/leads', {
      headers: agentAuth,
    });
    expect(agentLeadsRes.status).toBe(200);
    expect(agentLeadsRes.body.leads.some((l: { id: string }) => l.id === leadId)).toBe(true);

    // 8. Agent creates route plan with verified coordinates for directions
    const routeRes = await invokeApp(app, 'POST', '/api/routes', {
      headers: agentAuth,
      body: {
        name: 'Indiranagar EV Beat',
        plannedDate: '2026-12-06',
        businessIds: [bizId],
      },
    });
    expect(routeRes.status).toBe(201);
    expect(routeRes.body.plan.optimizationMode).toBe('manual_order');

    // 9. Agent completes a visit & installation
    const visitRes = await invokeApp(app, 'POST', '/api/field-ops/visits', {
      headers: agentAuth,
      body: {
        leadId,
        status: 'installation_completed',
        installationReference: 'QR-EV-2026',
        notes: 'Installed QR standee at charging kiosk.',
      },
    });
    expect(visitRes.status).toBe(201);
    expect(visitRes.body.visit.status).toBe('installation_completed');

    // 10. User creates an email campaign with AI draft fallback + consent
    const aiRes = await invokeApp(app, 'POST', '/api/campaigns/ai-generate', {
      headers: adminAuth,
      body: {
        businessCategory: 'EV Charging Hubs',
        city: 'Bengaluru',
        offeringSummary: 'Instant QR payment terminal for EV kiosks.',
        tone: 'consultative',
      },
    });
    expect(aiRes.status).toBe(200);
    expect(aiRes.body.aiProviderConfigured).toBe(false);

    const campRes = await invokeApp(app, 'POST', '/api/campaigns', {
      headers: adminAuth,
      body: {
        name: 'EV Hubs Bengaluru Outreach',
        subject: aiRes.body.subject,
        bodyTemplate: aiRes.body.bodyTemplate,
        targetCategories: ['EV Charging Hubs'],
        targetCities: ['Bengaluru'],
        consentConfirmed: true,
        lawfulSourceNote: 'Publicly listed merchant email address',
      },
    });
    expect(campRes.status).toBe(201);
    expect(campRes.body.campaign.status).toBe('pending_approval');
    const campaignId = campRes.body.campaign.id as string;

    // Sending before approval must fail
    const prematureSend = await invokeApp(app, 'POST', `/api/campaigns/${campaignId}/send`, {
      headers: adminAuth,
    });
    expect(prematureSend.status).toBe(400);

    // 11. User reviews and explicitly approves campaign; unconfigured provider blocks fake send
    const approveRes = await invokeApp(app, 'POST', `/api/campaigns/${campaignId}/approve`, {
      headers: adminAuth,
    });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.campaign.status).toBe('approved');

    const unconfiguredSend = await invokeApp(
      app,
      'POST',
      `/api/campaigns/${campaignId}/send`,
      { headers: adminAuth },
    );
    expect(unconfiguredSend.status).toBe(422);
    expect(unconfiguredSend.body.code).toBe('EMAIL_PROVIDER_NOT_CONFIGURED');

    // 12. User views analytics computed from real records
    const analyticsRes = await invokeApp(app, 'GET', '/api/analytics', {
      headers: adminAuth,
    });
    expect(analyticsRes.status).toBe(200);
    expect(analyticsRes.body.funnel.installationsCompleted).toBeGreaterThanOrEqual(2);
    expect(analyticsRes.body.emailPerformance.totalCampaigns).toBeGreaterThanOrEqual(2);
  });
});
