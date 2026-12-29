import type { DieSides } from '../../lib/dice';

interface DieIconProps {
  sides: DieSides;
  className?: string;
}

export function DieIcon({ sides, className = 'w-5 h-5' }: DieIconProps) {
  switch (sides) {
    case 4:
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className={className}>
          <polygon points="12,3 21,19 3,19" strokeLinejoin="round" />
          <line x1="12" y1="3" x2="12" y2="19" strokeOpacity="0.45" />
        </svg>
      );
    case 6:
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className={className}>
          <rect x="4" y="4" width="16" height="16" rx="2" />
          <circle cx="9" cy="9" r="1" fill="currentColor" />
          <circle cx="15" cy="15" r="1" fill="currentColor" />
          <circle cx="12" cy="12" r="1" fill="currentColor" />
        </svg>
      );
    case 8:
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className={className}>
          <polygon points="12,2 21,12 12,22 3,12" strokeLinejoin="round" />
          <line x1="3" y1="12" x2="21" y2="12" strokeOpacity="0.45" />
        </svg>
      );
    case 10:
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className={className}>
          <polygon points="12,2 20,10 12,22 4,10" strokeLinejoin="round" />
          <polyline points="4,10 12,13 20,10" strokeOpacity="0.45" />
        </svg>
      );
    case 12:
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className={className}>
          <polygon points="12,2 20,7 20,17 12,22 4,17 4,7" strokeLinejoin="round" />
          <polygon points="12,7 16,10 15,15 9,15 8,10" strokeOpacity="0.45" />
        </svg>
      );
    case 20:
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className={className}>
          <polygon points="12,2 21,7 21,17 12,22 3,17 3,7" strokeLinejoin="round" />
          <polygon points="12,5 18,16 6,16" strokeOpacity="0.55" strokeLinejoin="round" />
        </svg>
      );
    case 100:
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className={className}>
          <polygon points="8,3 14,9 8,18 2,9" strokeLinejoin="round" />
          <polygon points="16,6 22,12 16,21 10,12" strokeLinejoin="round" />
        </svg>
      );
  }
}
