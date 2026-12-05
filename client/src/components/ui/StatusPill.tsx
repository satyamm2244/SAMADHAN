import type {
  DiscoveryState,
  EmailCampaignStatus,
  LeadStatus,
  VisitStatus,
} from '@samadhan/shared';

type AnyStatus = DiscoveryState | LeadStatus | VisitStatus | EmailCampaignStatus;

const LABELS: Record<string, string> = {
  // Discovery
  newly_listed_online: 'Newly Listed Online',
  opening_announced: 'Opening Announced',
  confirmed_physically_open: 'Confirmed Physically Open',
  existing_updated: 'Existing Updated',
  // Lead
  new: 'New',
  not_contacted: 'Not Contacted',
  contacted: 'Contacted',
  interested: 'Interested',
  not_interested: 'Not Interested',
  follow_up_required: 'Follow-Up Required',
  visit_scheduled: 'Visit Scheduled',
  visited: 'Visited',
  converted: 'Converted',
  installation_completed: 'Installation Completed',
  // Visit
  pending: 'Pending',
  on_the_way: 'On the Way',
  // Campaign
  draft: 'Draft',
  pending_approval: 'Pending Approval',
  approved: 'Approved',
  scheduled: 'Scheduled',
  sending: 'Sending',
  sent: 'Sent',
  paused: 'Paused',
  failed: 'Failed',
};

const STYLES: Record<string, string> = {
  confirmed_physically_open: 'bg-[#01472e] text-[#fefae0] border-[#01472e]',
  installation_completed: 'bg-[#01472e] text-[#fefae0] border-[#01472e]',
  converted: 'bg-[#01472e] text-[#e9edc9] border-[#01472e]',
  sent: 'bg-[#01472e] text-[#fefae0] border-[#01472e]',
  approved: 'bg-[#ccd5ae] text-[#01472e] border-[#01472e]/25',
  interested: 'bg-[#ccd5ae] text-[#01472e] border-[#01472e]/25',
  visited: 'bg-[#ccd5ae] text-[#01472e] border-[#01472e]/25',
  opening_announced: 'bg-[#e9edc9] text-[#01472e] border-[#01472e]/25',
  visit_scheduled: 'bg-[#e9edc9] text-[#01472e] border-[#01472e]/25',
  on_the_way: 'bg-[#e9edc9] text-[#01472e] border-[#01472e]/25',
  follow_up_required: 'bg-[#fefae0] text-[#7c2d12] border-[#7c2d12]/35',
  pending_approval: 'bg-[#fefae0] text-[#7c2d12] border-[#7c2d12]/35',
  not_interested: 'bg-[#a3b18a]/35 text-[#01472e]/70 border-[#01472e]/15',
  failed: 'bg-[#7c2d12] text-[#fefae0] border-[#7c2d12]',
};

export function StatusPill({
  status,
  className = '',
}: {
  status: AnyStatus;
  className?: string;
}) {
  const label = LABELS[status] || status.replace(/_/g, ' ');
  const style = STYLES[status] || 'bg-[#e9edc9]/70 text-[#01472e] border-[#01472e]/20';

  return (
    <span
      className={`inline-flex items-center rounded-full border px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] whitespace-nowrap ${style} ${className}`}
    >
      {label}
    </span>
  );
}
