import { useEffect, useState } from 'react';
import { AlertTriangle, Loader2, Trash2 } from 'lucide-react';
import { Button, Input, Modal } from '../../components/ui';
import type { Campaign } from '../../types';

export interface CampaignStatsSummary {
  characters: number;
  monsters: number;
  maps: number;
  books: number;
}

interface DeleteCampaignModalProps {
  open: boolean;
  onClose: () => void;
  campaign: Campaign | null;
  stats: CampaignStatsSummary | null;
  onConfirmDelete: (campaign: Campaign) => Promise<void>;
}

export function DeleteCampaignModal({
  open,
  onClose,
  campaign,
  stats,
  onConfirmDelete,
}: DeleteCampaignModalProps) {
  const [confirmInput, setConfirmInput] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setConfirmInput('');
      setError(null);
      setDeleting(false);
    }
  }, [open, campaign?.id]);

  if (!campaign) return null;

  const counts = stats ?? { characters: 0, monsters: 0, maps: 0, books: 0 };
  const totalItems = counts.characters + counts.monsters + counts.maps + counts.books;
  const requiresTyping = totalItems > 0;
  const canConfirm =
    !deleting && (!requiresTyping || confirmInput.trim() === campaign.name.trim());

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!campaign || !canConfirm) return;
    setDeleting(true);
    setError(null);
    try {
      await onConfirmDelete(campaign);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível excluir a campanha.');
      setDeleting(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!deleting) onClose();
      }}
      title="Excluir Campanha"
      subtitle="Esta ação é permanente e não pode ser desfeita."
      size="sm"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="p-3.5 rounded-md bg-crimson-soft border border-crimson flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-[#E88A87] shrink-0 mt-0.5" />
          <div className="space-y-1 text-xs text-ink-secondary">
            <p>
              Você está prestes a apagar permanentemente a campanha{' '}
              <strong className="text-ink">{campaign.name}</strong>.
            </p>
            <p className="text-ink-muted">
              Todos os dados vinculados serão removidos do banco local, do disco e da fila de
              revisão de IA:
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 text-xs">
          <div className="px-3 py-2 rounded-md bg-inset border border-subtle flex items-center justify-between">
            <span className="text-ink-secondary">Fichas</span>
            <strong className="text-ink tabular-stat">{counts.characters}</strong>
          </div>
          <div className="px-3 py-2 rounded-md bg-inset border border-subtle flex items-center justify-between">
            <span className="text-ink-secondary">Monstros</span>
            <strong className="text-ink tabular-stat">{counts.monsters}</strong>
          </div>
          <div className="px-3 py-2 rounded-md bg-inset border border-subtle flex items-center justify-between">
            <span className="text-ink-secondary">Mapas</span>
            <strong className="text-ink tabular-stat">{counts.maps}</strong>
          </div>
          <div className="px-3 py-2 rounded-md bg-inset border border-subtle flex items-center justify-between">
            <span className="text-ink-secondary">Livros PDF</span>
            <strong className="text-ink tabular-stat">{counts.books}</strong>
          </div>
        </div>

        {requiresTyping && (
          <div className="space-y-1.5 pt-1">
            <p className="text-xs text-ink-secondary">
              Digite{' '}
              <code className="px-1.5 py-0.5 rounded bg-inset border border-strong text-brass font-mono font-semibold select-all">
                {campaign.name}
              </code>{' '}
              para confirmar a exclusão permanente:
            </p>
            <Input
              placeholder={campaign.name}
              value={confirmInput}
              onChange={(e) => setConfirmInput(e.target.value)}
              disabled={deleting}
              autoFocus
            />
          </div>
        )}

        {error && (
          <div className="p-2.5 rounded-md bg-crimson-soft border border-crimson text-xs text-[#E88A87]">
            {error}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" disabled={deleting} onClick={onClose}>
            Cancelar
          </Button>
          <Button
            type="submit"
            variant="danger"
            disabled={!canConfirm}
            icon={
              deleting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Trash2 className="w-4 h-4" />
              )
            }
          >
            {deleting
              ? 'Excluindo...'
              : requiresTyping
                ? 'Excluir Permanentemente'
                : 'Excluir Campanha'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
