export function Skeleton({ className = '' }: { className?: string }) {
  return (
    <div
      className={`animate-pulse rounded-2xl bg-[#ccd5ae]/60 ${className}`}
      aria-hidden="true"
    />
  );
}
