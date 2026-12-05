import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2,
  LocateFixed,
  MapPin,
  Navigation,
  Phone,
  Plus,
  X,
} from 'lucide-react';
import {
  VISIT_STATUS_OPTIONS,
  type Lead,
  type VisitRecord,
  type VisitStatus,
} from '@samadhan/shared';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { DataStateBanner } from '../components/ui/DataStateBanner';
import { Skeleton } from '../components/ui/Skeleton';
import { StatusPill } from '../components/ui/StatusPill';
import { useToast } from '../components/ui/Toast';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import {
  buildGoogleMapsDirectionsUrl,
  calculateDistanceKm,
  useRealGeolocation,
} from '../lib/maps';

export function FieldOpsPage() {
  const { user } = useAuth();
  const { notify } = useToast();
  const { gps, requestLocation } = useRealGeolocation();

  const [leads, setLeads] = useState<Lead[]>([]);
  const [visits, setVisits] = useState<VisitRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const [activeVisitLead, setActiveVisitLead] = useState<Lead | null>(null);
  const [visitStatus, setVisitStatus] = useState<VisitStatus>('visited');
  const [visitNotes, setVisitNotes] = useState('');
  const [installRef, setInstallRef] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [leadsRes, visitsRes] = await Promise.all([api.getLeads(), api.getVisits()]);
      setLeads(leadsRes.leads);
      setVisits(visitsRes.visits);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load field operations', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const sortedLeadsByProximity = useMemo(() => {
    return [...leads]
      .map((lead) => {
        const dist =
          gps.status === 'granted' &&
          gps.latitude != null &&
          gps.longitude != null &&
          lead.coordinatesVerified &&
          lead.latitude != null &&
          lead.longitude != null
            ? calculateDistanceKm(gps.latitude, gps.longitude, lead.latitude, lead.longitude)
            : null;
        return { lead, distanceKm: dist };
      })
      .sort((a, b) => {
        if (a.distanceKm != null && b.distanceKm != null) return a.distanceKm - b.distanceKm;
        if (a.distanceKm != null) return -1;
        if (b.distanceKm != null) return 1;
        return 0;
      });
  }, [leads, gps]);

  async function handleSubmitVisit(e: React.FormEvent) {
    e.preventDefault();
    if (!activeVisitLead) return;
    setSubmitting(true);
    try {
      await api.createVisit({
        leadId: activeVisitLead.id,
        status: visitStatus,
        notes: visitNotes.trim() || null,
        installationReference: installRef.trim() || null,
        latitude: gps.status === 'granted' ? gps.latitude : null,
        longitude: gps.status === 'granted' ? gps.longitude : null,
      });
      notify(`Visit logged for ${activeVisitLead.businessName}`, 'success');
      setActiveVisitLead(null);
      setVisitNotes('');
      setInstallRef('');
      void loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to log visit', 'error');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleQuickVisitStatus(visit: VisitRecord, newStatus: VisitStatus) {
    try {
      await api.updateVisit(visit.id, { status: newStatus });
      notify(`Updated visit status to ${newStatus.replace(/_/g, ' ')}`, 'success');
      void loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to update visit', 'error');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#01472e]/70">
            Mobile-First Field Execution
          </p>
          <h1 className="font-display text-4xl uppercase sm:text-5xl">Field Operations</h1>
          {user && user.assignedAreas.length > 0 && (
            <p className="mt-1 text-xs font-medium text-[#01472e]/75">
              Assigned Territories: {user.assignedAreas.join(', ')}
            </p>
          )}
        </div>
        <Button
          variant={gps.status === 'granted' ? 'secondary' : 'primary'}
          icon={<LocateFixed className="h-4 w-4" />}
          onClick={requestLocation}
        >
          {gps.status === 'granted'
            ? `GPS Active (±${gps.accuracyMeters || 0}m)`
            : 'Enable GPS for Nearby Businesses'}
        </Button>
      </div>

      {gps.status === 'idle' && (
        <DataStateBanner
          tone="info"
          title="GPS Permission Optional"
          description="Grant GPS permission only if you want SAMADHAN to sort your assigned businesses by real-world proximity and pre-fill your starting location in Google Maps directions."
        />
      )}

      {gps.status === 'denied' && (
        <DataStateBanner
          tone="warning"
          title="Location Permission Denied"
          description={
            gps.errorMessage ||
            'Location permission was denied. SAMADHAN never displays fake GPS coordinates; you can still open directions using each shop address.'
          }
        />
      )}

      {loading ? (
        <Skeleton className="h-64 w-full" />
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Assigned & Nearby Businesses */}
          <div className="space-y-3 lg:col-span-7">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-2xl uppercase">
                Assigned & Nearby Shops ({sortedLeadsByProximity.length})
              </h2>
              <Link to="/routes" className="text-xs font-bold uppercase tracking-[0.12em] underline">
                Open Route Planner
              </Link>
            </div>

            {sortedLeadsByProximity.map(({ lead, distanceKm }) => (
              <Card key={lead.id} tone="cream" className="p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <Link
                      to={`/businesses/${lead.businessId}`}
                      className="text-base font-bold hover:underline"
                    >
                      {lead.businessName}
                    </Link>
                    <p className="text-xs text-[#01472e]/75">
                      {lead.businessCategory} · {lead.businessCity}
                      {distanceKm != null && (
                        <span className="ml-2 font-bold text-[#01472e]">
                          · {distanceKm.toFixed(1)} km away
                        </span>
                      )}
                    </p>
                  </div>
                  <StatusPill status={lead.status} />
                </div>

                <p className="mt-2 flex items-start gap-1.5 text-xs text-[#01472e]/85">
                  <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{lead.businessAddress}</span>
                </p>

                <div className="mt-4 flex flex-wrap gap-2">
                  <a
                    href={buildGoogleMapsDirectionsUrl({
                      latitude: lead.latitude,
                      longitude: lead.longitude,
                      coordinatesVerified: lead.coordinatesVerified,
                      address: lead.businessAddress,
                      city: lead.businessCity,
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
                  {lead.businessPhone && (
                    <a href={`tel:${lead.businessPhone}`}>
                      <Button size="sm" variant="outline" icon={<Phone className="h-3.5 w-3.5" />}>
                        Call
                      </Button>
                    </a>
                  )}
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<Plus className="h-3.5 w-3.5" />}
                    onClick={() => {
                      setActiveVisitLead(lead);
                      setVisitStatus('visited');
                    }}
                  >
                    Log Visit / Install
                  </Button>
                </div>
              </Card>
            ))}
          </div>

          {/* Visit Queue & History */}
          <div className="space-y-3 lg:col-span-5">
            <h2 className="font-display text-2xl uppercase">Visit Log & Queue ({visits.length})</h2>
            {visits.map((v) => (
              <Card key={v.id} tone="olive" className="p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-bold">{v.businessName}</p>
                    <p className="text-xs text-[#01472e]/75">
                      Agent: {v.agentName} · {v.businessCity}
                    </p>
                  </div>
                  <StatusPill status={v.status} />
                </div>
                {v.notes && <p className="mt-2 text-xs text-[#01472e]/90">{v.notes}</p>}
                {v.installationReference && (
                  <p className="mt-1 text-xs font-bold">
                    Installation Ref: {v.installationReference}
                  </p>
                )}
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {v.status === 'pending' && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => handleQuickVisitStatus(v, 'on_the_way')}
                    >
                      Mark On The Way
                    </Button>
                  )}
                  {(v.status === 'pending' || v.status === 'on_the_way') && (
                    <Button
                      size="sm"
                      icon={<CheckCircle2 className="h-3.5 w-3.5" />}
                      onClick={() => handleQuickVisitStatus(v, 'visited')}
                    >
                      Mark Visited
                    </Button>
                  )}
                </div>
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* Log Visit Modal */}
      {activeVisitLead && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#01472e]/45 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <Card className="w-full max-w-md p-6" tone="cream">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-display text-2xl uppercase">Log Visit Outcome</h2>
              <button
                type="button"
                onClick={() => setActiveVisitLead(null)}
                aria-label="Close modal"
                className="rounded-full bg-[#e9edc9] p-2"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mb-4 text-sm font-semibold">{activeVisitLead.businessName}</p>
            <form onSubmit={handleSubmitVisit} className="space-y-4">
              <div>
                <label className="mb-1 block text-[11px] font-bold uppercase tracking-[0.12em]">
                  Visit Status
                </label>
                <select
                  value={visitStatus}
                  onChange={(e) => setVisitStatus(e.target.value as VisitStatus)}
                  className="w-full rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-sm"
                >
                  {VISIT_STATUS_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-bold uppercase tracking-[0.12em]">
                  Installation / QR Reference (Optional)
                </label>
                <input
                  value={installRef}
                  onChange={(e) => setInstallRef(e.target.value)}
                  placeholder="e.g. QR-BLR-90124"
                  className="w-full rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-bold uppercase tracking-[0.12em]">
                  Post-Visit Field Notes
                </label>
                <textarea
                  rows={3}
                  value={visitNotes}
                  onChange={(e) => setVisitNotes(e.target.value)}
                  placeholder="Record owner response, physical shop status, or follow-up details..."
                  className="w-full rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setActiveVisitLead(null)}>
                  Cancel
                </Button>
                <Button type="submit" loading={submitting}>
                  Save Visit Record
                </Button>
              </div>
            </form>
          </Card>
        </div>
      )}
    </div>
  );
}
