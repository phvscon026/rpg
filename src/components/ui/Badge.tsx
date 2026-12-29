import type { ReactNode } from 'react';

type BadgeVariant = 'neutral' | 'gold' | 'danger' | 'success' | 'info' | 'copper';

interface BadgeProps {
  variant?: BadgeVariant;
  className?: string;
  children: ReactNode;
}

const variantMap: Record<BadgeVariant, string> = {
  neutral: 'bg-elevated text-ink-secondary border-strong',
  gold: 'bg-brass-soft text-brass border-brass',
  danger: 'bg-crimson-soft text-[#E88A87] border-crimson',
  success: 'bg-verdigris-soft text-[#82C9A0] border-verdigris',
  info: 'bg-mineral-soft text-[#8FB7D4] border-mineral',
  copper: 'bg-copper-soft text-[#E59E6E] border-copper',
};

export function Badge({ variant = 'neutral', className = '', children }: BadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold tracking-wide rounded-md border ${variantMap[variant]} ${className}`}
    >
      {children}
    </span>
  );
}
