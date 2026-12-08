import { useCallback, useEffect, useState } from 'react';
import { Shield, Users, Plug, FileText } from 'lucide-react';
import {
  ROLE_LABELS,
  type ActivityLog,
  type Organization,
  type UserProfile,
  type UserRole,
} from '@samadhan/shared';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { Skeleton } from '../components/ui/Skeleton';
import { useToast } from '../components/ui/Toast';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';

export function AdminSettingsPage() {
  const { user, integrationStatus, refreshIntegrationStatus } = useAuth();
  const { notify } = useToast();

  const [members, setMembers] = useState<UserProfile[]>([]);
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [logs, setLogs] = useState<ActivityLog[]>([]);
  const [loading, setLoading] = useState(true);

  const loadAdmin = useCallback(async () => {
    setLoading(true);
    try {
      const [mRes, lRes, oRes] = await Promise.all([
        api.getMembers(),
        api.getAuditLogs(),
        user?.role === 'super_admin' || user?.role === 'organization_admin'
          ? api.getOrganizations()
          : Promise.resolve({ organizations: [] }),
        refreshIntegrationStatus(),
      ]);
      setMembers(mRes.members);
      setLogs(lRes.logs);
      setOrganizations(oRes.organizations);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to load admin settings', 'error');
    } finally {
      setLoading(false);
    }
  }, [user?.role, notify, refreshIntegrationStatus]);

  useEffect(() => {
    void loadAdmin();
  }, [loadAdmin]);

  async function handleRoleChange(memberId: string, role: UserRole) {
    try {
      await api.updateMember(memberId, { role });
      notify('Updated team member role', 'success');
      void loadAdmin();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Role update failed', 'error');
    }
  }

  async function handleTerritoryUpdate(member: UserProfile) {
    const input = window.prompt(
      `Assigned geographical territories for ${member.fullName} (comma-separated):`,
      member.assignedAreas.join(', '),
    );
    if (input === null) return;
    const areas = input
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    try {
      await api.updateMember(member.id, { assignedAreas: areas });
      notify('Updated territory assignment', 'success');
      void loadAdmin();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Territory update failed', 'error');
    }
  }

  if (loading) {
    return <Skeleton className="h-72 w-full" />;
  }

  const canChangeRoles = user?.role === 'super_admin' || user?.role === 'organization_admin';

  return (
    <div className="space-y-6">
      <div>
        <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#01472e]/70">
          RBAC, Organizations, Integrations & Audit Trail
        </p>
        <h1 className="font-display text-4xl uppercase sm:text-5xl">Admin & Setup</h1>
      </div>

      {/* Integration Connection Matrix */}
      {integrationStatus && (
        <Card tone="olive" className="p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Plug className="h-5 w-5" />
            <h2 className="font-display text-2xl uppercase">Integration Status</h2>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {[
              {
                name: 'Database & Auth',
                configured: integrationStatus.database.configured,
                detail: integrationStatus.database.label,
              },
              {
                name: 'OpenAI Copy Assistant',
                configured: integrationStatus.ai.configured,
                detail: integrationStatus.ai.configured
                  ? `Model: ${integrationStatus.ai.model}`
                  : 'Set OPENAI_API_KEY on backend',
              },
              {
                name: 'OpenStreetMap (Overpass API)',
                configured: Boolean(integrationStatus.discovery.osmDiscoveryConfigured),
                detail: integrationStatus.discovery.osmDiscoveryConfigured
                  ? 'Active for display-only discovery previews (© OpenStreetMap contributors · ODbL-1.0)'
                  : 'Disabled via ENABLE_OSM_DISCOVERY=false',
              },
              {
                name: 'Google Places Discovery',
                configured: integrationStatus.discovery.googlePlacesConfigured,
                detail: integrationStatus.discovery.googlePlacesConfigured
                  ? 'Live Google Places display-only search active (Place IDs + <=30d coordinates)'
                  : 'Disabled by default (ENABLE_GOOGLE_PLACES=false; no Google Cloud billing required)',
              },
              {
                name: 'Maps & Route Provider',
                configured:
                  integrationStatus.maps.googleMapsConfigured ||
                  integrationStatus.maps.mapboxConfigured,
                detail: `Map: ${integrationStatus.maps.defaultMapProvider} · Optimization: ${
                  integrationStatus.maps.routeOptimizationAvailable ? 'Enabled' : 'Manual order'
                }`,
              },
              {
                name: 'Email Delivery (SES / Resend)',
                configured: integrationStatus.email.configured,
                detail: integrationStatus.email.configured
                  ? `Provider: ${integrationStatus.email.provider} (${integrationStatus.email.fromAddress})`
                  : 'Set EMAIL_PROVIDER & provider credentials',
              },
            ].map((item) => (
              <div
                key={item.name}
                className="rounded-2xl border border-[#01472e]/12 bg-[#fefae0] p-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase tracking-[0.1em]">{item.name}</span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                      item.configured
                        ? 'bg-[#01472e] text-[#fefae0]'
                        : 'bg-[#e9edc9] text-[#01472e]/75'
                    }`}
                  >
                    {item.configured ? 'Connected' : 'Not Configured'}
                  </span>
                </div>
                <p className="mt-2 text-xs text-[#01472e]/80">{item.detail}</p>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Organizations (Admin / Super Admin) */}
      {organizations.length > 0 && (
        <Card tone="cream" className="p-6">
          <div className="mb-3 flex items-center gap-2">
            <Shield className="h-5 w-5" />
            <h2 className="font-display text-2xl uppercase">Organizations ({organizations.length})</h2>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {organizations.map((org) => (
              <div
                key={org.id}
                className="rounded-2xl border border-[#01472e]/12 bg-[#e9edc9]/45 p-4"
              >
                <div className="font-bold">{org.name}</div>
                <div className="text-xs text-[#01472e]/75">
                  {org.industryFocus} · {org.country} · Slug: {org.slug}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Team Members & Territories */}
      <Card tone="cream" className="p-6">
        <div className="mb-4 flex items-center gap-2">
          <Users className="h-5 w-5" />
          <h2 className="font-display text-2xl uppercase">Team Members & Territories</h2>
        </div>
        <div className="space-y-3">
          {members.map((m) => (
            <div
              key={m.id}
              className="flex flex-col gap-3 rounded-2xl border border-[#01472e]/12 bg-[#fefae0] p-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div>
                <div className="font-bold">
                  {m.fullName} <span className="text-xs font-normal opacity-70">({m.email})</span>
                </div>
                <div className="text-xs text-[#01472e]/75">
                  Role: <strong>{ROLE_LABELS[m.role]}</strong> · Territories:{' '}
                  {m.assignedAreas.length > 0 ? m.assignedAreas.join(', ') : 'None assigned'}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="outline" onClick={() => handleTerritoryUpdate(m)}>
                  Assign Territories
                </Button>
                {canChangeRoles && m.id !== user?.id && (
                  <select
                    value={m.role}
                    onChange={(e) => handleRoleChange(m.id, e.target.value as UserRole)}
                    aria-label={`Change role for ${m.fullName}`}
                    className="rounded-full border border-[#01472e]/20 bg-[#e9edc9] px-3 py-1.5 text-xs font-semibold"
                  >
                    <option value="organization_admin">Organization Admin</option>
                    <option value="sales_manager">Sales Manager</option>
                    <option value="field_agent">Field Agent</option>
                    {user?.role === 'super_admin' && (
                      <option value="super_admin">Super Admin</option>
                    )}
                  </select>
                )}
              </div>
            </div>
          ))}
        </div>
      </Card>

      {/* Audit Logs */}
      <Card tone="cream" className="p-6">
        <div className="mb-4 flex items-center gap-2">
          <FileText className="h-5 w-5" />
          <h2 className="font-display text-2xl uppercase">Security & Operations Audit Log</h2>
        </div>
        <div className="max-h-72 space-y-2 overflow-y-auto">
          {logs.map((log) => (
            <div
              key={log.id}
              className="flex flex-col gap-1 rounded-2xl bg-[#e9edc9]/40 px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between"
            >
              <div>
                <strong>{log.actorName}</strong> ({ROLE_LABELS[log.actorRole]}) — {log.summary}
              </div>
              <span className="shrink-0 opacity-65">
                {new Date(log.createdAt).toLocaleString()}
              </span>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
