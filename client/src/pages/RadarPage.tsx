import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Play, Plus, Radar, ShieldAlert } from 'lucide-react';
import {
  GEOGRAPHY_PRESETS,
  STANDARD_BUSINESS_CATEGORIES,
  type DiscoveryEvent,
  type GeographyPreset,
  type MonitoredArea,
} from '@samadhan/shared';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { DataStateBanner } from '../components/ui/DataStateBanner';
import { Skeleton } from '../components/ui/Skeleton';
import { StatusPill } from '../components/ui/StatusPill';
import { useToast } from '../components/ui/Toast';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';

export function RadarPage() {
  const { user } = useAuth();
  const { notify } = useToast();

  const [areas, setAreas] = useState<MonitoredArea[]>([]);
  const [events, setEvents] = useState<DiscoveryEvent[]>([]);
  const [adapters, setAdapters] = useState<
    Array<{ key: string; name: string; configured: boolean }>
  >([]);
  const [loading, setLoading] = useState(true);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [lastReport, setLastReport] = useState<
    Array<{ adapterName: string; configured: boolean; statusMessage: string }>
  >([]);

  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
    name: '',
    city: 'Bengaluru',
    locality: 'Indiranagar',
    radiusKm: 10,
    frequency: 'daily' as 'hourly' | 'daily' | 'weekly',
    includeAllCategories: false,
    categories: ['Grocery & Kirana Stores', 'Restaurants & Cafes'],
    customCategory: '',
  });

  const canManage = user && user.role !== 'field_agent';

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [areasRes, eventsRes] = await Promise.all([
        api.getRadarAreas(),
        api.getRadarEvents(),
      ]);
      setAreas(areasRes.areas);
      setAdapters(areasRes.adapterStatuses);
      setEvents(eventsRes.events);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load AI Business Radar', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleCreateArea(e: React.FormEvent) {
    e.preventDefault();
    const geo =
      GEOGRAPHY_PRESETS.find((g: GeographyPreset) => g.city === form.city) ||
      GEOGRAPHY_PRESETS[0];
    const finalCategories = form.customCategory.trim()
      ? [...form.categories, form.customCategory.trim()]
      : form.categories;
    try {
      await api.createRadarArea({
        name: form.name,
        country: geo.country,
        state: geo.state,
        city: geo.city,
        district: geo.districts[0],
        locality: form.locality || null,
        radiusKm: Number(form.radiusKm),
        centerLatitude: geo.center.lat,
        centerLongitude: geo.center.lng,
        categories: finalCategories,
        includeAllCategories: form.includeAllCategories,
        frequency: form.frequency,
      });
      notify('Created monitored radar zone', 'success');
      setShowForm(false);
      setForm({ ...form, name: '', customCategory: '' });
      void loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to create monitored area', 'error');
    }
  }

  async function handleRunScan(areaId: string) {
    setRunningId(areaId);
    try {
      const res = await api.runRadarArea(areaId);
      setLastReport(res.adapterReports);
      notify(
        `Scan finished: ${res.discoveredCount} new, ${res.duplicatesPrevented} duplicate(s) prevented`,
        'success',
      );
      void loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Radar scan failed', 'error');
    } finally {
      setRunningId(null);
    }
  }

  async function handleToggleArea(area: MonitoredArea) {
    try {
      await api.toggleRadarArea(area.id, !area.isActive);
      void loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to toggle area', 'error');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#01472e]/70">
            Source-Adapter Monitoring & Deduplication
          </p>
          <h1 className="font-display text-4xl uppercase sm:text-5xl">AI Business Radar</h1>
        </div>
        {canManage && (
          <Button icon={<Plus className="h-4 w-4" />} onClick={() => setShowForm((v) => !v)}>
            New Monitored Area
          </Button>
        )}
      </div>

      <DataStateBanner
        tone="info"
        title="Verification Policy"
        description="SAMADHAN distinguishes between Newly Listed Online, Opening Announced, Confirmed Physically Open, and Existing Business Updated. A new online listing alone never guarantees a store has physically opened."
      />

      {/* Source Adapter Status Strip */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {adapters.map((adapter) => (
          <Card key={adapter.key} tone={adapter.configured ? 'sage' : 'cream'} className="p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-[0.1em]">{adapter.name}</span>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.1em] ${
                  adapter.configured
                    ? 'bg-[#01472e] text-[#fefae0]'
                    : 'bg-[#e9edc9] text-[#01472e]/75'
                }`}
              >
                {adapter.configured ? 'Connected' : 'Setup Needed'}
              </span>
            </div>
          </Card>
        ))}
      </div>

      {lastReport.length > 0 && (
        <Card tone="olive" className="p-5">
          <div className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-[0.12em]">
            <ShieldAlert className="h-4 w-4" />
            Latest Adapter Execution Report
          </div>
          <ul className="space-y-1.5 text-xs">
            {lastReport.map((rep) => (
              <li key={rep.adapterName}>
                <strong>{rep.adapterName}:</strong> {rep.statusMessage}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {showForm && canManage && (
        <Card tone="olive" className="p-6">
          <h2 className="mb-4 font-display text-2xl uppercase">Configure Monitored Territory</h2>
          <form onSubmit={handleCreateArea} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <input
                required
                placeholder="Zone Name (e.g. Koramangala Retail Watch)"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-sm sm:col-span-2"
              />
              <select
                value={form.frequency}
                onChange={(e) =>
                  setForm({ ...form, frequency: e.target.value as 'hourly' | 'daily' | 'weekly' })
                }
                className="rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-sm"
              >
                <option value="hourly">Hourly Scan</option>
                <option value="daily">Daily Scan</option>
                <option value="weekly">Weekly Scan</option>
              </select>
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <select
                value={form.city}
                onChange={(e) => setForm({ ...form, city: e.target.value })}
                className="rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-sm"
              >
                {GEOGRAPHY_PRESETS.map((g: GeographyPreset) => (
                  <option key={g.city} value={g.city}>
                    {g.city}, {g.state}
                  </option>
                ))}
              </select>
              <input
                placeholder="Locality (optional)"
                value={form.locality}
                onChange={(e) => setForm({ ...form, locality: e.target.value })}
                className="rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-sm"
              />
              <input
                type="number"
                min={1}
                max={100}
                value={form.radiusKm}
                onChange={(e) => setForm({ ...form, radiusKm: Number(e.target.value) })}
                placeholder="Radius (km)"
                className="rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-sm"
              />
            </div>

            <div className="space-y-2">
              <label className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.1em]">
                <input
                  type="checkbox"
                  checked={form.includeAllCategories}
                  onChange={(e) => setForm({ ...form, includeAllCategories: e.target.checked })}
                />
                Monitor ALL business categories
              </label>
              {!form.includeAllCategories && (
                <div className="flex flex-wrap gap-1.5">
                  {STANDARD_BUSINESS_CATEGORIES.slice(0, 10).map((cat: string) => {
                    const active = form.categories.includes(cat);
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() =>
                          setForm({
                            ...form,
                            categories: active
                              ? form.categories.filter((c) => c !== cat)
                              : [...form.categories, cat],
                          })
                        }
                        className={`rounded-full px-3 py-1 text-xs cursor-pointer ${
                          active ? 'bg-[#01472e] text-[#fefae0]' : 'bg-[#fefae0] text-[#01472e]'
                        }`}
                      >
                        {cat}
                      </button>
                    );
                  })}
                </div>
              )}
              <input
                placeholder="Optional custom category to include..."
                value={form.customCategory}
                onChange={(e) => setForm({ ...form, customCategory: e.target.value })}
                className="w-full rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-2 text-xs"
              />
            </div>

            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setShowForm(false)}>
                Cancel
              </Button>
              <Button type="submit">Save Monitored Area</Button>
            </div>
          </form>
        </Card>
      )}

      {loading ? (
        <Skeleton className="h-64 w-full" />
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-5">
            <h2 className="font-display text-2xl uppercase">Monitored Zones ({areas.length})</h2>
            {areas.map((area) => (
              <Card key={area.id} tone="cream" className="p-5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-bold text-[#01472e]">{area.name}</h3>
                    <p className="text-xs text-[#01472e]/75">
                      {area.locality ? `${area.locality}, ` : ''}
                      {area.city}, {area.state} · {area.radiusKm} km radius
                    </p>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.1em] ${
                      area.isActive
                        ? 'bg-[#ccd5ae] text-[#01472e]'
                        : 'bg-[#a3b18a]/40 text-[#01472e]/65'
                    }`}
                  >
                    {area.isActive ? area.frequency : 'Paused'}
                  </span>
                </div>
                <p className="mt-2 text-xs text-[#01472e]/80">
                  Categories:{' '}
                  {area.includeAllCategories
                    ? 'All Categories'
                    : area.categories.join(', ') || 'None specified'}
                </p>
                <p className="mt-1 text-[11px] text-[#01472e]/65">
                  Total discovered: {area.totalDiscovered}
                  {area.lastRunAt
                    ? ` · Last scan: ${new Date(area.lastRunAt).toLocaleString()}`
                    : ' · Not yet scanned'}
                </p>

                {canManage && (
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      icon={<Play className="h-3.5 w-3.5" />}
                      loading={runningId === area.id}
                      onClick={() => handleRunScan(area.id)}
                    >
                      Run Source Scan
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => handleToggleArea(area)}
                    >
                      {area.isActive ? 'Pause' : 'Resume'}
                    </Button>
                  </div>
                )}
              </Card>
            ))}
          </div>

          <div className="space-y-4 lg:col-span-7">
            <h2 className="font-display text-2xl uppercase">
              Discovery & Opening Events ({events.length})
            </h2>
            <div className="space-y-3">
              {events.map((ev) => (
                <Card key={ev.id} tone="cream" className="p-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <Radar className="h-4 w-4 text-[#01472e]" />
                        <Link
                          to={`/businesses/${ev.businessId}`}
                          className="font-bold hover:underline"
                        >
                          {ev.businessName}
                        </Link>
                        {ev.isSampleData && (
                          <span className="rounded-full bg-[#ccd5ae] px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.1em]">
                            Sample
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-xs text-[#01472e]/75">
                        {ev.category} · {ev.city} · Source: {ev.sourceName}
                      </p>
                    </div>
                    <StatusPill status={ev.discoveryState} />
                  </div>
                  <p className="mt-2 text-xs text-[#01472e]/85">{ev.confidenceNote}</p>
                  <div className="mt-3 flex items-center justify-between text-[11px] text-[#01472e]/65">
                    <span>Detected {new Date(ev.discoveredAt).toLocaleString()}</span>
                    <Link
                      to={`/businesses/${ev.businessId}`}
                      className="font-bold uppercase tracking-[0.1em] text-[#01472e] underline"
                    >
                      Inspect Record
                    </Link>
                  </div>
                </Card>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
