import { useEffect, useState } from 'react';
import { AlertTriangle, Loader2, Trash2, X } from 'lucide-react';
import type { Character } from '../../types';

interface DeleteCharactersBatchModalProps {
  open: boolean;
  onClose: () => void;
  targets: Character[];
  onConfirmDelete: (targets: Character[]) => Promise<void>;
}

export function DeleteCharactersBatchModal({
  open,
  onClose,
  targets,
  onConfirmDelete,
}: DeleteCharactersBatchModalProps) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setSubmitting(false);
      setError(null);
    }
  }, [open, targets.length]);

  if (!open || targets.length === 0) return null;

  const isMultiple = targets.length > 1;
  const hasAttachments = targets.some(
    (c) =>
      Boolean(
        c.avatarBlobId ||
          c.avatarUrl ||
          c.tokenBlobId ||
          c.tokenUrl ||
          c.pdfSheetBlobId ||
          c.pdfSheetUrl ||
          c.portraitBlobId ||
          c.portraitUrl,
      ),
  );

  async function handleConfirm() {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await onConfirmDelete(targets);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao apagar fichas selecionadas.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
      onClick={submitting ? undefined : onClose}
    >
      <div
        className="w-full max-w-md rounded-lg bg-surface border border-subtle text-ink shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-subtle flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[var(--danger-text)]">
            <AlertTriangle className="w-5 h-5 shrink-0" />
            <h2 className="text-base font-extrabold text-ink">
              {isMultiple ? `Apagar ${targets.length} fichas?` : 'Apagar ficha de personagem?'}
            </h2>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Fechar confirmação"
            className="p-1 text-ink-muted hover:text-ink cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="max-h-44 overflow-y-auto space-y-1.5 pr-1">
            {targets.map((ch) => (
              <div
                key={ch.id}
                className="px-3 py-2 rounded-md bg-canvas border border-subtle flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold text-ink truncate">{ch.name}</div>
                  <div className="text-[11px] text-ink-muted truncate">
                    {ch.race} • {ch.className} Nv. {ch.level}
                  </div>
                </div>
                {(ch.pdfSheetBlobId || ch.pdfSheetUrl) && (
                  <span className="px-1.5 py-0.5 rounded bg-accent-soft border border-accent-border text-[10px] font-bold text-accent-text shrink-0">
                    PDF
                  </span>
                )}
              </div>
            ))}
          </div>

          <div className="p-3 rounded-md bg-crimson-soft border border-crimson/40 text-xs text-[var(--danger-text)] space-y-1">
            <p className="font-bold">Exclusão definitiva na mesa e neste dispositivo:</p>
            <p>
              {isMultiple
                ? 'As fichas, suas anotações, entradas no Rastreador de Iniciativa e tokens no Mapa Tático (/mesa) serão removidos permanentemente.'
                : 'A ficha, suas anotações, entrada no Rastreador de Iniciativa e token no Mapa Tático (/mesa) serão removidos permanentemente.'}
            </p>
            {hasAttachments && (
              <p className="font-semibold pt-0.5">
                Arquivos vinculados (avatar/token, retrato ou PDF anexado) também serão apagados do
                disco e do IndexedDB.
              </p>
            )}
          </div>

          {error && (
            <div className="p-2.5 rounded-md bg-crimson-soft border border-crimson text-xs text-[var(--danger-text)]">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="h-9 px-4 rounded-md border border-strong bg-surface hover:bg-inset text-xs font-semibold text-ink-secondary cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleConfirm()}
              className="h-9 px-4 rounded-md bg-crimson hover:bg-crimson-hover text-accent-contrast text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {submitting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Trash2 className="w-3.5 h-3.5" />
              )}
              <span>
                {submitting
                  ? 'Apagando...'
                  : isMultiple
                    ? `Apagar ${targets.length} fichas`
                    : 'Apagar Ficha'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
