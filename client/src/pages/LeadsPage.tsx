import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckSquare, Navigation, Search, Users, X } from 'lucide-react';
import {
  LEAD_STATUS_OPTIONS,
  type Lead,
  type LeadStatus,
  type UserProfile,
} from '@samadhan/shared';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { Skeleton } from '../components/ui/Skeleton';
import { StatusPill } from '../components/ui/StatusPill';
import { useToast } from '../components/ui/Toast';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { buildGoogleMapsDirectionsUrl } from '../lib/maps';

export function LeadsPage() {
  const { user } = useAuth();
  const { notify } = useToast();

  const [leads, setLeads] = useState<Lead[]>([]);
  const [agents, setAgents] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [agentFilter, setAgentFilter] = useState('');
  const [sortBy, setSortBy] = useState('updatedAt');

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkStatus, setBulkStatus] = useState<LeadStatus | ''>('');
  const [bulkAgentId, setBulkAgentId] = useState('');

  const [editingLead, setEditingLead] = useState<Lead | null>(null);
  const [editStatus, setEditStatus] = useState<LeadStatus>('new');
  const [editAgentId, setEditAgentId] = useState('');
  const [editFollowUp, setEditFollowUp] = useState('');
  const [editNote, setEditNote] = useState('');

  const canAssign = user && user.role !== 'field_agent';

  const loadLeads = useCallback(async () => {
    setLoading(true);
    try {
      const [leadsRes, agentsRes] = await Promise.all([
        api.getLeads({
          status: statusFilter,
          assignedAgentId: agentFilter,
          q: search,
          sortBy,
        }),
        canAssign ? api.getAgents() : Promise.resolve({ agents: [] }),
      ]);
      setLeads(leadsRes.leads);
      setAgents(agentsRes.agents);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load leads', 'error');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, agentFilter, search, sortBy, canAssign, notify]);

  useEffect(() => {
    void loadLeads();
  }, [loadLeads]);

  function openEditModal(lead: Lead) {
    setEditingLead(lead);
    setEditStatus(lead.status);
    setEditAgentId(lead.assignedAgentId || '');
    setEditFollowUp(lead.followUpDate ? lead.followUpDate.slice(0, 10) : '');
    setEditNote('');
  }

  async function handleSaveLeadUpdate() {
    if (!editingLead) return;
    try {
      await api.updateLead(editingLead.id, {
        status: editStatus,
        assignedAgentId: canAssign ? editAgentId || null : undefined,
        followUpDate: editFollowUp ? new Date(editFollowUp).toISOString() : null,
        note: editNote.trim() || undefined,
      });
      notify(`Updated lead "${editingLead.businessName}"`, 'success');
      setEditingLead(null);
      void loadLeads();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update lead', 'error');
    }
  }

  async function handleBulkApply() {
    if (selectedIds.length === 0) return;
    if (!bulkStatus && !bulkAgentId) {
      notify('Choose a status or agent before applying bulk update.', 'info');
      return;
    }
    try {
      await api.bulkUpdateLeads({
        leadIds: selectedIds,
        status: bulkStatus || undefined,
        assignedAgentId: bulkAgentId || undefined,
      });
      notify(`Updated ${selectedIds.length} lead(s)`, 'success');
      setSelectedIds([]);
      setBulkStatus('');
      setBulkAgentId('');
      void loadLeads();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Bulk update failed', 'error');
    }
  }

  function toggleSelect(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#01472e]/70">
          Pipeline & Assignment Management
        </p>
        <h1 className="font-display text-4xl uppercase sm:text-5xl">Leads Management</h1>
      </div>

      {/* Filter Toolbar */}
      <Card tone="olive" className="p-4 sm:p-5">
        <div className="grid gap-3 md:grid-cols-4">
          <div className="relative md:col-span-2">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[#01472e]/60" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search lead business, category, city..."
              className="w-full rounded-full border border-[#01472e]/20 bg-[#fefae0] py-2.5 pl-10 pr-4 text-sm"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by lead status"
            className="rounded-full border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-xs font-semibold"
          >
            <option value="">All Lead Statuses</option>
            {LEAD_STATUS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            aria-label="Sort leads"
            className="rounded-full border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-xs font-semibold"
          >
            <option value="updatedAt">Sort: Recently Updated</option>
            <option value="createdAt">Sort: Newly Saved</option>
            <option value="followUpDate">Sort: Follow-up Date</option>
            <option value="businessName">Sort: Business Name</option>
          </select>
        </div>

        {canAssign && (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <select
              value={agentFilter}
              onChange={(e) => setAgentFilter(e.target.value)}
              aria-label="Filter by assigned agent"
              className="rounded-full border border-[#01472e]/20 bg-[#fefae0] px-4 py-2 text-xs font-semibold"
            >
              <option value="">All Agents</option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  Agent: {a.fullName}
                </option>
              ))}
            </select>

            {selectedIds.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-[#ccd5ae] px-3 py-2">
                <span className="text-xs font-bold uppercase tracking-[0.1em]">
                  {selectedIds.length} Selected
                </span>
                <select
                  value={bulkStatus}
                  onChange={(e) => setBulkStatus(e.target.value as LeadStatus | '')}
                  className="rounded-full bg-[#fefae0] px-3 py-1 text-xs"
                >
                  <option value="">Set status...</option>
                  {LEAD_STATUS_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <select
                  value={bulkAgentId}
                  onChange={(e) => setBulkAgentId(e.target.value)}
                  className="rounded-full bg-[#fefae0] px-3 py-1 text-xs"
                >
                  <option value="">Assign agent...</option>
                  {agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.fullName}
                    </option>
                  ))}
                </select>
                <Button size="sm" onClick={handleBulkApply}>
                  Apply Bulk
                </Button>
              </div>
            )}
          </div>
        )}
      </Card>

      {loading ? (
        <Skeleton className="h-64 w-full" />
      ) : leads.length === 0 ? (
        <EmptyState
          icon={<Users className="h-6 w-6" />}
          title="No Leads Found"
          description="Save businesses from Business Discovery or adjust your lead filters."
          action={
            <Link to="/discovery">
              <Button size="sm">Open Business Discovery</Button>
            </Link>
          }
        />
      ) : (
        <>
          {/* Desktop Table */}
          <Card className="hidden overflow-hidden lg:block" tone="cream">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-[#01472e]/12 bg-[#e9edc9]/65 text-[10px] font-bold uppercase tracking-[0.14em]">
                  <tr>
                    {canAssign && (
                      <th className="p-4">
                        <button
                          type="button"
                          aria-label="Toggle select all leads"
                          onClick={() =>
                            setSelectedIds(
                              selectedIds.length === leads.length ? [] : leads.map((l) => l.id),
                            )
                          }
                        >
                          <CheckSquare className="h-4 w-4" />
                        </button>
                      </th>
                    )}
                    <th className="p-4">Business</th>
                    <th className="p-4">Location</th>
                    <th className="p-4">Status</th>
                    <th className="p-4">Assigned Agent</th>
                    <th className="p-4">Follow-Up</th>
                    <th className="p-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#01472e]/10">
                  {leads.map((lead) => (
                    <tr key={lead.id} className="hover:bg-[#e9edc9]/30">
                      {canAssign && (
                        <td className="p-4">
                          <input
                            type="checkbox"
                            checked={selectedIds.includes(lead.id)}
                            onChange={() => toggleSelect(lead.id)}
                            aria-label={`Select ${lead.businessName}`}
                          />
                        </td>
                      )}
                      <td className="p-4">
                        <Link
                          to={`/businesses/${lead.businessId}`}
                          className="font-bold hover:underline"
                        >
                          {lead.businessName}
                        </Link>
                        <div className="text-xs text-[#01472e]/70">{lead.businessCategory}</div>
                      </td>
                      <td className="p-4 text-xs">
                        <div>{lead.businessAddress}</div>
                        <div className="font-semibold">{lead.businessCity}</div>
                      </td>
                      <td className="p-4">
                        <StatusPill status={lead.status} />
                      </td>
                      <td className="p-4 text-xs font-medium">
                        {lead.assignedAgentName || 'Unassigned'}
                      </td>
                      <td className="p-4 text-xs">
                        {lead.followUpDate
                          ? new Date(lead.followUpDate).toLocaleDateString()
                          : '—'}
                      </td>
                      <td className="p-4 text-right">
                        <div className="flex justify-end gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => openEditModal(lead)}
                          >
                            Manage
                          </Button>
                          <a
                            href={buildGoogleMapsDirectionsUrl({
                              latitude: lead.latitude,
                              longitude: lead.longitude,
                              coordinatesVerified: lead.coordinatesVerified,
                              address: lead.businessAddress,
                              city: lead.businessCity,
                            })}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            <Button
                              size="sm"
                              variant="secondary"
                              icon={<Navigation className="h-3.5 w-3.5" />}
                            >
                              Go
                            </Button>
                          </a>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          {/* Mobile Compact Cards */}
          <div className="space-y-3 lg:hidden">
            {leads.map((lead) => (
              <Card key={lead.id} tone="cream" className="p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <Link to={`/businesses/${lead.businessId}`} className="font-bold">
                      {lead.businessName}
                    </Link>
                    <p className="text-xs text-[#01472e]/75">
                      {lead.businessCategory} · {lead.businessCity}
                    </p>
                  </div>
                  <StatusPill status={lead.status} />
                </div>
                <p className="mt-2 text-xs text-[#01472e]/80">{lead.businessAddress}</p>
                <p className="mt-1 text-[11px] font-medium">
                  Agent: {lead.assignedAgentName || 'Unassigned'}
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => openEditModal(lead)}>
                    Update Lead
                  </Button>
                  <a
                    href={buildGoogleMapsDirectionsUrl({
                      latitude: lead.latitude,
                      longitude: lead.longitude,
                      coordinatesVerified: lead.coordinatesVerified,
                      address: lead.businessAddress,
                      city: lead.businessCity,
                    })}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <Button size="sm" icon={<Navigation className="h-3.5 w-3.5" />}>
                      Directions
                    </Button>
                  </a>
                </div>
              </Card>
            ))}
          </div>
        </>
      )}

      {/* Lead Edit Modal */}
      {editingLead && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#01472e]/45 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <Card className="max-h-[90vh] w-full max-w-lg overflow-y-auto p-6" tone="cream">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-display text-2xl uppercase">{editingLead.businessName}</h2>
              <button
                type="button"
                onClick={() => setEditingLead(null)}
                aria-label="Close modal"
                className="rounded-full bg-[#e9edc9] p-2"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label className="mb-1 block text-[11px] font-bold uppercase tracking-[0.12em]">
                  Lead Status
                </label>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as LeadStatus)}
                  className="w-full rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-sm"
                >
                  {LEAD_STATUS_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {canAssign && (
                <div>
                  <label className="mb-1 block text-[11px] font-bold uppercase tracking-[0.12em]">
                    Assigned Field Agent
                  </label>
                  <select
                    value={editAgentId}
                    onChange={(e) => setEditAgentId(e.target.value)}
                    className="w-full rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-sm"
                  >
                    <option value="">Unassigned</option>
                    {agents.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.fullName}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="mb-1 block text-[11px] font-bold uppercase tracking-[0.12em]">
                  Follow-Up Date
                </label>
                <input
                  type="date"
                  value={editFollowUp}
                  onChange={(e) => setEditFollowUp(e.target.value)}
                  className="w-full rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-sm"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-bold uppercase tracking-[0.12em]">
                  Add Contact / Follow-Up Note
                </label>
                <textarea
                  rows={3}
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  placeholder="Record conversation outcome or next steps..."
                  className="w-full rounded-2xl border border-[#01472e]/20 bg-[#fefae0] px-4 py-2.5 text-sm"
                />
              </div>

              {editingLead.notes.length > 0 && (
                <div className="space-y-2 border-t border-[#01472e]/12 pt-3">
                  <p className="text-[10px] font-bold uppercase tracking-[0.14em] opacity-70">
                    Contact History & Notes
                  </p>
                  {editingLead.notes.map((n) => (
                    <div key={n.id} className="rounded-xl bg-[#e9edc9]/60 p-3 text-xs">
                      <div className="font-bold">
                        {n.authorName} · {new Date(n.createdAt).toLocaleString()}
                      </div>
                      <p className="mt-1">{n.content}</p>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <Button variant="outline" onClick={() => setEditingLead(null)}>
                  Cancel
                </Button>
                <Button onClick={handleSaveLeadUpdate}>Save Changes</Button>
              </div>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
