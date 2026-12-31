import type { ButtonHTMLAttributes, ReactNode } from 'react';

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'success';
type ButtonSize = 'sm' | 'md' | 'lg';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Mantido por compatibilidade de assinatura — usa tokens semânticos automáticos claro/escuro. */
  tone?: 'dark' | 'light';
  icon?: ReactNode;
  fullWidth?: boolean;
}

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    'bg-accent text-accent-contrast hover:bg-accent-hover active:scale-[0.98] font-bold border border-accent',
  secondary:
    'bg-surface text-ink hover:bg-elevated active:scale-[0.98] border border-strong font-semibold',
  ghost:
    'bg-transparent text-ink-secondary hover:bg-elevated hover:text-ink border border-transparent font-medium',
  danger:
    'bg-crimson text-accent-contrast hover:bg-crimson-hover active:scale-[0.98] border border-crimson font-bold',
  success:
    'bg-verdigris text-accent-contrast hover:bg-verdigris-hover active:scale-[0.98] border border-verdigris font-bold',
};

const sizeClasses: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-xs rounded-md gap-1.5',
  md: 'h-10 px-4 text-sm rounded-lg gap-2',
  lg: 'h-11 px-5 text-sm rounded-lg gap-2',
};

export function Button({
  variant = 'secondary',
  size = 'md',
  tone: _tone,
  icon,
  fullWidth = false,
  className = '',
  children,
  disabled,
  ...props
}: ButtonProps) {
  return (
    <button
      disabled={disabled}
      className={`inline-flex items-center justify-center transition-colors duration-150 cursor-pointer select-none disabled:opacity-45 disabled:pointer-events-none ${variantClasses[variant]} ${sizeClasses[size]} ${fullWidth ? 'w-full' : ''} ${className}`}
      {...props}
    >
      {icon && <span className="shrink-0">{icon}</span>}
      {children}
    </button>
  );
}
