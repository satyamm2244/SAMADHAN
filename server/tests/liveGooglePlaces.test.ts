import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { GooglePlacesAdapter } from '../src/integrations/discovery/googlePlacesAdapter.js';
import { invokeApp } from './helpers/invokeApp.js';

const runLiveGoogle = process.env.RUN_LIVE_GOOGLE_TESTS === 'true';

describe.skipIf(!runLiveGoogle)('Live Google Places API (New) Integration', () => {
  it('executes real text search, nearby search, place details, and duplicate detection safely', async () => {
    const config = loadConfig();
    const adapter = new GooglePlacesAdapter(config.googlePlacesApiKey);
    expect(adapter.isConfigured()).toBe(true);

    // 1. Minimal Text Search (max 5 results to verify real results + pagination token when available)
    const textResult = await adapter.discover({
      organizationId: 'live_google_test',
      country: 'India',
      state: 'Karnataka',
      city: 'Bengaluru',
      locality: 'Indiranagar',
      radiusKm: 3,
      categories: ['Restaurants & Cafes'],
      includeAllCategories: false,
      mode: 'text',
      maxResultsPerCategory: 5,
    });
    expect(textResult.configured).toBe(true);
    expect(textResult.candidates.length).toBeGreaterThan(0);

    // Verify pagination if Google returns a nextPageToken
    let page2Count = 0;
    if (textResult.nextPageToken) {
      await new Promise((r) => setTimeout(r, 2000));
      const page2 = await adapter.discover({
        organizationId: 'live_google_test',
        country: 'India',
        state: 'Karnataka',
        city: 'Bengaluru',
        locality: 'Indiranagar',
        radiusKm: 3,
        categories: ['Restaurants & Cafes'],
        includeAllCategories: false,
        mode: 'text',
        maxResultsPerCategory: 5,
        pageToken: textResult.nextPageToken,
      });
      expect(page2.configured).toBe(true);
      page2Count = page2.candidates.length;
    }

    console.info(
      '[LiveGooglePlacesTest]',
      JSON.stringify({
        textCandidates: textResult.candidates.length,
        hasNextPageToken: Boolean(textResult.nextPageToken),
        page2Candidates: page2Count,
        statusMessage: textResult.statusMessage,
      }),
    );

    const first = textResult.candidates[0];
    expect(first.name).toBeTruthy();
    expect(first.address).toBeTruthy();
    expect(first.externalPlaceId).toBeTruthy();
    expect(first.coordinatesVerified).toBe(true);
    expect(first.discoveryState).toBe('newly_listed_online');
    expect(first.email).toBeNull();
    expect(first.sourceName).toBe('Google Places API');

    // 2. Minimal Nearby Search (max 3 results)
    const nearbyResult = await adapter.discover({
      organizationId: 'live_google_test',
      country: 'India',
      state: 'Karnataka',
      city: 'Bengaluru',
      radiusKm: 2,
      categories: ['Medical Stores & Pharmacies'],
      includeAllCategories: false,
      mode: 'nearby',
      centerLatitude: 12.9784,
      centerLongitude: 77.6408,
      maxResultsPerCategory: 3,
    });
    expect(nearbyResult.configured).toBe(true);
    expect(nearbyResult.candidates.length).toBeGreaterThan(0);

    // 3. Place Details retrieval on real Place ID
    const detailResult = await adapter.getPlaceDetails(first.externalPlaceId!);
    expect(detailResult.configured).toBe(true);
    expect(detailResult.candidate).not.toBeNull();
    expect(detailResult.candidate?.externalPlaceId).toBe(first.externalPlaceId);

    // 4. End-to-end API route + duplicate detection (isolated local store or Supabase)
    const { app, supabaseAdmin } = createApp({
      config,
      storeOptions: config.supabaseUrl ? undefined : { persistPath: null },
      disableRateLimit: true,
    });

    const suffix = crypto.randomUUID().slice(0, 8);
    let userId: string | null = null;
    let orgId: string | null = null;

    try {
      const reg = await invokeApp(app, 'POST', '/api/auth/register', {
        body: {
          email: `google.places.${suffix}@samadhan-test.example.com`,
          password: `GoogleTest!${suffix}99`,
          fullName: 'Google Places Tester',
          organizationName: `Google Test Org ${suffix}`,
        },
      });
      expect(reg.status).toBe(201);
      userId = reg.body.user.id as string;
      orgId = reg.body.organization.id as string;
      const auth = { Authorization: `Bearer ${reg.body.token as string}` };

      const discover1 = await invokeApp(app, 'POST', '/api/businesses/discover/google-places', {
        headers: auth,
        body: {
          mode: 'text',
          country: 'India',
          state: 'Karnataka',
          city: 'Bengaluru',
          locality: 'Indiranagar',
          categories: ['Restaurants & Cafes'],
          maxResultsPerCategory: 3,
          saveToRegistry: true,
        },
      });
      expect(discover1.status).toBe(200);
      expect(discover1.body.savedCount).toBeGreaterThan(0);
      expect(discover1.body.attribution).toBe('Powered by Google');

      // Re-running the same search prevents duplicates for overlapping Google Place IDs
      const discover2 = await invokeApp(app, 'POST', '/api/businesses/discover/google-places', {
        headers: auth,
        body: {
          mode: 'text',
          country: 'India',
          state: 'Karnataka',
          city: 'Bengaluru',
          locality: 'Indiranagar',
          categories: ['Restaurants & Cafes'],
          maxResultsPerCategory: 3,
          saveToRegistry: true,
        },
      });
      expect(discover2.status).toBe(200);
      expect(discover2.body.duplicatesPrevented).toBeGreaterThan(0);

      // Re-submitting an identical saved place directly must always be rejected as a duplicate
      const firstSaved = discover1.body.savedBusinesses[0];
      const directDup = await invokeApp(app, 'POST', '/api/businesses', {
        headers: auth,
        body: {
          name: firstSaved.name,
          category: firstSaved.category,
          address: firstSaved.address,
          city: firstSaved.city,
          state: firstSaved.state,
          country: firstSaved.country,
          latitude: firstSaved.latitude,
          longitude: firstSaved.longitude,
          coordinatesVerified: firstSaved.coordinatesVerified,
        },
      });
      expect(directDup.status).toBe(200);
      expect(directDup.body.duplicatePrevented).toBe(true);
    } finally {
      if (supabaseAdmin) {
        if (orgId) await supabaseAdmin.from('organizations').delete().eq('id', orgId);
        if (userId) {
          await supabaseAdmin.from('profiles').delete().eq('id', userId);
          await supabaseAdmin.auth.admin.deleteUser(userId);
        }
      }
    }
  }, 60000);
});
