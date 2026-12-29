import { useState } from 'react';
import { AlertTriangle, Loader2, Sparkles } from 'lucide-react';
import { Button, Modal, TextArea } from '../../../components/ui';
import { completeMonsterWithAiApi } from '../../../lib/aiApi';

interface GenerateMonsterModalProps {
  open: boolean;
  onClose: () => void;
  campaignId: string;
  onGeneratedToQueue: () => Promise<void>;
}

export function GenerateMonsterModal({
  open,
  onClose,
  campaignId,
  onGeneratedToQueue,
}: GenerateMonsterModalProps) {
  const [prompt, setPrompt] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!prompt.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const res = await completeMonsterWithAiApi({
        campaignId,
        prompt: prompt.trim(),
        saveToQueue: true,
      });
      if (!res.ok || !res.monster) {
        setError(res.error || 'Não foi possível gerar a ficha.');
        return;
      }
      setPrompt('');
      await onGeneratedToQueue();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao consultar IA local.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!loading) onClose();
      }}
      title="Gerar Monstro com IA Local"
      subtitle="Descreva brevemente a criatura e a IA criará uma ficha D&D 5e completa na Fila de Revisão."
      size="sm"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <TextArea
          label="Descrição da Criatura"
          rows={3}
          placeholder="Ex: Chefe Goblin Xamã ND 2 com magias de fogo e um bastão flamejante"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          disabled={loading}
          required
          autoFocus
        />

        {error && (
          <div className="p-3 rounded-md bg-crimson-soft border border-crimson text-xs text-[#E88A87] flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="ghost" disabled={loading} onClick={onClose}>
            Cancelar
          </Button>
          <Button
            type="submit"
            variant="primary"
            disabled={loading || !prompt.trim()}
            icon={
              loading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )
            }
          >
            {loading ? 'Gerando ficha...' : 'Gerar com IA'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
