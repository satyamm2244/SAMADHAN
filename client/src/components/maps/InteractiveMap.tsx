import { useEffect, useRef } from 'react';
import L from 'leaflet';

export interface MapMarkerItem {
  id: string;
  title: string;
  subtitle?: string;
  latitude: number | null;
  longitude: number | null;
  coordinatesVerified: boolean;
  badgeText?: string;
  isSelected?: boolean;
}

interface InteractiveMapProps {
  markers: MapMarkerItem[];
  selectedId?: string | null;
  onSelectMarker?: (id: string) => void;
  userGps?: { latitude: number; longitude: number } | null;
  heightClass?: string;
  drawPolyline?: boolean;
}

export function InteractiveMap({
  markers,
  selectedId,
  onSelectMarker,
  userGps,
  heightClass = 'h-[420px] lg:h-[560px]',
  drawPolyline = false,
}: InteractiveMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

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
    mapRef.current = map;
    layerGroupRef.current = group;

    return () => {
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();

    const validMarkers = markers.filter(
      (m) =>
        m.coordinatesVerified &&
        typeof m.latitude === 'number' &&
        typeof m.longitude === 'number',
    );

    const latLngs: L.LatLngExpression[] = [];

    for (const item of validMarkers) {
      const pos: L.LatLngExpression = [item.latitude!, item.longitude!];
      latLngs.push(pos);
      const isSelected = item.id === selectedId || item.isSelected;
      const badge = item.badgeText || '';

      const icon = L.divIcon({
        className: 'samadhan-map-pin',
        html: `<div style="
          display:flex;align-items:center;justify-content:center;
          width:${isSelected ? '36px' : '28px'};
          height:${isSelected ? '36px' : '28px'};
          border-radius:9999px;
          background:${isSelected ? '#01472e' : '#fefae0'};
          color:${isSelected ? '#fefae0' : '#01472e'};
          border:2.5px solid #01472e;
          font-weight:700;
          font-size:11px;
          box-shadow:0 8px 18px rgba(1,71,46,0.28);
          cursor:pointer;
        ">${badge || '•'}</div>`,
        iconSize: [isSelected ? 36 : 28, isSelected ? 36 : 28],
        iconAnchor: [isSelected ? 18 : 14, isSelected ? 18 : 14],
      });

      const marker = L.marker(pos, { icon });
      marker.bindTooltip(
        `<div style="font-family:Inter,sans-serif;font-size:12px;"><strong>${item.title}</strong>${item.subtitle ? `<br/><span>${item.subtitle}</span>` : ''}</div>`,
        { direction: 'top', offset: [0, -10] },
      );
      marker.on('click', () => {
        onSelectMarker?.(item.id);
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
  }, [markers, selectedId, onSelectMarker, userGps, drawPolyline]);

  const unverifiedCount = markers.filter((m) => !m.coordinatesVerified).length;

  return (
    <div className="relative overflow-hidden rounded-[2rem] border border-[#01472e]/15 bg-[#e9edc9] editorial-shadow">
      <div ref={containerRef} className={`w-full ${heightClass} z-10`} />
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#01472e]/10 bg-[#fefae0]/95 px-4 py-2 text-[11px] text-[#01472e]/80">
        <span>
          Pinned {markers.length - unverifiedCount} verified location(s)
          {unverifiedCount > 0 ? ` · ${unverifiedCount} omitted (unverified coordinates)` : ''}
        </span>
        <span className="font-semibold uppercase tracking-[0.1em]">
          {userGps ? 'Live GPS Active' : 'GPS Inactive'}
        </span>
      </div>
    </div>
  );
}
