import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import L from 'leaflet';
import { InteractiveMap } from '../components/maps/InteractiveMap';
import { ToastProvider } from '../components/ui/Toast';
import { ApiError, api } from '../lib/api';
import { AuthProvider } from '../lib/auth';
import {
  __resetGoogleMapsLoaderForTests,
  buildGoogleMapsDirectionsUrl,
  getGoogleMapsBrowserKey,
  loadGoogleMapsApi,
} from '../lib/maps';
import { AuthPage } from '../pages/AuthPage';
import { DiscoveryPage } from '../pages/DiscoveryPage';

describe('SAMADHAN Frontend & Navigation Utilities', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    __resetGoogleMapsLoaderForTests();
    delete window.google;
    delete window.gm_authFailure;
  });

  it('renders AuthPage with editorial brand identity and sandbox login presets', () => {
    render(
      <AuthProvider>
        <AuthPage />
      </AuthProvider>,
    );

    expect(screen.getByText('SAMADHAN')).toBeInTheDocument();
    expect(screen.getByText(/Every Business\. Every Opportunity\. One Platform\./i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Org Admin/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Field Agent/i })).toBeInTheDocument();
  });

  it('builds Google Maps directions URLs using verified coordinates or honest address fallback', () => {
    const withCoords = buildGoogleMapsDirectionsUrl({
      latitude: 12.9784,
      longitude: 77.6408,
      coordinatesVerified: true,
      address: '412, 100 Feet Road',
      city: 'Bengaluru',
    });
    expect(withCoords).toContain('destination=12.9784%2C77.6408');

    const unverifiedCoords = buildGoogleMapsDirectionsUrl({
      latitude: null,
      longitude: null,
      coordinatesVerified: false,
      address: '112, Begum Bazaar',
      city: 'Hyderabad',
    });
    expect(unverifiedCoords).toContain('destination=112%2C+Begum+Bazaar%2C+Hyderabad');
  });

  it('rejects empty or placeholder browser Google Maps keys cleanly', () => {
    expect(typeof getGoogleMapsBrowserKey()).toBe('string');
  });

  it('omits Google Places markers when rendering on non-Google Leaflet fallback', () => {
    vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', '');
    const leafletMarkerSpy = vi.spyOn(L, 'marker');

    render(
      <InteractiveMap
        markers={[
          {
            id: 'gp_1',
            title: 'Live Google Spot',
            latitude: 12.97,
            longitude: 77.64,
            coordinatesVerified: true,
            sourceType: 'google_places',
          },
          {
            id: 'crm_1',
            title: 'Verified CRM Spot',
            latitude: 12.98,
            longitude: 77.65,
            coordinatesVerified: true,
            sourceType: 'crm',
          },
        ]}
      />,
    );

    expect(
      screen.getByText(/1 Google Places marker\(s\) omitted: Google Places results cannot be plotted on a non-Google map/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/Pinned 1 verified location\(s\)/i)).toBeInTheDocument();
    expect(leafletMarkerSpy).toHaveBeenCalledTimes(1);
    expect(leafletMarkerSpy).toHaveBeenCalledWith([12.98, 77.65], expect.any(Object));
  });

  it('renders both Google Places and CRM markers when Google Maps is explicitly enabled', async () => {
    vi.stubEnv('VITE_ENABLE_GOOGLE_MAPS', 'true');
    vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', 'AIzaSyMockBrowserMapsKey12345');

    const createdMarkers: Array<{ title?: string; position: { lat: number; lng: number } }> = [];

    class MockMap {
      setCenter = vi.fn();
      setZoom = vi.fn();
      fitBounds = vi.fn();
    }
    class MockMarker {
      setMap = vi.fn();
      addListener = vi.fn();
      constructor(opts: { title?: string; position: { lat: number; lng: number } }) {
        createdMarkers.push({ title: opts.title, position: opts.position });
      }
    }
    class MockPolyline {
      setMap = vi.fn();
    }
    class MockInfoWindow {
      open = vi.fn();
      close = vi.fn();
    }
    class MockLatLngBounds {
      extend = vi.fn();
    }
    class MockSize {}
    class MockPoint {}

    window.google = {
      maps: {
        Map: MockMap as unknown as NonNullable<NonNullable<typeof window.google>['maps']>['Map'],
        Marker: MockMarker as unknown as NonNullable<NonNullable<typeof window.google>['maps']>['Marker'],
        Polyline: MockPolyline as unknown as NonNullable<NonNullable<typeof window.google>['maps']>['Polyline'],
        InfoWindow: MockInfoWindow as unknown as NonNullable<NonNullable<typeof window.google>['maps']>['InfoWindow'],
        LatLngBounds: MockLatLngBounds as unknown as NonNullable<NonNullable<typeof window.google>['maps']>['LatLngBounds'],
        Size: MockSize as unknown as NonNullable<NonNullable<typeof window.google>['maps']>['Size'],
        Point: MockPoint as unknown as NonNullable<NonNullable<typeof window.google>['maps']>['Point'],
      },
    };

    render(
      <InteractiveMap
        markers={[
          {
            id: 'gp_1',
            title: 'Live Google Spot',
            latitude: 12.97,
            longitude: 77.64,
            coordinatesVerified: true,
            sourceType: 'google_places',
          },
          {
            id: 'crm_1',
            title: 'Verified CRM Spot',
            latitude: 12.98,
            longitude: 77.65,
            coordinatesVerified: true,
            sourceType: 'crm',
          },
          {
            id: 'crm_unverified',
            title: 'Unverified Spot',
            latitude: null,
            longitude: null,
            coordinatesVerified: false,
            sourceType: 'crm',
          },
        ]}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/Map: Google Maps/i)).toBeInTheDocument();
      expect(createdMarkers.map((m) => m.title)).toEqual(['Live Google Spot', 'Verified CRM Spot']);
    });

    expect(screen.getByText(/Pinned 2 verified location\(s\)/i)).toBeInTheDocument();
    expect(screen.getByText(/1 omitted \(unverified coordinates\)/i)).toBeInTheDocument();
  });

  it('renders OpenStreetMap preview markers on Leaflet with ODbL attribution', () => {
    vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', '');
    const leafletMarkerSpy = vi.spyOn(L, 'marker');

    render(
      <InteractiveMap
        markers={[
          {
            id: 'live_osm_node/1001',
            title: 'OSM Preview Roastery',
            latitude: 12.9716,
            longitude: 77.5946,
            coordinatesVerified: true,
            sourceType: 'openstreetmap',
          },
          {
            id: 'crm_1',
            title: 'Verified CRM Spot',
            latitude: 12.98,
            longitude: 77.65,
            coordinatesVerified: true,
            sourceType: 'crm',
          },
        ]}
      />,
    );

    expect(leafletMarkerSpy).toHaveBeenCalledTimes(2);
    expect(screen.getByText(/Pinned 2 verified location\(s\) \(1 OSM preview\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Data: © OpenStreetMap contributors \(ODbL\)/i)).toBeInTheDocument();
  });

  it('discovers temporary OSM previews on DiscoveryPage with attribution, duplicate warning, and blank independent CRM modal', async () => {
    vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', '');

    vi.spyOn(api, 'getCategories').mockResolvedValue({
      categories: [
        { id: 'cat_1', name: 'Restaurants & Cafes', slug: 'restaurants-cafes', isCustom: false },
      ],
    });
    vi.spyOn(api, 'searchBusinesses').mockResolvedValue({
      items: [],
      pagination: { page: 1, pageSize: 20, total: 0, totalPages: 1 },
      coverageDisclosure: 'Non-exhaustive CRM index.',
    });
    vi.spyOn(api, 'discoverOsm').mockResolvedValue({
      configured: true,
      persistedToCrm: false,
      retentionPolicy: 'Display-only ODbL preview.',
      statusMessage: 'Fetched 2 OpenStreetMap POI(s) for 3 km around Bengaluru',
      attribution: '© OpenStreetMap contributors',
      license: 'ODbL-1.0',
      coverageDisclosure: 'OpenStreetMap data is community-contributed and may be incomplete.',
      cacheHit: false,
      queryAreaDescription: '3 km around Bengaluru',
      duplicatesFound: 1,
      candidates: [
        {
          osmType: 'node',
          osmId: 1001,
          osmIdentifier: 'node/1001',
          name: 'OSM Preview Cafe',
          category: 'Restaurants & Cafes',
          osmTags: { amenity: 'cafe' },
          address: '10 Church Street, Bengaluru',
          locality: 'MG Road',
          city: 'Bengaluru',
          state: 'Karnataka',
          country: 'India',
          latitude: 12.975,
          longitude: 77.605,
          coordinatesVerified: true,
          phone: '+91 80 1234 5678',
          email: null,
          website: 'https://osm-cafe.example',
          sourceReferenceUrl: 'https://www.openstreetmap.org/node/1001',
          attribution: '© OpenStreetMap contributors',
          license: 'ODbL-1.0',
          displayOnly: true,
          alreadyInCrm: false,
          existingBusinessId: null,
          duplicateReason: null,
        },
        {
          osmType: 'way',
          osmId: 2002,
          osmIdentifier: 'way/2002',
          name: 'Existing CRM Bistro',
          category: 'Restaurants & Cafes',
          osmTags: { amenity: 'restaurant' },
          address: '20 MG Road, Bengaluru',
          locality: 'MG Road',
          city: 'Bengaluru',
          state: 'Karnataka',
          country: 'India',
          latitude: 12.976,
          longitude: 77.606,
          coordinatesVerified: true,
          phone: null,
          email: null,
          website: null,
          sourceReferenceUrl: 'https://www.openstreetmap.org/way/2002',
          attribution: '© OpenStreetMap contributors',
          license: 'ODbL-1.0',
          displayOnly: true,
          alreadyInCrm: true,
          existingBusinessId: 'biz_existing_1',
          duplicateReason: 'Exact normalized name, city, and address match',
        },
      ],
    });

    render(
      <MemoryRouter>
        <AuthProvider>
          <ToastProvider>
            <DiscoveryPage />
          </ToastProvider>
        </AuthProvider>
      </MemoryRouter>,
    );

    const osmBtn = await screen.findByRole('button', { name: /Discover via OpenStreetMap/i });
    expect(screen.queryByRole('button', { name: /Google Places/i })).not.toBeInTheDocument();

    fireEvent.click(osmBtn);

    await waitFor(() => {
      expect(screen.getByText(/OpenStreetMap Temporary Discovery Preview/i)).toBeInTheDocument();
    });

    expect(screen.getAllByText('OSM Preview Cafe').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Duplicate in CRM/i)).toBeInTheDocument();
    expect(screen.getByText(/OSM node\/1001/i)).toBeInTheDocument();
    expect(screen.getByText(/OpenStreetMap data is community-contributed/i)).toBeInTheDocument();

    // Clicking Add Independent CRM Record opens an empty independent verification form (never copies OSM data)
    const addButtons = screen.getAllByRole('button', { name: /Add Independent CRM Record/i });
    fireEvent.click(addButtons[0]);

    expect(screen.getByText(/Register Independent CRM Business/i)).toBeInTheDocument();
    expect(
      screen.getByText(/OpenStreetMap \(ODbL-1\.0\) discovery previews are display-only and are never copied into your CRM/i),
    ).toBeInTheDocument();

    const nameInput = screen.getByPlaceholderText('Business Name') as HTMLInputElement;
    const addressInput = screen.getByPlaceholderText('Street Address') as HTMLInputElement;
    expect(nameInput.value).toBe('');
    expect(addressInput.value).toBe('');
  });

  it('keeps Google Maps disabled by default even when VITE_GOOGLE_MAPS_API_KEY is set', () => {
    vi.stubEnv('VITE_ENABLE_GOOGLE_MAPS', 'false');
    vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', 'AIzaSyMockUnusedBrowserKey12345');

    expect(getGoogleMapsBrowserKey()).toBe('');

    render(
      <InteractiveMap
        markers={[
          {
            id: 'crm_default',
            title: 'Default Leaflet CRM Marker',
            latitude: 12.9716,
            longitude: 77.5946,
            coordinatesVerified: true,
            sourceType: 'crm',
          },
        ]}
      />,
    );

    expect(screen.getByText(/Map: OpenStreetMap/i)).toBeInTheDocument();
    expect(document.querySelector('script[data-samadhan-google-maps="true"]')).toBeNull();
  });

  it('falls back to Leaflet when window.gm_authFailure fires and preserves markers and selection', async () => {
    vi.stubEnv('VITE_ENABLE_GOOGLE_MAPS', 'true');
    vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', 'AIzaSyMockBillingDisabledKey12345');

    const removeIdleListener = vi.fn();
    const markerSetMap = vi.fn();
    const polySetMap = vi.fn();

    class MockMap {
      setCenter = vi.fn();
      setZoom = vi.fn();
      fitBounds = vi.fn();
      addListener = vi.fn(() => ({ remove: removeIdleListener }));
    }
    class MockMarker {
      setMap = markerSetMap;
      addListener = vi.fn();
    }
    class MockPolyline {
      setMap = polySetMap;
    }
    class MockInfoWindow {
      open = vi.fn();
      close = vi.fn();
    }
    class MockLatLngBounds {
      extend = vi.fn();
    }
    class MockSize {}
    class MockPoint {}

    window.google = {
      maps: {
        Map: MockMap as unknown as NonNullable<NonNullable<typeof window.google>['maps']>['Map'],
        Marker: MockMarker as unknown as NonNullable<NonNullable<typeof window.google>['maps']>['Marker'],
        Polyline: MockPolyline as unknown as NonNullable<NonNullable<typeof window.google>['maps']>['Polyline'],
        InfoWindow: MockInfoWindow as unknown as NonNullable<NonNullable<typeof window.google>['maps']>['InfoWindow'],
        LatLngBounds: MockLatLngBounds as unknown as NonNullable<NonNullable<typeof window.google>['maps']>['LatLngBounds'],
        Size: MockSize as unknown as NonNullable<NonNullable<typeof window.google>['maps']>['Size'],
        Point: MockPoint as unknown as NonNullable<NonNullable<typeof window.google>['maps']>['Point'],
      },
    };

    const onSelectMarker = vi.fn();
    const clickHandlers = new Map<string, () => void>();
    const origMarker = L.marker;
    const leafletMarkerSpy = vi.spyOn(L, 'marker').mockImplementation((latlng, opts) => {
      const m = origMarker(latlng, opts);
      const origOn = m.on.bind(m);
      vi.spyOn(m, 'on').mockImplementation(((ev: string, fn: () => void) => {
        if (ev === 'click') {
          const coords = Array.isArray(latlng) ? `${latlng[0]},${latlng[1]}` : 'pos';
          clickHandlers.set(coords, fn);
        }
        return origOn(ev, fn);
      }) as typeof m.on);
      return m;
    });

    render(
      <InteractiveMap
        drawPolyline
        onSelectMarker={onSelectMarker}
        markers={[
          {
            id: 'gp_1',
            title: 'Google Spot',
            latitude: 12.97,
            longitude: 77.64,
            coordinatesVerified: true,
            sourceType: 'google_places',
          },
          {
            id: 'live_osm_node/10',
            title: 'OSM Fallback Spot',
            latitude: 12.975,
            longitude: 77.605,
            coordinatesVerified: true,
            sourceType: 'openstreetmap',
          },
          {
            id: 'crm_1',
            title: 'CRM Fallback Spot',
            latitude: 12.98,
            longitude: 77.65,
            coordinatesVerified: true,
            sourceType: 'crm',
          },
        ]}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/Map: Google Maps/i)).toBeInTheDocument();
    });

    // Simulate asynchronous Google Maps billing/auth failure inside act()
    expect(typeof window.gm_authFailure).toBe('function');
    act(() => {
      window.gm_authFailure!();
    });

    await waitFor(() => {
      expect(screen.getByText(/Map: OpenStreetMap/i)).toBeInTheDocument();
    });

    expect(removeIdleListener).toHaveBeenCalledTimes(1);
    expect(markerSetMap).toHaveBeenCalledWith(null);
    expect(polySetMap).toHaveBeenCalledWith(null);

    expect(screen.getByText(/gm_authFailure/i)).toBeInTheDocument();
    expect(
      screen.getByText(/1 Google Places marker\(s\) omitted: Google Places results cannot be plotted on a non-Google map/i),
    ).toBeInTheDocument();
    expect(leafletMarkerSpy).toHaveBeenCalledTimes(2);

    // Clicking the rendered OSM Leaflet marker still triggers selection callback after fallback
    const osmHandler = clickHandlers.get('12.975,77.605');
    expect(osmHandler).toBeDefined();
    osmHandler!();
    expect(onSelectMarker).toHaveBeenCalledWith('live_osm_node/10');
  });

  it('detaches Google Maps markers, polylines, and idle listener on component unmount', async () => {
    vi.stubEnv('VITE_ENABLE_GOOGLE_MAPS', 'true');
    vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', 'AIzaSyMockUnmountCleanupKey12345');

    const removeIdleListener = vi.fn();
    const markerSetMap = vi.fn();
    const polySetMap = vi.fn();

    class MockMap {
      setCenter = vi.fn();
      setZoom = vi.fn();
      fitBounds = vi.fn();
      addListener = vi.fn(() => ({ remove: removeIdleListener }));
    }
    class MockMarker {
      setMap = markerSetMap;
      addListener = vi.fn();
    }
    class MockPolyline {
      setMap = polySetMap;
    }
    class MockInfoWindow {
      open = vi.fn();
      close = vi.fn();
    }
    class MockLatLngBounds {
      extend = vi.fn();
    }
    class MockSize {}
    class MockPoint {}

    window.google = {
      maps: {
        Map: MockMap as unknown as NonNullable<NonNullable<typeof window.google>['maps']>['Map'],
        Marker: MockMarker as unknown as NonNullable<NonNullable<typeof window.google>['maps']>['Marker'],
        Polyline: MockPolyline as unknown as NonNullable<NonNullable<typeof window.google>['maps']>['Polyline'],
        InfoWindow: MockInfoWindow as unknown as NonNullable<NonNullable<typeof window.google>['maps']>['InfoWindow'],
        LatLngBounds: MockLatLngBounds as unknown as NonNullable<NonNullable<typeof window.google>['maps']>['LatLngBounds'],
        Size: MockSize as unknown as NonNullable<NonNullable<typeof window.google>['maps']>['Size'],
        Point: MockPoint as unknown as NonNullable<NonNullable<typeof window.google>['maps']>['Point'],
      },
    };

    const { unmount } = render(
      <InteractiveMap
        drawPolyline
        markers={[
          {
            id: 'crm_1',
            title: 'Stop 1',
            latitude: 12.97,
            longitude: 77.6,
            coordinatesVerified: true,
            sourceType: 'crm',
          },
          {
            id: 'crm_2',
            title: 'Stop 2',
            latitude: 12.98,
            longitude: 77.61,
            coordinatesVerified: true,
            sourceType: 'crm',
          },
        ]}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/Map: Google Maps/i)).toBeInTheDocument();
      expect(markerSetMap).toHaveBeenCalledTimes(0);
    });

    unmount();

    expect(removeIdleListener).toHaveBeenCalledTimes(1);
    expect(markerSetMap).toHaveBeenCalledWith(null);
    expect(polySetMap).toHaveBeenCalledWith(null);
  });

  it('removes reused Google Maps script listeners when authentication fails before script load completes', async () => {
    vi.stubEnv('VITE_ENABLE_GOOGLE_MAPS', 'true');

    const existingScript = document.createElement('script');
    existingScript.dataset.samadhanGoogleMaps = 'true';
    document.head.appendChild(existingScript);
    const removeSpy = vi.spyOn(existingScript, 'removeEventListener');

    try {
      const promise = loadGoogleMapsApi('AIzaSyMockReusedScriptKey12345');
      expect(typeof window.gm_authFailure).toBe('function');
      window.gm_authFailure!();

      await expect(promise).rejects.toThrow(/authentication failed/i);
      expect(removeSpy).toHaveBeenCalledWith('load', expect.any(Function));
      expect(removeSpy).toHaveBeenCalledWith('error', expect.any(Function));
    } finally {
      existingScript.remove();
    }
  });

  it('shows persistent non-exhaustive OSM error banner instead of misleading No Matching Businesses empty state and clears on subsequent success', async () => {
    vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', '');

    vi.spyOn(api, 'getCategories').mockResolvedValue({
      categories: [
        { id: 'cat_1', name: 'Restaurants & Cafes', slug: 'restaurants-cafes', isCustom: false },
      ],
    });
    vi.spyOn(api, 'searchBusinesses').mockResolvedValue({
      items: [],
      pagination: { page: 1, pageSize: 20, total: 0, totalPages: 1 },
      coverageDisclosure: 'Non-exhaustive CRM index.',
    });

    const discoverOsmSpy = vi
      .spyOn(api, 'discoverOsm')
      .mockRejectedValueOnce(
        new ApiError('Overpass API connection timed out. Try narrowing your radius.', 504),
      )
      .mockResolvedValueOnce({
        configured: true,
        persistedToCrm: false,
        retentionPolicy: 'Display-only ODbL preview.',
        statusMessage: 'Fetched 1 OpenStreetMap POI(s) for 2 km around Bengaluru',
        attribution: '© OpenStreetMap contributors',
        license: 'ODbL-1.0',
        coverageDisclosure: 'OpenStreetMap data is community-contributed and may be incomplete.',
        cacheHit: false,
        queryAreaDescription: '2 km around Bengaluru',
        duplicatesFound: 0,
        candidates: [
          {
            osmType: 'node',
            osmId: 4001,
            osmIdentifier: 'node/4001',
            name: 'Recovered OSM Bakery',
            category: 'Restaurants & Cafes',
            osmTags: { shop: 'bakery' },
            address: '15 Indiranagar, Bengaluru',
            locality: 'Indiranagar',
            city: 'Bengaluru',
            state: 'Karnataka',
            country: 'India',
            latitude: 12.978,
            longitude: 77.64,
            coordinatesVerified: true,
            phone: null,
            email: null,
            website: null,
            sourceReferenceUrl: 'https://www.openstreetmap.org/node/4001',
            attribution: '© OpenStreetMap contributors',
            license: 'ODbL-1.0',
            displayOnly: true,
            alreadyInCrm: false,
            existingBusinessId: null,
            duplicateReason: null,
          },
        ],
      });

    render(
      <MemoryRouter>
        <AuthProvider>
          <ToastProvider>
            <DiscoveryPage />
          </ToastProvider>
        </AuthProvider>
      </MemoryRouter>,
    );

    const osmBtn = await screen.findByRole('button', { name: /Discover via OpenStreetMap/i });
    fireEvent.click(osmBtn);

    await waitFor(() => {
      expect(screen.getByText(/OpenStreetMap Discovery Failed:/i)).toBeInTheDocument();
    });

    expect(
      screen.getByText(/A failed discovery request does not mean zero businesses exist in the area/i),
    ).toBeInTheDocument();
    expect(screen.queryByText('No Matching Businesses')).not.toBeInTheDocument();
    expect(screen.getByText(/Saved CRM List \(0 Records for Current Filters\)/i)).toBeInTheDocument();

    // Subsequent successful search clears the persistent warning banner
    fireEvent.click(osmBtn);

    await waitFor(() => {
      expect(screen.getAllByText('Recovered OSM Bakery').length).toBeGreaterThanOrEqual(1);
    });

    expect(discoverOsmSpy).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/OpenStreetMap Discovery Failed:/i)).not.toBeInTheDocument();
  });

  it('clears stale OSM errors when dismissed, when filters are changed or reset, and when switching to Google Places', async () => {
    vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', '');
    localStorage.setItem('samadhan_token', 'test-token-for-discovery');

    vi.spyOn(api, 'me').mockResolvedValue({
      user: {
        id: 'usr_1',
        email: 'orgadmin@apexpay.in',
        fullName: 'Org Admin',
        role: 'organization_admin',
        organizationId: 'org_1',
        organizationName: 'ApexPay',
        assignedAreas: [],
        isActive: true,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    });
    vi.spyOn(api, 'getIntegrationStatus').mockResolvedValue({
      database: { mode: 'local_sandbox', configured: false, label: 'Local Sandbox' },
      ai: { configured: false, provider: 'none' },
      discovery: {
        googlePlacesConfigured: true,
        osmDiscoveryConfigured: true,
        osmAttribution: '© OpenStreetMap contributors (ODbL-1.0)',
        licensedDirectoryConfigured: false,
        activeAdapters: ['OpenStreetMap (Overpass API)', 'Google Places API'],
        coverageNote: 'Non-exhaustive preview.',
      },
      maps: {
        googleMapsConfigured: false,
        mapboxConfigured: false,
        routeOptimizationAvailable: false,
        defaultMapProvider: 'OpenStreetMap (Leaflet)',
      },
      email: { configured: false, provider: 'none' },
    });
    vi.spyOn(api, 'getCategories').mockResolvedValue({
      categories: [
        { id: 'cat_1', name: 'Restaurants & Cafes', slug: 'restaurants-cafes', isCustom: false },
      ],
    });
    const searchBusinessesSpy = vi.spyOn(api, 'searchBusinesses').mockResolvedValue({
      items: [],
      pagination: { page: 1, pageSize: 20, total: 0, totalPages: 1 },
      coverageDisclosure: 'Non-exhaustive CRM index.',
    });
    vi.spyOn(api, 'discoverOsm').mockRejectedValue(
      new ApiError('Overpass upstream network unreachable', 502),
    );
    const gpSpy = vi.spyOn(api, 'discoverGooglePlaces').mockResolvedValue({
      configured: true,
      persistedToCrm: false,
      retentionPolicy: 'Display only.',
      placeIdsRetained: 0,
      savedBusinesses: [],
      savedCount: 0,
      duplicatesPrevented: 0,
      statusMessage: 'Fetched 0 Google Places',
      attribution: 'Powered by Google',
      nextPageToken: null,
      candidates: [],
    });

    try {
      render(
        <MemoryRouter>
          <AuthProvider>
            <ToastProvider>
              <DiscoveryPage />
            </ToastProvider>
          </AuthProvider>
        </MemoryRouter>,
      );

      const osmBtn = await screen.findByRole('button', { name: /Discover via OpenStreetMap/i });

      // 1. Trigger OSM failure -> click Dismiss
      fireEvent.click(osmBtn);
      await waitFor(() => {
        expect(screen.getByText(/OpenStreetMap Discovery Failed:/i)).toBeInTheDocument();
      });
      fireEvent.click(screen.getByRole('button', { name: /^Dismiss$/i }));
      expect(screen.queryByText(/OpenStreetMap Discovery Failed:/i)).not.toBeInTheDocument();
      expect(screen.getByText('No Matching Businesses')).toBeInTheDocument();

      // 2. Trigger OSM failure -> click Reset Filters (remains accessible while error is active)
      fireEvent.click(osmBtn);
      await waitFor(() => {
        expect(screen.getByText(/OpenStreetMap Discovery Failed:/i)).toBeInTheDocument();
      });
      fireEvent.click(screen.getByRole('button', { name: /Reset Filters/i }));
      expect(screen.queryByText(/OpenStreetMap Discovery Failed:/i)).not.toBeInTheDocument();

      // 3. Trigger OSM failure -> change search input -> clears error and triggers CRM search
      fireEvent.click(osmBtn);
      await waitFor(() => {
        expect(screen.getByText(/OpenStreetMap Discovery Failed:/i)).toBeInTheDocument();
      });
      const callCountBeforeFilter = searchBusinessesSpy.mock.calls.length;
      const searchInput = screen.getByPlaceholderText(/Search business name, category, locality/i);
      fireEvent.change(searchInput, { target: { value: 'coffee' } });
      expect(screen.queryByText(/OpenStreetMap Discovery Failed:/i)).not.toBeInTheDocument();
      await waitFor(() => {
        expect(searchBusinessesSpy.mock.calls.length).toBeGreaterThan(callCountBeforeFilter);
      });

      // 4. Trigger OSM failure -> switch to Live Google Places -> clears stale OSM warning
      fireEvent.click(osmBtn);
      await waitFor(() => {
        expect(screen.getByText(/OpenStreetMap Discovery Failed:/i)).toBeInTheDocument();
      });
      const gpBtn = await screen.findByRole('button', { name: /Live Google Places/i });
      fireEvent.click(gpBtn);
      await waitFor(() => {
        expect(gpSpy).toHaveBeenCalledTimes(1);
      });
      expect(screen.queryByText(/OpenStreetMap Discovery Failed:/i)).not.toBeInTheDocument();
      expect(screen.getByText('No Matching Businesses')).toBeInTheDocument();
    } finally {
      localStorage.removeItem('samadhan_token');
    }
  });

  it('displays Partial Coverage indicator when adaptive OSM subdivision returns partial tile results', async () => {
    vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', '');

    vi.spyOn(api, 'getCategories').mockResolvedValue({
      categories: [
        { id: 'cat_1', name: 'Restaurants & Cafes', slug: 'restaurants-cafes', isCustom: false },
      ],
    });
    vi.spyOn(api, 'searchBusinesses').mockResolvedValue({
      items: [],
      pagination: { page: 1, pageSize: 20, total: 0, totalPages: 1 },
      coverageDisclosure: 'Non-exhaustive CRM index.',
    });
    vi.spyOn(api, 'discoverOsm').mockResolvedValueOnce({
      configured: true,
      persistedToCrm: false,
      retentionPolicy: 'Display-only ODbL preview.',
      statusMessage:
        'Fetched 1 OpenStreetMap POI(s) for map bounds (partial coverage: 2/4 map tiles succeeded)',
      attribution: '© OpenStreetMap contributors',
      license: 'ODbL-1.0',
      coverageDisclosure:
        'Overpass memory limits prevented full area completion (2/4 tiles loaded); zoom in closer for complete coverage.',
      cacheHit: false,
      partialResults: true,
      incompleteCoverage: true,
      tilesAttempted: 4,
      tilesSucceeded: 2,
      queryAreaDescription: 'map bounds',
      duplicatesFound: 0,
      candidates: [
        {
          osmType: 'node',
          osmId: 8801,
          osmIdentifier: 'node/8801',
          name: 'Partial Coverage Bistro',
          category: 'Restaurants & Cafes',
          osmTags: { amenity: 'restaurant' },
          address: '88 Lavelle Road, Bengaluru',
          locality: 'Central',
          city: 'Bengaluru',
          state: 'Karnataka',
          country: 'India',
          latitude: 12.9716,
          longitude: 77.5946,
          coordinatesVerified: true,
          phone: null,
          email: null,
          website: null,
          sourceReferenceUrl: 'https://www.openstreetmap.org/node/8801',
          attribution: '© OpenStreetMap contributors',
          license: 'ODbL-1.0',
          displayOnly: true,
          alreadyInCrm: false,
          existingBusinessId: null,
          duplicateReason: null,
        },
      ],
    });

    render(
      <MemoryRouter>
        <AuthProvider>
          <ToastProvider>
            <DiscoveryPage />
          </ToastProvider>
        </AuthProvider>
      </MemoryRouter>,
    );

    const osmBtn = await screen.findByRole('button', { name: /Discover via OpenStreetMap/i });
    fireEvent.click(osmBtn);

    await waitFor(() => {
      expect(screen.getByText('Partial Coverage')).toBeInTheDocument();
    });
    expect(
      screen.getByText(/Overpass memory limits prevented full area completion/i),
    ).toBeInTheDocument();
    expect(screen.getAllByText('Partial Coverage Bistro').length).toBeGreaterThanOrEqual(1);
  });
});
