import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import type { OsmMapBounds } from '@samadhan/shared';
import {
  buildGoogleMapsDirectionsUrl,
  getGoogleMapsBrowserKey,
  hasGoogleMapsAuthFailed,
  isGoogleMapsEnabled,
  loadGoogleMapsApi,
  subscribeGoogleMapsAuthFailure,
  type GoogleInfoWindowInstance,
  type GoogleMapInstance,
  type GoogleMapsEventListener,
  type GoogleMapsNamespace,
  type GoogleMarkerInstance,
  type GooglePolylineInstance,
} from '../../lib/maps';

export interface MapMarkerItem {
  id: string;
  title: string;
  subtitle?: string;
  latitude: number | null;
  longitude: number | null;
  coordinatesVerified: boolean;
  badgeText?: string;
  isSelected?: boolean;
  sourceType?: 'google_places' | 'openstreetmap' | 'crm';
}

export interface MapViewportBounds extends OsmMapBounds {
  center: { lat: number; lng: number };
}

interface InteractiveMapProps {
  markers: MapMarkerItem[];
  selectedId?: string | null;
  onSelectMarker?: (id: string) => void;
  onBoundsChange?: (bounds: MapViewportBounds) => void;
  userGps?: { latitude: number; longitude: number } | null;
  heightClass?: string;
  drawPolyline?: boolean;
}

const GOOGLE_EDITORIAL_STYLE: Array<Record<string, unknown>> = [
  { elementType: 'geometry', stylers: [{ color: '#f5f2dc' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#01472e' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#fefae0' }] },
  { featureType: 'poi.park', elementType: 'geometry', stylers: [{ color: '#ccd5ae' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#ffffff' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#e9edc9' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#a3b18a' }] },
];

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildMarkerSvgDataUrl(selected: boolean): string {
  const fill = selected ? '#01472e' : '#fefae0';
  const stroke = selected ? '#ccd5ae' : '#01472e';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="38" height="38" viewBox="0 0 38 38"><circle cx="19" cy="19" r="15" fill="${fill}" stroke="${stroke}" stroke-width="3"/></svg>`;
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

export function InteractiveMap({
  markers,
  selectedId,
  onSelectMarker,
  onBoundsChange,
  userGps,
  heightClass = 'h-[420px] lg:h-[560px]',
  drawPolyline = false,
}: InteractiveMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onBoundsChangeRef = useRef(onBoundsChange);
  onBoundsChangeRef.current = onBoundsChange;
  const onSelectMarkerRef = useRef(onSelectMarker);
  onSelectMarkerRef.current = onSelectMarker;
  const lastBoundsKeyRef = useRef<string>('');

  // Google Maps refs
  const googleNsRef = useRef<GoogleMapsNamespace | null>(null);
  const googleMapRef = useRef<GoogleMapInstance | null>(null);
  const googleIdleListenerRef = useRef<GoogleMapsEventListener | null>(null);
  const googleMarkersRef = useRef<GoogleMarkerInstance[]>([]);
  const googlePolyRef = useRef<GooglePolylineInstance | null>(null);
  const googleInfoRef = useRef<GoogleInfoWindowInstance | null>(null);

  // Leaflet fallback refs
  const leafletMapRef = useRef<L.Map | null>(null);
  const leafletGroupRef = useRef<L.LayerGroup | null>(null);

  const googleEnabled = isGoogleMapsEnabled();
  const browserKey = googleEnabled ? getGoogleMapsBrowserKey() : '';
  const initialUseGoogle = Boolean(googleEnabled && browserKey && !hasGoogleMapsAuthFailed());
  const [providerMode, setProviderMode] = useState<'google_loading' | 'google' | 'leaflet'>(
    initialUseGoogle ? 'google_loading' : 'leaflet',
  );
  const [googleLoadError, setGoogleLoadError] = useState<string | null>(null);

  // 1. Initialize Google Maps (if explicitly enabled & configured) or Leaflet fallback,
  //    and fall back cleanly to Leaflet if window.gm_authFailure fires asynchronously.
  useEffect(() => {
    let cancelled = false;

    const cleanupGoogleMapResources = () => {
      googleIdleListenerRef.current?.remove();
      googleIdleListenerRef.current = null;
      for (const m of googleMarkersRef.current) m.setMap(null);
      googleMarkersRef.current = [];
      if (googlePolyRef.current) {
        googlePolyRef.current.setMap(null);
        googlePolyRef.current = null;
      }
      if (googleInfoRef.current) {
        googleInfoRef.current.close();
        googleInfoRef.current = null;
      }
      googleMapRef.current = null;
      googleNsRef.current = null;
    };

    const switchToLeafletOnAuthFailure = (reason?: string) => {
      if (cancelled) return;
      cleanupGoogleMapResources();
      lastBoundsKeyRef.current = '';
      if (containerRef.current && !leafletMapRef.current) {
        containerRef.current.innerHTML = '';
      }
      setGoogleLoadError(
        reason ||
          'Google Maps authentication or billing failed; switched to OpenStreetMap fallback.',
      );
      setProviderMode('leaflet');
    };

    const unsubscribeAuth = subscribeGoogleMapsAuthFailure(() => {
      switchToLeafletOnAuthFailure(
        'Google Maps authentication/billing failed (gm_authFailure); switched to OpenStreetMap fallback.',
      );
    });

    if (!googleEnabled || !browserKey || hasGoogleMapsAuthFailed()) {
      if (hasGoogleMapsAuthFailed() && googleEnabled && browserKey) {
        setGoogleLoadError(
          'Google Maps authentication/billing failed; using OpenStreetMap fallback.',
        );
      }
      setProviderMode('leaflet');
      return () => {
        cancelled = true;
        unsubscribeAuth();
        cleanupGoogleMapResources();
      };
    }

    setProviderMode('google_loading');
    loadGoogleMapsApi(browserKey)
      .then((gmaps) => {
        if (cancelled || !containerRef.current || hasGoogleMapsAuthFailed()) {
          if (hasGoogleMapsAuthFailed()) {
            switchToLeafletOnAuthFailure();
          }
          return;
        }
        // Tear down Leaflet if it had been mounted earlier
        if (leafletMapRef.current) {
          leafletMapRef.current.remove();
          leafletMapRef.current = null;
          leafletGroupRef.current = null;
        }
        cleanupGoogleMapResources();
        googleNsRef.current = gmaps;
        googleMapRef.current = new gmaps.Map(containerRef.current, {
          center: { lat: 12.9716, lng: 77.5946 },
          zoom: 12,
          mapTypeControl: false,
          streetViewControl: false,
          fullscreenControl: true,
          styles: GOOGLE_EDITORIAL_STYLE,
        });
        googleIdleListenerRef.current =
          googleMapRef.current.addListener?.('idle', () => {
            const gmap = googleMapRef.current;
            const b = gmap?.getBounds?.();
            const c = gmap?.getCenter?.();
            if (b && c) {
              const sw = b.getSouthWest();
              const ne = b.getNorthEast();
              const nextBounds: MapViewportBounds = {
                south: sw.lat(),
                west: sw.lng(),
                north: ne.lat(),
                east: ne.lng(),
                center: { lat: c.lat(), lng: c.lng() },
              };
              const key = `${nextBounds.south.toFixed(5)},${nextBounds.west.toFixed(5)},${nextBounds.north.toFixed(5)},${nextBounds.east.toFixed(5)}`;
              if (key === lastBoundsKeyRef.current) return;
              lastBoundsKeyRef.current = key;
              onBoundsChangeRef.current?.(nextBounds);
            }
          }) ?? null;
        setGoogleLoadError(null);
        setProviderMode('google');
      })
      .catch((err) => {
        if (cancelled) return;
        switchToLeafletOnAuthFailure(
          err instanceof Error ? err.message : 'Google Maps failed to load; using OpenStreetMap fallback.',
        );
      });

    return () => {
      cancelled = true;
      unsubscribeAuth();
      cleanupGoogleMapResources();
    };
  }, [googleEnabled, browserKey]);

  // 2. Initialize Leaflet fallback only when providerMode === 'leaflet'
  useEffect(() => {
    if (providerMode !== 'leaflet' || !containerRef.current || leafletMapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [12.9716, 77.5946],
      zoom: 12,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);

    const group = L.layerGroup().addTo(map);
    leafletMapRef.current = map;
    leafletGroupRef.current = group;

    const emitLeafletBounds = () => {
      if (typeof map.getBounds !== 'function' || typeof map.getCenter !== 'function') return;
      const b = map.getBounds();
      const c = map.getCenter();
      const nextBounds: MapViewportBounds = {
        south: b.getSouth(),
        west: b.getWest(),
        north: b.getNorth(),
        east: b.getEast(),
        center: { lat: c.lat, lng: c.lng },
      };
      const key = `${nextBounds.south.toFixed(5)},${nextBounds.west.toFixed(5)},${nextBounds.north.toFixed(5)},${nextBounds.east.toFixed(5)}`;
      if (key === lastBoundsKeyRef.current) return;
      lastBoundsKeyRef.current = key;
      onBoundsChangeRef.current?.(nextBounds);
    };

    map.on('moveend', emitLeafletBounds);
    emitLeafletBounds();

    return () => {
      map.off('moveend', emitLeafletBounds);
      map.remove();
      leafletMapRef.current = null;
      leafletGroupRef.current = null;
    };
  }, [providerMode]);

  // 3. Render markers, polyline, bounds, and GPS onto Google Maps
  useEffect(() => {
    if (providerMode !== 'google') return;
    const gmaps = googleNsRef.current;
    const map = googleMapRef.current;
    if (!gmaps || !map) return;

    for (const m of googleMarkersRef.current) m.setMap(null);
    googleMarkersRef.current = [];
    if (googlePolyRef.current) {
      googlePolyRef.current.setMap(null);
      googlePolyRef.current = null;
    }
    if (googleInfoRef.current) {
      googleInfoRef.current.close();
    }

    const validMarkers = markers.filter(
      (m) =>
        m.coordinatesVerified &&
        typeof m.latitude === 'number' &&
        typeof m.longitude === 'number',
    );

    const bounds = new gmaps.LatLngBounds();
    const path: Array<{ lat: number; lng: number }> = [];

    for (const item of validMarkers) {
      const position = { lat: item.latitude!, lng: item.longitude! };
      path.push(position);
      bounds.extend(position);

      const isSelected = item.id === selectedId || Boolean(item.isSelected);
      const size = isSelected ? 38 : 30;
      const badge = item.badgeText || '•';

      const marker = new gmaps.Marker({
        position,
        map,
        title: item.title,
        zIndex: isSelected ? 100 : 10,
        label: {
          text: badge,
          color: isSelected ? '#fefae0' : '#01472e',
          fontWeight: '700',
          fontSize: '11px',
        },
        icon: {
          url: buildMarkerSvgDataUrl(isSelected),
          scaledSize: new gmaps.Size(size, size),
          anchor: new gmaps.Point(size / 2, size / 2),
        },
      });

      const directionsHref = buildGoogleMapsDirectionsUrl({
        latitude: item.latitude,
        longitude: item.longitude,
        coordinatesVerified: true,
        address: item.subtitle || item.title,
        originLat: userGps?.latitude ?? null,
        originLng: userGps?.longitude ?? null,
      });

      const infoWindow = new gmaps.InfoWindow({
        content: `<div style="font-family:Inter,sans-serif;color:#01472e;padding:4px 2px;max-width:240px;">
          <div style="font-weight:700;font-size:13px;">${escapeHtml(item.title)}</div>
          ${item.subtitle ? `<div style="font-size:11px;margin-top:2px;opacity:0.8;">${escapeHtml(item.subtitle)}</div>` : ''}
          <a href="${escapeHtml(directionsHref)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;margin-top:6px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:#01472e;text-decoration:underline;">Get Directions</a>
        </div>`,
      });

      marker.addListener('click', () => {
        if (googleInfoRef.current) googleInfoRef.current.close();
        googleInfoRef.current = infoWindow;
        infoWindow.open({ anchor: marker, map });
        onSelectMarkerRef.current?.(item.id);
      });

      googleMarkersRef.current.push(marker);
    }

    if (drawPolyline && path.length > 1) {
      googlePolyRef.current = new gmaps.Polyline({
        path,
        geodesic: true,
        strokeColor: '#01472e',
        strokeOpacity: 0.78,
        strokeWeight: 3,
        map,
      });
    }

    if (userGps) {
      const gpsPos = { lat: userGps.latitude, lng: userGps.longitude };
      bounds.extend(gpsPos);
      const gpsMarker = new gmaps.Marker({
        position: gpsPos,
        map,
        title: 'Your Current GPS Position',
        zIndex: 200,
        label: {
          text: 'GPS',
          color: '#fefae0',
          fontWeight: '700',
          fontSize: '9px',
        },
        icon: {
          url: buildMarkerSvgDataUrl(true),
          scaledSize: new gmaps.Size(28, 28),
          anchor: new gmaps.Point(14, 14),
        },
      });
      googleMarkersRef.current.push(gpsMarker);
    }

    const totalPoints = path.length + (userGps ? 1 : 0);
    if (totalPoints === 1) {
      map.setCenter(path[0] || { lat: userGps!.latitude, lng: userGps!.longitude });
      map.setZoom(14);
    } else if (totalPoints > 1) {
      map.fitBounds(bounds, 48);
    }
  }, [providerMode, markers, selectedId, userGps, drawPolyline]);

  // 4. Render markers onto Leaflet fallback
  useEffect(() => {
    if (providerMode !== 'leaflet') return;
    const map = leafletMapRef.current;
    const group = leafletGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();

    // Policy compliance: never render Google Places content on a non-Google map
    const validMarkers = markers.filter(
      (m) =>
        m.sourceType !== 'google_places' &&
        m.coordinatesVerified &&
        typeof m.latitude === 'number' &&
        typeof m.longitude === 'number',
    );

    const latLngs: L.LatLngExpression[] = [];

    for (const item of validMarkers) {
      const pos: L.LatLngExpression = [item.latitude!, item.longitude!];
      latLngs.push(pos);
      const isSelected = item.id === selectedId || item.isSelected;
      const isOsmPreview = item.sourceType === 'openstreetmap';
      const badge = item.badgeText || (isOsmPreview ? 'OSM' : '');

      const icon = L.divIcon({
        className: 'samadhan-map-pin',
        html: `<div style="
          display:flex;align-items:center;justify-content:center;
          width:${isSelected ? '36px' : isOsmPreview ? '30px' : '28px'};
          height:${isSelected ? '36px' : isOsmPreview ? '30px' : '28px'};
          border-radius:9999px;
          background:${isSelected ? '#01472e' : isOsmPreview ? '#e9edc9' : '#fefae0'};
          color:${isSelected ? '#fefae0' : '#01472e'};
          border:${isOsmPreview ? '2px dashed #01472e' : '2.5px solid #01472e'};
          font-weight:700;
          font-size:${isOsmPreview ? '9px' : '11px'};
          box-shadow:0 8px 18px rgba(1,71,46,0.28);
          cursor:pointer;
        ">${escapeHtml(badge || '•')}</div>`,
        iconSize: [isSelected ? 36 : 28, isSelected ? 36 : 28],
        iconAnchor: [isSelected ? 18 : 14, isSelected ? 18 : 14],
      });

      const marker = L.marker(pos, { icon });
      marker.bindTooltip(
        `<div style="font-family:Inter,sans-serif;font-size:12px;"><strong>${escapeHtml(item.title)}</strong>${item.subtitle ? `<br/><span>${escapeHtml(item.subtitle)}</span>` : ''}</div>`,
        { direction: 'top', offset: [0, -10] },
      );
      marker.on('click', () => {
        onSelectMarkerRef.current?.(item.id);
      });
      marker.addTo(group);
    }

    if (drawPolyline && latLngs.length > 1) {
      L.polyline(latLngs, {
        color: '#01472e',
        weight: 3,
        dashArray: '8 6',
        opacity: 0.75,
      }).addTo(group);
    }

    if (userGps) {
      const gpsPos: L.LatLngExpression = [userGps.latitude, userGps.longitude];
      latLngs.push(gpsPos);
      const gpsIcon = L.divIcon({
        className: 'samadhan-map-pin',
        html: `<div style="
          width:18px;height:18px;border-radius:9999px;
          background:#01472e;border:3px solid #ccd5ae;
          box-shadow:0 0 0 6px rgba(1,71,46,0.22);
        "></div>`,
        iconSize: [18, 18],
        iconAnchor: [9, 9],
      });
      L.marker(gpsPos, { icon: gpsIcon })
        .bindTooltip('Your Current GPS Position')
        .addTo(group);
    }

    if (latLngs.length === 1) {
      map.setView(latLngs[0], 14);
    } else if (latLngs.length > 1) {
      const bounds = L.latLngBounds(latLngs);
      map.fitBounds(bounds, { padding: [36, 36], maxZoom: 15 });
    }
  }, [providerMode, markers, selectedId, userGps, drawPolyline]);

  const googleOmittedOnFallback =
    providerMode === 'leaflet'
      ? markers.filter((m) => m.sourceType === 'google_places' && m.coordinatesVerified).length
      : 0;
  const osmPreviewCount = markers.filter(
    (m) => m.sourceType === 'openstreetmap' && m.coordinatesVerified,
  ).length;
  const unverifiedCount = markers.filter((m) => !m.coordinatesVerified).length;
  const pinnedCount = Math.max(0, markers.length - unverifiedCount - googleOmittedOnFallback);

  return (
    <div className="relative overflow-hidden rounded-[2rem] border border-[#01472e]/15 bg-[#e9edc9] editorial-shadow">
      <div ref={containerRef} className={`w-full ${heightClass} z-10`} />
      {googleLoadError && (
        <div className="border-t border-[#7c2d12]/25 bg-[#fefae0] px-4 py-1.5 text-[11px] text-[#7c2d12]">
          {googleLoadError}
        </div>
      )}
      {googleOmittedOnFallback > 0 && (
        <div className="border-t border-[#7c2d12]/25 bg-[#fefae0] px-4 py-1.5 text-[11px] text-[#7c2d12]">
          {googleOmittedOnFallback} Google Places marker(s) omitted: Google Places results cannot be plotted on a non-Google map.
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#01472e]/10 bg-[#fefae0]/95 px-4 py-2 text-[11px] text-[#01472e]/80">
        <span>
          Pinned {pinnedCount} verified location(s)
          {osmPreviewCount > 0 ? ` (${osmPreviewCount} OSM preview)` : ''}
          {unverifiedCount > 0 ? ` · ${unverifiedCount} omitted (unverified coordinates)` : ''}
        </span>
        <span className="font-semibold uppercase tracking-[0.1em]">
          {providerMode === 'google'
            ? 'Map: Google Maps'
            : providerMode === 'google_loading'
              ? 'Loading Google Maps...'
              : 'Map: OpenStreetMap'}
          {osmPreviewCount > 0 ? ' · Data: © OpenStreetMap contributors (ODbL)' : ''}
          {' · '}
          {userGps ? 'Live GPS Active' : 'GPS Inactive'}
        </span>
      </div>
    </div>
  );
}
