import { useCallback, useState } from 'react';

export interface GoogleLatLngLiteral {
  lat: number;
  lng: number;
}

export interface GoogleMapsEventListener {
  remove(): void;
}

export interface GoogleMapInstance {
  setCenter(latLng: GoogleLatLngLiteral): void;
  setZoom(zoom: number): void;
  fitBounds(bounds: GoogleLatLngBoundsInstance, padding?: number): void;
  addListener?: (eventName: string, handler: () => void) => GoogleMapsEventListener | void;
  getBounds?: () =>
    | {
        getSouthWest(): { lat(): number; lng(): number };
        getNorthEast(): { lat(): number; lng(): number };
      }
    | null
    | undefined;
  getCenter?: () => { lat(): number; lng(): number } | null | undefined;
}

export interface GoogleLatLngBoundsInstance {
  extend(latLng: GoogleLatLngLiteral): void;
}

export interface GoogleMarkerInstance {
  setMap(map: GoogleMapInstance | null): void;
  addListener(eventName: string, handler: () => void): void;
}

export interface GooglePolylineInstance {
  setMap(map: GoogleMapInstance | null): void;
}

export interface GoogleInfoWindowInstance {
  open(options: { anchor: GoogleMarkerInstance; map: GoogleMapInstance }): void;
  close(): void;
}

export interface GoogleMapsNamespace {
  importLibrary?: (name: string) => Promise<unknown>;
  Map: new (
    el: HTMLElement,
    opts: {
      center: GoogleLatLngLiteral;
      zoom: number;
      mapTypeControl?: boolean;
      streetViewControl?: boolean;
      fullscreenControl?: boolean;
      styles?: Array<Record<string, unknown>>;
    },
  ) => GoogleMapInstance;
  Marker: new (opts: {
    position: GoogleLatLngLiteral;
    map: GoogleMapInstance;
    title?: string;
    label?: { text: string; color: string; fontWeight: string; fontSize: string };
    icon?: {
      url: string;
      scaledSize?: unknown;
      anchor?: unknown;
    };
    zIndex?: number;
  }) => GoogleMarkerInstance;
  Polyline: new (opts: {
    path: GoogleLatLngLiteral[];
    geodesic?: boolean;
    strokeColor?: string;
    strokeOpacity?: number;
    strokeWeight?: number;
    map: GoogleMapInstance;
  }) => GooglePolylineInstance;
  InfoWindow: new (opts: { content: string }) => GoogleInfoWindowInstance;
  LatLngBounds: new () => GoogleLatLngBoundsInstance;
  Size: new (width: number, height: number) => unknown;
  Point: new (x: number, y: number) => unknown;
}

declare global {
  interface Window {
    google?: {
      maps?: GoogleMapsNamespace;
    };
    gm_authFailure?: () => void;
  }
}

export function isGoogleMapsEnabled(): boolean {
  return String(import.meta.env.VITE_ENABLE_GOOGLE_MAPS || '').toLowerCase() === 'true';
}

export function getGoogleMapsBrowserKey(): string {
  if (!isGoogleMapsEnabled()) return '';
  const key = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
  if (key.length < 10) return '';
  const lower = key.toLowerCase();
  if (lower.includes('placeholder') || lower.includes('your_') || lower.includes('your-')) {
    return '';
  }
  return key;
}

let googleMapsPromise: Promise<GoogleMapsNamespace> | null = null;
let googleMapsAuthFailed = false;
const authFailureListeners = new Set<() => void>();

export function subscribeGoogleMapsAuthFailure(listener: () => void): () => void {
  authFailureListeners.add(listener);
  return () => {
    authFailureListeners.delete(listener);
  };
}

export function hasGoogleMapsAuthFailed(): boolean {
  return googleMapsAuthFailed;
}

export function triggerGoogleMapsAuthFailure(): void {
  googleMapsAuthFailed = true;
  googleMapsPromise = null;
  for (const listener of authFailureListeners) {
    try {
      listener();
    } catch {
      // Ignore listener errors
    }
  }
}

export function __resetGoogleMapsLoaderForTests(): void {
  googleMapsPromise = null;
  googleMapsAuthFailed = false;
  authFailureListeners.clear();
}

function ensureAuthFailureHook(): void {
  if (typeof window === 'undefined') return;
  const current = window.gm_authFailure as ((...args: unknown[]) => void) & {
    __samadhanHooked?: boolean;
  } | undefined;
  if (current?.__samadhanHooked) return;
  const previous = current;
  const handler = (...args: unknown[]) => {
    if (typeof previous === 'function') {
      try {
        previous(...args);
      } catch {
        // Ignore previous handler errors
      }
    }
    triggerGoogleMapsAuthFailure();
  };
  (handler as typeof handler & { __samadhanHooked?: boolean }).__samadhanHooked = true;
  window.gm_authFailure = handler;
}

function isGoogleMapsReady(): boolean {
  const maps = window.google?.maps;
  return Boolean(
    maps?.Map &&
      maps?.Marker &&
      maps?.Polyline &&
      maps?.InfoWindow &&
      maps?.LatLngBounds &&
      maps?.Size &&
      maps?.Point,
  );
}

async function hydrateGoogleMapsLibraries(): Promise<GoogleMapsNamespace> {
  const maps = window.google?.maps;
  if (!maps) {
    throw new Error('Google Maps global object missing after script load');
  }
  if (typeof maps.importLibrary === 'function') {
    await Promise.all([
      maps.importLibrary('maps'),
      maps.importLibrary('core').catch(() => undefined),
      maps.importLibrary('marker').catch(() => undefined),
    ]);
  }
  // Brief bounded wait in case global namespace aliases finish hydrating asynchronously
  const deadline = Date.now() + 5_000;
  while (!isGoogleMapsReady() && Date.now() < deadline) {
    await new Promise((r) => window.setTimeout(r, 50));
  }
  if (isGoogleMapsReady() && window.google?.maps) {
    return window.google.maps;
  }
  throw new Error('Google Maps namespace unavailable after script load');
}

export function loadGoogleMapsApi(apiKey: string): Promise<GoogleMapsNamespace> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('Google Maps requires a browser DOM'));
  }

  if (!isGoogleMapsEnabled()) {
    return Promise.reject(new Error('Google Maps is disabled (VITE_ENABLE_GOOGLE_MAPS=false)'));
  }

  if (googleMapsAuthFailed) {
    return Promise.reject(new Error('Google Maps authentication failed; using OpenStreetMap fallback.'));
  }

  ensureAuthFailureHook();

  if (isGoogleMapsReady() && window.google?.maps) {
    return Promise.resolve(window.google.maps);
  }

  if (googleMapsPromise) {
    return googleMapsPromise;
  }

  googleMapsPromise = new Promise<GoogleMapsNamespace>((resolve, reject) => {
    const callbackName = '__samadhanGoogleMapsInit';
    const globalWindow = window as unknown as Record<string, unknown>;
    let settled = false;
    let cleanupListeners: (() => void) | null = null;

    const cleanup = () => {
      cleanupListeners?.();
      cleanupListeners = null;
      unsubscribeAuth();
      window.clearTimeout(timeout);
      delete globalWindow[callbackName];
    };

    const unsubscribeAuth = subscribeGoogleMapsAuthFailure(() => {
      if (settled) return;
      settled = true;
      cleanup();
      googleMapsPromise = null;
      reject(new Error('Google Maps authentication failed; using OpenStreetMap fallback.'));
    });

    const timeout = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      googleMapsPromise = null;
      reject(new Error('Google Maps JavaScript API load timed out'));
    }, 25_000);

    const finalize = () => {
      hydrateGoogleMapsLibraries()
        .then((ns) => {
          if (settled) return;
          if (googleMapsAuthFailed) {
            settled = true;
            cleanup();
            googleMapsPromise = null;
            reject(new Error('Google Maps authentication failed; using OpenStreetMap fallback.'));
            return;
          }
          settled = true;
          cleanup();
          resolve(ns);
        })
        .catch((err) => {
          if (settled) return;
          settled = true;
          cleanup();
          googleMapsPromise = null;
          reject(err instanceof Error ? err : new Error('Google Maps failed to initialize'));
        });
    };

    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[data-samadhan-google-maps="true"]',
    );
    if (existingScript) {
      if (window.google?.maps) {
        finalize();
        return;
      }
      const onExistingLoad = () => {
        cleanupListeners?.();
        cleanupListeners = null;
        finalize();
      };
      const onExistingError = () => {
        if (settled) return;
        settled = true;
        cleanup();
        googleMapsPromise = null;
        reject(new Error('Failed to load Google Maps script'));
      };
      cleanupListeners = () => {
        existingScript.removeEventListener('load', onExistingLoad);
        existingScript.removeEventListener('error', onExistingError);
      };
      existingScript.addEventListener('load', onExistingLoad);
      existingScript.addEventListener('error', onExistingError);
      return;
    }

    globalWindow[callbackName] = finalize;

    const script = document.createElement('script');
    script.dataset.samadhanGoogleMaps = 'true';
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&v=weekly&loading=async&callback=${callbackName}`;
    script.async = true;
    script.defer = true;

    script.onerror = () => {
      if (settled) return;
      settled = true;
      cleanup();
      googleMapsPromise = null;
      reject(new Error('Unable to load Google Maps JavaScript API'));
    };

    document.head.appendChild(script);
  });

  return googleMapsPromise;
}

export interface GpsPositionState {
  status: 'idle' | 'requesting' | 'granted' | 'denied' | 'unavailable';
  latitude: number | null;
  longitude: number | null;
  accuracyMeters: number | null;
  errorMessage: string | null;
  updatedAt: string | null;
}

/**
 * Requests the agent's real browser GPS location ONLY with explicit permission.
 * Never fabricates fake GPS coordinates if permission is denied or unavailable.
 */
export function useRealGeolocation() {
  const [gps, setGps] = useState<GpsPositionState>({
    status: 'idle',
    latitude: null,
    longitude: null,
    accuracyMeters: null,
    errorMessage: null,
    updatedAt: null,
  });

  const requestLocation = useCallback(() => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setGps({
        status: 'unavailable',
        latitude: null,
        longitude: null,
        accuracyMeters: null,
        errorMessage: 'Geolocation is not supported on this browser or device.',
        updatedAt: null,
      });
      return;
    }

    setGps((prev) => ({ ...prev, status: 'requesting', errorMessage: null }));

    navigator.geolocation.getCurrentPosition(
      (position) => {
        setGps({
          status: 'granted',
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracyMeters: Math.round(position.coords.accuracy),
          errorMessage: null,
          updatedAt: new Date(position.timestamp).toISOString(),
        });
      },
      (err) => {
        const denied = err.code === err.PERMISSION_DENIED;
        setGps({
          status: denied ? 'denied' : 'unavailable',
          latitude: null,
          longitude: null,
          accuracyMeters: null,
          errorMessage: denied
            ? 'Location access was denied. Enable GPS permission in your browser settings to see your live position and distance to nearby businesses.'
            : err.message || 'Unable to acquire current GPS coordinates.',
          updatedAt: null,
        });
      },
      {
        enableHighAccuracy: true,
        timeout: 12000,
        maximumAge: 30000,
      },
    );
  }, []);

  return { gps, requestLocation };
}

export function buildGoogleMapsDirectionsUrl(params: {
  latitude?: number | null;
  longitude?: number | null;
  coordinatesVerified?: boolean;
  address: string;
  city?: string;
  originLat?: number | null;
  originLng?: number | null;
}): string {
  const url = new URL('https://www.google.com/maps/dir/');
  url.searchParams.set('api', '1');

  if (
    params.coordinatesVerified &&
    params.latitude != null &&
    params.longitude != null
  ) {
    url.searchParams.set('destination', `${params.latitude},${params.longitude}`);
  } else {
    const query = [params.address, params.city].filter(Boolean).join(', ');
    url.searchParams.set('destination', query);
  }

  if (params.originLat != null && params.originLng != null) {
    url.searchParams.set('origin', `${params.originLat},${params.originLng}`);
  }

  url.searchParams.set('travelmode', 'driving');
  return url.toString();
}

export function calculateDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}
