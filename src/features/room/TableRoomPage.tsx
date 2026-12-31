import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Check,
  Copy,
  Dices,
  ExternalLink,
  FileText,
  FileUp,
  Heart,
  KeyRound,
  Link2,
  Loader2,
  LogOut,
  Map as MapIcon,
  Monitor,
  Power,
  RefreshCw,
  Shield,
  Sword,
  Swords,
  Trash2,
  UserCircle2,
  UserMinus,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { Button, Modal } from '../../components/ui';
import { db } from '../../db/database';
import {
  removeCharacterPdfSheet,
  removePlayerFromCampaignComplete,
  saveCharacterPdfSheet,
} from '../../db/characters';
import { useTableRoom } from '../../hooks/useTableRoom';
import { formatSupabaseError } from '../../services/supabase/client';
import { createTableSession, joinTableSession } from '../../services/supabase/sessions';
import { useSyncStatusStore } from '../../services/supabase/syncManager';
import { useSessionStore } from '../../stores/useSessionStore';
import { generateUUID } from '../../utils/uuid';
import { BestiaryPanel } from '../dm/bestiary/BestiaryPanel';
import { InitiativeTracker } from '../dm/combat/InitiativeTracker';
import { PdfLibrary } from '../dm/pdf/PdfLibrary';
import { RemovePlayerModal, type RemovePlayerTarget } from '../dm/RemovePlayerModal';
import { CharacterSheet } from '../player/CharacterSheet';
import { DiceRollerDrawer, type QuickRollRequest } from '../player/DiceRollerDrawer';
import { updateCharacter } from '../player/useCharacterSync';
import { SessionPdfLibrary } from '../session/SessionPdfLibrary';
import { InteractiveTacticalMap } from '../vtt/InteractiveTacticalMap';
import type { Character } from '../../types';
import { CharacterAvatarBadge } from './CharacterAvatarBadge';
import { PlayerCharacterPicker } from './PlayerCharacterPicker';

type GmRoomTab = 'map' | 'shield' | 'books' | 'characters';
type PlayerRoomTab = 'map' | 'sheet' | 'books';

export function TableRoomPage() {
  const { campaignId } = useParams<{ campaignId: string }>();
  const navigate = useNavigate();
  const { setGmSession, setPlayerSession, playerName } = useSessionStore();

  const room = useTableRoom(campaignId);
  const syncStatus = useSyncStatusStore((s) => s.status);
  const pendingSyncCount = useSyncStatusStore((s) => s.pendingCount);

  const [gmTab, setGmTab] = useState<GmRoomTab>('map');
  const [playerTab, setPlayerTab] = useState<PlayerRoomTab>('map');
  const [switchingCharacter, setSwitchingCharacter] = useState(false);
  const [diceOpen, setDiceOpen] = useState(false);
  const [quickRollRequest, setQuickRollRequest] = useState<QuickRollRequest | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<RemovePlayerTarget | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const playerPdfInputRef = useRef<HTMLInputElement>(null);
  const [playerPdfBusy, setPlayerPdfBusy] = useState(false);
  const [removePlayerPdfOpen, setRemovePlayerPdfOpen] = useState(false);

  // Estado do Portão de Entrada (quando acessado via link direto sem sessão ativa)
  const [gateJoinCode, setGateJoinCode] = useState('');
  const [gatePlayerName, setGatePlayerName] = useState('');
  const [gateBusy, setGateBusy] = useState<'gm' | 'player' | null>(null);
  const [gateError, setGateError] = useState<string | null>(null);

  const campaignCharacters = useLiveQuery(
    () => (campaignId ? db.characters.where('campaignId').equals(campaignId).toArray() : []),
    [campaignId],
  );

  const activePlayerCharacter = useLiveQuery(
    () => (room.sessionCharacterId ? db.characters.get(room.sessionCharacterId) : undefined),
    [room.sessionCharacterId],
  );

  function showToast(msg: string) {
    setToast(msg);
    window.setTimeout(() => setToast((prev) => (prev === msg ? null : prev)), 3200);
  }

  // Notificação de rolagem de dados recebida em tempo real
  useEffect(() => {
    if (!room.lastDiceRoll) return;
    showToast(
      `${room.lastDiceRoll.playerName || 'Mesa'} rolou ${room.lastDiceRoll.formula}: ${room.lastDiceRoll.total}`,
    );
  }, [room.lastDiceRoll]);

  useEffect(() => {
    if (!room.roomNotice) return;
    showToast(room.roomNotice);
  }, [room.roomNotice]);

  // Redirecionamento automático caso o jogador seja removido ou a sessão encerrada
  useEffect(() => {
    if (!room.leaveNotice) return;
    navigate('/', { replace: true });
  }, [room.leaveNotice, navigate]);

  // Reseta aba interna ao trocar de mesa
  useEffect(() => {
    setGmTab('map');
    setPlayerTab('map');
    setGateError(null);
    setGateJoinCode('');
  }, [campaignId]);

  async function handleCopyCode() {
    const codeText = room.formattedCode || room.roomCode;
    if (!codeText) return;
    try {
      await navigator.clipboard.writeText(codeText);
      setCopiedCode(true);
      showToast(`Código ${codeText} copiado.`);
      window.setTimeout(() => setCopiedCode(false), 1800);
    } catch {}
  }

  async function handleCopyRoomLink() {
    if (!campaignId) return;
    const url = `${window.location.origin}/sala/${encodeURIComponent(campaignId)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      showToast('Link direto da mesa copiado.');
      window.setTimeout(() => setCopiedLink(false), 1800);
    } catch {}
  }

  function handleOpenProjection() {
    if (!campaignId) return;
    window.open(
      `/sala/${encodeURIComponent(campaignId)}/projecao`,
      `mesaviva-projecao-${campaignId}`,
      'noopener,noreferrer',
    );
  }

  async function handleConfirmRemovePlayer(target: RemovePlayerTarget) {
    if (!campaignId) return;
    await removePlayerFromCampaignComplete(campaignId, target.id);
    showToast(`"${target.name}" foi removido da mesa.`);
  }

  async function handleGateEnterAsGm() {
    if (!room.campaign || gateBusy) return;
    setGateBusy('gm');
    setGateError(null);
    try {
      const created = await createTableSession({
        campaignId: room.campaign.id,
        campaignName: room.campaign.name,
        campaignSystem: room.campaign.system,
      });
      setGmSession({
        sessionId: created.sessionId,
        code: created.code,
        formattedCode: created.formattedCode,
        campaignId: created.campaignId,
        campaignName: created.campaignName,
        gmToken: created.gmToken,
      });
    } catch (err) {
      setGateError(
        formatSupabaseError(err, 'Não foi possível iniciar a mesa como Mestre.'),
      );
    } finally {
      setGateBusy(null);
    }
  }

  async function handleGateJoinAsPlayer(e: React.FormEvent) {
    e.preventDefault();
    if (gateBusy) return;
    const cleaned = gateJoinCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!cleaned) {
      setGateError('Digite o código da mesa gerado pelo Mestre.');
      return;
    }

    setGateBusy('player');
    setGateError(null);
    try {
      const joined = await joinTableSession(cleaned);
      const existingCamp = await db.campaigns.get(joined.campaignId);
      if (!existingCamp) {
        const now = Date.now();
        await db.campaigns.put({
          id: joined.campaignId,
          name: joined.campaignName || 'Mesa de RPG',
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
        playerName: gatePlayerName.trim() || 'Jogador',
      });

      // Se o código digitado pertencer a outra mesa, navega para a URL correta dela
      if (joined.campaignId !== campaignId) {
        navigate(`/sala/${encodeURIComponent(joined.campaignId)}`, { replace: true });
      }
    } catch (err) {
      setGateError(
        formatSupabaseError(err, 'Código de mesa inválido ou sessão já encerrada.'),
      );
    } finally {
      setGateBusy(null);
    }
  }

  // ---------------------------------------------------------------------------
  // ESTADO 1: LOADING ESTRUTURADO
  // ---------------------------------------------------------------------------
  if (room.status === 'loading') {
    return (
      <div
        className="min-h-dvh flex flex-col"
        style={{ backgroundColor: 'var(--room-bg)', color: 'var(--room-text)' }}
      >
        <header
          className="h-14 px-4 sm:px-6 border-b flex items-center justify-between safe-pt"
          style={{
            backgroundColor: 'var(--room-surface)',
            borderColor: 'var(--room-border)',
          }}
        >
          <div className="flex items-center gap-3">
            <div
              className="w-8 h-8 rounded-md animate-pulse"
              style={{ backgroundColor: 'var(--room-elevated)' }}
            />
            <div className="space-y-1.5">
              <div
                className="w-40 h-4 rounded animate-pulse"
                style={{ backgroundColor: 'var(--room-elevated)' }}
              />
              <div
                className="w-24 h-3 rounded animate-pulse"
                style={{ backgroundColor: 'var(--room-elevated)' }}
              />
            </div>
          </div>
          <div
            className="w-24 h-8 rounded-md animate-pulse"
            style={{ backgroundColor: 'var(--room-elevated)' }}
          />
        </header>
        <main className="flex-1 flex items-center justify-center p-6">
          <div className="flex items-center gap-2.5 text-sm font-semibold" style={{ color: 'var(--room-text-muted)' }}>
            <Loader2 className="w-4 h-4 animate-spin" style={{ color: 'var(--room-accent)' }} />
            <span>Carregando dados isolados da mesa...</span>
          </div>
        </main>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // ESTADO 2: MESA NÃO ENCONTRADA OU REMOVIDA
  // ---------------------------------------------------------------------------
  if (room.status === 'not-found' || !room.campaign) {
    return (
      <div
        className="min-h-dvh flex items-center justify-center p-4 safe-inset-padding"
        style={{ backgroundColor: 'var(--room-bg)', color: 'var(--room-text)' }}
      >
        <div
          className="w-full max-w-md rounded-lg border p-6 text-center space-y-4"
          style={{
            backgroundColor: 'var(--room-surface)',
            borderColor: 'var(--room-border)',
          }}
        >
          <div
            className="w-12 h-12 rounded-md mx-auto flex items-center justify-center border"
            style={{
              backgroundColor: 'var(--room-danger-soft)',
              borderColor: 'var(--room-danger)',
              color: 'var(--room-danger)',
            }}
          >
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h1 className="text-lg font-extrabold">Mesa não encontrada ou removida</h1>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--room-text-muted)' }}>
              Esta campanha não existe mais ou foi encerrada pelo Mestre. Suas fichas salvas no Modo
              Offline continuam preservadas neste dispositivo.
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('/', { replace: true })}
            className="h-10 px-4 rounded-md text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
            style={{
              backgroundColor: 'var(--room-accent)',
              color: 'var(--room-accent-contrast)',
            }}
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Voltar ao Início</span>
          </button>
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // ESTADO 3: PORTÃO DE ENTRADA (LINK DIRETO SEM SESSÃO ATIVA NA ABA)
  // ---------------------------------------------------------------------------
  if (room.status === 'gate' || !room.role || !room.roomCode) {
    return (
      <div
        className="min-h-dvh flex flex-col"
        style={{ backgroundColor: 'var(--room-bg)', color: 'var(--room-text)' }}
      >
        <header
          className="min-h-14 px-4 sm:px-6 border-b flex items-center justify-between gap-3 safe-pt"
          style={{
            backgroundColor: 'var(--room-surface)',
            borderColor: 'var(--room-border)',
          }}
        >
          <button
            type="button"
            onClick={() => navigate('/')}
            className="h-9 px-3 rounded-md border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            style={{
              backgroundColor: 'var(--room-bg)',
              borderColor: 'var(--room-border-strong)',
              color: 'var(--room-text)',
            }}
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Voltar</span>
          </button>
          <span className="text-xs font-bold truncate" style={{ color: 'var(--room-text-muted)' }}>
            {room.campaign.name} • {room.campaign.system}
          </span>
        </header>

        <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
          <div className="w-full max-w-2xl space-y-5">
            <div className="text-center space-y-1">
              <span
                className="inline-block px-2.5 py-1 rounded text-[11px] font-bold uppercase tracking-wider border"
                style={{
                  backgroundColor: 'var(--room-accent-soft)',
                  borderColor: 'var(--room-accent)',
                  color: 'var(--room-accent)',
                }}
              >
                {room.campaign.system}
              </span>
              <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
                {room.campaign.name}
              </h1>
              <p className="text-xs sm:text-sm" style={{ color: 'var(--room-text-muted)' }}>
                Escolha como deseja entrar nesta mesa. Nenhum dado do Escudo do Mestre é exibido
                antes da validação.
              </p>
            </div>

            {gateError && (
              <div
                className="p-3 rounded-md border text-xs font-semibold flex items-center gap-2"
                style={{
                  backgroundColor: 'var(--room-danger-soft)',
                  borderColor: 'var(--room-danger)',
                  color: 'var(--room-danger)',
                }}
              >
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{gateError}</span>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Entrar como Jogador */}
              <form
                onSubmit={handleGateJoinAsPlayer}
                className="rounded-lg border p-5 space-y-4 flex flex-col justify-between"
                style={{
                  backgroundColor: 'var(--room-surface)',
                  borderColor: 'var(--room-border)',
                }}
              >
                <div className="space-y-3">
                  <div className="flex items-center gap-2.5">
                    <div
                      className="w-9 h-9 rounded-md flex items-center justify-center shrink-0"
                      style={{
                        backgroundColor: 'var(--room-accent-soft)',
                        color: 'var(--room-accent)',
                      }}
                    >
                      <Sword className="w-5 h-5" />
                    </div>
                    <div>
                      <h2 className="text-base font-extrabold">Entrar como Jogador</h2>
                      <p className="text-xs" style={{ color: 'var(--room-text-muted)' }}>
                        Requer o código de sala gerado pelo Mestre.
                      </p>
                    </div>
                  </div>

                  <label className="block space-y-1">
                    <span className="text-xs font-bold flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5" style={{ color: 'var(--room-accent)' }} />
                      Código da Mesa
                    </span>
                    <input
                      type="text"
                      required
                      value={gateJoinCode}
                      onChange={(e) => setGateJoinCode(e.target.value.toUpperCase())}
                      placeholder="Ex: K7P-4M9"
                      className="w-full h-10 px-3 rounded-md border font-mono font-extrabold tracking-widest uppercase focus:outline-none"
                      style={{
                        backgroundColor: 'var(--room-bg)',
                        borderColor: 'var(--room-border-strong)',
                        color: 'var(--room-text)',
                      }}
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-bold">Seu Nome na Mesa</span>
                    <input
                      type="text"
                      value={gatePlayerName}
                      onChange={(e) => setGatePlayerName(e.target.value)}
                      placeholder="Ex: Pedro / Aldric"
                      className="w-full h-10 px-3 rounded-md border text-sm focus:outline-none"
                      style={{
                        backgroundColor: 'var(--room-bg)',
                        borderColor: 'var(--room-border-strong)',
                        color: 'var(--room-text)',
                      }}
                    />
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={gateBusy !== null}
                  className="w-full h-10 rounded-md text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                  style={{
                    backgroundColor: 'var(--room-accent)',
                    color: 'var(--room-accent-contrast)',
                  }}
                >
                  {gateBusy === 'player' ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Sword className="w-4 h-4" />
                  )}
                  <span>{gateBusy === 'player' ? 'Validando...' : 'Entrar com Código'}</span>
                </button>
              </form>

              {/* Entrar como Mestre */}
              <div
                className="rounded-lg border p-5 space-y-4 flex flex-col justify-between"
                style={{
                  backgroundColor: 'var(--room-surface)',
                  borderColor: 'var(--room-border)',
                }}
              >
                <div className="space-y-3">
                  <div className="flex items-center gap-2.5">
                    <div
                      className="w-9 h-9 rounded-md flex items-center justify-center shrink-0"
                      style={{
                        backgroundColor: 'var(--room-elevated)',
                        color: 'var(--room-text)',
                      }}
                    >
                      <Shield className="w-5 h-5" />
                    </div>
                    <div>
                      <h2 className="text-base font-extrabold">Entrar como Mestre</h2>
                      <p className="text-xs" style={{ color: 'var(--room-text-muted)' }}>
                        Inicia ou retoma a sessão desta mesa gerando um novo código de acesso.
                      </p>
                    </div>
                  </div>

                  <ul
                    className="text-xs space-y-1.5 leading-relaxed list-disc pl-4"
                    style={{ color: 'var(--room-text-muted)' }}
                  >
                    <li>Acesso ao Escudo do Mestre, Iniciativa e Bestiário.</li>
                    <li>Controle de participantes conectados e projeção dedicada.</li>
                    <li>Mapa Tático, Livros PDF e Personagens isolados nesta mesa.</li>
                  </ul>
                </div>

                <button
                  type="button"
                  disabled={gateBusy !== null}
                  onClick={() => void handleGateEnterAsGm()}
                  className="w-full h-10 rounded-md border text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                  style={{
                    backgroundColor: 'var(--room-bg)',
                    borderColor: 'var(--room-border-strong)',
                    color: 'var(--room-text)',
                  }}
                >
                  {gateBusy === 'gm' ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Shield className="w-4 h-4" />
                  )}
                  <span>
                    {gateBusy === 'gm' ? 'Abrindo Mesa...' : 'Abrir Escudo & Gerar Código'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </main>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // ESTADO 3.5: ESCOLHA / TROCA DE FICHA DO JOGADOR NA SALA
  // ---------------------------------------------------------------------------
  if (room.role === 'player' && (!room.sessionCharacterId || switchingCharacter)) {
    return (
      <PlayerCharacterPicker
        campaignName={room.campaign.name}
        currentCharacterId={room.sessionCharacterId}
        isSwitching={Boolean(room.sessionCharacterId && switchingCharacter)}
        onConfirmSelect={async (chosen) => {
          await room.selectCharacterForRoom(chosen);
          setSwitchingCharacter(false);
          showToast(`Entrou com "${chosen.name}".`);
        }}
        onCreateNewCharacter={() => navigate('/?view=personagens')}
        onLeaveRoom={async () => {
          await room.leaveRoom();
          navigate('/', { replace: true });
        }}
        onCancelSwitch={
          room.sessionCharacterId ? () => setSwitchingCharacter(false) : undefined
        }
      />
    );
  }

  // ---------------------------------------------------------------------------
  // ESTADO 4: SALA DEDICADA ATIVA (MESTRE OU JOGADOR)
  // ---------------------------------------------------------------------------
  const isGm = room.role === 'gm';

  async function handlePlayerCharacterPatch(patch: Partial<Character>) {
    if (!activePlayerCharacter) return;
    const updated = await updateCharacter(activePlayerCharacter, patch);
    await room.publishLiveCharacterUpdate(updated);
  }

  function handleQuickRoll(label: string, modifier: number) {
    setQuickRollRequest({ id: Date.now(), label, modifier });
    setDiceOpen(true);
  }

  return (
    <div
      className="min-h-dvh flex flex-col"
      style={{ backgroundColor: 'var(--room-bg)', color: 'var(--room-text)' }}
    >
      {/* Cabeçalho Contextual Compacto da Mesa */}
      <header
        className="sticky top-0 z-30 border-b safe-pt"
        style={{
          backgroundColor: 'var(--room-surface)',
          borderColor: 'var(--room-border)',
        }}
      >
        <div className="max-w-[1600px] mx-auto px-3 sm:px-5 py-2 flex flex-wrap items-center justify-between gap-2">
          {/* Esquerda: Voltar + Nome da Mesa + Sistema + Papel + Status */}
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => navigate('/')}
              aria-label="Voltar"
              className="h-9 px-2.5 rounded-md border text-xs font-bold inline-flex items-center gap-1 cursor-pointer shrink-0"
              style={{
                backgroundColor: 'var(--room-bg)',
                borderColor: 'var(--room-border-strong)',
                color: 'var(--room-text)',
              }}
            >
              <ArrowLeft className="w-4 h-4" />
              <span className="hidden sm:inline">Voltar</span>
            </button>

            <div className="min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <h1 className="text-sm sm:text-base font-extrabold truncate leading-tight">
                  {room.campaign.name}
                </h1>
                <span
                  className="hidden sm:inline-block px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0"
                  style={{
                    backgroundColor: 'var(--room-elevated)',
                    color: 'var(--room-text-muted)',
                  }}
                >
                  {room.campaign.system}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[11px]" style={{ color: 'var(--room-text-muted)' }}>
                <span
                  className="inline-flex items-center gap-1 font-bold"
                  style={{ color: 'var(--room-accent)' }}
                >
                  {isGm ? <Shield className="w-3 h-3" /> : <Sword className="w-3 h-3" />}
                  {isGm ? 'Mestre' : 'Jogador'}
                </span>

                <span className="inline-flex items-center gap-1">
                  {syncStatus === 'offline' || room.connectionState === 'offline' ? (
                    <>
                      <WifiOff className="w-3 h-3" />
                      <span>
                        {pendingSyncCount > 0
                          ? `Offline (${pendingSyncCount} pendentes)`
                          : 'Offline'}
                      </span>
                    </>
                  ) : syncStatus === 'syncing' ? (
                    <>
                      <Loader2 className="w-3 h-3 animate-spin" style={{ color: 'var(--room-accent)' }} />
                      <span>Sincronizando...</span>
                    </>
                  ) : room.connectionState === 'reconnecting' || syncStatus === 'reconnecting' ? (
                    <>
                      <Loader2 className="w-3 h-3 animate-spin" />
                      <span>Reconectando...</span>
                    </>
                  ) : (
                    <>
                      <Wifi className="w-3 h-3" style={{ color: 'var(--room-success)' }} />
                      <span>Sincronizado</span>
                    </>
                  )}
                </span>

                <span className="inline-flex items-center gap-1 tabular-stat">
                  <Users className="w-3 h-3" />
                  <span>{room.participantCount}</span>
                </span>
              </div>
            </div>
          </div>

          {/* Direita: Código da Mesa + Ações específicas por papel (rolagem limpa no mobile) */}
          <div className="flex items-center gap-1.5 shrink-0 overflow-x-auto no-scrollbar max-w-full">
            {isGm ? (
              <>
                <button
                  type="button"
                  onClick={() => void handleCopyCode()}
                  title="Copiar código da mesa"
                  className="h-9 px-2.5 rounded-md border font-mono text-xs font-extrabold tracking-widest inline-flex items-center gap-1.5 cursor-pointer"
                  style={{
                    backgroundColor: 'var(--room-accent-soft)',
                    borderColor: 'var(--room-accent)',
                    color: 'var(--room-accent)',
                  }}
                >
                  <span>{room.formattedCode || room.roomCode}</span>
                  {copiedCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                </button>

                <button
                  type="button"
                  onClick={() => void handleCopyRoomLink()}
                  title="Copiar link direto da mesa"
                  className="h-9 px-2.5 rounded-md border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  style={{
                    backgroundColor: 'var(--room-bg)',
                    borderColor: 'var(--room-border-strong)',
                    color: 'var(--room-text)',
                  }}
                >
                  {copiedLink ? <Check className="w-3.5 h-3.5" /> : <Link2 className="w-3.5 h-3.5" />}
                  <span className="hidden md:inline">Link</span>
                </button>

                <button
                  type="button"
                  onClick={handleOpenProjection}
                  title="Abrir projeção para TV / segunda tela"
                  className="h-9 px-2.5 rounded-md border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  style={{
                    backgroundColor: 'var(--room-bg)',
                    borderColor: 'var(--room-border-strong)',
                    color: 'var(--room-text)',
                  }}
                >
                  <Monitor className="w-3.5 h-3.5" />
                  <span className="hidden md:inline">Projeção</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setSwitchingCharacter(true)}
                  title="Trocar ficha selecionada nesta sessão"
                  className="h-9 px-2.5 rounded-md border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  style={{
                    backgroundColor: 'var(--room-bg)',
                    borderColor: 'var(--room-border-strong)',
                    color: 'var(--room-text)',
                  }}
                >
                  <RefreshCw className="w-3.5 h-3.5" style={{ color: 'var(--room-accent)' }} />
                  <span className="hidden md:inline">Trocar Ficha</span>
                </button>
                <span
                  className="h-9 px-2.5 rounded-md border font-mono text-xs font-extrabold tracking-widest inline-flex items-center"
                  style={{
                    backgroundColor: 'var(--room-elevated)',
                    borderColor: 'var(--room-border-strong)',
                    color: 'var(--room-text)',
                  }}
                >
                  {room.formattedCode || room.roomCode}
                </span>
              </>
            )}

            <button
              type="button"
              onClick={() => setDiceOpen(true)}
              className="h-9 px-2.5 rounded-md border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              style={{
                backgroundColor: 'var(--room-bg)',
                borderColor: 'var(--room-border-strong)',
                color: 'var(--room-text)',
              }}
            >
              <Dices className="w-4 h-4" style={{ color: 'var(--room-accent)' }} />
              <span className="hidden sm:inline">Dados</span>
            </button>

            {isGm ? (
              <button
                type="button"
                onClick={async () => {
                  await room.endSessionAsGm();
                  navigate('/', { replace: true });
                }}
                className="h-9 px-2.5 rounded-md border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                style={{
                  backgroundColor: 'var(--room-danger-soft)',
                  borderColor: 'var(--room-danger)',
                  color: 'var(--room-danger)',
                }}
              >
                <Power className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Encerrar Sessão</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={async () => {
                  await room.leaveRoom();
                  navigate('/', { replace: true });
                }}
                className="h-9 px-2.5 rounded-md border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                style={{
                  backgroundColor: 'var(--room-danger-soft)',
                  borderColor: 'var(--room-danger)',
                  color: 'var(--room-danger)',
                }}
              >
                <LogOut className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Sair da Mesa</span>
              </button>
            )}
          </div>
        </div>

        {/* Barra de Abas Internas da Mesa (filtradas estritamente pelo papel, alvos confortáveis >= 40px no mobile) */}
        <div
          className="border-t px-2.5 sm:px-5 py-1.5"
          style={{ borderColor: 'var(--room-border)' }}
        >
          <div className="max-w-[1600px] mx-auto flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {isGm ? (
              (
                [
                  { id: 'map', label: 'Mapa Tático', icon: <MapIcon className="w-3.5 h-3.5" /> },
                  { id: 'shield', label: 'Escudo do Mestre', icon: <Swords className="w-3.5 h-3.5" /> },
                  { id: 'books', label: 'Livros (PDF)', icon: <BookOpen className="w-3.5 h-3.5" /> },
                  {
                    id: 'characters',
                    label: `Personagens (${campaignCharacters?.length ?? 0})`,
                    icon: <Users className="w-3.5 h-3.5" />,
                  },
                ] as { id: GmRoomTab; label: string; icon: React.ReactNode }[]
              ).map((tab) => {
                const active = gmTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setGmTab(tab.id)}
                    className="h-10 sm:h-8 px-3 rounded-md text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
                    style={
                      active
                        ? {
                            backgroundColor: 'var(--room-accent)',
                            color: 'var(--room-accent-contrast)',
                          }
                        : {
                            backgroundColor: 'transparent',
                            color: 'var(--room-text-muted)',
                          }
                    }
                  >
                    {tab.icon}
                    <span>{tab.label}</span>
                  </button>
                );
              })
            ) : (
              (
                [
                  { id: 'map', label: 'Mapa Tático', icon: <MapIcon className="w-3.5 h-3.5" /> },
                  {
                    id: 'sheet',
                    label: activePlayerCharacter
                      ? `Minha Ficha (${activePlayerCharacter.name.split(' ')[0]})`
                      : 'Minha Ficha',
                    icon: <UserCircle2 className="w-3.5 h-3.5" />,
                  },
                  { id: 'books', label: 'Livros (PDF)', icon: <BookOpen className="w-3.5 h-3.5" /> },
                ] as { id: PlayerRoomTab; label: string; icon: React.ReactNode }[]
              ).map((tab) => {
                const active = playerTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setPlayerTab(tab.id)}
                    className="h-10 sm:h-8 px-3 rounded-md text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
                    style={
                      active
                        ? {
                            backgroundColor: 'var(--room-accent)',
                            color: 'var(--room-accent-contrast)',
                          }
                        : {
                            backgroundColor: 'transparent',
                            color: 'var(--room-text-muted)',
                          }
                    }
                  >
                    {tab.icon}
                    <span>{tab.label}</span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      </header>

      {/* Área de Trabalho Isolada por Papel e por Mesa */}
      <main className="flex-1 max-w-[1600px] w-full mx-auto p-3 sm:p-4 safe-pb">
        {/* VISÃO DO MESTRE */}
        {isGm && gmTab === 'map' && (
          <div className="rounded-lg bg-[#11100E] p-2.5">
            <InteractiveTacticalMap campaignId={room.campaign.id} viewerRole="gm" />
          </div>
        )}

        {isGm && gmTab === 'shield' && (
          <div className="space-y-4">
            {/* Jogadores Conectados ao Vivo (Presence) */}
            <div
              className="rounded-lg border p-4 space-y-3"
              style={{
                backgroundColor: 'var(--room-surface)',
                borderColor: 'var(--room-border)',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-extrabold flex items-center gap-2">
                  <Users className="w-4 h-4" style={{ color: 'var(--room-accent)' }} />
                  <span>Jogadores Conectados ({room.onlinePlayers.length})</span>
                </h2>
              </div>

              {room.onlinePlayers.length === 0 ? (
                <p className="text-xs" style={{ color: 'var(--room-text-muted)' }}>
                  Nenhum jogador conectado ainda. Compartilhe o código{' '}
                  <strong className="font-mono">{room.formattedCode || room.roomCode}</strong> ou o
                  link direto da mesa.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {room.onlinePlayers.map((entry) => {
                    const ch = entry.character;
                    const hpMax = Math.max(1, ch.hpMax || 1);
                    const hpCur = Math.max(0, ch.hpCurrent ?? 0);
                    const hpPct = Math.max(0, Math.min(100, Math.round((hpCur / hpMax) * 100)));
                    const hpBarColor =
                      hpCur === 0 || hpPct < 25
                        ? 'var(--danger)'
                        : hpPct < 50
                          ? 'var(--warning)'
                          : 'var(--success)';
                    const showPlayerSubtitle =
                      ch.playerName &&
                      ch.playerName.trim().toLowerCase() !== ch.name.trim().toLowerCase();

                    return (
                      <div
                        key={entry.socketId}
                        className="p-3.5 rounded-lg border space-y-2.5"
                        style={{
                          backgroundColor: 'var(--room-bg)',
                          borderColor: 'var(--room-border)',
                        }}
                      >
                        <div className="flex items-start justify-between gap-2.5">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <CharacterAvatarBadge
                              name={ch.name}
                              avatarUrl={ch.avatarUrl}
                              size="md"
                            />
                            <div className="min-w-0">
                              <div className="text-sm font-extrabold truncate leading-tight">
                                {ch.name}
                              </div>
                              {showPlayerSubtitle && (
                                <div
                                  className="text-[11px] truncate"
                                  style={{ color: 'var(--room-text-muted)' }}
                                >
                                  Jogador: {ch.playerName}
                                </div>
                              )}
                              <div
                                className="text-xs font-semibold truncate"
                                style={{ color: 'var(--room-text-muted)' }}
                              >
                                {ch.className} • Nv. {ch.level}
                              </div>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              setRemoveTarget({
                                id: ch.id,
                                name: ch.name,
                                race: ch.race,
                                className: ch.className,
                                level: ch.level,
                                hasAvatar: Boolean(ch.avatarUrl),
                                isOnline: true,
                              })
                            }
                            title={`Remover ${ch.name} da campanha`}
                            aria-label={`Remover ${ch.name} da campanha`}
                            className="w-8 h-8 rounded-md border flex items-center justify-center shrink-0 cursor-pointer"
                            style={{
                              backgroundColor: 'var(--room-danger-soft)',
                              borderColor: 'var(--room-danger)',
                              color: 'var(--room-danger)',
                            }}
                          >
                            <UserMinus className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {/* Vida (PV atual / máximo + PV temp) com barra sólida semântica */}
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-xs tabular-stat">
                            <span className="inline-flex items-center gap-1 font-bold">
                              <Heart className="w-3.5 h-3.5" style={{ color: hpBarColor }} />
                              <span>
                                {hpCur} / {hpMax} PV
                              </span>
                            </span>
                            {ch.hpTemp > 0 && (
                              <span
                                className="px-1.5 py-0.5 rounded text-[10px] font-bold"
                                style={{
                                  backgroundColor: 'var(--info-soft)',
                                  color: 'var(--info-text)',
                                }}
                              >
                                +{ch.hpTemp} temp
                              </span>
                            )}
                          </div>
                          <div
                            className="w-full h-2 rounded-full overflow-hidden"
                            style={{ backgroundColor: 'var(--room-elevated)' }}
                          >
                            <div
                              className="h-full transition-all duration-200"
                              style={{
                                width: `${hpPct}%`,
                                backgroundColor: hpBarColor,
                              }}
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Rastreador de Iniciativa + Bestiário (estilizados no container escuro do escudo) */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 rounded-lg bg-[#11100E] text-[#F1ECE1] p-3">
              <InitiativeTracker campaignId={room.campaign.id} />
              <BestiaryPanel campaignId={room.campaign.id} />
            </div>
          </div>
        )}

        {isGm && gmTab === 'books' && (
          <div className="rounded-lg bg-[#11100E] text-[#F1ECE1] p-3">
            <PdfLibrary
              campaignId={room.campaign.id}
              heightClassName="h-[calc(100dvh-176px)] min-h-[520px]"
            />
          </div>
        )}

        {isGm && gmTab === 'characters' && (
          <div
            className="rounded-lg border p-4 space-y-4"
            style={{
              backgroundColor: 'var(--room-surface)',
              borderColor: 'var(--room-border)',
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-extrabold">
                Personagens da Mesa ({campaignCharacters?.length ?? 0})
              </h2>
            </div>

            {!campaignCharacters || campaignCharacters.length === 0 ? (
              <p className="text-xs py-6 text-center" style={{ color: 'var(--room-text-muted)' }}>
                Nenhuma ficha vinculada a esta campanha ainda.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {campaignCharacters.map((ch) => (
                  <div
                    key={ch.id}
                    className="p-3.5 rounded-md border flex items-center justify-between gap-3"
                    style={{
                      backgroundColor: 'var(--room-bg)',
                      borderColor: 'var(--room-border)',
                    }}
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-extrabold truncate">{ch.name}</div>
                      <div className="text-xs truncate" style={{ color: 'var(--room-text-muted)' }}>
                        {ch.race} • {ch.className} Nv. {ch.level}
                      </div>
                      <div className="text-[11px] font-mono mt-1 tabular-stat">
                        PV {ch.hpCurrent}/{ch.hpMax} • CA {ch.armorClass}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => navigate(`/personagens/${encodeURIComponent(ch.id)}`)}
                        title="Abrir ficha D&D 5e"
                        className="h-8 px-2.5 rounded-md border text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                        style={{
                          backgroundColor: 'var(--room-surface)',
                          borderColor: 'var(--room-border-strong)',
                          color: 'var(--room-text)',
                        }}
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Ficha</span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setRemoveTarget({
                            id: ch.id,
                            name: ch.name,
                            race: ch.race,
                            className: ch.className,
                            level: ch.level,
                            hasAvatar: Boolean(ch.avatarUrl || ch.avatarBlobId),
                            hasPdf: Boolean(ch.pdfSheetUrl || ch.pdfSheetBlobId),
                          })
                        }
                        title={`Remover ${ch.name}`}
                        className="w-8 h-8 rounded-md border flex items-center justify-center cursor-pointer"
                        style={{
                          backgroundColor: 'var(--room-danger-soft)',
                          borderColor: 'var(--room-danger)',
                          color: 'var(--room-danger)',
                        }}
                      >
                        <UserMinus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* VISÃO DO JOGADOR (BLOQUEIO ESTRITO: ZERO ESCUDO DO MESTRE / BESTIÁRIO) */}
        {!isGm && playerTab === 'map' && (
          <div className="rounded-lg bg-[#11100E] p-2.5">
            <InteractiveTacticalMap campaignId={room.campaign.id} viewerRole="player" />
          </div>
        )}

        {!isGm && playerTab === 'sheet' && (
          <div className="max-w-4xl mx-auto space-y-3">
            {activePlayerCharacter ? (
              <>
                {/* Barra de PDF da Ficha (Subir / Substituir / Remover PDF) */}
                <div
                  className="p-3 rounded-lg border flex flex-wrap items-center justify-between gap-2.5"
                  style={{
                    backgroundColor: 'var(--room-surface)',
                    borderColor: 'var(--room-border)',
                  }}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <FileText className="w-4 h-4 shrink-0 text-accent" />
                    <div className="min-w-0">
                      <div className="text-xs font-bold truncate">
                        {activePlayerCharacter.pdfSheetBlobId || activePlayerCharacter.pdfSheetUrl
                          ? activePlayerCharacter.pdfSheetFileName || 'Ficha.pdf'
                          : 'Nenhum PDF anexado a esta ficha'}
                      </div>
                      <div className="text-[11px]" style={{ color: 'var(--room-text-muted)' }}>
                        {activePlayerCharacter.pdfSheetBlobId || activePlayerCharacter.pdfSheetUrl
                          ? 'Arquivo PDF vinculado à ficha D&D 5e'
                          : 'Opcional: anexe o arquivo PDF da sua ficha para consulta rápida'}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {(activePlayerCharacter.pdfSheetBlobId || activePlayerCharacter.pdfSheetUrl) && (
                      <button
                        type="button"
                        disabled={playerPdfBusy}
                        onClick={() => setRemovePlayerPdfOpen(true)}
                        className="h-8 px-3 rounded-md bg-crimson-soft border border-crimson text-[var(--danger-text)] hover:bg-crimson hover:text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-60"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remover PDF</span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={playerPdfBusy}
                      onClick={() => playerPdfInputRef.current?.click()}
                      className="h-8 px-3 rounded-md bg-accent hover:bg-accent-hover text-accent-contrast text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      {playerPdfBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <FileUp className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {activePlayerCharacter.pdfSheetBlobId || activePlayerCharacter.pdfSheetUrl
                          ? 'Substituir PDF'
                          : 'Subir Ficha em PDF'}
                      </span>
                    </button>

                    <input
                      ref={playerPdfInputRef}
                      type="file"
                      accept="application/pdf,.pdf"
                      className="hidden"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file || !activePlayerCharacter) return;
                        setPlayerPdfBusy(true);
                        try {
                          await saveCharacterPdfSheet(activePlayerCharacter, file, file.name);
                          showToast(`PDF "${file.name}" anexado à ficha.`);
                        } catch (err) {
                          showToast(err instanceof Error ? err.message : 'Erro ao anexar PDF.');
                        } finally {
                          setPlayerPdfBusy(false);
                        }
                      }}
                    />
                  </div>
                </div>

                <CharacterSheet
                  character={activePlayerCharacter}
                  onPatch={(patch) => void handlePlayerCharacterPatch(patch)}
                  onQuickRoll={handleQuickRoll}
                />

                {/* Modal de Confirmação para Remover PDF da Minha Ficha */}
                <Modal
                  open={removePlayerPdfOpen}
                  onClose={() => {
                    if (!playerPdfBusy) setRemovePlayerPdfOpen(false);
                  }}
                  title="Remover PDF da Ficha"
                  subtitle="Apenas o arquivo PDF anexado será removido."
                  size="sm"
                >
                  <div className="space-y-4">
                    <div className="p-3 rounded-md bg-inset border border-subtle space-y-1">
                      <div className="text-sm font-bold text-ink break-words">
                        {activePlayerCharacter.pdfSheetFileName || 'Ficha.pdf'}
                      </div>
                      <div className="text-xs text-ink-muted">
                        Personagem: {activePlayerCharacter.name}
                      </div>
                    </div>
                    <p className="text-xs text-ink-secondary leading-relaxed">
                      Apenas o arquivo PDF anexado será apagado. Todos os dados editáveis da sua
                      ficha D&amp;D 5e (atributos, perícias, PV e anotações) serão mantidos intactos.
                    </p>
                    <div className="flex justify-end gap-2 pt-1">
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={playerPdfBusy}
                        onClick={() => setRemovePlayerPdfOpen(false)}
                      >
                        Cancelar
                      </Button>
                      <Button
                        variant="danger"
                        size="sm"
                        disabled={playerPdfBusy}
                        icon={
                          playerPdfBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="w-3.5 h-3.5" />
                          )
                        }
                        onClick={async () => {
                          if (!activePlayerCharacter || playerPdfBusy) return;
                          setPlayerPdfBusy(true);
                          try {
                            await removeCharacterPdfSheet(activePlayerCharacter);
                            setRemovePlayerPdfOpen(false);
                            showToast('PDF removido. Dados da ficha D&D 5e mantidos intactos.');
                          } catch (err) {
                            showToast(err instanceof Error ? err.message : 'Erro ao remover PDF.');
                          } finally {
                            setPlayerPdfBusy(false);
                          }
                        }}
                      >
                        {playerPdfBusy ? 'Removendo...' : 'Remover PDF'}
                      </Button>
                    </div>
                  </div>
                </Modal>
              </>
            ) : (
              <div className="p-8 rounded-lg border border-subtle bg-surface text-center space-y-3">
                <p className="text-sm font-bold text-ink">Nenhuma ficha selecionada.</p>
                <button
                  type="button"
                  onClick={() => setSwitchingCharacter(true)}
                  className="h-9 px-4 rounded-md bg-accent text-accent-contrast text-xs font-bold cursor-pointer"
                >
                  Escolher Ficha
                </button>
              </div>
            )}
          </div>
        )}

        {!isGm && playerTab === 'books' && (
          <SessionPdfLibrary
            roomCode={room.roomCode}
            campaignId={room.campaign.id}
            uploaderName={playerName || 'Jogador'}
            onNotify={showToast}
          />
        )}
      </main>

      {toast && (
        <div
          className="fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-lg border text-xs font-bold shadow-lg"
          style={{
            backgroundColor: 'var(--room-surface)',
            borderColor: 'var(--room-accent)',
            color: 'var(--room-text)',
          }}
        >
          {toast}
        </div>
      )}

      <DiceRollerDrawer
        open={diceOpen}
        onClose={() => setDiceOpen(false)}
        quickRollRequest={quickRollRequest}
      />

      {isGm && (
        <RemovePlayerModal
          open={Boolean(removeTarget)}
          target={removeTarget}
          onClose={() => setRemoveTarget(null)}
          onConfirmRemove={handleConfirmRemovePlayer}
        />
      )}
    </div>
  );
}
