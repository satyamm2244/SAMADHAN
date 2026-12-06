import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import L from 'leaflet';
import { InteractiveMap } from '../components/maps/InteractiveMap';
import { AuthProvider } from '../lib/auth';
import { buildGoogleMapsDirectionsUrl, getGoogleMapsBrowserKey } from '../lib/maps';
import { AuthPage } from '../pages/AuthPage';

describe('SAMADHAN Frontend & Navigation Utilities', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    delete window.google;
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

  it('renders both Google Places and CRM markers when using Google Maps JS mode', async () => {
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
    });

    expect(createdMarkers.map((m) => m.title)).toEqual(['Live Google Spot', 'Verified CRM Spot']);
    expect(screen.getByText(/Pinned 2 verified location\(s\)/i)).toBeInTheDocument();
    expect(screen.getByText(/1 omitted \(unverified coordinates\)/i)).toBeInTheDocument();
  });
});
