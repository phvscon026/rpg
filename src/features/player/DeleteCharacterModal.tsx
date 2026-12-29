import { useState } from 'react';
import { AlertTriangle, FileText, Image as ImageIcon, Loader2, Trash2 } from 'lucide-react';
import { Badge, Button, Modal } from '../../components/ui';
import type { Character } from '../../types';

interface DeleteCharacterModalProps {
  open: boolean;
  onClose: () => void;
  character: Character | null;
  onConfirmDelete: (character: Character) => Promise<void>;
}

export function DeleteCharacterModal({
  open,
  onClose,
  character,
  onConfirmDelete,
}: DeleteCharacterModalProps) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!character) return null;

  const hasPdf = Boolean(character.pdfSheetBlobId || character.pdfSheetUrl);
  const hasAvatar = Boolean(character.avatarBlobId);

  async function handleConfirm() {
    if (!character || deleting) return;
    setDeleting(true);
    setError(null);
    try {
      await onConfirmDelete(character);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao excluir ficha.');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!deleting) onClose();
      }}
      title="Excluir Ficha de Personagem"
      subtitle="Esta ação remove a ficha permanentemente."
      size="sm"
    >
      <div className="space-y-4">
        <div className="p-3.5 rounded-md bg-crimson-soft border border-crimson flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-[#E88A87] shrink-0 mt-0.5" />
          <div className="space-y-1 text-xs text-ink-secondary">
            <p className="text-sm font-bold text-ink font-editorial">{character.name}</p>
            <p>
              {character.race} • {character.className} • Nível{' '}
              <span className="tabular-stat">{character.level}</span>
            </p>
            <p className="text-ink-muted pt-1">
              A ficha também será removida da iniciativa e do mapa tático caso esteja em uso.
            </p>
          </div>
        </div>

        {(hasPdf || hasAvatar) && (
          <div className="p-3 rounded-md bg-inset border border-subtle space-y-2 text-xs">
            <span className="text-[11px] font-bold uppercase tracking-wider text-ink-secondary block">
              Anexos vinculados que também serão apagados:
            </span>
            <div className="flex flex-wrap gap-2">
              {hasPdf && (
                <Badge variant="copper">
                  <FileText className="w-3 h-3" />
                  {character.pdfSheetFileName || 'Ficha em PDF'}
                </Badge>
              )}
              {hasAvatar && (
                <Badge variant="neutral">
                  <ImageIcon className="w-3 h-3" />
                  Avatar / Token
                </Badge>
              )}
            </div>
          </div>
        )}

        {error && (
          <div className="p-2.5 rounded-md bg-crimson-soft border border-crimson text-xs text-[#E88A87]">
            {error}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" disabled={deleting} onClick={onClose}>
            Cancelar
          </Button>
          <Button
            type="button"
            variant="danger"
            disabled={deleting}
            icon={
              deleting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Trash2 className="w-4 h-4" />
              )
            }
            onClick={handleConfirm}
          >
            {deleting ? 'Excluindo...' : 'Excluir Ficha'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
