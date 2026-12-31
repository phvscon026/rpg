import { useRef, useState } from 'react';
import { Download, Upload, CheckCircle2, AlertTriangle } from 'lucide-react';
import { Modal, Button } from '../../components/ui';
import { exportCampaignToJson, importCampaignFromJson, triggerJsonDownload } from '../../db/backup';
import type { Campaign } from '../../types';

interface BackupModalProps {
  open: boolean;
  onClose: () => void;
  activeCampaign: Campaign | null;
  onImported: (campaign: Campaign) => void;
}

export function BackupModal({ open, onClose, activeCampaign, onImported }: BackupModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleExport() {
    if (!activeCampaign) return;
    setBusy(true);
    setStatus(null);
    try {
      const json = await exportCampaignToJson(activeCampaign.id);
      const slug = activeCampaign.name
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      const date = new Date().toISOString().slice(0, 10);
      triggerJsonDownload(`projetorpg-${slug || 'campanha'}-${date}.json`, json);
      setStatus({ type: 'success', message: 'Backup exportado com sucesso!' });
    } catch (err) {
      setStatus({
        type: 'error',
        message: err instanceof Error ? err.message : 'Erro ao exportar backup.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setStatus(null);
    try {
      const text = await file.text();
      const imported = await importCampaignFromJson(text);
      onImported(imported);
      setStatus({
        type: 'success',
        message: `Campanha "${imported.name}" importada com sucesso!`,
      });
    } catch (err) {
      setStatus({
        type: 'error',
        message: err instanceof Error ? err.message : 'Erro ao importar arquivo.',
      });
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Backup da Campanha (.json)"
      subtitle="Exporte fichas, monstros, notas, mapas e marcadores para guardar ou levar a outro dispositivo."
    >
      <div className="space-y-4">
        <div className="p-4 rounded-md bg-inset border border-subtle space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-ink">Exportar campanha ativa</p>
              <p className="text-xs text-ink-secondary">
                {activeCampaign ? activeCampaign.name : 'Nenhuma campanha selecionada'}
              </p>
            </div>
            <Button
              variant="primary"
              size="sm"
              icon={<Download className="w-4 h-4" />}
              disabled={!activeCampaign || busy}
              onClick={handleExport}
            >
              Exportar
            </Button>
          </div>
          <p className="text-xs text-ink-muted">
            Nota: arquivos PDF pesados permanecem salvos no IndexedDB local para manter o backup leve e instantâneo.
          </p>
        </div>

        <div className="p-4 rounded-md bg-inset border border-subtle space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-ink">Importar arquivo .json</p>
              <p className="text-xs text-ink-secondary">Restaura ou adiciona uma campanha ao banco local.</p>
            </div>
            <Button
              variant="secondary"
              size="sm"
              icon={<Upload className="w-4 h-4" />}
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
            >
              Selecionar
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={handleFileChange}
            />
          </div>
        </div>

        {status && (
          <div
            className={`flex items-center gap-2.5 p-3 rounded-md text-sm border ${
              status.type === 'success'
                ? 'bg-verdigris-soft border-verdigris text-[#82C9A0]'
                : 'bg-crimson-soft border-crimson text-[#E88A87]'
            }`}
          >
            {status.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{status.message}</span>
          </div>
        )}
      </div>
    </Modal>
  );
}
