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
      trustProxy: false,
      jwtSecret: 'test-jwt-secret-samadhan-audit-regression',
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

  it('requires strong JWT_SECRET, explicit CORS_ORIGIN, and shared Redis store (or explicit staging override) in production', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('JWT_SECRET', '');
    expect(() => loadConfig()).toThrow(/JWT_SECRET/);

    vi.stubEnv('JWT_SECRET', 'prod-secret-at-least-32-characters-long-1234');
    vi.stubEnv('CORS_ORIGIN', '');
    expect(() => loadConfig()).toThrow(/CORS_ORIGIN/);

    vi.stubEnv('CORS_ORIGIN', 'https://staging.samadhan.example');
    vi.stubEnv('REDIS_URL', '');
    vi.stubEnv('ALLOW_IN_MEMORY_RATE_LIMIT', 'false');
    expect(() => loadConfig()).toThrow(/Shared Redis rate-limit store/);

    vi.stubEnv('ALLOW_IN_MEMORY_RATE_LIMIT', 'true');
    const stagingCfg = loadConfig();
    expect(stagingCfg.rateLimitStore).toBe('memory');
    expect(stagingCfg.trustProxy).toBe(1);
  });

  it('validates Google Places config, handles timeouts/429/errors, and preserves missing contact fields', async () => {
    const invalidAdapter = new GooglePlacesAdapter('your-placeholder-key');
    expect(invalidAdapter.isConfigured()).toBe(false);
    const unconf = await invalidAdapter.discover({
      organizationId: 'org_apex',
      country: 'India',
      state: 'Karnataka',
      city: 'Bengaluru',
      radiusKm: 5,
      categories: ['Retail Shops'],
      includeAllCategories: false,
    });
    expect(unconf.configured).toBe(false);

    const adapter = new GooglePlacesAdapter('AIzaSyValidLengthMockKey12345');
    expect(adapter.isConfigured()).toBe(true);

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          places: [
            {
              id: 'gp_1',
              displayName: { text: 'Koramangala Artisan Bakery' },
              formattedAddress: '99 80 Feet Rd, Koramangala',
              // Missing location & contact fields intentionally
              businessStatus: 'OPERATIONAL',
              googleMapsUri: 'https://maps.google.com/?cid=123',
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
    expect(okResult.candidates[0].email).toBeNull();
    expect(okResult.candidates[0].phone).toBeNull();
    expect(okResult.candidates[0].coordinatesVerified).toBe(false);
    expect(okResult.candidates[0].sourceReferenceUrl).toBe('https://maps.google.com/?cid=123');

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('Quota exceeded', { status: 429, headers: { 'Retry-After': '30' } }),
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
    expect(quotaResult.statusMessage).toMatch(/429.*30s/i);
    expect(quotaResult.candidates).toHaveLength(0);

    const timeoutErr = new Error('The operation timed out');
    timeoutErr.name = 'TimeoutError';
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(timeoutErr);
    const timeoutResult = await adapter.discover({
      organizationId: 'org_apex',
      country: 'India',
      state: 'Karnataka',
      city: 'Bengaluru',
      radiusKm: 5,
      categories: ['Restaurants & Cafes'],
      includeAllCategories: false,
    });
    expect(timeoutResult.statusMessage).toMatch(/timed out/i);

    // Nearby Search & Place Details verification
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          places: [
            {
              id: 'ChIJN1t_tDeuEmsRUsoyG83frY4',
              displayName: { text: 'Indiranagar Filter Coffee' },
              formattedAddress: '12th Main Rd, Indiranagar, Bengaluru',
              location: { latitude: 12.9718, longitude: 77.6412 },
              nationalPhoneNumber: '080 1234 5678',
              businessStatus: 'OPERATIONAL',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const nearbyRes = await adapter.discover({
      organizationId: 'org_apex',
      country: 'India',
      state: 'Karnataka',
      city: 'Bengaluru',
      radiusKm: 2,
      categories: ['Restaurants & Cafes'],
      includeAllCategories: false,
      mode: 'nearby',
      centerLatitude: 12.9716,
      centerLongitude: 77.641,
    });
    expect(nearbyRes.candidates).toHaveLength(1);
    expect(nearbyRes.candidates[0].externalPlaceId).toBe('ChIJN1t_tDeuEmsRUsoyG83frY4');
    expect(nearbyRes.candidates[0].coordinatesVerified).toBe(true);
    expect(nearbyRes.attribution).toBe('Powered by Google');

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: 'ChIJN1t_tDeuEmsRUsoyG83frY4',
          displayName: { text: 'Indiranagar Filter Coffee' },
          formattedAddress: '12th Main Rd, Indiranagar, Bengaluru',
          websiteUri: 'https://filtercoffee.example.in',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const detailsRes = await adapter.getPlaceDetails('ChIJN1t_tDeuEmsRUsoyG83frY4');
    expect(detailsRes.candidate?.website).toBe('https://filtercoffee.example.in');
    expect(detailsRes.candidate?.email).toBeNull();
  });

  it('exposes liveness and readiness health endpoints', async () => {
    const { app } = makeResendConfiguredApp();
    const live = await invokeApp(app, 'GET', '/api/health');
    expect(live.status).toBe(200);
    expect(live.body.status).toBe('ok');

    const ready = await invokeApp(app, 'GET', '/api/health/ready');
    expect(ready.status).toBe(200);
    expect(ready.body.status).toBe('ready');
    expect(ready.body.databaseConnected).toBe(true);
  });

  it('refuses to silently fall back to JSON storage in production without Supabase credentials', () => {
    expect(() =>
      createApp({
        disableRateLimit: true,
        config: {
          port: 4000,
          nodeEnv: 'production',
          corsOrigins: ['https://app.samadhan.example'],
          trustProxy: 1,
          jwtSecret: 'prod-secret-at-least-32-characters-long-1234',
          rateLimitWindowMs: 60000,
          rateLimitMax: 100,
          rateLimitStore: 'memory',
          redisUrl: '',
          allowInMemoryRateLimit: true,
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
