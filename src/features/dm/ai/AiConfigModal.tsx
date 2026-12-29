import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Loader2,
  RefreshCw,
  Terminal,
  WifiOff,
} from 'lucide-react';
import { Badge, Button, Input, Modal } from '../../../components/ui';
import {
  fetchAiConfig,
  fetchAiStatus,
  saveAiConfig,
  testAiConnection,
  type AiProvider,
  type AiStatusDto,
} from '../../../lib/aiApi';

interface AiConfigModalProps {
  open: boolean;
  onClose: () => void;
  onStatusUpdated: (status: AiStatusDto) => void;
}

export function AiConfigModal({ open, onClose, onStatusUpdated }: AiConfigModalProps) {
  const [provider, setProvider] = useState<AiProvider>('ollama');
  const [baseUrl, setBaseUrl] = useState('http://127.0.0.1:11434');
  const [model, setModel] = useState('qwen2.5:7b');
  const [enabled, setEnabled] = useState(true);

  const [models, setModels] = useState<string[]>([]);
  const [online, setOnline] = useState(false);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    setFeedback(null);
    fetchAiConfig()
      .then((cfg) => {
        if (cfg) {
          setProvider(cfg.provider);
          setBaseUrl(cfg.baseUrl);
          setModel(cfg.model);
          setEnabled(cfg.enabled);
        }
        return fetchAiStatus(cfg ? { provider: cfg.provider, baseUrl: cfg.baseUrl } : undefined);
      })
      .then((st) => {
        setOnline(st.online);
        setModels(st.models);
        onStatusUpdated(st);
      });
  }, [open]);

  async function handleTestConnection() {
    setTesting(true);
    setFeedback(null);
    try {
      const status = await fetchAiStatus({ provider, baseUrl });
      setOnline(status.online);
      setModels(status.models);
      onStatusUpdated(status);

      const res = await testAiConnection({ provider, baseUrl, model });
      setFeedback({ ok: res.ok, message: res.message });
    } catch {
      setFeedback({ ok: false, message: 'Falha ao testar conexão com o servidor local.' });
    } finally {
      setTesting(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const saved = await saveAiConfig({ enabled, provider, baseUrl, model });
      const status = await fetchAiStatus({ provider: saved.provider, baseUrl: saved.baseUrl });
      setOnline(status.online);
      setModels(status.models);
      onStatusUpdated(status);
      setFeedback({ ok: true, message: 'Configuração salva em ./data/ai-config.json.' });
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Erro ao salvar configuração.',
      });
    } finally {
      setSaving(false);
    }
  }

  function handleProviderChange(next: AiProvider) {
    setProvider(next);
    if (next === 'ollama' && baseUrl.includes('1234')) {
      setBaseUrl('http://127.0.0.1:11434');
    } else if (next === 'openai-compatible' && baseUrl.includes('11434')) {
      setBaseUrl('http://127.0.0.1:1234/v1');
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="IA Local (Ollama)"
      subtitle="Extração de bestiários de PDF, resumo de regras e geração de monstros 100% offline."
      size="md"
    >
      <form onSubmit={handleSave} className="space-y-4">
        <div className="p-3.5 rounded-md bg-inset border border-subtle flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Cpu className="w-4 h-4 text-brass" />
            <div>
              <div className="text-xs font-bold text-ink">Status do Serviço Local</div>
              <div className="text-[11px] text-ink-secondary">
                {online
                  ? `${models.length} modelo(s) detectado(s)`
                  : 'Desconectado — o restante do app segue normal'}
              </div>
            </div>
          </div>
          <Badge variant={online ? 'success' : 'neutral'}>
            <span
              className={`w-2 h-2 rounded-full ${online ? 'bg-verdigris' : 'bg-ink-muted'}`}
            />
            {online ? 'Online' : 'Offline'}
          </Badge>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-semibold text-ink-secondary">Provedor Local</label>
            <select
              value={provider}
              onChange={(e) => handleProviderChange(e.target.value as AiProvider)}
              className="h-10 rounded-md bg-inset border border-strong px-3 text-sm text-ink"
            >
              <option value="ollama">Ollama (Recomendado)</option>
              <option value="openai-compatible">OpenAI-Compatible (LM Studio / llama.cpp)</option>
            </select>
          </div>

          <div className="flex items-end">
            <label className="w-full h-10 px-3 rounded-md bg-inset border border-strong flex items-center justify-between text-xs font-semibold text-ink cursor-pointer">
              <span>Ativar recursos de IA</span>
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="accent-brass w-4 h-4"
              />
            </label>
          </div>
        </div>

        <Input
          label="URL do Servidor Local"
          value={baseUrl}
          onChange={(e) => setBaseUrl(e.target.value)}
          placeholder="http://127.0.0.1:11434"
          required
        />

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-ink-secondary">Modelo Local</label>
            <button
              type="button"
              onClick={handleTestConnection}
              disabled={testing}
              className="text-[11px] text-brass hover:text-brass-hover inline-flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${testing ? 'animate-spin' : ''}`} />
              Atualizar lista
            </button>
          </div>

          {models.length > 0 ? (
            <select
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="h-10 w-full rounded-md bg-inset border border-strong px-3 text-sm text-ink"
            >
              {!models.includes(model) && <option value={model}>{model} (não instalado)</option>}
              {models.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          ) : (
            <Input
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder="qwen2.5:7b"
            />
          )}
        </div>

        {feedback && (
          <div
            className={`p-3 rounded-md border text-xs flex items-start gap-2 ${
              feedback.ok
                ? 'bg-verdigris-soft border-verdigris text-[#82C9A0]'
                : 'bg-crimson-soft border-crimson text-[#E88A87]'
            }`}
          >
            {feedback.ok ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <WifiOff className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span>{feedback.message}</span>
          </div>
        )}

        {!online && (
          <div className="p-3.5 rounded-md bg-inset border border-brass space-y-2 text-xs text-ink-secondary">
            <div className="flex items-center gap-1.5 font-bold text-brass">
              <Terminal className="w-3.5 h-3.5" />
              <span>Como iniciar o Ollama localmente</span>
            </div>
            <p className="text-ink-secondary">
              Abra um terminal no PC do Mestre e rode os comandos abaixo:
            </p>
            <div className="space-y-1 font-mono text-[11px] bg-canvas p-2.5 rounded border border-subtle text-brass">
              <div>ollama serve</div>
              <div>ollama pull qwen2.5:7b</div>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={testing}
            icon={testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : undefined}
            onClick={handleTestConnection}
          >
            Testar Conexão
          </Button>
          <div className="flex items-center gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              Fechar
            </Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? 'Salvando...' : 'Salvar'}
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
