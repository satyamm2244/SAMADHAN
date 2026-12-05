import { AlertCircle, CheckCircle2, Info } from 'lucide-react';

interface DataStateBannerProps {
  tone?: 'sample' | 'info' | 'warning' | 'success';
  title: string;
  description: string;
  action?: React.ReactNode;
}

export function DataStateBanner({
  tone = 'info',
  title,
  description,
  action,
}: DataStateBannerProps) {
  const styles = {
    sample: 'bg-[#e9edc9] border-[#01472e]/20 text-[#01472e]',
    info: 'bg-[#ccd5ae]/60 border-[#01472e]/20 text-[#01472e]',
    warning: 'bg-[#fefae0] border-[#7c2d12]/35 text-[#7c2d12]',
    success: 'bg-[#ccd5ae] border-[#01472e]/30 text-[#01472e]',
  };

  const Icon =
    tone === 'warning' ? AlertCircle : tone === 'success' ? CheckCircle2 : Info;

  return (
    <div
      className={`flex flex-col gap-3 rounded-[1.5rem] border px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between ${styles[tone]}`}
      role="status"
    >
      <div className="flex items-start gap-3">
        <Icon className="mt-0.5 h-4 w-4 shrink-0" />
        <div className="text-xs leading-relaxed">
          <span className="font-bold uppercase tracking-[0.12em]">{title}: </span>
          <span className="opacity-90">{description}</span>
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
