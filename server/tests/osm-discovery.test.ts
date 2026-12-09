import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import {
  OsmOverpassAdapter,
  sanitizeOverpassKeyword,
} from '../src/integrations/discovery/osmOverpassAdapter.js';
import { invokeApp } from './helpers/invokeApp.js';

function makeOsmTestApp(overrides?: {
  disableRateLimit?: boolean;
  osmRateLimitMax?: number;
  enableGooglePlaces?: boolean;
  googlePlacesApiKey?: string;
  overpassApiUrl?: string;
  overpassFallbackUrl?: string;
}) {
  return createApp({
    storeOptions: { persistPath: null },
    disableRateLimit: overrides?.disableRateLimit ?? true,
    config: {
      port: 0,
      nodeEnv: 'test',
      corsOrigins: ['http://localhost:5173'],
      trustProxy: false,
      jwtSecret: 'test-jwt-secret-samadhan-osm-discovery',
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
      enableGooglePlaces: overrides?.enableGooglePlaces ?? false,
      googlePlacesApiKey: overrides?.googlePlacesApiKey ?? '',
      enableOsmDiscovery: true,
      overpassApiUrl: overrides?.overpassApiUrl ?? 'https://overpass-api.de/api/interpreter',
      overpassFallbackUrl: overrides?.overpassFallbackUrl ?? '',
      osmUserAgent: 'SAMADHAN-Test/1.0',
      osmMaxRadiusKm: 15,
      osmCacheTtlMs: 60_000,
      osmRateLimitWindowMs: 60_000,
      osmRateLimitMax: overrides?.osmRateLimitMax ?? 12,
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

describe('OpenStreetMap Overpass Discovery, Rate Limiting & ODbL Separation', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('keeps Google Places disabled by default even if an API key is present without ENABLE_GOOGLE_PLACES=true', async () => {
    vi.stubEnv('GOOGLE_PLACES_API_KEY', 'AIzaSyUnusedKeyWithoutOptIn12345');
    vi.stubEnv('ENABLE_GOOGLE_PLACES', '');
    const loaded = loadConfig();
    expect(loaded.enableGooglePlaces).toBe(false);

    const { app } = makeOsmTestApp({
      enableGooglePlaces: false,
      googlePlacesApiKey: 'AIzaSyUnusedKeyWithoutOptIn12345',
    });
    const login = await invokeApp(app, 'POST', '/api/auth/login', {
      body: { email: 'orgadmin@apexpay.in', password: 'Samadhan@2026' },
    });
    const auth = { Authorization: `Bearer ${login.body.token as string}` };

    const statusRes = await invokeApp(app, 'GET', '/api/integrations/status', { headers: auth });
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.discovery.googlePlacesConfigured).toBe(false);
    expect(statusRes.body.discovery.osmDiscoveryConfigured).toBe(true);

    const gpRes = await invokeApp(app, 'POST', '/api/businesses/discover/google-places', {
      headers: auth,
      body: { city: 'Bengaluru', categories: ['Restaurants & Cafes'] },
    });
    expect(gpRes.status).toBe(422);
    expect(gpRes.body.code).toBe('GOOGLE_PLACES_NOT_CONFIGURED');
  });

  it('validates bounds/radius and sanitizes Overpass QL keywords against injection', async () => {
    expect(sanitizeOverpassKeyword('cafe");out;node(1//\\')).toBe('cafe out node 1');

    const { app } = makeOsmTestApp();
    const login = await invokeApp(app, 'POST', '/api/auth/login', {
      body: { email: 'orgadmin@apexpay.in', password: 'Samadhan@2026' },
    });
    const auth = { Authorization: `Bearer ${login.body.token as string}` };

    // Oversized bounds (> 0.35 deg span) must be rejected
    const wideBounds = await invokeApp(app, 'POST', '/api/businesses/discover/osm', {
      headers: auth,
      body: {
        bounds: { south: 12.0, west: 77.0, north: 13.5, east: 78.5 },
        categories: ['Restaurants & Cafes'],
      },
    });
    expect(wideBounds.status).toBe(400);

    // Oversized radius (> 15 km) must be rejected
    const hugeRadius = await invokeApp(app, 'POST', '/api/businesses/discover/osm', {
      headers: auth,
      body: {
        city: 'Bengaluru',
        radiusKm: 50,
      },
    });
    expect(hugeRadius.status).toBe(400);

    // Injection attempt in customQuery is sanitized before building Overpass QL
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ elements: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const safeRes = await invokeApp(app, 'POST', '/api/businesses/discover/osm', {
      headers: auth,
      body: {
        bounds: { south: 12.95, west: 77.58, north: 12.99, east: 77.63 },
        customQuery: 'Bakery");out body;(',
      },
    });
    expect(safeRes.status).toBe(200);

    const sentBody = String(fetchSpy.mock.calls[0]?.[1]?.body || '');
    const decodedData = new URLSearchParams(sentBody).get('data') || '';
    expect(decodedData).toContain('(12.95000,77.58000,12.99000,77.63000)');
    expect(decodedData).not.toContain('out body');
    expect(decodedData).not.toContain('Bakery")');
  });

  it('discovers OSM nodes & ways, performs transient CRM duplicate matching, never persists OSM data, and enforces ODbL attribution', async () => {
    const { app, repository } = makeOsmTestApp();
    const login = await invokeApp(app, 'POST', '/api/auth/login', {
      body: { email: 'orgadmin@apexpay.in', password: 'Samadhan@2026' },
    });
    const auth = { Authorization: `Bearer ${login.body.token as string}` };

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          elements: [
            {
              type: 'node',
              id: 1001,
              lat: 12.9784,
              lon: 77.6408,
              tags: {
                name: 'Nandini Fresh Mart & Kirana',
                shop: 'convenience',
                'addr:street': '100 Feet Road',
                'addr:city': 'Bengaluru',
              },
            },
            {
              type: 'way',
              id: 2002,
              center: { lat: 12.9752, lon: 77.6051 },
              tags: {
                name: 'OSM Ephemeral Bookshop',
                shop: 'books',
                'addr:housenumber': '18',
                'addr:street': 'Church Street',
                'addr:city': 'Bengaluru',
                website: 'https://osm-bookshop.example.org',
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const discover1 = await invokeApp(app, 'POST', '/api/businesses/discover/osm', {
      headers: auth,
      body: {
        city: 'Bengaluru',
        categories: ['Grocery & Kirana Stores', 'Retail Shops'],
        radiusKm: 6,
      },
    });

    expect(discover1.status).toBe(200);
    expect(discover1.body.persistedToCrm).toBe(false);
    expect(discover1.body.attribution).toBe('© OpenStreetMap contributors');
    expect(discover1.body.license).toBe('ODbL-1.0');
    expect(discover1.body.coverageDisclosure).toMatch(/incomplete|not exhaustive|does not mean/i);
    expect(discover1.body.cacheHit).toBe(false);
    expect(discover1.body.duplicatesFound).toBe(1);
    expect(discover1.body.candidates).toHaveLength(2);

    const candidatesList = discover1.body.candidates as Array<Record<string, unknown>>;
    expect(candidatesList.map((c) => c.osmIdentifier)).toEqual(['way/2002', 'node/1001']);

    const dupCandidate = candidatesList.find((c) => c.osmIdentifier === 'node/1001')!;
    expect(dupCandidate.alreadyInCrm).toBe(true);
    expect(dupCandidate.existingBusinessId).toBeTruthy();

    const newCandidate = candidatesList.find((c) => c.osmIdentifier === 'way/2002')!;
    expect(newCandidate.latitude).toBe(12.9752);
    expect(newCandidate.longitude).toBe(77.6051);
    expect(newCandidate.sourceReferenceUrl).toBe('https://www.openstreetmap.org/way/2002');
    expect(newCandidate.displayOnly).toBe(true);
    expect(newCandidate.email).toBeNull();
    expect(newCandidate.alreadyInCrm).toBe(false);

    // CRM Data Separation: OSM-only candidate must NEVER appear in CRM businesses or google_place_references
    const crmSearch = await repository.searchBusinesses('org_apex', {
      query: 'OSM Ephemeral Bookshop',
    });
    expect(crmSearch).toHaveLength(0);

    const gpRefs = await repository.listGooglePlaceReferences('org_apex');
    expect(gpRefs.some((r) => r.placeId.includes('2002') || r.placeId.includes('1001'))).toBe(false);

    // Second identical request hits cache without calling upstream Overpass again
    const discover2 = await invokeApp(app, 'POST', '/api/businesses/discover/osm', {
      headers: auth,
      body: {
        city: 'Bengaluru',
        categories: ['Retail Shops', 'Grocery & Kirana Stores'],
        radiusKm: 6,
      },
    });
    expect(discover2.status).toBe(200);
    expect(discover2.body.cacheHit).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Attempting to store an OSM sourceKey or OSM identifier in POST /api/businesses is rejected
    const rejectSource = await invokeApp(app, 'POST', '/api/businesses', {
      headers: auth,
      body: {
        name: 'OSM Ephemeral Bookshop',
        category: 'Retail Shops',
        address: '18 Church Street',
        city: 'Bengaluru',
        state: 'Karnataka',
        country: 'India',
        sourceKey: 'openstreetmap',
      },
    });
    expect(rejectSource.status).toBe(400);

    const rejectOsmIdInExternal = await invokeApp(app, 'POST', '/api/businesses', {
      headers: auth,
      body: {
        name: 'OSM Ephemeral Bookshop',
        category: 'Retail Shops',
        address: '18 Church Street',
        city: 'Bengaluru',
        state: 'Karnataka',
        country: 'India',
        sourceKey: 'manual_entry',
        externalPlaceId: 'way/2002',
      },
    });
    expect(rejectOsmIdInExternal.status).toBe(400);
  });

  it('coalesces concurrent identical Overpass queries and handles timeouts and upstream 429 gracefully', async () => {
    const adapter = new OsmOverpassAdapter({ minRequestIntervalMs: 0, timeoutMs: 2000 });

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 25));
      return new Response(
        JSON.stringify({
          elements: [
            {
              type: 'node',
              id: 555,
              lat: 12.97,
              lon: 77.6,
              tags: { name: 'Coalesced Cafe', amenity: 'cafe' },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const [a, b] = await Promise.all([
      adapter.discoverLive({
        organizationId: 'org_1',
        city: 'Bengaluru',
        categories: ['Restaurants & Cafes'],
        radiusKm: 3,
      }),
      adapter.discoverLive({
        organizationId: 'org_1',
        city: 'Bengaluru',
        categories: ['Restaurants & Cafes'],
        radiusKm: 3,
      }),
    ]);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(a.candidates).toHaveLength(1);
    expect(b.candidates).toHaveLength(1);

    // Timeout handling via API route
    const { app } = makeOsmTestApp();
    const login = await invokeApp(app, 'POST', '/api/auth/login', {
      body: { email: 'orgadmin@apexpay.in', password: 'Samadhan@2026' },
    });
    const auth = { Authorization: `Bearer ${login.body.token as string}` };

    const timeoutErr = new Error('The operation timed out.');
    timeoutErr.name = 'TimeoutError';
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(timeoutErr);

    const timeoutRes = await invokeApp(app, 'POST', '/api/businesses/discover/osm', {
      headers: auth,
      body: { city: 'Mumbai', radiusKm: 2 },
    });
    expect(timeoutRes.status).toBe(504);
    expect(timeoutRes.body.code).toBe('OSM_TIMEOUT');

    // Upstream 429 handling
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('Too Many Requests', { status: 429, headers: { 'Retry-After': '30' } }),
    );
    const rateRes = await invokeApp(app, 'POST', '/api/businesses/discover/osm', {
      headers: auth,
      body: { city: 'New Delhi', radiusKm: 2 },
    });
    expect(rateRes.status).toBe(429);
    expect(rateRes.body.code).toBe('OSM_RATE_LIMITED');
  });

  it('enforces per-user/org OSM discovery rate limiting', async () => {
    const { app } = makeOsmTestApp({ disableRateLimit: false, osmRateLimitMax: 2 });
    const login = await invokeApp(app, 'POST', '/api/auth/login', {
      body: { email: 'orgadmin@apexpay.in', password: 'Samadhan@2026' },
    });
    const auth = { Authorization: `Bearer ${login.body.token as string}` };

    vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () =>
        new Response(JSON.stringify({ elements: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    );

    const r1 = await invokeApp(app, 'POST', '/api/businesses/discover/osm', {
      headers: auth,
      body: { city: 'Bengaluru', radiusKm: 2 },
    });
    const r2 = await invokeApp(app, 'POST', '/api/businesses/discover/osm', {
      headers: auth,
      body: { city: 'Mumbai', radiusKm: 2 },
    });
    const r3 = await invokeApp(app, 'POST', '/api/businesses/discover/osm', {
      headers: auth,
      body: { city: 'Hyderabad', radiusKm: 2 },
    });

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(429);
    expect(r3.body.code).toBe('OSM_RATE_LIMITED');
  });

  it('uses efficient nw bounding-box queries for radius searches and applies server-side Haversine radius filtering', async () => {
    const { app } = makeOsmTestApp();
    const login = await invokeApp(app, 'POST', '/api/auth/login', {
      body: { email: 'orgadmin@apexpay.in', password: 'Samadhan@2026' },
    });
    const auth = { Authorization: `Bearer ${login.body.token as string}` };

    // Center: 12.9716, 77.5946 with radius 2 km.
    // Corner of 2 km square bbox (~2.45 km away): 12.9875, 77.6105 -> must be filtered out by Haversine!
    // Inside 2 km circle (~0.95 km away): 12.9780, 77.6005 -> must be retained!
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          elements: [
            {
              type: 'node',
              id: 7001,
              lat: 12.978,
              lon: 77.6005,
              tags: { name: 'Inside Circle Cafe', amenity: 'cafe' },
            },
            {
              type: 'way',
              id: 7002,
              center: { lat: 12.9875, lon: 77.6105 },
              tags: { name: 'Corner Outside Radius Bistro', amenity: 'restaurant' },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const res = await invokeApp(app, 'POST', '/api/businesses/discover/osm', {
      headers: auth,
      body: {
        city: 'Bengaluru',
        centerLat: 12.9716,
        centerLng: 77.5946,
        radiusKm: 2,
        categories: ['Restaurants & Cafes'],
      },
    });

    expect(res.status).toBe(200);
    const sentBody = String(fetchSpy.mock.calls[0]?.[1]?.body || '');
    const decodedQl = new URLSearchParams(sentBody).get('data') || '';
    expect(decodedQl).toContain('nw["amenity"');
    expect(decodedQl).not.toContain('nwr[');
    expect(decodedQl).not.toContain('(around:');

    expect(res.body.candidates).toHaveLength(1);
    expect((res.body.candidates[0] as { name: string }).name).toBe('Inside Circle Cafe');
  });

  it('classifies HTTP 429, 502, 503, 504 and HTML error responses with clear error codes and performs at most one fallback attempt', async () => {
    const { app } = makeOsmTestApp();
    const login = await invokeApp(app, 'POST', '/api/auth/login', {
      body: { email: 'orgadmin@apexpay.in', password: 'Samadhan@2026' },
    });
    const auth = { Authorization: `Bearer ${login.body.token as string}` };

    // 502 capacity response -> 503 OSM_OVERPASS_BUSY
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('This Overpass API server is currently at capacity. All query workers are busy.', {
        status: 502,
        headers: { 'Content-Type': 'text/plain' },
      }),
    );
    const busy502 = await invokeApp(app, 'POST', '/api/businesses/discover/osm', {
      headers: auth,
      body: { city: 'Bengaluru', radiusKm: 1.5 },
    });
    expect(busy502.status).toBe(503);
    expect(busy502.body.code).toBe('OSM_OVERPASS_BUSY');
    expect(busy502.body.error).toMatch(/busy|capacity/i);

    // 503 unavailable -> 503 OSM_OVERPASS_BUSY
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('Service Unavailable', { status: 503 }),
    );
    const busy503 = await invokeApp(app, 'POST', '/api/businesses/discover/osm', {
      headers: auth,
      body: { city: 'Mumbai', radiusKm: 1.5 },
    });
    expect(busy503.status).toBe(503);
    expect(busy503.body.code).toBe('OSM_OVERPASS_BUSY');

    // 200 HTML OSM3S runtime error -> 502 OSM_HTML_ERROR with extracted detail
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        '<html><body><p><strong style="color:#FF0000">Error</strong>: runtime error: open64: No such file</p></body></html>',
        { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
      ),
    );
    const htmlErr = await invokeApp(app, 'POST', '/api/businesses/discover/osm', {
      headers: auth,
      body: { city: 'Hyderabad', radiusKm: 1.5 },
    });
    expect(htmlErr.status).toBe(502);
    expect(htmlErr.body.code).toBe('OSM_HTML_ERROR');
    expect(htmlErr.body.error).toMatch(/runtime error/i);

    // Configured OVERPASS_FALLBACK_URL: primary 502 triggers exactly 1 fallback attempt
    const fallbackApp = makeOsmTestApp({
      overpassFallbackUrl: 'https://fallback-overpass.example/api/interpreter',
    });
    const fbLogin = await invokeApp(fallbackApp.app, 'POST', '/api/auth/login', {
      body: { email: 'orgadmin@apexpay.in', password: 'Samadhan@2026' },
    });
    const fbAuth = { Authorization: `Bearer ${fbLogin.body.token as string}` };

    const fbSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response('All query workers are busy', { status: 502 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            elements: [
              {
                type: 'node',
                id: 8001,
                lat: 12.972,
                lon: 77.595,
                tags: { name: 'Fallback Mirror Cafe', amenity: 'cafe' },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );

    const fbSuccess = await invokeApp(fallbackApp.app, 'POST', '/api/businesses/discover/osm', {
      headers: fbAuth,
      body: { city: 'Bengaluru', radiusKm: 2, categories: ['Restaurants & Cafes'] },
    });
    expect(fbSuccess.status).toBe(200);
    expect(fbSuccess.body.fallbackUsed).toBe(true);
    expect(fbSuccess.body.candidates).toHaveLength(1);
    expect(fbSpy).toHaveBeenCalledTimes(2);
    expect(fbSpy.mock.calls[0]?.[0]).toBe('https://overpass-api.de/api/interpreter');
    expect(fbSpy.mock.calls[1]?.[0]).toBe('https://fallback-overpass.example/api/interpreter');

    // When both primary and fallback fail, never retry more than once
    const bothFailSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('Busy', { status: 502 }))
      .mockResolvedValueOnce(new Response('Fallback Busy', { status: 503 }));

    const fbFail = await invokeApp(fallbackApp.app, 'POST', '/api/businesses/discover/osm', {
      headers: fbAuth,
      body: { city: 'Mumbai', radiusKm: 2 },
    });
    expect(fbFail.status).toBe(503);
    expect(fbFail.body.code).toBe('OSM_OVERPASS_BUSY');
    expect(bothFailSpy).toHaveBeenCalledTimes(2);

    // Permanent 4xx client/query error must NOT trigger fallback attempt
    const clientErrSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('Bad Query Syntax', { status: 400 }));

    const clientErrRes = await invokeApp(fallbackApp.app, 'POST', '/api/businesses/discover/osm', {
      headers: fbAuth,
      body: { city: 'New Delhi', radiusKm: 2 },
    });
    expect(clientErrRes.status).toBe(400);
    expect(clientErrRes.body.code).toBe('OSM_CLIENT_ERROR');
    expect(clientErrSpy).toHaveBeenCalledTimes(1);
  });

  it('requests bounded headroom in dense areas so out-of-circle corner POIs do not truncate nearest in-radius results', async () => {
    const { app } = makeOsmTestApp();
    const login = await invokeApp(app, 'POST', '/api/auth/login', {
      body: { email: 'orgadmin@apexpay.in', password: 'Samadhan@2026' },
    });
    const auth = { Authorization: `Bearer ${login.body.token as string}` };

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          elements: [
            // First 2 elements sit in bbox corners (~2.45 km away > 2 km)
            {
              type: 'node',
              id: 9001,
              lat: 12.9875,
              lon: 77.6105,
              tags: { name: 'Corner Outside 1', amenity: 'cafe' },
            },
            {
              type: 'node',
              id: 9002,
              lat: 12.9557,
              lon: 77.5787,
              tags: { name: 'Corner Outside 2', amenity: 'cafe' },
            },
            // Next 3 elements sit strictly inside 2 km circle
            {
              type: 'node',
              id: 9003,
              lat: 12.981,
              lon: 77.601,
              tags: { name: 'Farther In-Radius Cafe', amenity: 'cafe' },
            },
            {
              type: 'node',
              id: 9004,
              lat: 12.9725,
              lon: 77.5955,
              tags: { name: 'Nearest In-Radius Cafe', amenity: 'cafe' },
            },
            {
              type: 'node',
              id: 9005,
              lat: 12.975,
              lon: 77.597,
              tags: { name: 'Mid In-Radius Cafe', amenity: 'cafe' },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const res = await invokeApp(app, 'POST', '/api/businesses/discover/osm', {
      headers: auth,
      body: {
        city: 'Bengaluru',
        centerLat: 12.9716,
        centerLng: 77.5946,
        radiusKm: 2,
        limit: 2,
        categories: ['Restaurants & Cafes'],
      },
    });

    expect(res.status).toBe(200);
    const sentBody = String(fetchSpy.mock.calls[0]?.[1]?.body || '');
    const decodedQl = new URLSearchParams(sentBody).get('data') || '';
    // Headroom requested (max(2*3, 2+30) = 32), never unbounded
    expect(decodedQl).toContain('out center tags 32;');
    expect(res.body.candidates).toHaveLength(2);
    expect((res.body.candidates as Array<{ name: string }>).map((c) => c.name)).toEqual([
      'Nearest In-Radius Cafe',
      'Mid In-Radius Cafe',
    ]);
  });

  it('includes fallback city/state/country context in cache key so address fallback never leaks across contexts', async () => {
    const adapter = new OsmOverpassAdapter({ minRequestIntervalMs: 0 });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            elements: [
              {
                type: 'node',
                id: 9101,
                lat: 12.972,
                lon: 77.595,
                tags: { name: 'Context Sensitive Store', shop: 'books' },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    );

    const bounds = { south: 12.96, west: 77.58, north: 12.98, east: 77.61 };
    const first = await adapter.discoverLive({
      organizationId: 'org_1',
      country: 'India',
      state: 'Karnataka',
      city: 'Bengaluru',
      bounds,
    });
    const second = await adapter.discoverLive({
      organizationId: 'org_1',
      country: 'India',
      state: 'Karnataka',
      city: 'Mysuru',
      bounds,
    });

      expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(first.cacheHit).toBe(false);
    expect(second.cacheHit).toBe(false);
    expect(first.candidates[0]?.city).toBe('Bengaluru');
    expect(second.candidates[0]?.city).toBe('Mysuru');
  });

  it('classifies undici fetch cause errors (timeout, DNS, network unreachable, reset, TLS) and logs sanitized diagnostics without leaking URLs', async () => {
    const scenarios = [
      {
        name: 'connect timeout (UND_ERR_CONNECT_TIMEOUT)',
        cause: Object.assign(new Error('Connect Timeout Error (attempted https://secret-primary.example.com/api/interpreter?token=supersecret)'), {
          code: 'UND_ERR_CONNECT_TIMEOUT',
          errno: -110,
          syscall: 'connect',
        }),
        expectedStatus: 504,
        expectedCode: 'OSM_TIMEOUT',
        expectedCategory: 'connect_timeout',
        expectedCauseCode: 'UND_ERR_CONNECT_TIMEOUT',
      },
      {
        name: 'DNS failure (ENOTFOUND)',
        cause: Object.assign(new Error('getaddrinfo ENOTFOUND secret-primary.example.com'), {
          code: 'ENOTFOUND',
          errno: -3008,
          syscall: 'getaddrinfo',
        }),
        expectedStatus: 502,
        expectedCode: 'OSM_DNS_ERROR',
        expectedCategory: 'dns_error',
        expectedCauseCode: 'ENOTFOUND',
      },
      {
        name: 'IPv6 / network unreachable (ENETUNREACH)',
        cause: Object.assign(new Error('connect ENETUNREACH 2001:db8::1:443'), {
          code: 'ENETUNREACH',
          errno: -101,
          syscall: 'connect',
        }),
        expectedStatus: 502,
        expectedCode: 'OSM_NETWORK_UNREACHABLE',
        expectedCategory: 'network_unreachable',
        expectedCauseCode: 'ENETUNREACH',
      },
      {
        name: 'connection reset (ECONNRESET)',
        cause: Object.assign(new Error('read ECONNRESET'), {
          code: 'ECONNRESET',
          errno: -104,
          syscall: 'read',
        }),
        expectedStatus: 502,
        expectedCode: 'OSM_CONNECTION_FAILED',
        expectedCategory: 'connection_failed',
        expectedCauseCode: 'ECONNRESET',
      },
      {
        name: 'TLS verification failure (UNABLE_TO_VERIFY_LEAF_SIGNATURE)',
        cause: Object.assign(new Error('unable to verify the first certificate'), {
          code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
          syscall: 'connect',
        }),
        expectedStatus: 502,
        expectedCode: 'OSM_TLS_ERROR',
        expectedCategory: 'tls_error',
        expectedCauseCode: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
      },
    ];

    for (const [idx, scenario] of scenarios.entries()) {
      const { app } = makeOsmTestApp({
        overpassApiUrl: 'https://primary-overpass.example.com/private/path?api_key=leak-me',
      });
      const login = await invokeApp(app, 'POST', '/api/auth/login', {
        body: { email: 'orgadmin@apexpay.in', password: 'Samadhan@2026' },
      });
      const auth = { Authorization: `Bearer ${login.body.token as string}` };

      const fetchError = new TypeError('fetch failed') as TypeError & { cause?: unknown };
      fetchError.cause = scenario.cause;

      vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(fetchError);
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      const res = await invokeApp(app, 'POST', '/api/businesses/discover/osm', {
        headers: auth,
        body: {
          city: `TestCity-${idx}`,
          centerLat: 12.9716 + idx * 0.01,
          centerLng: 77.5946,
          radiusKm: 2,
          categories: ['Restaurants & Cafes'],
        },
      });

      expect(res.status, scenario.name).toBe(scenario.expectedStatus);
      expect(res.body.code, scenario.name).toBe(scenario.expectedCode);
      expect(String(res.body.error), scenario.name).not.toContain('primary-overpass.example.com');
      expect(String(res.body.error), scenario.name).not.toContain('leak-me');
      expect(String(res.body.error), scenario.name).not.toContain('supersecret');

      expect(consoleErrorSpy, scenario.name).toHaveBeenCalledTimes(1);
      const [prefix, logMeta] = consoleErrorSpy.mock.calls[0] as [string, Record<string, unknown>];
      expect(prefix).toBe('[SAMADHAN OSM Overpass Error]');
      expect(logMeta.endpointHost).toBe('primary-overpass.example.com');
      expect(logMeta.errorCategory).toBe(scenario.expectedCategory);
      expect(logMeta.errorCode).toBe(scenario.expectedCode);
      expect(logMeta.causeCode).toBe(scenario.expectedCauseCode);
      expect(logMeta.syscall).toBe(scenario.cause.syscall);
      expect(logMeta.fallbackAttempted).toBe(false);
      const serializedLog = JSON.stringify(logMeta);
      expect(serializedLog).not.toContain('/private/path');
      expect(serializedLog).not.toContain('leak-me');
      expect(serializedLog).not.toContain('supersecret');

      vi.restoreAllMocks();
    }
  });

  it('attempts Overpass fallback at most once on transport errors and logs both attempts cleanly', async () => {
    const adapter = new OsmOverpassAdapter({
      overpassApiUrl: ' "https://primary.overpass.example/api/interpreter" ',
      overpassFallbackUrl: "'https://fallback.overpass.example/api/interpreter'",
      minRequestIntervalMs: 0,
    });

    const netErr = new TypeError('fetch failed') as TypeError & { cause?: unknown };
    netErr.cause = Object.assign(new Error('connect ETIMEDOUT'), {
      code: 'ETIMEDOUT',
      syscall: 'connect',
    });

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(netErr)
      .mockResolvedValueOnce(
        new Response('Server is busy', {
          status: 503,
          headers: { 'Content-Type': 'text/plain' },
        }),
      );
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const res = await adapter.discoverLive({
      organizationId: 'org_1',
      city: 'Bengaluru',
      centerLat: 12.9716,
      centerLng: 77.5946,
      radiusKm: 2,
    });

    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe('OSM_OVERPASS_BUSY');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy.mock.calls[0]?.[0]).toBe('https://primary.overpass.example/api/interpreter');
    expect(fetchSpy.mock.calls[1]?.[0]).toBe('https://fallback.overpass.example/api/interpreter');
    expect(consoleErrorSpy).toHaveBeenCalledTimes(2);

    const firstLog = consoleErrorSpy.mock.calls[0]?.[1] as Record<string, unknown>;
    const secondLog = consoleErrorSpy.mock.calls[1]?.[1] as Record<string, unknown>;
    expect(firstLog.endpointHost).toBe('primary.overpass.example');
    expect(firstLog.attempt).toBe('primary');
    expect(firstLog.fallbackAttempted).toBe(true);
    expect(secondLog.endpointHost).toBe('fallback.overpass.example');
    expect(secondLog.attempt).toBe('fallback');
    expect(secondLog.fallbackAttempted).toBe(true);
    expect(secondLog.httpStatus).toBe(503);
  });

  it('recovers via OVERPASS_FALLBACK_URL after a primary fetch transport failure and asserts exact fetch URLs', async () => {
    const adapter = new OsmOverpassAdapter({
      overpassApiUrl: 'https://primary.overpass.example/api/interpreter',
      overpassFallbackUrl: 'https://fallback.overpass.example/api/interpreter',
      minRequestIntervalMs: 0,
    });

    const connectTimeout = new TypeError('fetch failed') as TypeError & { cause?: unknown };
    connectTimeout.cause = Object.assign(new Error('Connect Timeout'), {
      code: 'UND_ERR_CONNECT_TIMEOUT',
      syscall: 'connect',
    });

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(connectTimeout)
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            elements: [
              {
                type: 'node',
                id: 9201,
                lat: 12.972,
                lon: 77.595,
                tags: { name: 'Recovered Fallback Cafe', amenity: 'cafe' },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const res = await adapter.discoverLive({
      organizationId: 'org_1',
      city: 'Bengaluru',
      centerLat: 12.9716,
      centerLng: 77.5946,
      radiusKm: 2,
      categories: ['Restaurants & Cafes'],
    });

    expect(res.ok).toBe(true);
    expect(res.fallbackUsed).toBe(true);
    expect(res.candidates).toHaveLength(1);
    expect(res.candidates[0]?.name).toBe('Recovered Fallback Cafe');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy.mock.calls[0]?.[0]).toBe('https://primary.overpass.example/api/interpreter');
    expect(fetchSpy.mock.calls[1]?.[0]).toBe('https://fallback.overpass.example/api/interpreter');
  });

  it('classifies AggregateError, nested cause.cause chains, mid-stream response.text() failures, HTTP 401/403 non-retry, and sanitizes unexpected errors', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});

    // 1. AggregateError cause (dual-stack IPv4/IPv6 network unreachable)
    const adapter1 = new OsmOverpassAdapter({ minRequestIntervalMs: 0 });
    const aggErr = new TypeError('fetch failed') as TypeError & { cause?: unknown };
    aggErr.cause = new AggregateError(
      [
        Object.assign(new Error('connect ENETUNREACH 2001:db8::1:443'), {
          code: 'ENETUNREACH',
          syscall: 'connect',
        }),
      ],
      'All promises were rejected',
    );
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(aggErr);
    const aggRes = await adapter1.discoverLive({
      organizationId: 'org_1',
      city: 'Bengaluru',
      radiusKm: 2,
    });
    expect(aggRes.ok).toBe(false);
    expect(aggRes.errorCode).toBe('OSM_NETWORK_UNREACHABLE');

    // 2. Nested cause.cause chain (TLS failure wrapped in cause chain)
    const nestedErr = new TypeError('fetch failed') as TypeError & { cause?: unknown };
    nestedErr.cause = Object.assign(new Error('socket wrapper'), {
      cause: Object.assign(new Error('Hostname/IP does not match certificate altnames'), {
        code: 'ERR_TLS_CERT_ALTNAME_INVALID',
        syscall: 'connect',
      }),
    });
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(nestedErr);
    const nestedRes = await adapter1.discoverLive({
      organizationId: 'org_1',
      city: 'Mumbai',
      radiusKm: 2,
    });
    expect(nestedRes.ok).toBe(false);
    expect(nestedRes.errorCode).toBe('OSM_TLS_ERROR');

    // 3. Mid-stream response.text() timeout/reset after HTTP 200 triggers fallback once
    const adapterFallback = new OsmOverpassAdapter({
      overpassApiUrl: 'https://primary.overpass.example/api/interpreter',
      overpassFallbackUrl: 'https://fallback.overpass.example/api/interpreter',
      minRequestIntervalMs: 0,
    });
    const streamResetErr = Object.assign(new Error('stream aborted on https://primary.overpass.example?token=secret'), {
      code: 'ECONNRESET',
      syscall: 'read',
    });
    const midStreamResponse = {
      status: 200,
      ok: true,
      headers: new Headers({ 'content-type': 'application/json' }),
      text: vi.fn().mockRejectedValueOnce(streamResetErr),
    } as unknown as Response;

    const midStreamFetchSpy = vi
      .spyOn(globalThis, 'fetch');
    midStreamFetchSpy.mockClear();
    midStreamFetchSpy
      .mockResolvedValueOnce(midStreamResponse)
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            elements: [
              {
                type: 'node',
                id: 9301,
                lat: 12.973,
                lon: 77.596,
                tags: { name: 'Recovered Stream Fallback', shop: 'bakery' },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    const midStreamRes = await adapterFallback.discoverLive({
      organizationId: 'org_1',
      city: 'Bengaluru',
      radiusKm: 2,
    });
    expect(midStreamRes.ok).toBe(true);
    expect(midStreamRes.fallbackUsed).toBe(true);
    expect(midStreamFetchSpy).toHaveBeenCalledTimes(2);
    expect(midStreamFetchSpy.mock.calls[0]?.[0]).toBe('https://primary.overpass.example/api/interpreter');
    expect(midStreamFetchSpy.mock.calls[1]?.[0]).toBe('https://fallback.overpass.example/api/interpreter');

    // Mid-stream UND_ERR_BODY_TIMEOUT without fallback -> OSM_TIMEOUT
    const bodyTimeoutErr = Object.assign(new Error('Body Timeout Error'), {
      code: 'UND_ERR_BODY_TIMEOUT',
      syscall: 'read',
    });
    const bodyTimeoutResp = {
      status: 200,
      ok: true,
      headers: new Headers({ 'content-type': 'application/json' }),
      text: vi.fn().mockRejectedValueOnce(bodyTimeoutErr),
    } as unknown as Response;
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(bodyTimeoutResp);
    const timeoutRes = await adapter1.discoverLive({
      organizationId: 'org_1',
      city: 'Hyderabad',
      radiusKm: 2,
    });
    expect(timeoutRes.ok).toBe(false);
    expect(timeoutRes.errorCode).toBe('OSM_TIMEOUT');

    // 4. HTTP 401 and 403 skip fallback completely
    for (const status of [401, 403]) {
      const authSpy = vi.spyOn(globalThis, 'fetch');
      authSpy.mockClear();
      authSpy.mockResolvedValueOnce(new Response('Denied', { status }));
      const authRes = await adapterFallback.discoverLive({
        organizationId: 'org_1',
        city: status === 401 ? 'Chennai' : 'Pune',
        centerLat: status === 401 ? 13.0827 : 18.5204,
        centerLng: status === 401 ? 80.2707 : 73.8567,
        radiusKm: 2,
      });
      expect(authRes.ok).toBe(false);
      expect(authRes.errorCode).toBe('OSM_CLIENT_ERROR');
      expect(authSpy).toHaveBeenCalledTimes(1);
    }

    // 5. Unexpected non-OsmUpstreamError never exposes raw URL/token via mapErrorToResponse
    const adapterInternal = adapter1 as unknown as {
      executeOverpassWithOptionalFallback: (ql: string) => Promise<unknown>;
    };
    vi.spyOn(adapterInternal, 'executeOverpassWithOptionalFallback').mockRejectedValueOnce(
      new Error('Unexpected crash at https://internal-secret.example/db?token=topsecret123'),
    );
    const unexpectedRes = await adapter1.discoverLive({
      organizationId: 'org_1',
      city: 'Kolkata',
      centerLat: 22.5726,
      centerLng: 88.3639,
      radiusKm: 2,
    });
    expect(unexpectedRes.ok).toBe(false);
    expect(unexpectedRes.errorCode).toBe('OSM_UPSTREAM_ERROR');
    expect(unexpectedRes.statusMessage).not.toContain('internal-secret.example');
    expect(unexpectedRes.statusMessage).not.toContain('topsecret123');
    expect(unexpectedRes.statusMessage).toMatch(/unexpected upstream error/i);
  });

  it('validates OVERPASS_API_URL and OVERPASS_FALLBACK_URL at startup and strips accidental quotes', () => {
    vi.stubEnv('OVERPASS_API_URL', '  "https://overpass-api.de/api/interpreter"  ');
    vi.stubEnv('OVERPASS_FALLBACK_URL', '');
    const cfg = loadConfig();
    expect(cfg.overpassApiUrl).toBe('https://overpass-api.de/api/interpreter');
    expect(cfg.overpassFallbackUrl).toBe('');

    vi.stubEnv('OVERPASS_API_URL', 'ftp://overpass-api.de/api/interpreter');
    expect(() => loadConfig()).toThrow(/OVERPASS_API_URL/i);

    vi.stubEnv('OVERPASS_API_URL', 'not-a-valid-url');
    expect(() => loadConfig()).toThrow(/OVERPASS_API_URL/i);

    vi.stubEnv('OVERPASS_API_URL', '"https://overpass-api.de/api/interpreter\'');
    expect(() => loadConfig()).toThrow(/OVERPASS_API_URL/i);

    vi.stubEnv('OVERPASS_API_URL', 'https://overpass-api.de/api/interpreter');
    vi.stubEnv('OVERPASS_FALLBACK_URL', 'ftp://invalid-fallback.example/api');
    expect(() => loadConfig()).toThrow(/OVERPASS_FALLBACK_URL/i);

    vi.stubEnv('OVERPASS_FALLBACK_URL', '"invalid url with spaces"');
    expect(() => loadConfig()).toThrow(/OVERPASS_FALLBACK_URL/i);
  });
});
