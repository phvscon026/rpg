import type { ButtonHTMLAttributes, ReactNode } from 'react';

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'success';
type ButtonSize = 'sm' | 'md' | 'lg';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** 'dark' (padrão) para as telas de mesa imersivas; 'light' para o hub claro. */
  tone?: 'dark' | 'light';
  icon?: ReactNode;
  fullWidth?: boolean;
}

const darkVariantClasses: Record<ButtonVariant, string> = {
  primary:
    'bg-brass text-canvas hover:bg-brass-hover active:scale-[0.98] font-semibold border border-brass',
  secondary:
    'bg-elevated text-ink hover:bg-[#2C2823] active:scale-[0.98] border border-strong font-medium',
  ghost:
    'bg-transparent text-ink-secondary hover:bg-elevated hover:text-ink border border-transparent',
  danger:
    'bg-crimson text-ink hover:bg-crimson-hover active:scale-[0.98] border border-crimson font-semibold',
  success:
    'bg-verdigris text-ink hover:bg-verdigris-hover active:scale-[0.98] border border-verdigris font-semibold',
};

const lightVariantClasses: Record<ButtonVariant, string> = {
  primary:
    'bg-brass text-canvas hover:bg-brass-hover active:scale-[0.98] font-semibold border border-brass',
  secondary:
    'bg-[#FFFFFF] text-[#111111] hover:bg-[#F5F5F5] active:scale-[0.98] border border-[#C4C4C4] font-medium',
  ghost:
    'bg-transparent text-[#555555] hover:bg-[#F5F5F5] hover:text-[#111111] border border-transparent',
  danger:
    'bg-[#D93025] text-[#FFFFFF] hover:bg-[#B91C1C] active:scale-[0.98] border border-[#D93025] font-semibold',
  success:
    'bg-verdigris text-[#FFFFFF] hover:bg-verdigris-hover active:scale-[0.98] border border-verdigris font-semibold',
};

const sizeClasses: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-xs rounded-md gap-1.5',
  md: 'h-10 px-4 text-sm rounded-lg gap-2',
  lg: 'h-11 px-5 text-sm rounded-lg gap-2',
};

export function Button({
  variant = 'secondary',
  size = 'md',
  tone = 'dark',
  icon,
  fullWidth = false,
  className = '',
  children,
  disabled,
  ...props
}: ButtonProps) {
  const variantClasses =
    tone === 'light' ? lightVariantClasses : darkVariantClasses;

  return (
    <button
      disabled={disabled}
      className={`inline-flex items-center justify-center transition-all duration-150 cursor-pointer select-none disabled:opacity-45 disabled:pointer-events-none ${variantClasses[variant]} ${sizeClasses[size]} ${fullWidth ? 'w-full' : ''} ${className}`}
      {...props}
    >
      {icon && <span className="shrink-0">{icon}</span>}
      {children}
    </button>
  );
}
