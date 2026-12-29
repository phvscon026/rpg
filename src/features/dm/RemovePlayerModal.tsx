import { useEffect, useState } from 'react';
import { AlertTriangle, Loader2, UserMinus } from 'lucide-react';
import { Badge, Button, Modal } from '../../components/ui';

export interface RemovePlayerTarget {
  id: string;
  name: string;
  race?: string;
  className?: string;
  level?: number;
  hasPdf?: boolean;
  hasAvatar?: boolean;
  isOnline?: boolean;
}

interface RemovePlayerModalProps {
  open: boolean;
  onClose: () => void;
  target: RemovePlayerTarget | null;
  onConfirmRemove: (target: RemovePlayerTarget) => Promise<void>;
}

export function RemovePlayerModal({
  open,
  onClose,
  target,
  onConfirmRemove,
}: RemovePlayerModalProps) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setSubmitting(false);
      setError(null);
    }
  }, [open, target?.id]);

  if (!target) return null;

  async function handleConfirm() {
    if (!target || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await onConfirmRemove(target);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao remover jogador da campanha.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={submitting ? () => {} : onClose}
      title="Remover Jogador da Campanha"
      subtitle="Esta ação remove permanentemente o personagem e desconecta o jogador da mesa."
      size="sm"
    >
      <div className="space-y-4">
        <div className="p-3.5 rounded-md bg-crimson-soft border border-crimson space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 text-[#E88A87] font-bold text-sm">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span className="truncate">{target.name}</span>
            </div>
            {target.isOnline && <Badge variant="success">Conectado</Badge>}
          </div>
          {(target.race || target.className) && (
            <p className="text-xs text-ink-secondary">
              {[target.race, target.className, target.level ? `Nv. ${target.level}` : '']
                .filter(Boolean)
                .join(' • ')}
            </p>
          )}
        </div>

        <div className="p-3 rounded-md bg-inset border border-subtle space-y-2 text-xs text-ink-secondary">
          <p className="font-semibold text-ink">O que será removido permanentemente:</p>
          <ul className="space-y-1.5 list-disc pl-4">
            <li>A ficha do personagem e todas as suas anotações nesta campanha.</li>
            <li>
              Avatar/token e arquivo PDF de ficha vinculados a este personagem
              {target.hasPdf || target.hasAvatar ? ' (anexos detectados).' : ' (se existirem).'}
            </li>
            <li>
              Presença na sessão ativa, token no Mapa Tático e entrada no Rastreador de Iniciativa.
            </li>
            <li>
              Desconexão imediata do dispositivo do jogador caso esteja conectado pelo celular/PC.
            </li>
          </ul>
        </div>

        {error && (
          <div className="p-2.5 rounded-md bg-crimson-soft border border-crimson text-xs text-[#E88A87]">
            {error}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-subtle">
          <Button variant="ghost" onClick={onClose} disabled={submitting}>
            Cancelar
          </Button>
          <Button
            variant="danger"
            onClick={handleConfirm}
            disabled={submitting}
            icon={
              submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <UserMinus className="w-4 h-4" />
              )
            }
          >
            {submitting ? 'Removendo...' : 'Remover da Campanha'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
