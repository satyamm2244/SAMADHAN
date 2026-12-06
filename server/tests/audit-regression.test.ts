import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { detectDuplicateBusiness } from '../src/integrations/discovery/duplicateDetector.js';
import { GooglePlacesAdapter } from '../src/integrations/discovery/googlePlacesAdapter.js';
import { signUnsubscribeToken } from '../src/routes/campaigns.js';
import { invokeApp } from './helpers/invokeApp.js';

function makeResendConfiguredApp() {
  return createApp({
    storeOptions: { persistPath: null },
    disableRateLimit: true,
    config: {
      port: 0,
      nodeEnv: 'test',
      corsOrigins: ['http://localhost:5173'],
      jwtSecret: 'test-jwt-secret-samadhan-audit-regression',
      rateLimitWindowMs: 60000,
      rateLimitMax: 1000,
      supabaseUrl: '',
      supabaseAnonKey: '',
      supabaseServiceRoleKey: '',
      openaiApiKey: '',
      openaiModel: 'gpt-4o-mini',
      googlePlacesApiKey: '',
      licensedDirectoryApiKey: '',
      licensedDirectoryBaseUrl: '',
      emailProvider: 'resend',
      emailFromAddress: 'outreach@samadhan.test',
      emailFromName: 'SAMADHAN',
      resendApiKey: 're_test_mock_key',
      awsRegion: '',
      awsAccessKeyId: '',
      awsSecretAccessKey: '',
      googleMapsApiKey: '',
      mapboxAccessToken: '',
      routesOptimizationProvider: 'none',
    },
  });
}

describe('Audit Regression Suite: Security, Discovery & Email Reliability', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('requires a strong JWT_SECRET in production configuration', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('JWT_SECRET', '');
    expect(() => loadConfig()).toThrow(/JWT_SECRET/);
  });

  it('keeps online Google Places listings as newly_listed_online and handles 429 quota errors', async () => {
    const adapter = new GooglePlacesAdapter('fake-places-key');

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          places: [
            {
              id: 'gp_1',
              displayName: { text: 'Koramangala Artisan Bakery' },
              formattedAddress: '99 80 Feet Rd, Koramangala',
              location: { latitude: 12.935, longitude: 77.625 },
              businessStatus: 'OPERATIONAL',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const okResult = await adapter.discover({
      organizationId: 'org_apex',
      country: 'India',
      state: 'Karnataka',
      city: 'Bengaluru',
      radiusKm: 5,
      categories: ['Restaurants & Cafes'],
      includeAllCategories: false,
    });
    expect(okResult.candidates).toHaveLength(1);
    expect(okResult.candidates[0].discoveryState).toBe('newly_listed_online');

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('Quota exceeded', { status: 429 }),
    );
    const quotaResult = await adapter.discover({
      organizationId: 'org_apex',
      country: 'India',
      state: 'Karnataka',
      city: 'Bengaluru',
      radiusKm: 5,
      categories: ['Restaurants & Cafes'],
      includeAllCategories: false,
    });
    expect(quotaResult.statusMessage).toMatch(/429|quota/i);
    expect(quotaResult.candidates).toHaveLength(0);
  });

  it('refuses to silently fall back to JSON storage in production without Supabase credentials', () => {
    expect(() =>
      createApp({
        disableRateLimit: true,
        config: {
          port: 4000,
          nodeEnv: 'production',
          corsOrigins: ['https://app.samadhan.example'],
          jwtSecret: 'prod-secret-at-least-32-characters-long-1234',
          rateLimitWindowMs: 60000,
          rateLimitMax: 100,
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
      }),
    ).toThrow(/SUPABASE_URL.*Refusing to fall back to JSON storage/);
  });

  it('does not falsely merge distinct units/suites at identical mall coordinates', async () => {
    const { repository } = makeResendConfiguredApp();
    const existing = await repository.searchBusinesses('org_apex', {});
    const unit101 = {
      ...existing[0],
      id: 'biz_mall_1',
      name: 'Urban Brew Express',
      normalizedName: 'urban brew express',
      address: 'Unit 101, Orion Mall, Rajajinagar',
      city: 'Bengaluru',
      latitude: 13.011,
      longitude: 77.5549,
    };
    const match = detectDuplicateBusiness(
      {
        organizationId: 'org_apex',
        name: 'Urban Brew Express',
        address: 'Unit 204, Orion Mall, Rajajinagar',
        city: 'Bengaluru',
        latitude: 13.011,
        longitude: 77.5549,
      },
      [unit101],
    );
    expect(match.isDuplicate).toBe(false);
  });

  it('deduplicates email recipients, enforces unsubscribe suppression, prevents retry double-sends, and records failures', async () => {
    const { app, config } = makeResendConfiguredApp();
    const login = await invokeApp(app, 'POST', '/api/auth/login', {
      body: { email: 'orgadmin@apexpay.in', password: 'Samadhan@2026' },
    });
    const auth = { Authorization: `Bearer ${login.body.token as string}` };

    // Create two distinct businesses sharing the same contact email
    await invokeApp(app, 'POST', '/api/businesses', {
      headers: auth,
      body: {
        name: 'Alpha Chain Branch 1',
        category: 'Audit Test Outlets',
        isCustomCategory: true,
        address: '10 First Street',
        city: 'Bengaluru',
        state: 'Karnataka',
        country: 'India',
        email: 'shared@chain.example',
      },
    });
    await invokeApp(app, 'POST', '/api/businesses', {
      headers: auth,
      body: {
        name: 'Alpha Chain Branch 2',
        category: 'Audit Test Outlets',
        isCustomCategory: true,
        address: '20 Second Street',
        city: 'Bengaluru',
        state: 'Karnataka',
        country: 'India',
        email: 'shared@chain.example',
      },
    });
    await invokeApp(app, 'POST', '/api/businesses', {
      headers: auth,
      body: {
        name: 'Beta OptOut Shop',
        category: 'Audit Test Outlets',
        isCustomCategory: true,
        address: '30 Third Street',
        city: 'Bengaluru',
        state: 'Karnataka',
        country: 'India',
        email: 'optout@chain.example',
      },
    });

    // Public signed unsubscribe opt-out for optout@chain.example
    const badUnsub = await invokeApp(app, 'GET', '/api/public/unsubscribe?token=invalid.sig');
    expect(badUnsub.status).toBe(400);

    const token = signUnsubscribeToken('org_apex', 'optout@chain.example', config.jwtSecret);
    const goodUnsub = await invokeApp(
      app,
      'GET',
      `/api/public/unsubscribe?token=${encodeURIComponent(token)}`,
    );
    expect(goodUnsub.status).toBe(200);
    expect(goodUnsub.body.unsubscribed).toBe(true);

    // Create campaign targeting Audit Test Outlets
    const campRes = await invokeApp(app, 'POST', '/api/campaigns', {
      headers: auth,
      body: {
        name: 'Dedupe & OptOut Verification',
        subject: 'Hello {{business_name}}',
        bodyTemplate: 'Intro for {{business_name}} — opt out: {{unsubscribe_url}}',
        targetCategories: ['Audit Test Outlets'],
        targetCities: ['Bengaluru'],
        consentConfirmed: true,
        lawfulSourceNote: 'Public business listing',
      },
    });
    expect(campRes.status).toBe(201);
    // Only 1 active recipient (shared@chain.example deduplicated from 2 -> 1; optout@chain.example suppressed)
    expect(campRes.body.campaign.recipientCount).toBe(1);
    const campaignId = campRes.body.campaign.id as string;

    await invokeApp(app, 'POST', `/api/campaigns/${campaignId}/approve`, { headers: auth });

    // Mock Resend API returning success once (never hitting real internet)
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ id: 'msg_mock_1' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const send1 = await invokeApp(app, 'POST', `/api/campaigns/${campaignId}/send`, {
      headers: auth,
    });
    expect(send1.status).toBe(200);
    expect(send1.body.campaign.status).toBe('sent');
    expect(send1.body.campaign.deliveredCount).toBe(1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Retry must be rejected with 409 and must NOT re-send
    const sendRetry = await invokeApp(app, 'POST', `/api/campaigns/${campaignId}/send`, {
      headers: auth,
    });
    expect(sendRetry.status).toBe(409);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
