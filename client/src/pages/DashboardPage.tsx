import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  Compass,
  Mail,
  Radar,
  Sparkles,
  Users,
} from 'lucide-react';
import type { DashboardSummary } from '@samadhan/shared';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { DataStateBanner } from '../components/ui/DataStateBanner';
import { Reveal } from '../components/ui/Reveal';
import { Skeleton } from '../components/ui/Skeleton';
import { StatusPill } from '../components/ui/StatusPill';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';

export function DashboardPage() {
  const { user, integrationStatus } = useAuth();
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api
      .getDashboard()
      .then((res) => {
        if (active) setSummary(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load dashboard');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (loading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-44 w-full rounded-[2.5rem]" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-28 w-full" />
          ))}
        </div>
      </div>
    );
  }

  if (error || !summary) {
    return (
      <DataStateBanner
        tone="warning"
        title="Dashboard Unavailable"
        description={error || 'Unable to load dashboard metrics.'}
      />
    );
  }

  const m = summary.metrics;
  const kpis = [
    { label: 'Total Discovered', value: m.totalBusinesses, icon: Building2, tone: 'olive' as const },
    { label: 'Newly Discovered', value: m.newlyDiscoveredBusinesses, icon: Sparkles, tone: 'sage' as const },
    { label: 'With Verified Email', value: m.businessesWithEmail, icon: Mail, tone: 'cream' as const },
    { label: 'Total Saved Leads', value: m.totalSavedLeads, icon: Users, tone: 'cream' as const },
    { label: 'Pending Visits', value: m.pendingVisits, icon: Clock, tone: 'olive' as const },
    { label: 'Completed Visits', value: m.completedVisits, icon: CheckCircle2, tone: 'sage' as const },
    { label: 'Active Email Campaigns', value: m.activeEmailCampaigns, icon: Mail, tone: 'cream' as const },
    { label: 'Installations Done', value: m.installationsCompleted, icon: CheckCircle2, tone: 'forest' as const },
  ];

  const maxCatCount = Math.max(1, ...summary.categoryBreakdown.map((c) => c.count));
  const maxTrendCount = Math.max(1, ...summary.discoveryTrend.map((d) => d.count));

  return (
    <div className="space-y-6">
      <Reveal>
        <Card hero tone="forest" className="relative overflow-hidden p-6 sm:p-10 lg:p-12">
          <div
            aria-hidden="true"
            className="animate-organic-float pointer-events-none absolute -right-12 -top-12 h-56 w-56 rounded-full bg-[#ccd5ae]/15 blur-2xl"
          />
          <div className="relative flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#ccd5ae]">
                {user?.organizationName} · Command Overview
              </p>
              <h1 className="mt-2 font-display text-4xl uppercase leading-none sm:text-6xl">
                OPERATIONS PULSE
              </h1>
              <p className="mt-3 max-w-2xl text-sm text-[#e9edc9]/90">
                Real-time visibility across discovered businesses, field agent beats, saved leads,
                and compliant outreach campaigns.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link to="/discovery">
                <Button variant="secondary" icon={<Compass className="h-4 w-4" />}>
                  Discover Businesses
                </Button>
              </Link>
              <Link to="/field-ops">
                <Button
                  variant="outline"
                  className="border-[#fefae0]/35 text-[#fefae0] hover:bg-[#fefae0]/10"
                >
                  Field Operations
                </Button>
              </Link>
            </div>
          </div>
        </Card>
      </Reveal>

      {summary.isSampleDataIncluded && (
        <DataStateBanner
          tone="sample"
          title="Sample Demonstration Data Active"
          description={`Metrics include clearly tagged sample records alongside any records you create (${integrationStatus?.database.label || 'Local Sandbox'}). Connect Supabase & licensed data APIs in Admin & Setup for live production ingestion.`}
          action={
            <Link to="/settings">
              <Button variant="outline" size="sm">
                View Integrations
              </Button>
            </Link>
          }
        />
      )}

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {kpis.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <Card key={kpi.label} tone={kpi.tone} className="p-4 sm:p-6">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-[0.14em] opacity-75">
                  {kpi.label}
                </span>
                <Icon className="h-4 w-4 opacity-70" />
              </div>
              <div className="mt-3 font-display text-3xl sm:text-4xl">{kpi.value}</div>
            </Card>
          );
        })}
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="p-6 lg:col-span-7" tone="cream">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="font-display text-2xl uppercase">Discovery Velocity</h2>
              <p className="text-xs text-[#01472e]/70">
                Indexed business discoveries by date in your organization
              </p>
            </div>
            <Link to="/analytics" className="text-xs font-bold uppercase tracking-[0.12em] underline">
              Full Analytics
            </Link>
          </div>
          <div className="flex h-48 items-end gap-3 pt-4">
            {summary.discoveryTrend.map((item) => {
              const heightPct = Math.max(12, Math.round((item.count / maxTrendCount) * 100));
              return (
                <div key={item.label} className="flex flex-1 flex-col items-center gap-2">
                  <span className="text-xs font-bold">{item.count}</span>
                  <div className="flex w-full flex-1 items-end">
                    <div
                      className="w-full rounded-t-2xl bg-[#01472e] editorial-transition hover:bg-[#025e3d]"
                      style={{ height: `${heightPct}%` }}
                      title={`${item.label}: ${item.count} business(es)`}
                    />
                  </div>
                  <span className="text-[10px] font-medium text-[#01472e]/70">
                    {item.label.slice(5)}
                  </span>
                </div>
              );
            })}
          </div>
        </Card>

        <Card className="p-6 lg:col-span-5" tone="olive">
          <h2 className="font-display text-2xl uppercase">Top Categories</h2>
          <p className="mb-4 text-xs text-[#01472e]/70">
            Distribution across standard and custom business segments
          </p>
          <div className="space-y-3">
            {summary.categoryBreakdown.slice(0, 5).map((cat) => {
              const pct = Math.round((cat.count / maxCatCount) * 100);
              return (
                <div key={cat.category}>
                  <div className="mb-1 flex justify-between text-xs font-semibold">
                    <span className="truncate pr-2">{cat.category}</span>
                    <span>{cat.count}</span>
                  </div>
                  <div className="h-2.5 overflow-hidden rounded-full bg-[#fefae0]">
                    <div
                      className="h-full rounded-full bg-[#01472e]"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="p-6" tone="cream">
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Radar className="h-5 w-5" />
              <h2 className="font-display text-2xl uppercase">Recent Business Discoveries</h2>
            </div>
            <Link
              to="/radar"
              className="inline-flex items-center gap-1 text-xs font-bold uppercase tracking-[0.12em]"
            >
              Radar <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          <div className="space-y-3">
            {summary.recentDiscoveries.map((ev) => (
              <Link
                key={ev.id}
                to={`/businesses/${ev.businessId}`}
                className="flex flex-col gap-2 rounded-2xl border border-[#01472e]/10 bg-[#e9edc9]/45 p-4 hover:bg-[#e9edc9] editorial-transition sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate font-semibold">{ev.businessName}</p>
                    {ev.isSampleData && (
                      <span className="rounded-full bg-[#ccd5ae] px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.1em]">
                        Sample
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-[#01472e]/75">
                    {ev.category} · {ev.city} · {ev.sourceName}
                  </p>
                </div>
                <StatusPill status={ev.discoveryState} />
              </Link>
            ))}
          </div>
        </Card>

        <Card className="p-6" tone="cream">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-display text-2xl uppercase">Recent Team & Agent Activity</h2>
            <Link
              to="/field-ops"
              className="inline-flex items-center gap-1 text-xs font-bold uppercase tracking-[0.12em]"
            >
              Field Ops <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          <div className="space-y-3">
            {summary.recentActivity.map((log) => (
              <div
                key={log.id}
                className="rounded-2xl border border-[#01472e]/10 bg-[#fefae0] p-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase tracking-[0.1em]">
                    {log.actorName}
                  </span>
                  <span className="text-[11px] text-[#01472e]/65">
                    {new Date(log.createdAt).toLocaleString()}
                  </span>
                </div>
                <p className="mt-1 text-sm text-[#01472e]/85">{log.summary}</p>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
