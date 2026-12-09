import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  BookmarkPlus,
  Download,
  ExternalLink,
  Filter,
  List,
  Map as MapIcon,
  MapPin,
  Navigation,
  Plus,
  Search,
  X,
} from 'lucide-react';
import {
  GEOGRAPHY_PRESETS,
  type BusinessCategory,
  type BusinessWithOperationalContext,
  type OsmDiscoveryCandidate,
} from '@samadhan/shared';
import { InteractiveMap, type MapViewportBounds } from '../components/maps/InteractiveMap';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { DataStateBanner } from '../components/ui/DataStateBanner';
import { EmptyState } from '../components/ui/EmptyState';
import { Skeleton } from '../components/ui/Skeleton';
import { StatusPill } from '../components/ui/StatusPill';
import { useToast } from '../components/ui/Toast';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { buildGoogleMapsDirectionsUrl, useRealGeolocation } from '../lib/maps';

type IndependentSourceKey =
  | 'manual_entry'
  | 'public_website'
  | 'public_announcement'
  | 'licensed_directory';

interface LiveGoogleCandidate {
  id: string;
  name: string;
  category: string;
  address: string;
  city: string;
  state: string;
  country: string;
  latitude: number | null;
  longitude: number | null;
  coordinatesVerified: boolean;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  sourceReferenceUrl?: string | null;
  externalPlaceId?: string | null;
  alreadyInCrm?: boolean;
  existingBusinessId?: string | null;
}

interface LiveOsmCandidate extends OsmDiscoveryCandidate {
  id: string;
}

export function DiscoveryPage() {
  const { user, integrationStatus } = useAuth();
  const { notify } = useToast();
  const { gps, requestLocation } = useRealGeolocation();

  const [businesses, setBusinesses] = useState<BusinessWithOperationalContext[]>([]);
  const [liveOsmCandidates, setLiveOsmCandidates] = useState<LiveOsmCandidate[]>([]);
  const [osmAttribution, setOsmAttribution] = useState<string>('© OpenStreetMap contributors');
  const [osmCoverageNote, setOsmCoverageNote] = useState<string>('');
  const [osmAreaDescription, setOsmAreaDescription] = useState<string>('');
  const [osmCacheHit, setOsmCacheHit] = useState<boolean>(false);
  const [osmPartialResults, setOsmPartialResults] = useState<boolean>(false);
  const [discoveringOsm, setDiscoveringOsm] = useState(false);
  const [osmError, setOsmError] = useState<string | null>(null);
  const [mapBounds, setMapBounds] = useState<MapViewportBounds | null>(null);

  const [liveGoogleCandidates, setLiveGoogleCandidates] = useState<LiveGoogleCandidate[]>([]);
  const [liveGoogleAttribution, setLiveGoogleAttribution] = useState<string>('Powered by Google');
  const [loadingPlaceDetailId, setLoadingPlaceDetailId] = useState<string | null>(null);
  const [categories, setCategories] = useState<BusinessCategory[]>([]);
  const [coverageNote, setCoverageNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [discoveringLive, setDiscoveringLive] = useState(false);
  const [googleNextPageToken, setGoogleNextPageToken] = useState<string | null>(null);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);

  // Filters
  const [query, setQuery] = useState('');
  const [selectedCountries, setSelectedCountries] = useState<string[]>([]);
  const [selectedStates, setSelectedStates] = useState<string[]>([]);
  const [selectedCities, setSelectedCities] = useState<string[]>([]);
  const [selectedLocalities, setSelectedLocalities] = useState<string[]>([]);
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [customCategoryInput, setCustomCategoryInput] = useState('');
  const [onlyNew, setOnlyNew] = useState(false);
  const [onlyExisting, setOnlyExisting] = useState(false);
  const [hasEmail, setHasEmail] = useState(false);
  const [notContacted, setNotContacted] = useState(false);
  const [radiusKm, setRadiusKm] = useState<string>('');
  const [showFilters, setShowFilters] = useState(false);

  // View & Selection
  const [mobileView, setMobileView] = useState<'list' | 'map'>('list');
  const [selectedBizId, setSelectedBizId] = useState<string | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [pendingExternalPlaceId, setPendingExternalPlaceId] = useState<string | null>(null);
  const [pendingVerificationNotice, setPendingVerificationNotice] = useState<
    'google_places' | 'openstreetmap' | null
  >(null);

  // New Business Form (independently sourced / manually entered CRM record)
  const [newBiz, setNewBiz] = useState({
    name: '',
    category: 'Grocery & Kirana Stores',
    customCategory: '',
    address: '',
    locality: '',
    city: 'Bengaluru',
    state: 'Karnataka',
    country: 'India',
    phone: '',
    email: '',
    website: '',
    sourceKey: 'manual_entry' as IndependentSourceKey,
    sourceReferenceUrl: '',
  });
  const [creating, setCreating] = useState(false);

  const loadCategories = useCallback(async () => {
    try {
      const res = await api.getCategories();
      setCategories(res.categories);
    } catch {
      // Ignore
    }
  }, []);

  const fetchBusinesses = useCallback(async () => {
    setLoading(true);
    try {
      const cityCenter =
        selectedCities.length === 1
          ? GEOGRAPHY_PRESETS.find((g) => g.city === selectedCities[0])?.center
          : undefined;

      const lat = gps.status === 'granted' ? gps.latitude ?? undefined : cityCenter?.lat;
      const lng = gps.status === 'granted' ? gps.longitude ?? undefined : cityCenter?.lng;

      const res = await api.searchBusinesses({
        q: query,
        countries: selectedCountries.join(','),
        states: selectedStates.join(','),
        cities: selectedCities.join(','),
        localities: selectedLocalities.join(','),
        categories: selectedCategories.join(','),
        onlyNew,
        onlyExisting,
        hasEmail,
        notContacted,
        radiusKm: radiusKm ? Number(radiusKm) : undefined,
        lat: radiusKm ? lat : undefined,
        lng: radiusKm ? lng : undefined,
        page,
        pageSize: 20,
      });
      setBusinesses(res.items);
      setTotal(res.pagination.total);
      setCoverageNote(res.coverageDisclosure);
      if (res.items.length > 0) {
        setSelectedBizId((prev) => prev || res.items[0].id);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load businesses', 'error');
    } finally {
      setLoading(false);
    }
  }, [
    query,
    selectedCountries,
    selectedStates,
    selectedCities,
    selectedLocalities,
    selectedCategories,
    onlyNew,
    onlyExisting,
    hasEmail,
    notContacted,
    radiusKm,
    gps.status,
    gps.latitude,
    gps.longitude,
    page,
    notify,
  ]);

  useEffect(() => {
    void loadCategories();
  }, [loadCategories]);

  useEffect(() => {
    void fetchBusinesses();
  }, [fetchBusinesses]);

  const toggleSelection = (list: string[], setList: (v: string[]) => void, value: string) => {
    setOsmError(null);
    setPage(1);
    setList(list.includes(value) ? list.filter((i) => i !== value) : [...list, value]);
  };

  function handleResetFilters() {
    setOsmError(null);
    setPage(1);
    setQuery('');
    setSelectedCountries([]);
    setSelectedStates([]);
    setSelectedCities([]);
    setSelectedLocalities([]);
    setSelectedCategories([]);
    setOnlyNew(false);
    setOnlyExisting(false);
    setHasEmail(false);
    setNotContacted(false);
    setRadiusKm('');
  }

  async function handleAddCustomCategory() {
    const trimmed = customCategoryInput.trim();
    if (trimmed.length < 2) return;
    try {
      await api.addCustomCategory(trimmed);
      await loadCategories();
      if (!selectedCategories.includes(trimmed)) {
        setOsmError(null);
        setSelectedCategories((prev) => [...prev, trimmed]);
      }
      setCustomCategoryInput('');
      notify(`Added custom category "${trimmed}"`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to add category', 'error');
    }
  }

  async function handleSaveLead(biz: BusinessWithOperationalContext) {
    try {
      await api.saveLead({ businessId: biz.id, status: 'new' });
      notify(`Saved "${biz.name}" to Leads`, 'success');
      void fetchBusinesses();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save lead', 'error');
    }
  }

  function openIndependentAddModal(
    placeId?: string | null,
    promptSource?: 'google_places' | 'openstreetmap' | null,
  ) {
    // ODbL & Google Places compliance: never copy third-party directory fields into CRM form
    setPendingExternalPlaceId(promptSource === 'openstreetmap' ? null : placeId || null);
    setPendingVerificationNotice(promptSource ?? (placeId ? 'google_places' : null));
    setNewBiz({
      name: '',
      category: selectedCategories[0] || 'Grocery & Kirana Stores',
      customCategory: '',
      address: '',
      locality: selectedLocalities[0] || '',
      city: selectedCities[0] || 'Bengaluru',
      state: selectedStates[0] || 'Karnataka',
      country: selectedCountries[0] || 'India',
      phone: '',
      email: '',
      website: '',
      sourceKey: 'manual_entry',
      sourceReferenceUrl: '',
    });
    setShowCreateModal(true);
  }

  async function handleCreateBusiness(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    try {
      const finalCategory = newBiz.customCategory.trim() || newBiz.category;
      const res = await api.createBusiness({
        name: newBiz.name,
        category: finalCategory,
        isCustomCategory: Boolean(newBiz.customCategory.trim()),
        address: newBiz.address,
        locality: newBiz.locality,
        city: newBiz.city,
        state: newBiz.state,
        country: newBiz.country,
        phone: newBiz.phone || null,
        email: newBiz.email || null,
        website: newBiz.website || null,
        sourceKey: newBiz.sourceKey,
        sourceReferenceUrl: newBiz.sourceReferenceUrl.trim() || null,
        externalPlaceId: pendingExternalPlaceId || null,
        discoveryState: 'newly_listed_online',
      });
      if (res.duplicatePrevented) {
        notify(res.message || 'Duplicate business prevented.', 'info');
      } else {
        notify(`Registered independent CRM record "${res.business.name}"`, 'success');
      }
      setShowCreateModal(false);
      setPendingExternalPlaceId(null);
      setPendingVerificationNotice(null);
      setNewBiz({
        name: '',
        category: 'Grocery & Kirana Stores',
        customCategory: '',
        address: '',
        locality: '',
        city: 'Bengaluru',
        state: 'Karnataka',
        country: 'India',
        phone: '',
        email: '',
        website: '',
        sourceKey: 'manual_entry',
        sourceReferenceUrl: '',
      });
      void loadCategories();
      void fetchBusinesses();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Failed to create business', 'error');
    } finally {
      setCreating(false);
    }
  }

  async function handleOsmSearch(options: { useMapBounds?: boolean } = {}) {
    setOsmError(null);
    setOsmPartialResults(false);
    setDiscoveringOsm(true);
    try {
      const targetCity = selectedCities[0] || 'Bengaluru';
      const geoPreset = GEOGRAPHY_PRESETS.find((g) => g.city === targetCity) || GEOGRAPHY_PRESETS[0];
      const useGps =
        gps.status === 'granted' && gps.latitude != null && gps.longitude != null;

      const boundsPayload =
        options.useMapBounds && mapBounds
          ? {
              south: mapBounds.south,
              west: mapBounds.west,
              north: mapBounds.north,
              east: mapBounds.east,
            }
          : null;

      const res = await api.discoverOsm({
        country: selectedCountries[0] || geoPreset.country,
        state: selectedStates[0] || geoPreset.state,
        city: targetCity,
        locality: selectedLocalities[0] || null,
        categories: selectedCategories,
        customQuery: query.trim() || undefined,
        centerLat: boundsPayload ? null : useGps ? gps.latitude : geoPreset.center.lat,
        centerLng: boundsPayload ? null : useGps ? gps.longitude : geoPreset.center.lng,
        radiusKm: radiusKm ? Math.min(15, Math.max(0.5, Number(radiusKm))) : 3,
        bounds: boundsPayload,
        limit: 30,
      });

      setOsmAttribution(res.attribution || '© OpenStreetMap contributors');
      setOsmCoverageNote(res.coverageDisclosure);
      setOsmAreaDescription(res.queryAreaDescription);
      setOsmCacheHit(res.cacheHit);
      setOsmPartialResults(Boolean(res.partialResults || res.incompleteCoverage));

      const items: LiveOsmCandidate[] = res.candidates.map((c) => ({
        ...c,
        id: `live_osm_${c.osmIdentifier}`,
      }));
      setLiveOsmCandidates(items);
      if (items.length > 0) {
        setSelectedBizId(items[0].id);
      }

      notify(
        `${res.statusMessage} · ${res.attribution} (${res.license})`,
        items.length > 0 ? 'success' : 'info',
      );
    } catch (err) {
      const message =
        err instanceof ApiError ? err.message : 'OpenStreetMap discovery failed';
      setLiveOsmCandidates([]);
      setOsmPartialResults(false);
      setOsmError(message);
      notify(message, 'error');
    } finally {
      setDiscoveringOsm(false);
    }
  }

  async function handleGooglePlacesSearch(nextToken?: string | null) {
    setOsmError(null);
    setDiscoveringLive(true);
    try {
      const targetCity = selectedCities[0] || 'Bengaluru';
      const geoPreset = GEOGRAPHY_PRESETS.find((g) => g.city === targetCity) || GEOGRAPHY_PRESETS[0];
      const useNearby = gps.status === 'granted' && gps.latitude != null && gps.longitude != null && Boolean(radiusKm);
      const res = await api.discoverGooglePlaces({
        mode: useNearby ? 'nearby' : 'text',
        country: selectedCountries[0] || geoPreset.country,
        state: selectedStates[0] || geoPreset.state,
        city: targetCity,
        locality: selectedLocalities[0] || null,
        categories: selectedCategories,
        includeAllCategories: selectedCategories.length === 0,
        centerLat: useNearby ? gps.latitude : geoPreset.center.lat,
        centerLng: useNearby ? gps.longitude : geoPreset.center.lng,
        radiusKm: radiusKm ? Number(radiusKm) : 5,
        pageToken: nextToken || null,
        saveToRegistry: false,
      });
      setGoogleNextPageToken(res.nextPageToken);
      setLiveGoogleAttribution(res.attribution || 'Powered by Google');
      const liveItems: LiveGoogleCandidate[] = res.candidates.map((c, idx) => ({
        ...c,
        id: c.externalPlaceId ? `live_gp_${c.externalPlaceId}` : `live_gp_${idx}_${Date.now()}`,
      }));
      setLiveGoogleCandidates(liveItems);
      if (liveItems.length > 0) {
        setSelectedBizId(liveItems[0].id);
      }
      notify(
        `${res.statusMessage} (display-only preview; ${res.placeIdsRetained ?? liveItems.length} Place ID(s) referenced) · ${res.attribution}`,
        'success',
      );
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Google Places discovery failed', 'error');
    } finally {
      setDiscoveringLive(false);
    }
  }

  async function handleLoadGooglePlaceDetails(item: LiveGoogleCandidate) {
    if (!item.externalPlaceId) return;
    setLoadingPlaceDetailId(item.id);
    try {
      const res = await api.getGooglePlaceDetails(item.externalPlaceId);
      if (res.candidate) {
        setLiveGoogleCandidates((prev) =>
          prev.map((c) =>
            c.id === item.id
              ? {
                  ...c,
                  ...res.candidate!,
                  id: item.id,
                }
              : c,
          ),
        );
        notify(`Refreshed live place details (${res.attribution || 'Powered by Google'})`, 'success');
      }
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Unable to fetch Place Details', 'error');
    } finally {
      setLoadingPlaceDetailId(null);
    }
  }

  async function handleExportCsv() {
    try {
      const token = localStorage.getItem('samadhan_token');
      const exportUrl = api.exportBusinessesCsvUrl({
        q: query,
        countries: selectedCountries.join(','),
        states: selectedStates.join(','),
        cities: selectedCities.join(','),
        localities: selectedLocalities.join(','),
        categories: selectedCategories.join(','),
        onlyNew,
        onlyExisting,
        hasEmail,
        notContacted,
      });
      const res = await fetch(exportUrl, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || 'CSV export failed');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'samadhan-businesses.csv';
      a.click();
      URL.revokeObjectURL(url);
      notify('Exported CSV report', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Export unavailable', 'error');
    }
  }

  const selectedBusiness = useMemo(
    () => businesses.find((b) => b.id === selectedBizId) ?? null,
    [businesses, selectedBizId],
  );

  const selectedLiveGoogle = useMemo(
    () => liveGoogleCandidates.find((c) => c.id === selectedBizId) ?? null,
    [liveGoogleCandidates, selectedBizId],
  );

  const selectedLiveOsm = useMemo(
    () => liveOsmCandidates.find((c) => c.id === selectedBizId) ?? null,
    [liveOsmCandidates, selectedBizId],
  );

  const mapMarkers = useMemo(
    () => [
      ...liveOsmCandidates.map((c) => ({
        id: c.id,
        title: c.name,
        subtitle: `${c.category} · ${c.city || c.locality || 'OpenStreetMap'} (${osmAttribution} · ODbL)`,
        latitude: c.latitude,
        longitude: c.longitude,
        coordinatesVerified: c.coordinatesVerified,
        badgeText: 'OSM',
        sourceType: 'openstreetmap' as const,
      })),
      ...liveGoogleCandidates.map((c) => ({
        id: c.id,
        title: c.name,
        subtitle: `${c.category} · ${c.city} (${liveGoogleAttribution})`,
        latitude: c.latitude,
        longitude: c.longitude,
        coordinatesVerified: c.coordinatesVerified,
        sourceType: 'google_places' as const,
      })),
      ...businesses.map((b) => ({
        id: b.id,
        title: b.name,
        subtitle: `${b.category} · ${b.city}`,
        latitude: b.latitude,
        longitude: b.longitude,
        coordinatesVerified: b.coordinatesVerified,
        sourceType: 'crm' as const,
      })),
    ],
    [liveOsmCandidates, osmAttribution, liveGoogleCandidates, liveGoogleAttribution, businesses],
  );

  const availableCountries = useMemo(
    () => Array.from(new Set(GEOGRAPHY_PRESETS.map((g) => g.country))),
    [],
  );
  const availableStates = useMemo(
    () => Array.from(new Set(GEOGRAPHY_PRESETS.map((g) => g.state))),
    [],
  );
  const availableCities = useMemo(
    () => GEOGRAPHY_PRESETS.map((g) => g.city),
    [],
  );
  const availableLocalities = useMemo(
    () =>
      GEOGRAPHY_PRESETS.filter(
        (g) => selectedCities.length === 0 || selectedCities.includes(g.city),
      ).flatMap((g) => g.localities),
    [selectedCities],
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#01472e]/70">
            Universal Business Intelligence
          </p>
          <h1 className="font-display text-4xl uppercase sm:text-5xl">Business Discovery</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            size="sm"
            loading={discoveringOsm}
            icon={<Search className="h-3.5 w-3.5" />}
            onClick={() => handleOsmSearch({ useMapBounds: false })}
          >
            Discover via OpenStreetMap
          </Button>
          {mapBounds && (
            <Button
              variant="outline"
              size="sm"
              loading={discoveringOsm}
              onClick={() => handleOsmSearch({ useMapBounds: true })}
            >
              Search This Map Area
            </Button>
          )}
          {integrationStatus?.discovery.googlePlacesConfigured && (
            <Button
              variant="secondary"
              size="sm"
              loading={discoveringLive}
              onClick={() => handleGooglePlacesSearch(null)}
              title="Search live Google Places API (New)"
            >
              Live Google Places
            </Button>
          )}
          {googleNextPageToken && integrationStatus?.discovery.googlePlacesConfigured && (
            <Button
              variant="outline"
              size="sm"
              loading={discoveringLive}
              onClick={() => handleGooglePlacesSearch(googleNextPageToken)}
            >
              Next Places Page
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            icon={<MapPin className="h-3.5 w-3.5" />}
            onClick={requestLocation}
          >
            {gps.status === 'granted' ? 'GPS Active' : 'Use My GPS'}
          </Button>
          {user && user.role !== 'field_agent' && (
            <Button
              variant="outline"
              size="sm"
              icon={<Download className="h-3.5 w-3.5" />}
              onClick={handleExportCsv}
            >
              Export CSV
            </Button>
          )}
          <Button
            size="sm"
            icon={<Plus className="h-3.5 w-3.5" />}
            onClick={() => openIndependentAddModal(null)}
          >
            Add Business
          </Button>
        </div>
      </div>

      {coverageNote && (
        <DataStateBanner
          tone="info"
          title="Coverage & Data Integrity"
          description={coverageNote}
        />
      )}

      {gps.status === 'denied' && (
        <DataStateBanner
          tone="warning"
          title="Location Permission Denied"
          description={
            gps.errorMessage ||
            'GPS permission was denied. Radius search will use selected city center when available.'
          }
        />
      )}

      {/* Search & Filter Bar */}
      <Card tone="olive" className="p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[#01472e]/60" />
            <input
              type="search"
              value={query}
              onChange={(e) => {
                setOsmError(null);
                setPage(1);
                setQuery(e.target.value);
              }}
              placeholder="Search business name, category, locality, or address..."
              className="w-full rounded-full border border-[#01472e]/20 bg-[#fefae0] py-3 pl-11 pr-4 text-sm focus:border-[#01472e] focus:outline-none"
            />
          </div>
          <Button
            variant={showFilters ? 'primary' : 'secondary'}
            onClick={() => setShowFilters((s) => !s)}
            icon={<Filter className="h-4 w-4" />}
          >
            Filters ({selectedCities.length + selectedCategories.length + selectedLocalities.length})
          </Button>
        </div>

        {/* Quick Boolean Filter Chips */}
        <div className="mt-3 flex flex-wrap gap-2">
          {[
            {
              label: 'New Businesses',
              active: onlyNew,
              toggle: () => {
                setOnlyNew((v) => {
                  const next = !v;
                  if (next) setOnlyExisting(false);
                  return next;
                });
              },
            },
            {
              label: 'Existing Businesses',
              active: onlyExisting,
              toggle: () => {
                setOnlyExisting((v) => {
                  const next = !v;
                  if (next) setOnlyNew(false);
                  return next;
                });
              },
            },
            { label: 'Has Official Email', active: hasEmail, toggle: () => setHasEmail((v) => !v) },
            {
              label: 'Not Yet Contacted',
              active: notContacted,
              toggle: () => setNotContacted((v) => !v),
            },
          ].map((chip) => (
            <button
              key={chip.label}
              type="button"
              onClick={() => {
                setOsmError(null);
                setPage(1);
                chip.toggle();
              }}
              className={`rounded-full border px-3.5 py-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] cursor-pointer editorial-transition ${
                chip.active
                  ? 'border-[#01472e] bg-[#01472e] text-[#fefae0]'
                  : 'border-[#01472e]/20 bg-[#fefae0] text-[#01472e]'
              }`}
            >
              {chip.label}
            </button>
          ))}
        </div>

        {showFilters && (
          <div className="mt-5 grid gap-5 border-t border-[#01472e]/12 pt-5 lg:grid-cols-2">
            {/* Geographical Multi-Select */}
            <div className="space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-[0.14em]">
                Geographical Filters (Multi-Select)
              </h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <p className="mb-1.5 text-[10px] font-bold uppercase tracking-[0.12em] opacity-75">
                    Country
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {availableCountries.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => toggleSelection(selectedCountries, setSelectedCountries, c)}
                        className={`rounded-full px-3 py-1 text-xs cursor-pointer ${
                          selectedCountries.includes(c)
                            ? 'bg-[#01472e] text-[#fefae0]'
                            : 'bg-[#fefae0] text-[#01472e]'
                        }`}
                      >
                        {c}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <p className="mb-1.5 text-[10px] font-bold uppercase tracking-[0.12em] opacity-75">
                    State
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {availableStates.map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => toggleSelection(selectedStates, setSelectedStates, s)}
                        className={`rounded-full px-3 py-1 text-xs cursor-pointer ${
                          selectedStates.includes(s)
                            ? 'bg-[#01472e] text-[#fefae0]'
                            : 'bg-[#fefae0] text-[#01472e]'
                        }`}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div>
                <p className="mb-1.5 text-[10px] font-bold uppercase tracking-[0.12em] opacity-75">
                  Cities
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {availableCities.map((city) => (
                    <button
                      key={city}
                      type="button"
                      onClick={() => toggleSelection(selectedCities, setSelectedCities, city)}
                      className={`rounded-full px-3 py-1 text-xs cursor-pointer ${
                        selectedCities.includes(city)
                          ? 'bg-[#01472e] text-[#fefae0]'
                          : 'bg-[#fefae0] text-[#01472e]'
                      }`}
                    >
                      {city}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p className="mb-1.5 text-[10px] font-bold uppercase tracking-[0.12em] opacity-75">
                  Localities
                </p>
                <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
                  {availableLocalities.map((loc) => (
                    <button
                      key={loc}
                      type="button"
                      onClick={() => toggleSelection(selectedLocalities, setSelectedLocalities, loc)}
                      className={`rounded-full px-3 py-1 text-xs cursor-pointer ${
                        selectedLocalities.includes(loc)
                          ? 'bg-[#01472e] text-[#fefae0]'
                          : 'bg-[#fefae0] text-[#01472e]'
                      }`}
                    >
                      {loc}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-3">
                <label className="text-[11px] font-bold uppercase tracking-[0.1em]">
                  Custom Radius (km):
                </label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={radiusKm}
                  onChange={(e) => {
                    setOsmError(null);
                    setPage(1);
                    setRadiusKm(e.target.value);
                  }}
                  placeholder="e.g. 10"
                  className="w-28 rounded-full border border-[#01472e]/20 bg-[#fefae0] px-3 py-1.5 text-xs"
                />
                {radiusKm && (
                  <span className="text-[11px] text-[#01472e]/70">
                    {gps.status === 'granted' ? 'Using your live GPS' : 'Using selected city center'}
                  </span>
                )}
              </div>
            </div>

            {/* Categories + Custom Category Input */}
            <div className="space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-[0.14em]">
                Business Categories (Multi-Select + Custom)
              </h3>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={customCategoryInput}
                  onChange={(e) => setCustomCategoryInput(e.target.value)}
                  placeholder="Enter custom category (e.g. EV Charging Station)"
                  className="flex-1 rounded-full border border-[#01472e]/20 bg-[#fefae0] px-4 py-2 text-xs focus:outline-none"
                />
                <Button size="sm" variant="secondary" onClick={handleAddCustomCategory}>
                  Add Category
                </Button>
              </div>
              <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">
                {categories.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() =>
                      toggleSelection(selectedCategories, setSelectedCategories, cat.name)
                    }
                    className={`rounded-full px-3 py-1 text-xs cursor-pointer ${
                      selectedCategories.includes(cat.name)
                        ? 'bg-[#01472e] text-[#fefae0]'
                        : 'bg-[#fefae0] text-[#01472e]'
                    }`}
                  >
                    {cat.name}
                    {cat.isCustom ? ' ★' : ''}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </Card>

      {/* Mobile Map / List Switcher */}
      <div className="flex items-center justify-between lg:hidden">
        <span className="text-xs font-bold uppercase tracking-[0.12em]">
          {total} Business(es) Found
        </span>
        <div className="flex rounded-full bg-[#e9edc9] p-1">
          <button
            type="button"
            onClick={() => setMobileView('list')}
            className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[11px] font-bold uppercase tracking-[0.1em] ${
              mobileView === 'list' ? 'bg-[#01472e] text-[#fefae0]' : 'text-[#01472e]'
            }`}
          >
            <List className="h-3.5 w-3.5" /> List
          </button>
          <button
            type="button"
            onClick={() => setMobileView('map')}
            className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[11px] font-bold uppercase tracking-[0.1em] ${
              mobileView === 'map' ? 'bg-[#01472e] text-[#fefae0]' : 'text-[#01472e]'
            }`}
          >
            <MapIcon className="h-3.5 w-3.5" /> Map
          </button>
        </div>
      </div>

      {/* Split View (Desktop) / Switchable View (Mobile) */}
      {osmError && (
        <DataStateBanner
          tone="warning"
          title="OpenStreetMap Discovery Failed"
          description={`${osmError} A failed discovery request does not mean zero businesses exist in the area. Try retrying shortly or narrowing your search area.`}
          action={
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setOsmError(null)}
            >
              Dismiss
            </Button>
          }
        />
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Business List */}
        <div
          className={`space-y-3 lg:col-span-6 ${
            mobileView === 'map' ? 'hidden lg:block' : 'block'
          }`}
        >
          {liveOsmCandidates.length > 0 && (
            <div className="space-y-3 rounded-[1.75rem] border border-[#01472e]/20 bg-[#ccd5ae]/45 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#01472e]">
                    OpenStreetMap Temporary Discovery Preview · {osmAttribution} (ODbL-1.0)
                    {osmPartialResults && (
                      <span className="ml-2 rounded-full bg-[#7c2d12] px-2 py-0.5 text-[9px] text-[#fefae0]">
                        Partial Coverage
                      </span>
                    )}
                  </p>
                  <p className="text-[11px] text-[#01472e]/80">
                    Display-only preview{osmAreaDescription ? ` (${osmAreaDescription})` : ''}{' '}
                    {osmCacheHit ? '· Cached' : ''} — OSM data is never stored in CRM. Independently verify details before adding a CRM record.
                  </p>
                  {osmCoverageNote && (
                    <p className="mt-1 text-[11px] text-[#7c2d12]">{osmCoverageNote}</p>
                  )}
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setLiveOsmCandidates([]);
                    setOsmPartialResults(false);
                  }}
                >
                  Clear OSM Preview
                </Button>
              </div>

              {liveOsmCandidates.map((item) => {
                const isSelected = item.id === selectedBizId;
                return (
                  <Card
                    key={item.id}
                    tone={isSelected ? 'olive' : 'cream'}
                    className={`p-4 editorial-transition ${
                      isSelected ? 'ring-2 ring-[#01472e]' : ''
                    }`}
                  >
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelectedBizId(item.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') setSelectedBizId(item.id);
                      }}
                      className="cursor-pointer"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <h2 className="text-base font-bold text-[#01472e]">{item.name}</h2>
                          <p className="mt-0.5 text-xs font-semibold uppercase tracking-[0.08em] text-[#01472e]/70">
                            {item.category}
                            {item.city ? ` · ${item.city}` : item.locality ? ` · ${item.locality}` : ''}
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <span className="rounded-full border border-[#01472e]/20 bg-[#e9edc9] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.1em] text-[#01472e]">
                            Temporary Preview
                          </span>
                          {item.alreadyInCrm && (
                            <span className="rounded-full bg-[#01472e] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.1em] text-[#fefae0]">
                              Duplicate in CRM
                            </span>
                          )}
                        </div>
                      </div>

                      <p className="mt-2 text-xs text-[#01472e]/80">{item.address}</p>
                      {item.alreadyInCrm && item.duplicateReason && (
                        <p className="mt-1 text-[11px] font-medium text-[#7c2d12]">
                          Possible CRM match: {item.duplicateReason}
                        </p>
                      )}

                      <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-[#01472e]/75">
                        <span>{item.attribution} (ODbL)</span>
                        <span>·</span>
                        <a
                          href={item.sourceReferenceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="underline"
                          onClick={(e) => e.stopPropagation()}
                        >
                          OSM {item.osmIdentifier}
                        </a>
                        {item.phone && (
                          <>
                            <span>·</span>
                            <span>{item.phone}</span>
                          </>
                        )}
                        {item.website && (
                          <>
                            <span>·</span>
                            <a
                              href={item.website}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="underline"
                              onClick={(e) => e.stopPropagation()}
                            >
                              Website
                            </a>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="mt-3 flex flex-wrap gap-2 border-t border-[#01472e]/10 pt-3">
                      {item.existingBusinessId ? (
                        <Link to={`/businesses/${item.existingBusinessId}`}>
                          <Button size="sm" variant="primary" icon={<ExternalLink className="h-3.5 w-3.5" />}>
                            Open CRM Record
                          </Button>
                        </Link>
                      ) : (
                        <Button
                          size="sm"
                          variant="secondary"
                          icon={<Plus className="h-3.5 w-3.5" />}
                          onClick={() => openIndependentAddModal(null, 'openstreetmap')}
                        >
                          Add Independent CRM Record
                        </Button>
                      )}
                      <a
                        href={buildGoogleMapsDirectionsUrl({
                          latitude: item.latitude,
                          longitude: item.longitude,
                          coordinatesVerified: item.coordinatesVerified,
                          address: item.address,
                          city: item.city,
                          originLat: gps.latitude,
                          originLng: gps.longitude,
                        })}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <Button size="sm" variant="outline" icon={<Navigation className="h-3.5 w-3.5" />}>
                          Directions
                        </Button>
                      </a>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}

          {liveGoogleCandidates.length > 0 && (
            <div className="space-y-3 rounded-[1.75rem] border border-[#01472e]/20 bg-[#e9edc9]/60 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#01472e]">
                    Live Google Places Preview · {liveGoogleAttribution}
                  </p>
                  <p className="text-[11px] text-[#01472e]/75">
                    Display-only results. Restricted Google details are never copied into your CRM.
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setLiveGoogleCandidates([])}
                >
                  Clear Preview
                </Button>
              </div>

              {liveGoogleCandidates.map((item) => {
                const isSelected = item.id === selectedBizId;
                return (
                  <Card
                    key={item.id}
                    tone={isSelected ? 'olive' : 'cream'}
                    className={`p-4 editorial-transition ${
                      isSelected ? 'ring-2 ring-[#01472e]' : ''
                    }`}
                  >
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelectedBizId(item.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') setSelectedBizId(item.id);
                      }}
                      className="cursor-pointer"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <h2 className="text-base font-bold text-[#01472e]">{item.name}</h2>
                          <p className="mt-0.5 text-xs font-semibold uppercase tracking-[0.08em] text-[#01472e]/70">
                            {item.category} · {item.city}
                          </p>
                        </div>
                        <span className="rounded-full bg-[#fefae0] border border-[#01472e]/20 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.1em] text-[#01472e]">
                          {item.alreadyInCrm ? 'In CRM' : 'Display Only'}
                        </span>
                      </div>
                      <p className="mt-2 text-xs text-[#01472e]/80">{item.address}</p>
                      <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-[#01472e]/75">
                        <span>{liveGoogleAttribution}</span>
                        {item.phone && (
                          <>
                            <span>·</span>
                            <span>{item.phone}</span>
                          </>
                        )}
                        {item.website && (
                          <>
                            <span>·</span>
                            <a
                              href={item.website}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="underline"
                              onClick={(e) => e.stopPropagation()}
                            >
                              Website
                            </a>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="mt-3 flex flex-wrap gap-2 border-t border-[#01472e]/10 pt-3">
                      {item.externalPlaceId && (
                        <Button
                          size="sm"
                          variant="outline"
                          loading={loadingPlaceDetailId === item.id}
                          onClick={() => handleLoadGooglePlaceDetails(item)}
                        >
                          Live Details
                        </Button>
                      )}
                      {item.existingBusinessId ? (
                        <Link to={`/businesses/${item.existingBusinessId}`}>
                          <Button size="sm" variant="primary" icon={<ExternalLink className="h-3.5 w-3.5" />}>
                            Open CRM Record
                          </Button>
                        </Link>
                      ) : (
                        <Button
                          size="sm"
                          variant="secondary"
                          icon={<Plus className="h-3.5 w-3.5" />}
                          onClick={() => openIndependentAddModal(item.externalPlaceId)}
                        >
                          Add Independent CRM Record
                        </Button>
                      )}
                      <a
                        href={buildGoogleMapsDirectionsUrl({
                          latitude: item.latitude,
                          longitude: item.longitude,
                          coordinatesVerified: item.coordinatesVerified,
                          address: item.address,
                          city: item.city,
                          originLat: gps.latitude,
                          originLng: gps.longitude,
                        })}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <Button size="sm" variant="outline" icon={<Navigation className="h-3.5 w-3.5" />}>
                          Directions
                        </Button>
                      </a>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}

          {loading ? (
            Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-36 w-full" />)
          ) : businesses.length === 0 && !osmError ? (
            <EmptyState
              icon={<MapPin className="h-6 w-6" />}
              title="No Matching Businesses"
              description="Try widening your geographical filters or adding a custom business record."
              action={
                <Button size="sm" onClick={handleResetFilters}>
                  Reset Filters
                </Button>
              }
            />
          ) : businesses.length === 0 && osmError ? (
            <Card tone="cream" className="p-5">
              <p className="text-xs font-bold uppercase tracking-[0.12em] text-[#01472e]">
                Saved CRM List (0 Records for Current Filters)
              </p>
              <p className="mt-1 text-xs leading-relaxed text-[#01472e]/80">
                Your organization&apos;s CRM has no saved records for these filters. Because the OpenStreetMap request failed, live candidates could not be loaded — this does not mean zero businesses exist in the area.
              </p>
              <div className="mt-3">
                <Button size="sm" variant="outline" onClick={handleResetFilters}>
                  Reset Filters
                </Button>
              </div>
            </Card>
          ) : (
            businesses.map((biz) => {
              const isSelected = biz.id === selectedBizId;
              return (
                <Card
                  key={biz.id}
                  tone={isSelected ? 'olive' : 'cream'}
                  className={`p-5 editorial-transition ${
                    isSelected ? 'ring-2 ring-[#01472e]' : ''
                  }`}
                >
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedBizId(biz.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') setSelectedBizId(biz.id);
                    }}
                    className="cursor-pointer"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-base font-bold text-[#01472e]">{biz.name}</h2>
                          {biz.isSampleData && (
                            <span className="rounded-full bg-[#ccd5ae] px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.1em]">
                              Sample
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs font-semibold uppercase tracking-[0.08em] text-[#01472e]/70">
                          {biz.category} · {biz.locality ? `${biz.locality}, ` : ''}
                          {biz.city}
                        </p>
                      </div>
                      <StatusPill status={biz.discoveryState} />
                    </div>

                    <p className="mt-2 text-xs text-[#01472e]/80">{biz.address}</p>

                    <div className="mt-3 flex flex-wrap items-center gap-3 text-[11px] text-[#01472e]/75">
                      <span>Source: {biz.sourceName}</span>
                      <span>·</span>
                      <span>{biz.email ? biz.email : 'No public email listed'}</span>
                      {biz.leadStatus && (
                        <>
                          <span>·</span>
                          <StatusPill status={biz.leadStatus} />
                        </>
                      )}
                    </div>
                  </div>

                  <div className="mt-4 flex flex-wrap gap-2 border-t border-[#01472e]/10 pt-3">
                    <Link to={`/businesses/${biz.id}`}>
                      <Button size="sm" variant="primary" icon={<ExternalLink className="h-3.5 w-3.5" />}>
                        Details
                      </Button>
                    </Link>
                    {!biz.leadId && (
                      <Button
                        size="sm"
                        variant="secondary"
                        icon={<BookmarkPlus className="h-3.5 w-3.5" />}
                        onClick={() => handleSaveLead(biz)}
                      >
                        Save Lead
                      </Button>
                    )}
                    <a
                      href={buildGoogleMapsDirectionsUrl({
                        latitude: biz.latitude,
                        longitude: biz.longitude,
                        coordinatesVerified: biz.coordinatesVerified,
                        address: biz.address,
                        city: biz.city,
                        originLat: gps.latitude,
                        originLng: gps.longitude,
                      })}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <Button size="sm" variant="outline" icon={<Navigation className="h-3.5 w-3.5" />}>
                        Directions
                      </Button>
                    </a>
                  </div>
                </Card>
              );
            })
          )}
        </div>

        {/* Map & Selected Business Preview */}
        <div
          className={`space-y-4 lg:col-span-6 ${
            mobileView === 'list' ? 'hidden lg:block' : 'block'
          }`}
        >
          <div className="lg:sticky lg:top-20 space-y-4">
            <InteractiveMap
              markers={mapMarkers}
              selectedId={selectedBizId}
              onSelectMarker={setSelectedBizId}
              onBoundsChange={setMapBounds}
              userGps={
                gps.status === 'granted' && gps.latitude != null && gps.longitude != null
                  ? { latitude: gps.latitude, longitude: gps.longitude }
                  : null
              }
              heightClass="h-[62vh] lg:h-[480px]"
            />

            {selectedLiveOsm ? (
              <Card tone="olive" className="p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#01472e]/75">
                      {selectedLiveOsm.attribution} (ODbL-1.0) · Temporary Discovery Preview
                    </p>
                    <h3 className="font-display text-2xl uppercase">{selectedLiveOsm.name}</h3>
                    <p className="text-xs text-[#01472e]/75">{selectedLiveOsm.address}</p>
                    <p className="mt-1 text-[11px] text-[#01472e]/75">
                      <a
                        href={selectedLiveOsm.sourceReferenceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline"
                      >
                        View on OpenStreetMap ({selectedLiveOsm.osmIdentifier})
                      </a>
                      {selectedLiveOsm.alreadyInCrm && selectedLiveOsm.duplicateReason
                        ? ` · Duplicate warning: ${selectedLiveOsm.duplicateReason}`
                        : ''}
                    </p>
                  </div>
                  {selectedLiveOsm.existingBusinessId ? (
                    <Link to={`/businesses/${selectedLiveOsm.existingBusinessId}`}>
                      <Button size="sm">Open CRM Record</Button>
                    </Link>
                  ) : (
                    <Button
                      size="sm"
                      onClick={() => openIndependentAddModal(null, 'openstreetmap')}
                    >
                      Add Independent CRM Record
                    </Button>
                  )}
                </div>
              </Card>
            ) : selectedLiveGoogle ? (
              <Card tone="olive" className="p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#01472e]/70">
                      {liveGoogleAttribution} · Display Only
                    </p>
                    <h3 className="font-display text-2xl uppercase">{selectedLiveGoogle.name}</h3>
                    <p className="text-xs text-[#01472e]/75">
                      {selectedLiveGoogle.address}
                    </p>
                  </div>
                  {selectedLiveGoogle.existingBusinessId ? (
                    <Link to={`/businesses/${selectedLiveGoogle.existingBusinessId}`}>
                      <Button size="sm">Open CRM Record</Button>
                    </Link>
                  ) : (
                    <Button
                      size="sm"
                      onClick={() => openIndependentAddModal(selectedLiveGoogle.externalPlaceId)}
                    >
                      Add Independent CRM Record
                    </Button>
                  )}
                </div>
              </Card>
            ) : (
              selectedBusiness && (
                <Card tone="olive" className="p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="font-display text-2xl uppercase">{selectedBusiness.name}</h3>
                      <p className="text-xs text-[#01472e]/75">
                        {selectedBusiness.address}, {selectedBusiness.city}, {selectedBusiness.state}
                      </p>
                    </div>
                    <Link to={`/businesses/${selectedBusiness.id}`}>
                      <Button size="sm">Open Profile</Button>
                    </Link>
                  </div>
                </Card>
              )
            )}
          </div>
        </div>
      </div>

      {/* Add Business Modal */}
      {showCreateModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#01472e]/45 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <Card className="max-h-[90vh] w-full max-w-lg overflow-y-auto p-6" tone="cream">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-display text-2xl uppercase">Register Independent CRM Business</h2>
              <button
                type="button"
                onClick={() => {
                  setShowCreateModal(false);
                  setPendingExternalPlaceId(null);
                  setPendingVerificationNotice(null);
                }}
                aria-label="Close modal"
                className="rounded-full bg-[#e9edc9] p-2"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {pendingVerificationNotice === 'openstreetmap' && (
              <div className="mb-3 rounded-2xl border border-[#01472e]/20 bg-[#e9edc9]/65 px-4 py-3 text-xs text-[#01472e]">
                OpenStreetMap (ODbL-1.0) discovery previews are display-only and are never copied into your CRM. Enter independently obtained and verified business information from your field visit, official website, or merchant confirmation.
              </div>
            )}
            {pendingExternalPlaceId && (
              <div className="mb-3 rounded-2xl border border-[#01472e]/20 bg-[#e9edc9]/65 px-4 py-3 text-xs text-[#01472e]">
                Google Places details cannot be copied into your CRM. Enter independently verified business information from your field visit, official website, or merchant confirmation. Allowed Place ID reference ({pendingExternalPlaceId}) will be linked for deduplication.
              </div>
            )}
            <form onSubmit={handleCreateBusiness} className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <select
                  value={newBiz.sourceKey}
                  onChange={(e) =>
                    setNewBiz({ ...newBiz, sourceKey: e.target.value as IndependentSourceKey })
                  }
                  className="rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-sm"
                >
                  <option value="manual_entry">Field Agent / Manual Verification</option>
                  <option value="public_website">Public Business Website</option>
                  <option value="public_announcement">Public Opening Announcement</option>
                  <option value="licensed_directory">Licensed Commercial Directory</option>
                </select>
                <input
                  type="url"
                  placeholder="Verification Source URL (optional)"
                  value={newBiz.sourceReferenceUrl}
                  onChange={(e) => setNewBiz({ ...newBiz, sourceReferenceUrl: e.target.value })}
                  className="rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-sm"
                />
              </div>
              <input
                required
                placeholder="Business Name"
                value={newBiz.name}
                onChange={(e) => setNewBiz({ ...newBiz, name: e.target.value })}
                className="w-full rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-sm"
              />
              <div className="grid gap-3 sm:grid-cols-2">
                <select
                  value={newBiz.category}
                  onChange={(e) => setNewBiz({ ...newBiz, category: e.target.value })}
                  className="rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-sm"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <input
                  placeholder="Or custom category..."
                  value={newBiz.customCategory}
                  onChange={(e) => setNewBiz({ ...newBiz, customCategory: e.target.value })}
                  className="rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-sm"
                />
              </div>
              <input
                required
                placeholder="Street Address"
                value={newBiz.address}
                onChange={(e) => setNewBiz({ ...newBiz, address: e.target.value })}
                className="w-full rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-sm"
              />
              <div className="grid gap-3 sm:grid-cols-3">
                <input
                  placeholder="Locality"
                  value={newBiz.locality}
                  onChange={(e) => setNewBiz({ ...newBiz, locality: e.target.value })}
                  className="rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-sm"
                />
                <input
                  required
                  placeholder="City"
                  value={newBiz.city}
                  onChange={(e) => setNewBiz({ ...newBiz, city: e.target.value })}
                  className="rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-sm"
                />
                <input
                  required
                  placeholder="State"
                  value={newBiz.state}
                  onChange={(e) => setNewBiz({ ...newBiz, state: e.target.value })}
                  className="rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-sm"
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <input
                  placeholder="Phone (if available)"
                  value={newBiz.phone}
                  onChange={(e) => setNewBiz({ ...newBiz, phone: e.target.value })}
                  className="rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-sm"
                />
                <input
                  type="email"
                  placeholder="Official Email (if publicly listed)"
                  value={newBiz.email}
                  onChange={(e) => setNewBiz({ ...newBiz, email: e.target.value })}
                  className="rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-sm"
                />
              </div>
              <input
                type="url"
                placeholder="Website URL (https://...)"
                value={newBiz.website}
                onChange={(e) => setNewBiz({ ...newBiz, website: e.target.value })}
                className="w-full rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-sm"
              />
              <div className="flex justify-end gap-2 pt-3">
                <Button
                  variant="outline"
                  onClick={() => {
                    setShowCreateModal(false);
                    setPendingExternalPlaceId(null);
                    setPendingVerificationNotice(null);
                  }}
                >
                  Cancel
                </Button>
                <Button type="submit" loading={creating}>
                  Save Business
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}
    </div>
  );
}
