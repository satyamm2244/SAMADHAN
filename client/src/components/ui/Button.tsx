import React from 'react';
import { Loader2 } from 'lucide-react';

type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger';
type ButtonSize = 'sm' | 'md' | 'lg';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: React.ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-[#01472e] text-[#fefae0] hover:bg-[#025e3d] border border-[#01472e] editorial-shadow-sm',
  secondary:
    'bg-[#ccd5ae] text-[#01472e] hover:bg-[#b8c493] border border-[#01472e]/15',
  outline:
    'bg-transparent text-[#01472e] border border-[#01472e]/30 hover:bg-[#e9edc9]',
  ghost:
    'bg-transparent text-[#01472e] border border-transparent hover:bg-[#e9edc9]/70',
  danger:
    'bg-[#7c2d12] text-[#fefae0] border border-[#7c2d12] hover:bg-[#9a3412]',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'min-h-9 px-3.5 py-1.5 text-[11px]',
  md: 'min-h-11 px-5 py-2.5 text-xs',
  lg: 'min-h-12 px-6 py-3 text-xs',
};

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  icon,
  children,
  className = '',
  disabled,
  type = 'button',
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center gap-2 rounded-full font-semibold uppercase tracking-[0.12em] editorial-transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed active:scale-[0.98] ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
      {...props}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : icon}
      {children}
    </button>
  );
}
