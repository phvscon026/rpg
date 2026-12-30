import type { InputHTMLAttributes, TextareaHTMLAttributes } from 'react';

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  /** 'dark' (padrão) para as telas de mesa imersivas; 'light' para o hub claro. */
  tone?: 'dark' | 'light';
}

const darkFieldClasses =
  'bg-inset border-strong text-ink placeholder:text-ink-muted focus:border-brass';

const lightFieldClasses =
  'bg-[#FFFFFF] border-[#C4C4C4] text-[#111111] placeholder:text-[#767676] focus:border-[#9B0059]';

export function Input({ label, tone = 'dark', className = '', id, ...props }: InputProps) {
  const inputId = id || (label ? `input-${label.toLowerCase().replace(/\s+/g, '-')}` : undefined);
  return (
    <div className="flex flex-col gap-1.5">
      {label && (
        <label
          htmlFor={inputId}
          className={`text-xs font-semibold ${tone === 'light' ? 'text-[#333333]' : 'text-ink-secondary'}`}
        >
          {label}
        </label>
      )}
      <input
        id={inputId}
        className={`h-10 w-full rounded-md border px-3 text-sm focus:outline-none transition-colors ${
          tone === 'light' ? lightFieldClasses : darkFieldClasses
        } ${className}`}
        {...props}
      />
    </div>
  );
}

interface TextAreaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  tone?: 'dark' | 'light';
}

export function TextArea({ label, tone = 'dark', className = '', id, ...props }: TextAreaProps) {
  const areaId = id || (label ? `area-${label.toLowerCase().replace(/\s+/g, '-')}` : undefined);
  return (
    <div className="flex flex-col gap-1.5">
      {label && (
        <label
          htmlFor={areaId}
          className={`text-xs font-semibold ${tone === 'light' ? 'text-[#333333]' : 'text-ink-secondary'}`}
        >
          {label}
        </label>
      )}
      <textarea
        id={areaId}
        className={`w-full rounded-md border p-3 text-sm focus:outline-none transition-colors ${
          tone === 'light' ? lightFieldClasses : darkFieldClasses
        } ${className}`}
        {...props}
      />
    </div>
  );
}
