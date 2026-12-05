import { useCallback, useState } from 'react';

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
