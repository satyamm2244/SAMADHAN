import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowDown,
  ArrowUp,
  LocateFixed,
  Navigation,
  Plus,
  Route as RouteIcon,
} from 'lucide-react';
import {
  VISIT_STATUS_OPTIONS,
  type BusinessWithOperationalContext,
  type RoutePlan,
  type RouteStop,
  type StatusOption,
  type VisitStatus,
} from '@samadhan/shared';
import { InteractiveMap } from '../components/maps/InteractiveMap';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { DataStateBanner } from '../components/ui/DataStateBanner';
import { Skeleton } from '../components/ui/Skeleton';
import { StatusPill } from '../components/ui/StatusPill';
import { useToast } from '../components/ui/Toast';
import { api } from '../lib/api';
import { buildGoogleMapsDirectionsUrl, useRealGeolocation } from '../lib/maps';

export function RoutePlannerPage() {
  const { notify } = useToast();
  const { gps, requestLocation } = useRealGeolocation();

  const [plans, setPlans] = useState<RoutePlan[]>([]);
  const [businesses, setBusinesses] = useState<BusinessWithOperationalContext[]>([]);
  const [optimizationAvailable, setOptimizationAvailable] = useState(false);
  const [optimizationNote, setOptimizationNote] = useState('');
  const [loading, setLoading] = useState(true);

  const [activePlanId, setActivePlanId] = useState<string | null>(null);
  const [selectedStopId, setSelectedStopId] = useState<string | null>(null);

  // Create Route Form
  const [showCreator, setShowCreator] = useState(false);
  const [routeName, setRouteName] = useState('');
  const [plannedDate, setPlannedDate] = useState('2026-12-06');
  const [pickedBizIds, setPickedBizIds] = useState<string[]>([]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [routeRes, bizRes] = await Promise.all([
        api.getRoutes(),
        api.searchBusinesses({ pageSize: 50 }),
      ]);
      setPlans(routeRes.plans);
      setOptimizationAvailable(routeRes.optimizationAvailable);
      setOptimizationNote(routeRes.optimizationLimitationNote);
      setBusinesses(bizRes.items);
      if (routeRes.plans.length > 0) {
        setActivePlanId((prev) => prev || routeRes.plans[0].id);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load route plans', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const activePlan = plans.find((p) => p.id === activePlanId) || plans[0] || null;

  async function handleCreateRoute(e: React.FormEvent) {
    e.preventDefault();
    if (pickedBizIds.length === 0) {
      notify('Select at least one business stop.', 'error');
      return;
    }
    try {
      const res = await api.createRoute({
        name: routeName,
        plannedDate,
        businessIds: pickedBizIds,
      });
      notify(`Created route "${res.plan.name}"`, 'success');
      setShowCreator(false);
      setRouteName('');
      setPickedBizIds([]);
      setActivePlanId(res.plan.id);
      void loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create route', 'error');
    }
  }

  async function handleMoveStop(plan: RoutePlan, idx: number, direction: -1 | 1) {
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= plan.stops.length) return;
    const ids = plan.stops.map((s: RouteStop) => s.id);
    const [moved] = ids.splice(idx, 1);
    ids.splice(targetIdx, 0, moved);
    try {
      await api.reorderRouteStops(plan.id, ids);
      void loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to reorder stops', 'error');
    }
  }

  async function handleStopStatusChange(planId: string, stopId: string, status: VisitStatus) {
    try {
      await api.updateRouteStopStatus(planId, stopId, status);
      notify('Updated stop visit status', 'success');
      void loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to update stop status', 'error');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#01472e]/70">
            GPS Field Navigation & Multi-Stop Beats
          </p>
          <h1 className="font-display text-4xl uppercase sm:text-5xl">Route Planner</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant={gps.status === 'granted' ? 'secondary' : 'outline'}
            icon={<LocateFixed className="h-4 w-4" />}
            onClick={requestLocation}
          >
            {gps.status === 'granted'
              ? `Live GPS (${gps.latitude?.toFixed(4)}, ${gps.longitude?.toFixed(4)})`
              : 'Share Current GPS'}
          </Button>
          <Button icon={<Plus className="h-4 w-4" />} onClick={() => setShowCreator((s) => !s)}>
            Plan New Route
          </Button>
        </div>
      </div>

      {optimizationNote && (
        <DataStateBanner
          tone={optimizationAvailable ? 'success' : 'info'}
          title={optimizationAvailable ? 'Route Optimization Enabled' : 'Manual Stop Sequence'}
          description={optimizationNote}
        />
      )}

      {gps.status === 'idle' && (
        <DataStateBanner
          tone="info"
          title="Why We Request GPS"
          description="Sharing your browser location lets SAMADHAN show your real position on the field map and launch Google Maps turn-by-turn directions from your exact starting point."
        />
      )}

      {gps.status === 'denied' && (
        <DataStateBanner
          tone="warning"
          title="GPS Permission Denied"
          description={
            gps.errorMessage ||
            'Location permission was denied. No simulated GPS dot is shown; GET DIRECTIONS will still route to each business destination.'
          }
        />
      )}

      {showCreator && (
        <Card tone="olive" className="p-6">
          <h2 className="mb-4 font-display text-2xl uppercase">Create Multi-Stop Route Plan</h2>
          <form onSubmit={handleCreateRoute} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <input
                required
                placeholder="Route Name (e.g. Indiranagar Afternoon Beat)"
                value={routeName}
                onChange={(e) => setRouteName(e.target.value)}
                className="rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-sm"
              />
              <input
                type="date"
                required
                value={plannedDate}
                onChange={(e) => setPlannedDate(e.target.value)}
                className="rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-sm"
              />
            </div>

            <div>
              <p className="mb-2 text-xs font-bold uppercase tracking-[0.12em]">
                Select Businesses in Visit Order ({pickedBizIds.length} selected)
              </p>
              <div className="grid max-h-52 gap-2 overflow-y-auto sm:grid-cols-2">
                {businesses.map((biz) => {
                  const idx = pickedBizIds.indexOf(biz.id);
                  const selected = idx !== -1;
                  return (
                    <button
                      key={biz.id}
                      type="button"
                      onClick={() =>
                        setPickedBizIds((prev) =>
                          selected ? prev.filter((id) => id !== biz.id) : [...prev, biz.id],
                        )
                      }
                      className={`flex items-center justify-between rounded-2xl border px-3 py-2 text-left text-xs cursor-pointer ${
                        selected
                          ? 'border-[#01472e] bg-[#01472e] text-[#fefae0]'
                          : 'border-[#01472e]/15 bg-[#fefae0] text-[#01472e]'
                      }`}
                    >
                      <span className="truncate pr-2">
                        <strong>{biz.name}</strong> · {biz.city}
                      </span>
                      {selected && (
                        <span className="rounded-full bg-[#ccd5ae] px-2 py-0.5 text-[10px] font-bold text-[#01472e]">
                          #{idx + 1}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setShowCreator(false)}>
                Cancel
              </Button>
              <Button type="submit" icon={<RouteIcon className="h-4 w-4" />}>
                Save Route Plan
              </Button>
            </div>
          </form>
        </Card>
      )}

      {loading ? (
        <Skeleton className="h-72 w-full" />
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-5">
            {plans.length > 1 && (
              <div className="flex flex-wrap gap-2">
                {plans.map((p) => (
                  <Button
                    key={p.id}
                    size="sm"
                    variant={activePlan?.id === p.id ? 'primary' : 'outline'}
                    onClick={() => setActivePlanId(p.id)}
                  >
                    {p.name}
                  </Button>
                ))}
              </div>
            )}

            {activePlan && (
              <Card tone="cream" className="p-5 space-y-4">
                <div>
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-2xl uppercase">{activePlan.name}</h2>
                    <span className="text-xs font-bold">{activePlan.plannedDate}</span>
                  </div>
                  <p className="text-xs text-[#01472e]/75">
                    Agent: {activePlan.agentName} · {activePlan.stops.length} stop(s)
                  </p>
                </div>

                <div className="space-y-3">
                  {activePlan.stops.map((stop: RouteStop, idx: number) => (
                    <div
                      key={stop.id}
                      className={`rounded-2xl border p-4 ${
                        selectedStopId === stop.businessId
                          ? 'border-[#01472e] bg-[#e9edc9]'
                          : 'border-[#01472e]/12 bg-[#fefae0]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <span className="inline-block rounded-full bg-[#01472e] px-2.5 py-0.5 text-[10px] font-bold text-[#fefae0]">
                            STOP {stop.stopOrder}
                          </span>
                          <Link
                            to={`/businesses/${stop.businessId}`}
                            className="mt-1.5 block font-bold hover:underline"
                          >
                            {stop.businessName}
                          </Link>
                          <p className="text-xs text-[#01472e]/75">{stop.address}</p>
                        </div>
                        <StatusPill status={stop.visitStatus} />
                      </div>

                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <a
                          href={buildGoogleMapsDirectionsUrl({
                            latitude: stop.latitude,
                            longitude: stop.longitude,
                            coordinatesVerified: stop.coordinatesVerified,
                            address: stop.address,
                            originLat: gps.latitude,
                            originLng: gps.longitude,
                          })}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <Button size="sm" icon={<Navigation className="h-3.5 w-3.5" />}>
                            Get Directions
                          </Button>
                        </a>

                        <select
                          value={stop.visitStatus}
                          onChange={(e) =>
                            handleStopStatusChange(
                              activePlan.id,
                              stop.id,
                              e.target.value as VisitStatus,
                            )
                          }
                          aria-label={`Visit status for ${stop.businessName}`}
                          className="rounded-full border border-[#01472e]/20 bg-[#fefae0] px-3 py-1.5 text-xs font-semibold"
                        >
                          {VISIT_STATUS_OPTIONS.map((opt: StatusOption<VisitStatus>) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>

                        <button
                          type="button"
                          onClick={() => handleMoveStop(activePlan, idx, -1)}
                          disabled={idx === 0}
                          aria-label="Move stop up"
                          className="rounded-full border border-[#01472e]/20 p-1.5 disabled:opacity-35"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMoveStop(activePlan, idx, 1)}
                          disabled={idx === activePlan.stops.length - 1}
                          aria-label="Move stop down"
                          className="rounded-full border border-[#01472e]/20 p-1.5 disabled:opacity-35"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </Card>
            )}
          </div>

          <div className="lg:col-span-7">
            <InteractiveMap
              markers={
                activePlan
                  ? activePlan.stops.map((s: RouteStop) => ({
                      id: s.businessId,
                      title: `${s.stopOrder}. ${s.businessName}`,
                      subtitle: s.address,
                      latitude: s.latitude,
                      longitude: s.longitude,
                      coordinatesVerified: s.coordinatesVerified,
                      badgeText: String(s.stopOrder),
                    }))
                  : []
              }
              selectedId={selectedStopId}
              onSelectMarker={(id) => setSelectedStopId(id)}
              userGps={
                gps.status === 'granted' && gps.latitude != null && gps.longitude != null
                  ? { latitude: gps.latitude, longitude: gps.longitude }
                  : null
              }
              drawPolyline
              heightClass="h-[60vh] lg:h-[580px]"
            />
          </div>
        </div>
      )}
    </div>
  );
}
