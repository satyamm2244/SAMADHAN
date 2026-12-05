import React from 'react';

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-[2rem] border border-dashed border-[#01472e]/25 bg-[#e9edc9]/40 px-6 py-12 text-center">
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-[#ccd5ae] text-[#01472e]">
        {icon}
      </div>
      <h3 className="font-display text-2xl uppercase tracking-wide text-[#01472e]">{title}</h3>
      <p className="mt-2 max-w-md text-sm text-[#01472e]/75">{description}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
