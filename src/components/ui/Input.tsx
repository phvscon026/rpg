import type { InputHTMLAttributes, TextareaHTMLAttributes } from 'react';

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  /** Mantido por compatibilidade de assinatura — usa tokens semânticos automáticos. */
  tone?: 'dark' | 'light';
}

const fieldClasses =
  'bg-inset border-strong text-ink placeholder:text-ink-muted focus:border-accent';

export function Input({ label, tone: _tone, className = '', id, ...props }: InputProps) {
  const inputId = id || (label ? `input-${label.toLowerCase().replace(/\s+/g, '-')}` : undefined);
  return (
    <div className="flex flex-col gap-1.5">
      {label && (
        <label htmlFor={inputId} className="text-xs font-semibold text-ink-secondary">
          {label}
        </label>
      )}
      <input
        id={inputId}
        className={`h-10 w-full rounded-md border px-3 text-sm focus:outline-none transition-colors ${fieldClasses} ${className}`}
        {...props}
      />
    </div>
  );
}

interface TextAreaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  tone?: 'dark' | 'light';
}

export function TextArea({ label, tone: _tone, className = '', id, ...props }: TextAreaProps) {
  const areaId = id || (label ? `area-${label.toLowerCase().replace(/\s+/g, '-')}` : undefined);
  return (
    <div className="flex flex-col gap-1.5">
      {label && (
        <label htmlFor={areaId} className="text-xs font-semibold text-ink-secondary">
          {label}
        </label>
      )}
      <textarea
        id={areaId}
        className={`w-full rounded-md border p-3 text-sm focus:outline-none transition-colors ${fieldClasses} ${className}`}
        {...props}
      />
    </div>
  );
}
