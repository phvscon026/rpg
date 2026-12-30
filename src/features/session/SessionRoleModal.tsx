import { generateUUID } from '../../utils/uuid';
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

      const res = await fetch('/api/sessions/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          campaignId: targetCamp.id,
          campaignName: targetCamp.name,
        }),
      });

      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        sessionId?: string;
        code?: string;
        formattedCode?: string;
        campaignId?: string;
        campaignName?: string;
        gmToken?: string;
        error?: string;
      } | null;

      if (!res.ok || !data?.ok || !data.code || !data.gmToken) {
        throw new Error(data?.error || 'Não foi possível criar a sessão no servidor local.');
      }

      setGmSession({
        sessionId: data.sessionId || `sess-${Date.now()}`,
        code: data.code,
        formattedCode: data.formattedCode || data.code,
        campaignId: targetCamp.id,
        campaignName: targetCamp.name,
        gmToken: data.gmToken,
      });

      onClose();
      onEnteredGm();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Erro ao iniciar sessão. Verifique se o servidor local está rodando.',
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
      const res = await fetch('/api/sessions/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: cleaned,
          playerName: playerName.trim() || 'Jogador',
        }),
      });

      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        sessionId?: string;
        code?: string;
        formattedCode?: string;
        campaignId?: string;
        campaignName?: string;
        playerId?: string;
        playerName?: string;
        error?: string;
      } | null;

      if (!res.ok || !data?.ok || !data.code || !data.campaignId) {
        throw new Error(data?.error || 'Código de mesa inválido ou sessão encerrada.');
      }

      // Garante que a campanha exista no IndexedDB local para o Mapa Tático carregar/sincronizar
      const existingCamp = await db.campaigns.get(data.campaignId);
      if (!existingCamp) {
        const now = Date.now();
        await db.campaigns.put({
          id: data.campaignId,
          name: data.campaignName || 'Sessão Conectada',
          system: 'D&D 5e',
          createdAt: now,
          updatedAt: now,
        });
      }

      setPlayerSession({
        sessionId: data.sessionId || `sess-${Date.now()}`,
        code: data.code,
        formattedCode: data.formattedCode || data.code,
        campaignId: data.campaignId,
        campaignName: data.campaignName || 'Mesa de RPG',
        playerId: data.playerId || `plr-${Date.now()}`,
        playerName: data.playerName || playerName.trim() || 'Jogador',
      });

      onClose();
      onEnteredPlayer();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Código de mesa inválido ou sessão encerrada.');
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
        className="w-full max-w-md rounded-lg bg-[#FFFFFF] border border-[#EAEAEA] text-[#111111] shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#EAEAEA] flex items-center justify-between gap-2">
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
                className="p-1 rounded hover:bg-[#F5F5F5] text-[#555555] cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <div>
              <h2 className="text-base font-extrabold text-[#111111]">
                {mode === 'choose'
                  ? 'Como você vai entrar na sessão?'
                  : mode === 'gm'
                    ? 'Iniciar Mesa como Mestre'
                    : 'Entrar na Mesa como Jogador'}
              </h2>
              <p className="text-xs text-[#767676]">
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
            className="p-1 text-[#767676] hover:text-[#111111] cursor-pointer"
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
                className="w-full p-4 rounded-lg bg-[#FDF5F9] hover:bg-[#FAECF3] border border-[#EEDCE6] hover:border-[#E0007A] text-left flex items-start gap-3.5 transition-colors cursor-pointer"
              >
                <div className="w-10 h-10 rounded-md bg-[#E0007A] text-[#FFFFFF] flex items-center justify-center shrink-0">
                  <Shield className="w-5 h-5" />
                </div>
                <div className="space-y-0.5">
                  <div className="text-sm font-extrabold text-[#111111]">Sou Mestre</div>
                  <p className="text-xs text-[#555555] leading-relaxed">
                    Cria ou abre uma sessão de mesa com Escudo do Mestre, gera o Código da Sala e
                    controla o combate e a projeção.
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setMode('player')}
                className="w-full p-4 rounded-lg bg-[#FFFFFF] hover:bg-[#FAFAFA] border border-[#D8D8D8] hover:border-[#E0007A] text-left flex items-start gap-3.5 transition-colors cursor-pointer"
              >
                <div className="w-10 h-10 rounded-md bg-[#111111] text-[#FFFFFF] flex items-center justify-center shrink-0">
                  <Sword className="w-5 h-5" />
                </div>
                <div className="space-y-0.5">
                  <div className="text-sm font-extrabold text-[#111111]">Sou Jogador</div>
                  <p className="text-xs text-[#555555] leading-relaxed">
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
                    <span className="text-xs font-bold text-[#333333]">
                      Campanha da Sessão
                    </span>
                    <select
                      value={selectedCampaignId}
                      onChange={(e) => setSelectedCampaignId(e.target.value)}
                      className="w-full h-10 px-3 rounded-md border border-[#C4C4C4] bg-[#FFFFFF] text-sm font-semibold text-[#111111] focus:outline-none focus:border-[#E0007A]"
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
                    className="text-xs font-bold text-[#9B0059] hover:text-[#E0007A] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Criar nova campanha
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  <label className="block space-y-1">
                    <span className="text-xs font-bold text-[#333333]">Nome da Campanha</span>
                    <input
                      type="text"
                      required
                      autoFocus
                      value={newCampaignName}
                      onChange={(e) => setNewCampaignName(e.target.value)}
                      placeholder="Ex: A Maldição de Strahd"
                      className="w-full h-10 px-3 rounded-md border border-[#C4C4C4] text-sm text-[#111111] focus:outline-none focus:border-[#E0007A]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs font-bold text-[#333333]">Sistema</span>
                    <input
                      type="text"
                      value={newCampaignSystem}
                      onChange={(e) => setNewCampaignSystem(e.target.value)}
                      placeholder="D&D 5e"
                      className="w-full h-10 px-3 rounded-md border border-[#C4C4C4] text-sm text-[#111111] focus:outline-none focus:border-[#E0007A]"
                    />
                  </label>
                  {campaigns.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setCreatingNewCampaign(false)}
                      className="text-xs font-semibold text-[#767676] hover:text-[#111111] cursor-pointer"
                    >
                      Usar campanha existente
                    </button>
                  )}
                </div>
              )}

              {error && (
                <div className="p-2.5 rounded-md bg-[#FDF2F2] border border-[#D93025] text-xs text-[#9B1C1C] flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={onClose}
                  className="h-9 px-4 rounded-md border border-[#C4C4C4] bg-[#FFFFFF] text-xs font-semibold text-[#333333] cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="h-9 px-4 rounded-md bg-[#E0007A] hover:bg-[#C4006B] text-[#FFFFFF] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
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
                <span className="text-xs font-bold text-[#333333] flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-[#E0007A]" />
                  Código da Mesa (obrigatório)
                </span>
                <input
                  type="text"
                  required
                  autoFocus
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                  placeholder="Ex: K7P-4M9"
                  className="w-full h-11 px-3 rounded-md border border-[#C4C4C4] text-base font-mono font-extrabold tracking-widest uppercase text-[#111111] focus:outline-none focus:border-[#E0007A]"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-bold text-[#333333]">
                  Seu Nome (opcional)
                </span>
                <input
                  type="text"
                  value={playerName}
                  onChange={(e) => setPlayerName(e.target.value)}
                  placeholder="Ex: Pedro / Aldric"
                  className="w-full h-10 px-3 rounded-md border border-[#C4C4C4] text-sm text-[#111111] focus:outline-none focus:border-[#E0007A]"
                />
              </label>

              {error && (
                <div className="p-2.5 rounded-md bg-[#FDF2F2] border border-[#D93025] text-xs text-[#9B1C1C] flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={onClose}
                  className="h-9 px-4 rounded-md border border-[#C4C4C4] bg-[#FFFFFF] text-xs font-semibold text-[#333333] cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="h-9 px-4 rounded-md bg-[#E0007A] hover:bg-[#C4006B] text-[#FFFFFF] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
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
