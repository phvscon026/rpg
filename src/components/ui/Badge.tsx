import type { ReactNode } from 'react';

type BadgeVariant = 'neutral' | 'gold' | 'danger' | 'success' | 'info' | 'copper';

interface BadgeProps {
  variant?: BadgeVariant;
  className?: string;
  children: ReactNode;
}

const variantMap: Record<BadgeVariant, string> = {
  neutral: 'bg-elevated text-ink-secondary border-strong',
  gold: 'bg-accent-soft text-accent-text border-accent-border',
  danger: 'bg-crimson-soft text-[var(--danger-text)] border-crimson',
  success: 'bg-verdigris-soft text-[var(--success-text)] border-verdigris',
  info: 'bg-mineral-soft text-[var(--info-text)] border-mineral',
  copper: 'bg-copper-soft text-[var(--warning-text)] border-copper',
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
