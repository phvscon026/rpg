import { useEffect, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { X } from 'lucide-react';
import { MODAL_OVERLAY_VARIANTS, MODAL_PANEL_VARIANTS } from './motion';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  /** 'dark' (padrão) para as telas de mesa imersivas; 'light' para o hub claro. */
  tone?: 'dark' | 'light';
  children: ReactNode;
}

const sizeMap = {
  sm: 'max-w-md',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
  xl: 'max-w-4xl',
};

const toneMap = {
  dark: {
    backdrop: 'bg-black/75',
    panel: 'bg-surface border-strong',
    header: 'border-subtle bg-elevated',
    title: 'text-ink',
    subtitle: 'text-ink-secondary',
    close:
      'text-ink-secondary hover:text-ink hover:bg-surface border border-transparent hover:border-subtle',
  },
  light: {
    backdrop: 'bg-black/60',
    panel: 'bg-[#FFFFFF] border-[#EAEAEA] shadow-xl',
    header: 'border-[#EAEAEA] bg-[#FAFAFA]',
    title: 'text-[#111111]',
    subtitle: 'text-[#767676]',
    close:
      'text-[#767676] hover:text-[#111111] hover:bg-[#F5F5F5] border border-transparent',
  },
} as const;

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  size = 'md',
  tone = 'dark',
  children,
}: ModalProps) {
  const t = toneMap[tone];

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="modal-backdrop"
          variants={MODAL_OVERLAY_VARIANTS}
          initial="initial"
          animate="animate"
          exit="exit"
          className={`fixed inset-0 z-50 flex items-center justify-center p-4 safe-inset-padding overscroll-contain ${t.backdrop}`}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.div
            key="modal-panel"
            variants={MODAL_PANEL_VARIANTS}
            initial="initial"
            animate="animate"
            exit="exit"
            className={`w-full ${sizeMap[size]} rounded-lg border overflow-hidden flex flex-col max-h-[90dvh] ${t.panel}`}
          >
            <div className={`flex items-start justify-between gap-4 px-5 py-4 border-b shrink-0 ${t.header}`}>
              <div>
                <h2 className={`text-lg font-bold font-editorial ${t.title}`}>{title}</h2>
                {subtitle && <p className={`text-xs mt-0.5 ${t.subtitle}`}>{subtitle}</p>}
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Fechar"
                className={`p-1.5 rounded-md cursor-pointer transition-colors touch-target flex items-center justify-center ${t.close}`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto overscroll-contain">{children}</div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
