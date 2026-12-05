import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  BookmarkPlus,
  CheckCircle2,
  Globe,
  Mail,
  MapPin,
  Navigation,
  Phone,
  UserCheck,
} from 'lucide-react';
import type {
  BusinessWithOperationalContext,
  Lead,
  UserProfile,
  VisitRecord,
} from '@samadhan/shared';
import { InteractiveMap } from '../components/maps/InteractiveMap';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { DataStateBanner } from '../components/ui/DataStateBanner';
import { Skeleton } from '../components/ui/Skeleton';
import { StatusPill } from '../components/ui/StatusPill';
import { useToast } from '../components/ui/Toast';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { buildGoogleMapsDirectionsUrl } from '../lib/maps';

export function BusinessDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const { notify } = useToast();

  const [business, setBusiness] = useState<BusinessWithOperationalContext | null>(null);
  const [lead, setLead] = useState<Lead | null>(null);
  const [visits, setVisits] = useState<VisitRecord[]>([]);
  const [agents, setAgents] = useState<UserProfile[]>([]);
  const [selectedAgentId, setSelectedAgentId] = useState('');
  const [loading, setLoading] = useState(true);
  const [visitNote, setVisitNote] = useState('');

  const loadDetail = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      const detail = await api.getBusinessDetail(id);
      setBusiness(detail.business);
      setLead(detail.lead);
      setVisits(detail.visits);
      setSelectedAgentId(detail.lead?.assignedAgentId || '');
      if (user && user.role !== 'field_agent') {
        const agentRes = await api.getAgents();
        setAgents(agentRes.agents);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to load business', 'error');
    } finally {
      setLoading(false);
    }
  }, [id, user, notify]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  async function ensureLeadExists(): Promise<Lead | null> {
    if (lead) return lead;
    if (!business) return null;
    const saved = await api.saveLead({ businessId: business.id, status: 'new' });
    setLead(saved.lead);
    return saved.lead;
  }

  async function handleSaveLead() {
    if (!business) return;
    try {
      await api.saveLead({ businessId: business.id, status: 'new' });
      notify('Business saved to Leads', 'success');
      void loadDetail();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save lead', 'error');
    }
  }

  async function handleAssignAgent() {
    try {
      const activeLead = await ensureLeadExists();
      if (!activeLead) return;
      await api.updateLead(activeLead.id, {
        assignedAgentId: selectedAgentId || null,
      });
      notify('Updated assigned field agent', 'success');
      void loadDetail();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to assign agent', 'error');
    }
  }

  async function handleMarkContacted() {
    try {
      const activeLead = await ensureLeadExists();
      if (!activeLead) return;
      await api.updateLead(activeLead.id, { status: 'contacted' });
      notify('Marked lead as Contacted', 'success');
      void loadDetail();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update lead status', 'error');
    }
  }

  async function handleMarkVisited() {
    try {
      const activeLead = await ensureLeadExists();
      if (!activeLead) return;
      await api.createVisit({
        leadId: activeLead.id,
        status: 'visited',
        notes: visitNote.trim() || 'Physical visit recorded from Business Profile.',
      });
      setVisitNote('');
      notify('Recorded physical visit', 'success');
      void loadDetail();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to record visit', 'error');
    }
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-72 w-full" />
      </div>
    );
  }

  if (!business) {
    return (
      <DataStateBanner
        tone="warning"
        title="Business Not Found"
        description="This business could not be found in your organization."
        action={
          <Link to="/discovery">
            <Button size="sm">Back to Discovery</Button>
          </Link>
        }
      />
    );
  }

  const directionsUrl = buildGoogleMapsDirectionsUrl({
    latitude: business.latitude,
    longitude: business.longitude,
    coordinatesVerified: business.coordinatesVerified,
    address: business.address,
    city: business.city,
  });

  return (
    <div className="space-y-6">
      <Link
        to="/discovery"
        className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.12em] text-[#01472e]/75 hover:text-[#01472e]"
      >
        <ArrowLeft className="h-4 w-4" /> Back to Discovery
      </Link>

      <Card hero tone="forest" className="p-6 sm:p-10">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-[#ccd5ae] px-3 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[#01472e]">
                {business.category}
              </span>
              <StatusPill status={business.discoveryState} />
              {business.isSampleData && (
                <span className="rounded-full border border-[#fefae0]/30 px-3 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[#e9edc9]">
                  Sample Data
                </span>
              )}
            </div>
            <h1 className="mt-4 font-display text-4xl uppercase sm:text-5xl">{business.name}</h1>
            <p className="mt-2 flex items-center gap-2 text-sm text-[#e9edc9]">
              <MapPin className="h-4 w-4 shrink-0" />
              {business.address}, {business.locality ? `${business.locality}, ` : ''}
              {business.city}, {business.state}, {business.country}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <a href={directionsUrl} target="_blank" rel="noopener noreferrer">
              <Button variant="secondary" icon={<Navigation className="h-4 w-4" />}>
                Get Directions
              </Button>
            </a>
            {business.phone && (
              <a href={`tel:${business.phone}`}>
                <Button
                  variant="outline"
                  className="border-[#fefae0]/35 text-[#fefae0] hover:bg-[#fefae0]/10"
                  icon={<Phone className="h-4 w-4" />}
                >
                  Call
                </Button>
              </a>
            )}
            {business.email && (
              <a href={`mailto:${business.email}`}>
                <Button
                  variant="outline"
                  className="border-[#fefae0]/35 text-[#fefae0] hover:bg-[#fefae0]/10"
                  icon={<Mail className="h-4 w-4" />}
                >
                  Email
                </Button>
              </a>
            )}
            {business.website && (
              <a href={business.website} target="_blank" rel="noopener noreferrer">
                <Button
                  variant="outline"
                  className="border-[#fefae0]/35 text-[#fefae0] hover:bg-[#fefae0]/10"
                  icon={<Globe className="h-4 w-4" />}
                >
                  Website
                </Button>
              </a>
            )}
          </div>
        </div>
      </Card>

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-7">
          <Card className="p-6" tone="cream">
            <h2 className="mb-4 font-display text-2xl uppercase">Verified Business Record</h2>
            <dl className="grid gap-4 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#01472e]/65">
                  Phone Number
                </dt>
                <dd className="mt-1 font-medium">{business.phone || 'Not publicly listed'}</dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#01472e]/65">
                  Official Email
                </dt>
                <dd className="mt-1 font-medium">{business.email || 'Not publicly listed'}</dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#01472e]/65">
                  Website
                </dt>
                <dd className="mt-1 font-medium break-all">
                  {business.website || 'Not publicly listed'}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#01472e]/65">
                  Coordinates
                </dt>
                <dd className="mt-1 font-medium">
                  {business.coordinatesVerified && business.latitude != null
                    ? `${business.latitude.toFixed(5)}, ${business.longitude?.toFixed(5)} (Verified)`
                    : 'Unverified — not fabricated'}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#01472e]/65">
                  Listing Source
                </dt>
                <dd className="mt-1 font-medium">{business.sourceName}</dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#01472e]/65">
                  Contact Verification
                </dt>
                <dd className="mt-1 font-medium capitalize">{business.contactVerificationStatus}</dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#01472e]/65">
                  Discovery Date
                </dt>
                <dd className="mt-1 font-medium">
                  {new Date(business.discoveryDate).toLocaleDateString()}
                </dd>
              </div>
              <div>
                <dt className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#01472e]/65">
                  Last Verification Date
                </dt>
                <dd className="mt-1 font-medium">
                  {new Date(business.lastVerificationDate).toLocaleDateString()}
                </dd>
              </div>
            </dl>
          </Card>

          <Card className="p-6" tone="olive">
            <h2 className="mb-4 font-display text-2xl uppercase">Lead & Field Actions</h2>
            <div className="flex flex-wrap items-center gap-3">
              {!lead ? (
                <Button icon={<BookmarkPlus className="h-4 w-4" />} onClick={handleSaveLead}>
                  Save Lead
                </Button>
              ) : (
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold uppercase tracking-[0.12em]">Lead Status:</span>
                  <StatusPill status={lead.status} />
                </div>
              )}
              <Button variant="secondary" onClick={handleMarkContacted}>
                Mark as Contacted
              </Button>
            </div>

            {user && user.role !== 'field_agent' && (
              <div className="mt-5 flex flex-col gap-2 border-t border-[#01472e]/12 pt-4 sm:flex-row sm:items-center">
                <select
                  value={selectedAgentId}
                  onChange={(e) => setSelectedAgentId(e.target.value)}
                  className="flex-1 rounded-full border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-sm"
                >
                  <option value="">Unassigned Agent</option>
                  {agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.fullName} ({a.assignedAreas.join(', ') || 'All areas'})
                    </option>
                  ))}
                </select>
                <Button
                  size="sm"
                  icon={<UserCheck className="h-4 w-4" />}
                  onClick={handleAssignAgent}
                >
                  Assign Agent
                </Button>
              </div>
            )}

            <div className="mt-5 flex flex-col gap-2 border-t border-[#01472e]/12 pt-4 sm:flex-row">
              <input
                type="text"
                value={visitNote}
                onChange={(e) => setVisitNote(e.target.value)}
                placeholder="Visit observation or installation note..."
                className="flex-1 rounded-full border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-sm"
              />
              <Button icon={<CheckCircle2 className="h-4 w-4" />} onClick={handleMarkVisited}>
                Mark as Visited
              </Button>
            </div>
          </Card>

          <Card className="p-6" tone="cream">
            <h2 className="mb-4 font-display text-2xl uppercase">Visit History ({visits.length})</h2>
            {visits.length === 0 ? (
              <p className="text-sm text-[#01472e]/70">No physical visits recorded yet.</p>
            ) : (
              <div className="space-y-3">
                {visits.map((v) => (
                  <div
                    key={v.id}
                    className="rounded-2xl border border-[#01472e]/12 bg-[#e9edc9]/40 p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold uppercase tracking-[0.1em]">
                        {v.agentName}
                      </span>
                      <StatusPill status={v.status} />
                    </div>
                    {v.notes && <p className="mt-2 text-sm">{v.notes}</p>}
                    {v.installationReference && (
                      <p className="mt-1 text-xs font-semibold">
                        Installation Ref: {v.installationReference}
                      </p>
                    )}
                    <p className="mt-1 text-[11px] text-[#01472e]/65">
                      {new Date(v.visitedAt || v.createdAt).toLocaleString()}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>

        <div className="lg:col-span-5">
          <InteractiveMap
            markers={[
              {
                id: business.id,
                title: business.name,
                subtitle: business.address,
                latitude: business.latitude,
                longitude: business.longitude,
                coordinatesVerified: business.coordinatesVerified,
              },
            ]}
            selectedId={business.id}
            heightClass="h-[380px] lg:h-[500px]"
          />
        </div>
      </div>
    </div>
  );
}
