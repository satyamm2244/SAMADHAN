import { useEffect, useState } from 'react';
import type { AnalyticsReport } from '@samadhan/shared';
import { Card } from '../components/ui/Card';
import { DataStateBanner } from '../components/ui/DataStateBanner';
import { Skeleton } from '../components/ui/Skeleton';
import { api } from '../lib/api';

export function AnalyticsPage() {
  const [report, setReport] = useState<AnalyticsReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api
      .getAnalytics()
      .then((res) => {
        if (active) setReport(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load analytics');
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
        <Skeleton className="h-36 w-full" />
        <Skeleton className="h-72 w-full" />
      </div>
    );
  }

  if (error || !report) {
    return (
      <DataStateBanner
        tone="warning"
        title="Analytics Unavailable"
        description={error || 'Analytics data could not be loaded.'}
      />
    );
  }

  const maxArea = Math.max(1, ...report.businessesByArea.map((a) => a.count));
  const maxCat = Math.max(1, ...report.businessesByCategory.map((c) => c.count));
  const funnelMax = Math.max(1, report.funnel.discovered);

  const funnelStages = [
    { label: 'Businesses Discovered', count: report.funnel.discovered },
    { label: 'Leads Saved', count: report.funnel.leadsSaved },
    { label: 'Contacted', count: report.funnel.contacted },
    { label: 'Visits Completed', count: report.funnel.visited },
    { label: 'Converted Leads', count: report.funnel.converted },
    { label: 'Installations Completed', count: report.funnel.installationsCompleted },
  ];

  return (
    <div className="space-y-6">
      <div>
        <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#01472e]/70">
          Database-Backed Performance Metrics
        </p>
        <h1 className="font-display text-4xl uppercase sm:text-5xl">Analytics & Reporting</h1>
      </div>

      {report.isSampleDataIncluded && (
        <DataStateBanner
          tone="sample"
          title="Computed from Active Store"
          description="All charts below are computed dynamically from stored records (including clearly tagged sample records and any records you added)."
        />
      )}

      {/* Conversion Funnel */}
      <Card tone="olive" className="p-6">
        <h2 className="mb-4 font-display text-2xl uppercase">Discovery-to-Installation Funnel</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          {funnelStages.map((stage) => {
            const pct = Math.round((stage.count / funnelMax) * 100);
            return (
              <div key={stage.label} className="rounded-2xl bg-[#fefae0] p-4">
                <div className="text-[10px] font-bold uppercase tracking-[0.12em] opacity-75">
                  {stage.label}
                </div>
                <div className="mt-2 font-display text-3xl">{stage.count}</div>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-[#e9edc9]">
                  <div className="h-full bg-[#01472e]" style={{ width: `${pct}%` }} />
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card tone="cream" className="p-6">
          <h2 className="mb-4 font-display text-2xl uppercase">Businesses by Area</h2>
          <div className="space-y-3">
            {report.businessesByArea.map((row) => (
              <div key={row.area}>
                <div className="mb-1 flex justify-between text-xs font-semibold">
                  <span>{row.area}</span>
                  <span>{row.count}</span>
                </div>
                <div className="h-3 overflow-hidden rounded-full bg-[#e9edc9]">
                  <div
                    className="h-full rounded-full bg-[#01472e]"
                    style={{ width: `${Math.round((row.count / maxArea) * 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </Card>

        <Card tone="cream" className="p-6">
          <h2 className="mb-4 font-display text-2xl uppercase">Businesses by Category</h2>
          <div className="space-y-3">
            {report.businessesByCategory.map((row) => (
              <div key={row.category}>
                <div className="mb-1 flex justify-between text-xs font-semibold">
                  <span>{row.category}</span>
                  <span>{row.count}</span>
                </div>
                <div className="h-3 overflow-hidden rounded-full bg-[#e9edc9]">
                  <div
                    className="h-full rounded-full bg-[#a3b18a]"
                    style={{ width: `${Math.round((row.count / maxCat) * 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </Card>
      </div>

      {/* Email Campaign Performance & Field Agent Performance */}
      <div className="grid gap-6 lg:grid-cols-12">
        <Card tone="sage" className="p-6 lg:col-span-5">
          <h2 className="mb-4 font-display text-2xl uppercase">Email Campaign Metrics</h2>
          <dl className="grid grid-cols-2 gap-4 text-sm">
            <div className="rounded-2xl bg-[#fefae0] p-4">
              <dt className="text-[10px] font-bold uppercase tracking-[0.12em] opacity-70">
                Campaigns
              </dt>
              <dd className="mt-1 font-display text-3xl">
                {report.emailPerformance.totalCampaigns}
              </dd>
            </div>
            <div className="rounded-2xl bg-[#fefae0] p-4">
              <dt className="text-[10px] font-bold uppercase tracking-[0.12em] opacity-70">
                Targeted Recipients
              </dt>
              <dd className="mt-1 font-display text-3xl">
                {report.emailPerformance.totalRecipients}
              </dd>
            </div>
            <div className="rounded-2xl bg-[#fefae0] p-4">
              <dt className="text-[10px] font-bold uppercase tracking-[0.12em] opacity-70">
                Delivered
              </dt>
              <dd className="mt-1 font-display text-3xl">{report.emailPerformance.delivered}</dd>
            </div>
            <div className="rounded-2xl bg-[#fefae0] p-4">
              <dt className="text-[10px] font-bold uppercase tracking-[0.12em] opacity-70">
                Bounced / Unsub
              </dt>
              <dd className="mt-1 font-display text-3xl">
                {report.emailPerformance.bounced} / {report.emailPerformance.unsubscribed}
              </dd>
            </div>
          </dl>
        </Card>

        <Card tone="cream" className="p-6 lg:col-span-7">
          <h2 className="mb-4 font-display text-2xl uppercase">Field-Agent Performance</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[#01472e]/12 text-[10px] font-bold uppercase tracking-[0.14em]">
                <tr>
                  <th className="py-3">Agent</th>
                  <th className="py-3">Assigned Leads</th>
                  <th className="py-3">Visits Completed</th>
                  <th className="py-3">Converted</th>
                  <th className="py-3">Installations</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#01472e]/10">
                {report.agentPerformance.map((ag) => (
                  <tr key={ag.agentId}>
                    <td className="py-3 font-semibold">{ag.agentName}</td>
                    <td className="py-3">{ag.assignedLeads}</td>
                    <td className="py-3">{ag.visitsCompleted}</td>
                    <td className="py-3">{ag.conversions}</td>
                    <td className="py-3 font-bold">{ag.installationsCompleted}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </div>
  );
}
