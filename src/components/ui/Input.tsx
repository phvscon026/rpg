import type { InputHTMLAttributes, TextareaHTMLAttributes } from 'react';

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
}

export function Input({ label, className = '', id, ...props }: InputProps) {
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
        className={`h-10 w-full rounded-md bg-inset border border-strong px-3 text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:border-brass transition-colors ${className}`}
        {...props}
      />
    </div>
  );
}

interface TextAreaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
}

export function TextArea({ label, className = '', id, ...props }: TextAreaProps) {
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
        className={`w-full rounded-md bg-inset border border-strong p-3 text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:border-brass transition-colors ${className}`}
        {...props}
      />
    </div>
  );
}
