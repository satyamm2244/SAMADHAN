import fs from 'node:fs';
import path from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { SupabasePostgresRepository } from '../src/db/supabasePostgresRepository.js';
import {
  GOOGLE_COORDINATE_CACHE_MAX_MS,
  isGooglePlacesRecord,
} from '../src/integrations/discovery/googlePlacesAdapter.js';
import { invokeApp } from './helpers/invokeApp.js';

function makeComplianceTestApp() {
  return createApp({
    storeOptions: { persistPath: null },
    disableRateLimit: true,
    config: {
      port: 0,
      nodeEnv: 'test',
      corsOrigins: ['http://localhost:5173'],
      trustProxy: false,
      jwtSecret: 'test-jwt-secret-samadhan-google-places-compliance',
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
      enableGooglePlaces: true,
      googlePlacesApiKey: 'AIzaSyMockComplianceTestKey12345',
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

describe('Google Places Policy Compliance & Retention Audit', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('never permanently copies restricted Google Places fields into CRM businesses or leads, while retaining Place IDs and attributing Powered by Google', async () => {
    const { app, repository } = makeComplianceTestApp();
    const login = await invokeApp(app, 'POST', '/api/auth/login', {
      body: { email: 'orgadmin@apexpay.in', password: 'Samadhan@2026' },
    });
    const auth = { Authorization: `Bearer ${login.body.token as string}` };

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          places: [
            {
              id: 'ChIJComplianceTestPlace1',
              displayName: { text: 'Restricted Google Cafe' },
              formattedAddress: '101 MG Road, Bengaluru',
              location: { latitude: 12.975, longitude: 77.605 },
              nationalPhoneNumber: '080 5555 1111',
              websiteUri: 'https://restricted-google-cafe.example',
              googleMapsUri: 'https://maps.google.com/?cid=999111',
              businessStatus: 'OPERATIONAL',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    // Even if saveToRegistry: true is sent, backend refuses to copy restricted Google content into businesses
    const discoverRes = await invokeApp(app, 'POST', '/api/businesses/discover/google-places', {
      headers: auth,
      body: {
        mode: 'text',
        country: 'India',
        state: 'Karnataka',
        city: 'Bengaluru',
        categories: ['Restaurants & Cafes'],
        saveToRegistry: true,
      },
    });

    expect(discoverRes.status).toBe(200);
    expect(discoverRes.body.persistedToCrm).toBe(false);
    expect(discoverRes.body.savedCount).toBe(0);
    expect(discoverRes.body.savedBusinesses).toEqual([]);
    expect(discoverRes.body.placeIdsRetained).toBe(1);
    expect(discoverRes.body.attribution).toBe('Powered by Google');
    expect(discoverRes.body.candidates).toHaveLength(1);

    // Verify field mask never requests reviews, ratings, or photos
    const fetchInit = fetchSpy.mock.calls[0]?.[1] as { headers?: Record<string, string> } | undefined;
    const fieldMask = fetchInit?.headers?.['X-Goog-FieldMask'] || '';
    expect(fieldMask).not.toMatch(/reviews|rating|userRatingCount|photos/i);

    // Restricted Google business must NOT appear in CRM businesses list
    const crmList = await repository.searchBusinesses('org_apex', { query: 'Restricted Google Cafe' });
    expect(crmList).toHaveLength(0);

    // Place ID IS retained in google_place_references with zero restricted fields
    const refsRes = await invokeApp(app, 'GET', '/api/businesses/discover/google-places/references', {
      headers: auth,
    });
    expect(refsRes.status).toBe(200);
    const refs = refsRes.body.references as Array<Record<string, unknown>>;
    expect(refs).toHaveLength(1);
    expect(refs[0].placeId).toBe('ChIJComplianceTestPlace1');
    expect(refs[0]).not.toHaveProperty('name');
    expect(refs[0]).not.toHaveProperty('address');
    expect(refs[0]).not.toHaveProperty('phone');
    expect(refs[0]).not.toHaveProperty('website');

    // Direct attempt to persist with sourceKey='google_places' is rejected by validation/store
    const badBiz = await invokeApp(app, 'POST', '/api/businesses', {
      headers: auth,
      body: {
        name: 'Attempted Google Copy',
        category: 'Restaurants & Cafes',
        address: '101 MG Road',
        city: 'Bengaluru',
        state: 'Karnataka',
        country: 'India',
        sourceKey: 'google_places',
      },
    });
    expect(badBiz.status).toBe(400);

    // Place Details endpoint returns Powered by Google attribution and does not persist to CRM
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: 'ChIJComplianceTestPlace1',
          displayName: { text: 'Restricted Google Cafe' },
          formattedAddress: '101 MG Road, Bengaluru',
          location: { latitude: 12.975, longitude: 77.605 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const detailRes = await invokeApp(
      app,
      'GET',
      '/api/businesses/discover/google-places/ChIJComplianceTestPlace1',
      { headers: auth },
    );
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.attribution).toBe('Powered by Google');
    expect(detailRes.body.persistedToCrm).toBe(false);
  });

  it('enforces <=30-day coordinate expiry while retaining Place IDs indefinitely', async () => {
    const { repository } = makeComplianceTestApp();
    const t0 = new Date('2026-10-01T00:00:00.000Z');

    // Even if ttlDays=90 is requested, backend clamps to <= 30 days
    const upserted = await repository.upsertGooglePlaceReference('org_apex', {
      placeId: 'ChIJExpiryPlace123',
      latitude: 12.9716,
      longitude: 77.5946,
      ttlDays: 90,
      now: t0,
    });

    expect(upserted.reference.placeId).toBe('ChIJExpiryPlace123');
    expect(upserted.reference.cachedLatitude).toBe(12.9716);
    expect(upserted.reference.cachedLongitude).toBe(77.5946);
    const cachedMs = new Date(upserted.reference.coordinatesCachedAt!).getTime();
    const expiresMs = new Date(upserted.reference.coordinatesExpiresAt!).getTime();
    expect(expiresMs - cachedMs).toBeLessThanOrEqual(GOOGLE_COORDINATE_CACHE_MAX_MS);

    // Day 29: coordinates still present
    const day29 = new Date(t0.getTime() + 29 * 86_400_000);
    const beforeExpiry = await repository.listGooglePlaceReferences('org_apex', { now: day29 });
    expect(beforeExpiry[0].cachedLatitude).toBe(12.9716);

    // Day 31: expired coordinates purged while Place ID remains retained
    const day31 = new Date(t0.getTime() + 31 * 86_400_000);
    const afterExpiry = await repository.listGooglePlaceReferences('org_apex', { now: day31 });
    expect(afterExpiry).toHaveLength(1);
    expect(afterExpiry[0].placeId).toBe('ChIJExpiryPlace123');
    expect(afterExpiry[0].cachedLatitude).toBeNull();
    expect(afterExpiry[0].cachedLongitude).toBeNull();
    expect(afterExpiry[0].coordinatesExpiresAt).toBeNull();
  });

  it('does not persist Google Places businesses during AI Business Radar runs', async () => {
    const { app, repository } = makeComplianceTestApp();
    const login = await invokeApp(app, 'POST', '/api/auth/login', {
      body: { email: 'orgadmin@apexpay.in', password: 'Samadhan@2026' },
    });
    const auth = { Authorization: `Bearer ${login.body.token as string}` };

    const areaRes = await invokeApp(app, 'POST', '/api/radar/areas', {
      headers: auth,
      body: {
        name: 'Compliance Radar Zone',
        country: 'India',
        state: 'Karnataka',
        city: 'Bengaluru',
        radiusKm: 5,
        categories: ['Restaurants & Cafes'],
        includeAllCategories: false,
        frequency: 'daily',
      },
    });
    expect(areaRes.status).toBe(201);
    const areaId = areaRes.body.area.id as string;

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          places: [
            {
              id: 'ChIJRadarGooglePlace1',
              displayName: { text: 'Radar Google Bistro' },
              formattedAddress: '45 Church Street, Bengaluru',
              location: { latitude: 12.9751, longitude: 77.604 },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const runRes = await invokeApp(app, 'POST', `/api/radar/areas/${areaId}/run`, {
      headers: auth,
    });
    expect(runRes.status).toBe(200);
    expect(runRes.body.discoveredCount).toBe(0);

    const crmMatches = await repository.searchBusinesses('org_apex', { query: 'Radar Google Bistro' });
    expect(crmMatches).toHaveLength(0);

    const refs = await repository.listGooglePlaceReferences('org_apex');
    expect(refs.some((r) => r.placeId === 'ChIJRadarGooglePlace1')).toBe(true);
  });

  it('supports independent/manual business records with Place ID deduplication and excludes Google Places records from CSV export and lead conversion', async () => {
    const { app, repository } = makeComplianceTestApp();
    const login = await invokeApp(app, 'POST', '/api/auth/login', {
      body: { email: 'orgadmin@apexpay.in', password: 'Samadhan@2026' },
    });
    const auth = { Authorization: `Bearer ${login.body.token as string}` };

    // 1. Explicitly add an independently verified business linked to an allowed Place ID
    const createRes = await invokeApp(app, 'POST', '/api/businesses', {
      headers: auth,
      body: {
        name: 'Independently Verified Roastery',
        category: 'Restaurants & Cafes',
        address: '77 12th Main, Indiranagar',
        city: 'Bengaluru',
        state: 'Karnataka',
        country: 'India',
        phone: '+91 80 4444 2222',
        website: 'https://verified-roastery.example.in',
        sourceKey: 'public_website',
        sourceReferenceUrl: 'https://verified-roastery.example.in/contact',
        externalPlaceId: 'ChIJVerifiedPlace999',
      },
    });
    expect(createRes.status).toBe(201);
    expect(createRes.body.business.sourceName).toBe('Public Business Website');
    expect(createRes.body.business.externalPlaceId).toBe('ChIJVerifiedPlace999');

    // Submitting a different spelling with the same externalPlaceId prevents duplicate creation
    const dupPlaceRes = await invokeApp(app, 'POST', '/api/businesses', {
      headers: auth,
      body: {
        name: 'Verified Roastery Branch Alias',
        category: 'Restaurants & Cafes',
        address: '77 Twelfth Main Road, Indiranagar',
        city: 'Bengaluru',
        state: 'Karnataka',
        country: 'India',
        sourceKey: 'manual_entry',
        externalPlaceId: 'ChIJVerifiedPlace999',
      },
    });
    expect(dupPlaceRes.status).toBe(200);
    expect(dupPlaceRes.body.duplicatePrevented).toBe(true);

    // Independent record can be saved as a CRM lead
    const leadRes = await invokeApp(app, 'POST', '/api/leads', {
      headers: auth,
      body: { businessId: createRes.body.business.id, status: 'new' },
    });
    expect(leadRes.status).toBe(201);

    // 2. Simulate a legacy Google Places record already in storage to verify CSV & Lead guardrails
    const storeInternal = (repository as unknown as {
      store: {
        state: { businesses: Array<Record<string, unknown>> };
      };
    }).store;
    storeInternal.state.businesses.unshift({
      id: 'biz_legacy_google_1',
      organizationId: 'org_apex',
      name: 'Legacy Google Places Record',
      normalizedName: 'legacy google places record',
      category: 'Restaurants & Cafes',
      isCustomCategory: false,
      address: '999 Legacy Google St',
      locality: 'Indiranagar',
      district: 'Bengaluru Urban',
      city: 'Bengaluru',
      state: 'Karnataka',
      country: 'India',
      postalCode: null,
      latitude: 12.97,
      longitude: 77.64,
      coordinatesVerified: true,
      phone: '080 9999 0000',
      email: null,
      website: 'https://legacy-google.example',
      sourceId: 'src_google_places',
      sourceName: 'Google Places API',
      sourceReferenceUrl: 'https://maps.google.com/?cid=1',
      externalPlaceId: 'ChIJLegacyGoogle1',
      discoveryDate: new Date().toISOString(),
      lastVerificationDate: new Date().toISOString(),
      discoveryState: 'newly_listed_online',
      contactVerificationStatus: 'unverified',
      isNewBusiness: true,
      isSampleData: false,
      notes: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    // Lead conversion on legacy Google Places record must be refused
    const blockedLeadRes = await invokeApp(app, 'POST', '/api/leads', {
      headers: auth,
      body: { businessId: 'biz_legacy_google_1', status: 'new' },
    });
    expect(blockedLeadRes.status).toBe(400);
    expect(blockedLeadRes.body.code).toBe('GOOGLE_PLACES_LEAD_PROHIBITED');

    // CSV export must include independent verified business and exclude Google Places record
    const csvRes = await invokeApp(app, 'GET', '/api/businesses/export/csv', {
      headers: auth,
    });
    expect(csvRes.status).toBe(200);
    expect(csvRes.text).toContain('Independently Verified Roastery');
    expect(csvRes.text).not.toContain('Legacy Google Places Record');
    expect(csvRes.text).not.toContain('Google Places API');

    // Simulate a legacy Google Places record identified ONLY by sourceId (obscured sourceName)
    storeInternal.state.businesses.unshift({
      id: 'biz_legacy_google_by_source_id',
      organizationId: 'org_apex',
      name: 'Obscured SourceId Google Record',
      normalizedName: 'obscured sourceid google record',
      category: 'Restaurants & Cafes',
      isCustomCategory: false,
      address: '888 Hidden Source St',
      locality: 'Indiranagar',
      district: 'Bengaluru Urban',
      city: 'Bengaluru',
      state: 'Karnataka',
      country: 'India',
      postalCode: null,
      latitude: null,
      longitude: null,
      coordinatesVerified: false,
      phone: null,
      email: null,
      website: null,
      sourceId: 'src_google_places',
      sourceName: 'Legacy Imported Directory',
      sourceReferenceUrl: null,
      externalPlaceId: 'ChIJHiddenSourceId1',
      discoveryDate: new Date().toISOString(),
      lastVerificationDate: new Date().toISOString(),
      discoveryState: 'newly_listed_online',
      contactVerificationStatus: 'unverified',
      isNewBusiness: true,
      isSampleData: false,
      notes: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const blockedBySourceId = await invokeApp(app, 'POST', '/api/leads', {
      headers: auth,
      body: { businessId: 'biz_legacy_google_by_source_id', status: 'new' },
    });
    expect(blockedBySourceId.status).toBe(400);
    expect(blockedBySourceId.body.code).toBe('GOOGLE_PLACES_LEAD_PROHIBITED');

    const csvAfterHidden = await invokeApp(app, 'GET', '/api/businesses/export/csv', {
      headers: auth,
    });
    expect(csvAfterHidden.status).toBe(200);
    expect(csvAfterHidden.text).not.toContain('Obscured SourceId Google Record');
  });

  it('enforces source_name and business_sources.key resolution in SupabasePostgresRepository.saveLead and createBusiness', async () => {
    const orgId = '11111111-1111-4111-8111-111111111111';
    const actorId = '22222222-2222-4222-8222-222222222222';
    const gpSourceUuid = '33333333-3333-4333-8333-333333333333';
    const manualSourceUuid = '44444444-4444-4444-8444-444444444444';
    const bizByNameId = '55555555-5555-4555-8555-555555555555';
    const bizBySourceId = '66666666-6666-4666-8666-666666666666';
    const bizManualId = '77777777-7777-4777-8777-777777777777';
    const leadId = '88888888-8888-4888-8888-888888888888';

    const actor = {
      id: actorId,
      email: 'admin@org.test',
      fullName: 'Org Admin',
      role: 'organization_admin' as const,
      organizationId: orgId,
      organizationName: 'Test Org',
      assignedAreas: [],
      isActive: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const bizRows: Record<string, Record<string, unknown>> = {
      [bizByNameId]: {
        id: bizByNameId,
        organization_id: orgId,
        name: 'Name-Tagged Google Place',
        normalized_name: 'name tagged google place',
        category_name: 'Restaurants & Cafes',
        address: '10 Church St',
        city: 'Bengaluru',
        state: 'Karnataka',
        country: 'India',
        source_id: null,
        source_name: 'Google Places API',
        discovery_date: new Date().toISOString(),
        last_verification_date: new Date().toISOString(),
        discovery_state: 'newly_listed_online',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      [bizBySourceId]: {
        id: bizBySourceId,
        organization_id: orgId,
        name: 'UUID-Tagged Google Place',
        normalized_name: 'uuid tagged google place',
        category_name: 'Restaurants & Cafes',
        address: '20 Residency Rd',
        city: 'Bengaluru',
        state: 'Karnataka',
        country: 'India',
        source_id: gpSourceUuid,
        source_name: 'External Feed', // obscured source_name; must still be caught via source_id -> business_sources.key
        discovery_date: new Date().toISOString(),
        last_verification_date: new Date().toISOString(),
        discovery_state: 'newly_listed_online',
        created_at: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      [bizManualId]: {
        id: bizManualId,
        organization_id: orgId,
        name: 'Verified Independent Cafe',
        normalized_name: 'verified independent cafe',
        category_name: 'Restaurants & Cafes',
        address: '30 Indiranagar',
        city: 'Bengaluru',
        state: 'Karnataka',
        country: 'India',
        source_id: manualSourceUuid,
        source_name: 'Field Agent Verification',
        discovery_date: new Date().toISOString(),
        last_verification_date: new Date().toISOString(),
        discovery_state: 'confirmed_physically_open',
        created_at: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    };

    const sourcesById: Record<string, { id: string; key: string; name: string }> = {
      [gpSourceUuid]: { id: gpSourceUuid, key: 'google_places', name: 'Google Places API' },
      [manualSourceUuid]: { id: manualSourceUuid, key: 'manual_entry', name: 'Field Agent Verification' },
    };

    let simulateTriggerError = false;

    const makeBuilder = (table: string) => {
      const filters: Record<string, unknown> = {};
      let mode: 'select' | 'insert' = 'select';
      let insertPayload: Record<string, unknown> | null = null;

      const execute = async () => {
        if (table === 'businesses' && mode === 'select') {
          if (filters.id) {
            return { data: bizRows[String(filters.id)] ?? null, error: null };
          }
          return { data: [], error: null };
        }
        if (table === 'businesses' && mode === 'insert') {
          if (simulateTriggerError) {
            return {
              data: null,
              error: {
                code: '23514',
                message: 'GOOGLE_PLACES_STORAGE_PROHIBITED: Restricted Google Places content cannot be stored in public.businesses',
              },
            };
          }
          const created = {
            id: bizManualId,
            organization_id: orgId,
            name: insertPayload?.name || 'Created Business',
            normalized_name: insertPayload?.normalized_name || 'created business',
            category_name: insertPayload?.category_name || 'Retail Shops',
            address: insertPayload?.address || '1 Main St',
            city: insertPayload?.city || 'Bengaluru',
            state: insertPayload?.state || 'Karnataka',
            country: insertPayload?.country || 'India',
            source_id: manualSourceUuid,
            source_name: insertPayload?.source_name || 'Field Agent Verification',
            discovery_date: new Date().toISOString(),
            last_verification_date: new Date().toISOString(),
            discovery_state: 'newly_listed_online',
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          };
          return { data: created, error: null };
        }
        if (table === 'business_sources') {
          if (filters.id) {
            return { data: sourcesById[String(filters.id)] ?? null, error: null };
          }
          const match = Object.values(sourcesById).find((s) => s.key === filters.key);
          return { data: match ?? null, error: null };
        }
        if (table === 'business_categories') {
          return { data: [], error: null };
        }
        if (table === 'leads' && mode === 'select') {
          return { data: null, error: null };
        }
        if (table === 'leads' && mode === 'insert') {
          return {
            data: {
              id: leadId,
              organization_id: orgId,
              business_id: insertPayload?.business_id,
              status: insertPayload?.status || 'new',
              assigned_agent_id: null,
              follow_up_date: null,
              last_contacted_at: null,
              notes_json: [],
              is_sample_data: false,
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
              businesses: bizRows[String(insertPayload?.business_id)],
              profiles: null,
            },
            error: null,
          };
        }
        return { data: null, error: null };
      };

      const builder = {
        select: () => builder,
        insert: (payload: Record<string, unknown>) => {
          mode = 'insert';
          insertPayload = payload;
          return builder;
        },
        eq: (col: string, val: unknown) => {
          filters[col] = val;
          return builder;
        },
        or: () => builder,
        order: () => builder,
        limit: () => builder,
        maybeSingle: () => execute(),
        single: () => execute(),
        then: (resolve: (val: unknown) => void, reject?: (err: unknown) => void) =>
          execute().then(resolve, reject),
      };
      return builder;
    };

    const mockAdmin = { from: (table: string) => makeBuilder(table) } as unknown as SupabaseClient;
    const repo = new SupabasePostgresRepository(mockAdmin, null);

    // 1. source_name detection rejects saveLead
    await expect(repo.saveLead(orgId, { businessId: bizByNameId }, actor)).rejects.toThrow(
      'GOOGLE_PLACES_LEAD_PROHIBITED',
    );

    // 2. source_id -> business_sources.key === 'google_places' detection rejects saveLead even with obscured source_name
    await expect(repo.saveLead(orgId, { businessId: bizBySourceId }, actor)).rejects.toThrow(
      'GOOGLE_PLACES_LEAD_PROHIBITED',
    );

    // 3. Legitimate manual_entry business succeeds in saveLead
    const createdLead = await repo.saveLead(orgId, { businessId: bizManualId }, actor);
    expect(createdLead.businessId).toBe(bizManualId);
    expect(createdLead.businessName).toBe('Verified Independent Cafe');

    // 4. createBusiness rejects raw Google Places sourceId UUID before insert
    await expect(
      repo.createBusiness(
        orgId,
        {
          name: 'Direct UUID Attempt',
          category: 'Restaurants & Cafes',
          address: '10 Main Rd',
          city: 'Bengaluru',
          state: 'Karnataka',
          country: 'India',
          sourceId: gpSourceUuid,
          sourceName: 'External Feed',
        },
        actor,
      ),
    ).rejects.toThrow('GOOGLE_PLACES_STORAGE_PROHIBITED');

    // 5. Database trigger 23514 error maps cleanly to GOOGLE_PLACES_STORAGE_PROHIBITED
    simulateTriggerError = true;
    await expect(
      repo.createBusiness(
        orgId,
        {
          name: 'Trigger Guard Check',
          category: 'Restaurants & Cafes',
          address: '10 Main Rd',
          city: 'Bengaluru',
          state: 'Karnataka',
          country: 'India',
          sourceKey: 'manual_entry',
        },
        actor,
      ),
    ).rejects.toThrow('GOOGLE_PLACES_STORAGE_PROHIBITED');

    // 6. Legitimate independent business creation succeeds when DB allows it
    simulateTriggerError = false;
    const okBiz = await repo.createBusiness(
      orgId,
      {
        name: 'Legitimate Independent Shop',
        category: 'Retail Shops',
        address: '45 Main Rd',
        city: 'Bengaluru',
        state: 'Karnataka',
        country: 'India',
        sourceKey: 'manual_entry',
      },
      actor,
    );
    expect(okBiz.duplicatePrevented).toBe(false);
    expect(okBiz.business.sourceName).toBe('Field Agent Verification');
  });

  it('normalizes source_name variants (Google Places API, google_places, google-places, googleplaces) and defines hardened SECURITY DEFINER trigger in migration 0006', () => {
    // 1. TypeScript normalization parity across all Google Places source_name variants
    for (const variant of [
      'Google Places API',
      'google_places',
      'google-places',
      'googleplaces',
      'GoOgLe_PlAcEs',
    ]) {
      expect(isGooglePlacesRecord({ sourceName: variant })).toBe(true);
    }

    for (const allowed of [
      'Field Agent Verification',
      'manual_entry',
      'Public Business Website',
      'public_website',
      'Public Opening Announcement',
      'public_announcement',
      'Licensed Commercial Directory',
      'licensed_directory',
    ]) {
      expect(isGooglePlacesRecord({ sourceName: allowed })).toBe(false);
    }

    // 2. Hardened PostgreSQL 17 trigger & privilege checks in migration 0006
    const migrationPath = path.resolve(
      process.cwd(),
      '../supabase/migrations/0006_businesses_google_places_guard.sql',
    );
    const sql = fs.readFileSync(migrationPath, 'utf8');
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.prevent_google_places_business_storage\(\)/);
    expect(sql).toMatch(/SECURITY DEFINER/);
    expect(sql).toMatch(/SET search_path = pg_catalog, public/);
    expect(sql).toMatch(/pg_catalog\.regexp_replace\(/);
    expect(sql).toMatch(/pg_catalog\.lower\(NEW\.source_name\)/);
    expect(sql).toMatch(/pg_catalog\.strpos\(v_normalized_source, 'googleplaces'\) > 0/);
    expect(sql).toMatch(/SELECT bs\.key[\s\S]*FROM public\.business_sources bs/);
    expect(sql).toMatch(/v_source_key\s*=\s*'google_places'/);
    expect(sql).toMatch(
      /REVOKE ALL ON FUNCTION public\.prevent_google_places_business_storage\(\) FROM PUBLIC;/,
    );
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.prevent_google_places_business_storage\(\) FROM anon;/);
    expect(sql).toMatch(
      /REVOKE ALL ON FUNCTION public\.prevent_google_places_business_storage\(\) FROM authenticated;/,
    );
    expect(sql).not.toMatch(/GRANT\s+EXECUTE/i);
    expect(sql).toMatch(/DROP TRIGGER IF EXISTS trg_businesses_prevent_google_places ON public\.businesses;/);
    expect(sql).toMatch(/CREATE TRIGGER trg_businesses_prevent_google_places/);
    expect(sql).toMatch(/BEFORE INSERT OR UPDATE ON public\.businesses/);
    expect(sql).toMatch(/EXECUTE FUNCTION public\.prevent_google_places_business_storage\(\)/);
    expect(sql).toMatch(/GOOGLE_PLACES_STORAGE_PROHIBITED/);
  });

  it('blocks lead conversion and CSV export across Google Places source_name variants (google_places, google-places, googleplaces)', async () => {
    const { app, repository } = makeComplianceTestApp();
    const login = await invokeApp(app, 'POST', '/api/auth/login', {
      body: { email: 'orgadmin@apexpay.in', password: 'Samadhan@2026' },
    });
    const auth = { Authorization: `Bearer ${login.body.token as string}` };

    const storeInternal = (repository as unknown as {
      store: {
        state: { businesses: Array<Record<string, unknown>> };
      };
    }).store;

    const variants = ['Google Places API', 'google_places', 'google-places', 'googleplaces'];
    for (let i = 0; i < variants.length; i++) {
      const bizId = `biz_gp_variant_${i}`;
      storeInternal.state.businesses.unshift({
        id: bizId,
        organizationId: 'org_apex',
        name: `Variant Business ${i}`,
        normalizedName: `variant business ${i}`,
        category: 'Restaurants & Cafes',
        isCustomCategory: false,
        address: `${10 + i} MG Road`,
        locality: 'Indiranagar',
        district: 'Bengaluru Urban',
        city: 'Bengaluru',
        state: 'Karnataka',
        country: 'India',
        postalCode: null,
        latitude: null,
        longitude: null,
        coordinatesVerified: false,
        phone: null,
        email: null,
        website: null,
        sourceId: `src_legacy_${i}`,
        sourceName: variants[i],
        sourceReferenceUrl: null,
        externalPlaceId: null,
        discoveryDate: new Date().toISOString(),
        lastVerificationDate: new Date().toISOString(),
        discoveryState: 'newly_listed_online',
        contactVerificationStatus: 'unverified',
        isNewBusiness: true,
        isSampleData: false,
        notes: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });

      const leadRes = await invokeApp(app, 'POST', '/api/leads', {
        headers: auth,
        body: { businessId: bizId, status: 'new' },
      });
      expect(leadRes.status).toBe(400);
      expect(leadRes.body.code).toBe('GOOGLE_PLACES_LEAD_PROHIBITED');
    }

    const csvRes = await invokeApp(app, 'GET', '/api/businesses/export/csv', {
      headers: auth,
    });
    expect(csvRes.status).toBe(200);
    for (let i = 0; i < variants.length; i++) {
      expect(csvRes.text).not.toContain(`Variant Business ${i}`);
    }
  });
});
