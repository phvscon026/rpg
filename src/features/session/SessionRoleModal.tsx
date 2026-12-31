import { generateUUID } from '../../utils/uuid';
import { formatSupabaseError } from '../../services/supabase/client';
import { createTableSession, joinTableSession } from '../../services/supabase/sessions';
import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  KeyRound,
  Loader2,
  Plus,
  Shield,
  Sword,
  X,
} from 'lucide-react';
import { db } from '../../db/database';
import { syncCampaignToServer } from '../../db/campaigns';
import { useSessionStore } from '../../stores/useSessionStore';
import type { Campaign } from '../../types';

interface SessionRoleModalProps {
  open: boolean;
  onClose: () => void;
  campaigns: Campaign[];
  defaultCampaignId: string | null;
  initialMode?: 'choose' | 'gm' | 'player';
  onEnteredGm: () => void;
  onEnteredPlayer: () => void;
}

export function SessionRoleModal({
  open,
  onClose,
  campaigns,
  defaultCampaignId,
  initialMode = 'choose',
  onEnteredGm,
  onEnteredPlayer,
}: SessionRoleModalProps) {
  const { setGmSession, setPlayerSession } = useSessionStore();
  const [mode, setMode] = useState<'choose' | 'gm' | 'player'>(initialMode);
  const [selectedCampaignId, setSelectedCampaignId] = useState<string>(defaultCampaignId ?? '');
  const [newCampaignName, setNewCampaignName] = useState('');
  const [newCampaignSystem, setNewCampaignSystem] = useState('D&D 5e');
  const [creatingNewCampaign, setCreatingNewCampaign] = useState(false);

  const [joinCode, setJoinCode] = useState('');
  const [playerName, setPlayerName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setMode(initialMode);
    setSelectedCampaignId(defaultCampaignId ?? campaigns[0]?.id ?? '');
    setCreatingNewCampaign(campaigns.length === 0);
    setNewCampaignName('');
    setJoinCode('');
    setError(null);
    setSubmitting(false);
  }, [open, initialMode, defaultCampaignId, campaigns.length]);

  if (!open) return null;

  async function handleStartGmSession(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError(null);

    try {
      let targetCamp: Campaign | undefined;
      if (creatingNewCampaign || !selectedCampaignId) {
        const trimmed = newCampaignName.trim();
        if (!trimmed) {
          setError('Informe o nome da campanha para criar a mesa.');
          setSubmitting(false);
          return;
        }
        const now = Date.now();
        targetCamp = {
          id: `camp-${generateUUID().slice(0, 8)}`,
          name: trimmed,
          system: newCampaignSystem.trim() || 'D&D 5e',
          createdAt: now,
          updatedAt: now,
        };
        await db.campaigns.add(targetCamp);
        localStorage.setItem('mesaviva:initialized', '1');
        await syncCampaignToServer(targetCamp);
      } else {
        targetCamp = campaigns.find((c) => c.id === selectedCampaignId);
      }

      if (!targetCamp) {
        setError('Selecione ou crie uma campanha.');
        setSubmitting(false);
        return;
      }

      const created = await createTableSession({
        campaignId: targetCamp.id,
        campaignName: targetCamp.name,
        campaignSystem: targetCamp.system,
      });

      setGmSession({
        sessionId: created.sessionId,
        code: created.code,
        formattedCode: created.formattedCode,
        campaignId: created.campaignId,
        campaignName: created.campaignName,
        gmToken: created.gmToken,
      });

      onClose();
      onEnteredGm();
    } catch (err) {
      setError(
        formatSupabaseError(
          err,
          'Não foi possível criar a sessão. Verifique a configuração do Supabase.',
        ),
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleJoinAsPlayer(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    const cleaned = joinCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!cleaned) {
      setError('Digite o código da mesa gerado pelo Mestre.');
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      const joined = await joinTableSession(cleaned);

      // Garante que a campanha exista no IndexedDB local para o Mapa Tático carregar/sincronizar
      const existingCamp = await db.campaigns.get(joined.campaignId);
      if (!existingCamp) {
        const now = Date.now();
        await db.campaigns.put({
          id: joined.campaignId,
          name: joined.campaignName || 'Sessão Conectada',
          system: 'D&D 5e',
          createdAt: now,
          updatedAt: now,
        });
      }

      setPlayerSession({
        sessionId: joined.sessionId,
        code: joined.code,
        formattedCode: joined.formattedCode,
        campaignId: joined.campaignId,
        campaignName: joined.campaignName || 'Mesa de RPG',
        playerId: `plr-${generateUUID().slice(0, 8)}`,
        playerName: playerName.trim() || 'Jogador',
      });

      onClose();
      onEnteredPlayer();
    } catch (err) {
      setError(
        formatSupabaseError(err, 'Código de mesa inválido ou sessão encerrada.'),
      );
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
        className="w-full max-w-md rounded-lg bg-surface border border-subtle text-ink shadow-xl overflow-hidden max-h-[90dvh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-subtle flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {mode !== 'choose' && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => {
                  setMode('choose');
                  setError(null);
                }}
                aria-label="Voltar para escolha de papel"
                className="p-1 rounded hover:bg-inset text-ink-secondary cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <div>
              <h2 className="text-base font-extrabold text-ink">
                {mode === 'choose'
                  ? 'Como você vai entrar na sessão?'
                  : mode === 'gm'
                    ? 'Iniciar Mesa como Mestre'
                    : 'Entrar na Mesa como Jogador'}
              </h2>
              <p className="text-xs text-ink-muted">
                {mode === 'choose'
                  ? 'Selecione seu papel nesta aba do navegador.'
                  : mode === 'gm'
                    ? 'Gera um código de mesa exclusivo para os jogadores entrarem.'
                    : 'Digite o código de acesso gerado pelo Mestre.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Fechar"
            className="p-1 text-ink-muted hover:text-ink cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Corpo */}
        <div className="p-5 space-y-4">
          {mode === 'choose' && (
            <div className="space-y-3">
              <button
                type="button"
                onClick={() => setMode('gm')}
                className="w-full p-4 rounded-lg bg-accent-soft hover:bg-elevated border border-accent-border hover:border-accent text-left flex items-start gap-3.5 transition-colors cursor-pointer"
              >
                <div className="w-10 h-10 rounded-md bg-accent text-accent-contrast flex items-center justify-center shrink-0">
                  <Shield className="w-5 h-5" />
                </div>
                <div className="space-y-0.5">
                  <div className="text-sm font-extrabold text-ink">Sou Mestre</div>
                  <p className="text-xs text-ink-secondary leading-relaxed">
                    Cria ou abre uma sessão de mesa com Escudo do Mestre, gera o Código da Sala e
                    controla o combate e a projeção.
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setMode('player')}
                className="w-full p-4 rounded-lg bg-surface hover:bg-canvas border border-strong hover:border-accent text-left flex items-start gap-3.5 transition-colors cursor-pointer"
              >
                <div className="w-10 h-10 rounded-md bg-ink text-canvas flex items-center justify-center shrink-0">
                  <Sword className="w-5 h-5" />
                </div>
                <div className="space-y-0.5">
                  <div className="text-sm font-extrabold text-ink">Sou Jogador</div>
                  <p className="text-xs text-ink-secondary leading-relaxed">
                    Entre em uma sessão ativa usando o código do Mestre com acesso ao Mapa
                    Interativo, Rolador de Dados e Livros PDF.
                  </p>
                </div>
              </button>
            </div>
          )}

          {mode === 'gm' && (
            <form onSubmit={handleStartGmSession} className="space-y-4">
              {campaigns.length > 0 && !creatingNewCampaign ? (
                <div className="space-y-2">
                  <label className="block space-y-1">
                    <span className="text-xs font-bold text-ink-secondary">
                      Campanha da Sessão
                    </span>
                    <select
                      value={selectedCampaignId}
                      onChange={(e) => setSelectedCampaignId(e.target.value)}
                      className="w-full h-10 px-3 rounded-md border border-strong bg-surface text-sm font-semibold text-ink focus:outline-none focus:border-accent"
                    >
                      {campaigns.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.system})
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    onClick={() => setCreatingNewCampaign(true)}
                    className="text-xs font-bold text-accent-text hover:text-accent inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Criar nova campanha
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  <label className="block space-y-1">
                    <span className="text-xs font-bold text-ink-secondary">Nome da Campanha</span>
                    <input
                      type="text"
                      required
                      autoFocus
                      value={newCampaignName}
                      onChange={(e) => setNewCampaignName(e.target.value)}
                      placeholder="Ex: A Maldição de Strahd"
                      className="w-full h-10 px-3 rounded-md border border-strong text-sm text-ink focus:outline-none focus:border-accent"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs font-bold text-ink-secondary">Sistema</span>
                    <input
                      type="text"
                      value={newCampaignSystem}
                      onChange={(e) => setNewCampaignSystem(e.target.value)}
                      placeholder="D&D 5e"
                      className="w-full h-10 px-3 rounded-md border border-strong text-sm text-ink focus:outline-none focus:border-accent"
                    />
                  </label>
                  {campaigns.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setCreatingNewCampaign(false)}
                      className="text-xs font-semibold text-ink-muted hover:text-ink cursor-pointer"
                    >
                      Usar campanha existente
                    </button>
                  )}
                </div>
              )}

              {error && (
                <div className="p-2.5 rounded-md bg-crimson-soft border border-crimson text-xs text-[var(--danger-text)] flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={onClose}
                  className="h-9 px-4 rounded-md border border-strong bg-surface text-xs font-semibold text-ink-secondary cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="h-9 px-4 rounded-md bg-accent hover:bg-accent-hover text-accent-contrast text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {submitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Shield className="w-4 h-4" />
                  )}
                  <span>{submitting ? 'Criando Mesa...' : 'Abrir Escudo & Gerar Código'}</span>
                </button>
              </div>
            </form>
          )}

          {mode === 'player' && (
            <form onSubmit={handleJoinAsPlayer} className="space-y-4">
              <label className="block space-y-1">
                <span className="text-xs font-bold text-ink-secondary flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-accent" />
                  Código da Mesa (obrigatório)
                </span>
                <input
                  type="text"
                  required
                  autoFocus
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                  placeholder="Ex: K7P-4M9"
                  className="w-full h-11 px-3 rounded-md border border-strong text-base font-mono font-extrabold tracking-widest uppercase text-ink focus:outline-none focus:border-accent"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-bold text-ink-secondary">
                  Seu Nome (opcional)
                </span>
                <input
                  type="text"
                  value={playerName}
                  onChange={(e) => setPlayerName(e.target.value)}
                  placeholder="Ex: Pedro / Aldric"
                  className="w-full h-10 px-3 rounded-md border border-strong text-sm text-ink focus:outline-none focus:border-accent"
                />
              </label>

              {error && (
                <div className="p-2.5 rounded-md bg-crimson-soft border border-crimson text-xs text-[var(--danger-text)] flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={onClose}
                  className="h-9 px-4 rounded-md border border-strong bg-surface text-xs font-semibold text-ink-secondary cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="h-9 px-4 rounded-md bg-accent hover:bg-accent-hover text-accent-contrast text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {submitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Sword className="w-4 h-4" />
                  )}
                  <span>{submitting ? 'Validando...' : 'Entrar na Sessão'}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
