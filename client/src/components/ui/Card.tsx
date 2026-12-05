import React from 'react';

interface CardProps {
  children: React.ReactNode;
  className?: string;
  tone?: 'cream' | 'olive' | 'sage' | 'forest';
  hero?: boolean;
}

const TONE_CLASSES: Record<NonNullable<CardProps['tone']>, string> = {
  cream: 'bg-[#fefae0] text-[#01472e] border border-[#01472e]/12',
  olive: 'bg-[#e9edc9] text-[#01472e] border border-[#01472e]/12',
  sage: 'bg-[#ccd5ae] text-[#01472e] border border-[#01472e]/15',
  forest: 'bg-[#01472e] text-[#fefae0] border border-[#fefae0]/15',
};

export function Card({
  children,
  className = '',
  tone = 'cream',
  hero = false,
}: CardProps) {
  const radius = hero ? 'rounded-[2.5rem] lg:rounded-[4rem]' : 'rounded-[1.75rem] lg:rounded-[2.5rem]';
  return (
    <div className={`${radius} ${TONE_CLASSES[tone]} editorial-shadow ${className}`}>
      {children}
    </div>
  );
}
