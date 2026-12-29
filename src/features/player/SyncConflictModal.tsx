import { useState } from 'react';
import { GitCompareArrows, Heart, Loader2, Server, Smartphone } from 'lucide-react';
import { Badge, Button, Modal } from '../../components/ui';
import type { SyncConflict } from '../../lib/bidirectionalSync';

interface SyncConflictModalProps {
  conflict: SyncConflict | null;
  onResolve: (choice: 'local' | 'server') => Promise<void>;
  onClose: () => void;
}

function formatDateTime(ts?: number | string | null): string {
  if (!ts) return 'Sem data';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return 'Sem data';
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function SyncConflictModal({ conflict, onResolve, onClose }: SyncConflictModalProps) {
  const [resolving, setResolving] = useState<'local' | 'server' | null>(null);

  if (!conflict) return null;

  const { localCharacter, serverCharacter } = conflict;

  async function handleChoose(choice: 'local' | 'server') {
    if (resolving) return;
    setResolving(choice);
    try {
      await onResolve(choice);
      onClose();
    } finally {
      setResolving(null);
    }
  }

  return (
    <Modal
      open={Boolean(conflict)}
      onClose={resolving ? () => {} : onClose}
      title="Conflito de Sincronização"
      subtitle="Esta ficha foi alterada tanto no Modo Offline quanto na sessão da mesa. Escolha qual versão manter."
      size="md"
    >
      <div className="space-y-4">
        <div className="flex items-center gap-2 text-xs text-ink-secondary px-1">
          <GitCompareArrows className="w-4 h-4 text-brass shrink-0" />
          <span>
            Personagem: <strong className="text-ink">{localCharacter.name}</strong>
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {/* Versão Local (Offline) */}
          <div className="p-3.5 rounded-md bg-inset border border-brass/70 space-y-2.5 flex flex-col justify-between">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-brass">
                  <Smartphone className="w-3.5 h-3.5" />
                  Este Dispositivo
                </span>
                <Badge variant="gold">Offline</Badge>
              </div>
              <p className="text-[11px] text-ink-secondary">
                Editado em {formatDateTime(localCharacter.updatedAt)}
              </p>
              <div className="pt-1.5 border-t border-subtle text-xs space-y-1 tabular-stat">
                <div className="text-ink font-semibold truncate">{localCharacter.name}</div>
                <div className="text-ink-secondary">
                  {localCharacter.className} Nv. {localCharacter.level}
                </div>
                <div className="inline-flex items-center gap-1 text-[#E88A87] font-semibold">
                  <Heart className="w-3 h-3" /> PV {localCharacter.hpCurrent}/{localCharacter.hpMax}
                </div>
              </div>
            </div>

            <Button
              variant="primary"
              size="sm"
              fullWidth
              disabled={resolving !== null}
              icon={
                resolving === 'local' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Smartphone className="w-3.5 h-3.5" />
                )
              }
              onClick={() => void handleChoose('local')}
            >
              Usar Versão Local
            </Button>
          </div>

          {/* Versão da Mesa (Servidor) */}
          <div className="p-3.5 rounded-md bg-inset border border-strong space-y-2.5 flex flex-col justify-between">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#8FB7D4]">
                  <Server className="w-3.5 h-3.5" />
                  Servidor da Mesa
                </span>
                <Badge variant="info">Online</Badge>
              </div>
              <p className="text-[11px] text-ink-secondary">
                Atualizado em{' '}
                {formatDateTime(serverCharacter.updatedAtIso ?? serverCharacter.updatedAt)}
              </p>
              <div className="pt-1.5 border-t border-subtle text-xs space-y-1 tabular-stat">
                <div className="text-ink font-semibold truncate">{serverCharacter.name}</div>
                <div className="text-ink-secondary">
                  {serverCharacter.className ?? localCharacter.className} Nv.{' '}
                  {serverCharacter.level ?? localCharacter.level}
                </div>
                <div className="inline-flex items-center gap-1 text-[#E88A87] font-semibold">
                  <Heart className="w-3 h-3" /> PV{' '}
                  {serverCharacter.hpCurrent ?? localCharacter.hpCurrent}/
                  {serverCharacter.hpMax ?? localCharacter.hpMax}
                </div>
              </div>
            </div>

            <Button
              variant="secondary"
              size="sm"
              fullWidth
              disabled={resolving !== null}
              icon={
                resolving === 'server' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Server className="w-3.5 h-3.5" />
                )
              }
              onClick={() => void handleChoose('server')}
            >
              Usar Versão da Mesa
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
