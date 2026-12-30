import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Check,
  CheckCircle2,
  Copy,
  Heart,
  Map as MapIcon,
  Monitor,
  Power,
  QrCode,
  Shield,
  Sparkles,
  Swords,
  UserMinus,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  INDICATOR_SPRING,
  MODAL_PANEL_VARIANTS,
  TAB_CONTENT_VARIANTS,
} from '../../components/ui';
import { db, saveBlob } from '../../db/database';
import { purgeCharacterLocally, removePlayerFromCampaignComplete } from '../../db/characters';
import { postTableMessage } from '../../lib/broadcast';
import { normalizeInspiration } from '../../lib/dnd5e';
import { getSocket, type RoomPlayerEntry, type SyncedCharacterPayload } from '../../lib/socket';
import { useCombatStore } from '../../stores/useCombatStore';
import { useSessionStore } from '../../stores/useSessionStore';
import { createBlankCharacter } from '../player/useCharacterSync';
import { RoomConnectModal } from '../sync/RoomConnectModal';
import { TacticalMap } from '../vtt/TacticalMap';
import { BestiaryPanel } from './bestiary/BestiaryPanel';
import { InitiativeTracker } from './combat/InitiativeTracker';
import { PdfLibrary } from './pdf/PdfLibrary';
import { RemovePlayerModal, type RemovePlayerTarget } from './RemovePlayerModal';

type DmTab = 'combat' | 'books' | 'map';

async function dataUrlToBlob(dataUrl: string): Promise<Blob | null> {
  try {
    const res = await fetch(dataUrl);
    return await res.blob();
  } catch {
    return null;
  }
}

export function DmLayout() {
  const navigate = useNavigate();
  const {
    activeCampaignId,
    roomCode,
    formattedCode,
    gmToken,
    connected,
    setRoom,
    clearActiveSession,
  } = useSessionStore();
  const [copiedCode, setCopiedCode] = useState(false);
  const syncCharacterIntoCombat = useCombatStore((s) => s.syncCharacterIntoCombat);
  const pullPlayers = useCombatStore((s) => s.pullPlayers);

  const [activeTab, setActiveTab] = useState<DmTab>('combat');
  const [roomModalOpen, setRoomModalOpen] = useState(false);
  const [onlinePlayers, setOnlinePlayers] = useState<RoomPlayerEntry[]>([]);
  const [removeTarget, setRemoveTarget] = useState<RemovePlayerTarget | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'info' | 'error'; message: string } | null>(
    null,
  );

  const campaigns = useLiveQuery(() => db.campaigns.toArray(), []);
  const campaign =
    campaigns?.find((c) => c.id === activeCampaignId) ?? campaigns?.[0] ?? null;

  const campaignCharacters = useLiveQuery(
    () => (campaign ? db.characters.where('campaignId').equals(campaign.id).toArray() : []),
    [campaign?.id],
  );

  const onlineCharacterIds = useMemo(
    () => new Set(onlinePlayers.map((p) => p.characterId || p.character?.id).filter(Boolean)),
    [onlinePlayers],
  );

  function showToast(type: 'success' | 'info' | 'error', message: string) {
    setToast({ type, message });
    window.setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 3400);
  }

  useEffect(() => {
    if (!campaign) return;
    const socket = getSocket();
    const savedCode = roomCode || localStorage.getItem('mesaviva:dmRoomCode') || undefined;

    function attachRoom() {
      if (!campaign) return;
      socket.emit(
        'dm:create-room',
        { roomCode: savedCode, campaignId: campaign.id },
        (res?: { ok: boolean; roomCode?: string; players?: RoomPlayerEntry[] }) => {
          if (res?.ok && res.roomCode) {
            localStorage.setItem('mesaviva:dmRoomCode', res.roomCode);
            setRoom(res.roomCode, true);
            setOnlinePlayers(res.players ?? []);
          }
        },
      );
    }

    async function handlePlayerUpdated(payload: { character?: SyncedCharacterPayload }) {
      const incoming = payload?.character;
      if (!incoming || !campaign) return;

      let avatarBlobId: string | undefined;
      if (incoming.avatarDataUrl) {
        const blob = await dataUrlToBlob(incoming.avatarDataUrl);
        if (blob) {
          avatarBlobId = await saveBlob(blob, `sync-avatar-${incoming.id}`);
        }
      }

      const existing = await db.characters.get(incoming.id);
      const merged = existing
        ? {
            ...existing,
            name: incoming.name,
            race: incoming.race,
            className: incoming.className,
            level: incoming.level,
            hpCurrent: incoming.hpCurrent,
            hpMax: incoming.hpMax,
            hpTemp: incoming.hpTemp,
            armorClass: incoming.armorClass,
            inspiration:
              incoming.inspiration !== undefined
                ? normalizeInspiration(incoming.inspiration)
                : normalizeInspiration(existing.inspiration),
            customProficiencyBonus:
              incoming.customProficiencyBonus !== undefined
                ? incoming.customProficiencyBonus
                : existing.customProficiencyBonus,
            savingThrowProficiencies:
              incoming.savingThrowProficiencies ?? existing.savingThrowProficiencies,
            savingThrowOverrides:
              incoming.savingThrowOverrides ?? existing.savingThrowOverrides,
            conditions: incoming.conditions,
            skills: incoming.skills ?? existing.skills,
            skillOverrides: incoming.skillOverrides ?? existing.skillOverrides,
            avatarColor: incoming.avatarColor,
            avatarBlobId: avatarBlobId ?? existing.avatarBlobId,
            updatedAt: Date.now(),
          }
        : {
            ...createBlankCharacter(campaign.id, incoming.name),
            id: incoming.id,
            race: incoming.race,
            className: incoming.className,
            level: incoming.level,
            hpCurrent: incoming.hpCurrent,
            hpMax: incoming.hpMax,
            hpTemp: incoming.hpTemp,
            armorClass: incoming.armorClass,
            inspiration: normalizeInspiration(incoming.inspiration),
            customProficiencyBonus: incoming.customProficiencyBonus ?? null,
            savingThrowProficiencies: incoming.savingThrowProficiencies ?? {
              str: false,
              dex: false,
              con: false,
              int: false,
              wis: false,
              cha: false,
            },
            savingThrowOverrides: incoming.savingThrowOverrides,
            conditions: incoming.conditions,
            skills: incoming.skills ?? {},
            skillOverrides: incoming.skillOverrides,
            avatarColor: incoming.avatarColor,
            avatarBlobId,
          };

      await db.characters.put(merged);
      await syncCharacterIntoCombat(merged);

      const campMaps = await db.maps.where('campaignId').equals(campaign.id).toArray();
      for (const m of campMaps) {
        const hasToken = m.tokens.some((t) => t.sourceId === merged.id);
        if (!hasToken) continue;
        const updatedTokens = m.tokens.map((t) =>
          t.sourceId === merged.id
            ? {
                ...t,
                label: merged.name.split(' ')[0],
                size: merged.tokenSize ?? t.size,
                borderColor: merged.avatarColor,
                avatarBlobId: merged.tokenBlobId ?? merged.avatarBlobId,
                imageUrl: merged.tokenUrl ?? merged.avatarUrl ?? t.imageUrl,
                conditions: merged.conditions,
              }
            : t,
        );
        const updatedMap = { ...m, tokens: updatedTokens, updatedAt: Date.now() };
        await db.maps.put(updatedMap);
        postTableMessage({ type: 'MAP_STATE', map: updatedMap });
      }
    }

    async function handleCharacterRemoved(payload?: { characterId?: string; campaignId?: string }) {
      const charId = payload?.characterId;
      if (!charId || !campaign) return;
      if (payload?.campaignId && payload.campaignId !== campaign.id) return;

      await purgeCharacterLocally(campaign.id, charId);
      setOnlinePlayers((prev) =>
        prev.filter((p) => (p.characterId || p.character?.id) !== charId),
      );
    }

    function handlePlayersUpdated(payload: { players?: RoomPlayerEntry[] }) {
      setOnlinePlayers(payload?.players ?? []);
    }

    function handlePlayerLeft(payload?: { characterId?: string; characterName?: string }) {
      if (!payload) return;
      if (payload.characterId) {
        setOnlinePlayers((prev) =>
          prev.filter((p) => (p.characterId || p.character?.id) !== payload.characterId),
        );
      }
      const name = payload.characterName?.trim() || 'Jogador';
      showToast('info', `${name} saiu da sessão.`);
    }

    function handleDisconnect() {
      setRoom(localStorage.getItem('mesaviva:dmRoomCode'), false);
    }

    socket.on('connect', attachRoom);
    socket.on('disconnect', handleDisconnect);
    socket.on('session:players-updated', handlePlayersUpdated);
    socket.on('session:player-left', handlePlayerLeft);
    socket.on('dm:player-updated', handlePlayerUpdated);
    socket.on('campaign:character-removed', handleCharacterRemoved);

    if (socket.connected) {
      attachRoom();
    }

    return () => {
      socket.off('connect', attachRoom);
      socket.off('disconnect', handleDisconnect);
      socket.off('session:players-updated', handlePlayersUpdated);
      socket.off('session:player-left', handlePlayerLeft);
      socket.off('dm:player-updated', handlePlayerUpdated);
      socket.off('campaign:character-removed', handleCharacterRemoved);
    };
  }, [campaign?.id, setRoom, syncCharacterIntoCombat]);

  async function handleConfirmRemovePlayer(target: RemovePlayerTarget) {
    if (!campaign) return;
    await removePlayerFromCampaignComplete(campaign.id, target.id);
    setOnlinePlayers((prev) =>
      prev.filter((p) => (p.characterId || p.character?.id) !== target.id),
    );
    showToast('success', `"${target.name}" foi removido da campanha.`);
  }

  async function handleCopyRoomCode() {
    const codeText = formattedCode || roomCode;
    if (!codeText) return;
    try {
      await navigator.clipboard.writeText(codeText);
      setCopiedCode(true);
      showToast('success', `Código ${codeText} copiado.`);
      window.setTimeout(() => setCopiedCode(false), 1800);
    } catch {}
  }

  async function handleEndSession() {
    if (roomCode && gmToken) {
      await fetch(`/api/sessions/${encodeURIComponent(roomCode)}/end`, {
        method: 'POST',
        headers: {
          'x-gm-token': gmToken,
          'x-session-role': 'gm',
        },
      }).catch(() => {});
    }
    clearActiveSession();
    navigate('/', { replace: true });
  }

  function openTableScreen() {
    window.open('/mesa', 'mesaviva-tela-da-mesa', 'noopener,noreferrer');
  }

  const navTabs: { id: DmTab; label: string; shortLabel: string; icon: React.ReactNode }[] = [
    {
      id: 'combat',
      label: 'Combate & Bestiário',
      shortLabel: 'Combate',
      icon: <Swords className="w-3.5 h-3.5" />,
    },
    { id: 'books', label: 'Livros', shortLabel: 'Livros', icon: <BookOpen className="w-3.5 h-3.5" /> },
    { id: 'map', label: 'Mapa', shortLabel: 'Mapa', icon: <MapIcon className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="min-h-screen bg-canvas text-ink flex flex-col">
      {/* Header do Escudo do Mestre */}
      <header className="sticky top-0 z-30 border-b border-subtle bg-surface">
        <div className="max-w-[1600px] mx-auto px-4 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => navigate('/')}
              aria-label="Voltar ao início"
              className="p-2 rounded-md text-ink-secondary hover:text-ink hover:bg-elevated cursor-pointer transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div className="w-8 h-8 rounded-md bg-brass-soft border border-brass text-brass flex items-center justify-center shrink-0">
              <Shield className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm font-bold text-ink truncate font-editorial">
                {campaign?.name ?? 'Escudo do Mestre'}
              </h1>
              <p className="text-[11px] text-ink-secondary hidden sm:block">
                Escudo do Mestre Digital
              </p>
            </div>
          </div>

          {/* Navegação Central com indicador deslizante layoutId */}
          <nav className="flex items-center gap-1 bg-inset p-1 rounded-md border border-subtle">
            {navTabs.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`relative flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold cursor-pointer transition-colors ${
                    active ? 'text-canvas' : 'text-ink-secondary hover:text-ink'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="dm-nav-pill"
                      transition={INDICATOR_SPRING}
                      className="absolute inset-0 rounded bg-brass"
                    />
                  )}
                  <span className="relative z-10 inline-flex items-center gap-1.5">
                    {tab.icon}
                    <span className="hidden sm:inline">{tab.label}</span>
                    <span className="sm:hidden">{tab.shortLabel}</span>
                  </span>
                </button>
              );
            })}
          </nav>

          {/* Ações Rápidas */}
          <div className="flex items-center gap-2">
            {(formattedCode || roomCode) && (
              <button
                type="button"
                onClick={() => void handleCopyRoomCode()}
                title="Copiar Código da Mesa para os jogadores"
                className="h-8 px-2.5 rounded-md bg-brass-soft border border-brass text-brass text-xs font-mono font-bold inline-flex items-center gap-1.5 cursor-pointer hover:bg-brass hover:text-canvas transition-colors"
              >
                <span>{formattedCode || roomCode}</span>
                {copiedCode ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            )}

            <Button
              variant="secondary"
              size="sm"
              icon={<Monitor className="w-4 h-4 text-brass" />}
              onClick={openTableScreen}
              title="Abrir Mapa em Tela Cheia para TV / segundo monitor"
            >
              <span className="hidden xl:inline">Projetar Mapa</span>
            </Button>

            <Button
              variant={connected ? 'primary' : 'secondary'}
              size="sm"
              icon={<QrCode className="w-4 h-4" />}
              onClick={() => setRoomModalOpen(true)}
              title="Conectar jogadores via QR Code (Wi-Fi local)"
            >
              <span className="hidden lg:inline">QR Code</span>
              {onlinePlayers.length > 0 && (
                <span className="ml-1 px-1.5 py-0.5 rounded bg-black/20 text-[10px] font-bold tabular-stat">
                  {onlinePlayers.length}
                </span>
              )}
            </Button>

            <button
              type="button"
              onClick={() => void handleEndSession()}
              title="Encerrar sessão, invalidar código e desconectar jogadores"
              className="h-8 px-2.5 rounded-md border border-strong bg-inset text-ink-secondary hover:text-[#E88A87] hover:bg-crimson-soft hover:border-crimson text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Power className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Encerrar</span>
            </button>
          </div>
        </div>
      </header>

      {/* Conteúdo */}
      <main className="flex-1 max-w-[1600px] w-full mx-auto p-4 space-y-4">
        {campaigns === undefined ? (
          <div className="text-center text-ink-secondary py-16">Carregando campanha...</div>
        ) : !campaign ? (
          <div className="max-w-md mx-auto mt-16 p-8 rounded-lg surface-card text-center space-y-4">
            <h2 className="text-lg font-bold text-ink font-editorial">Nenhuma campanha ativa</h2>
            <p className="text-sm text-ink-secondary">
              Volte à Tela Inicial para criar uma nova campanha ou importar um backup.
            </p>
            <Button variant="primary" onClick={() => navigate('/')}>
              Voltar à Tela Inicial
            </Button>
          </div>
        ) : (
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              variants={TAB_CONTENT_VARIANTS}
              initial="initial"
              animate="animate"
              exit="exit"
              className="space-y-4"
            >
              {activeTab === 'combat' ? (
                <>
                  {/* Painel compacto de Jogadores da Campanha e Presença em Tempo Real */}
                  <Card className="p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 mb-2.5 border-b border-subtle">
                      <div className="flex items-center gap-2">
                        <Users className="w-4 h-4 text-brass" />
                        <h3 className="text-xs font-bold uppercase tracking-widest text-ink-secondary">
                          Jogadores da Campanha
                        </h3>
                        <Badge variant="neutral" className="tabular-stat">
                          {campaignCharacters?.length ?? 0}
                        </Badge>
                        <Badge
                          variant={onlinePlayers.length > 0 ? 'success' : 'neutral'}
                          className="tabular-stat"
                        >
                          {onlinePlayers.length > 0 ? (
                            <Wifi className="w-3 h-3" />
                          ) : (
                            <WifiOff className="w-3 h-3" />
                          )}
                          {onlinePlayers.length}{' '}
                          {onlinePlayers.length === 1 ? 'na sessão' : 'na sessão'}
                        </Badge>
                      </div>

                      <Button
                        variant="ghost"
                        size="sm"
                        icon={<QrCode className="w-3.5 h-3.5 text-brass" />}
                        onClick={() => setRoomModalOpen(true)}
                      >
                        Gerenciar Sessão
                      </Button>
                    </div>

                    {(campaignCharacters?.length ?? 0) === 0 ? (
                      <p className="text-xs text-ink-muted py-1">
                        Nenhum personagem cadastrado nesta campanha. Conecte jogadores via QR Code
                        para sincronizar suas fichas automaticamente.
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2">
                        {(campaignCharacters ?? []).map((ch) => {
                          const isOnline = onlineCharacterIds.has(ch.id);
                          const inspCount = normalizeInspiration(ch.inspiration);
                          return (
                            <div
                              key={ch.id}
                              className={`p-2.5 rounded-md border flex items-center justify-between gap-2 transition-colors ${
                                isOnline
                                  ? 'bg-inset border-verdigris/60 border-l-[3px] border-l-verdigris'
                                  : 'bg-inset border-subtle'
                              }`}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className={`w-2 h-2 rounded-full shrink-0 ${
                                      isOnline ? 'bg-verdigris' : 'bg-ink-muted'
                                    }`}
                                    title={isOnline ? 'Conectado na sessão' : 'Ausente da sessão'}
                                  />
                                  <span className="text-xs font-bold text-ink truncate">
                                    {ch.name}
                                  </span>
                                  {inspCount > 0 && (
                                    <span
                                      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-brass-soft border border-brass/70 text-[10px] font-bold text-brass tabular-stat shrink-0"
                                      title={`Inspiração x${inspCount}`}
                                    >
                                      <Sparkles className="w-2.5 h-2.5" />
                                      x{inspCount}
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-2 text-[11px] text-ink-secondary tabular-stat mt-0.5">
                                  <span className="truncate">
                                    {ch.className} Nv.{ch.level}
                                  </span>
                                  <span className="inline-flex items-center gap-0.5 text-brass font-semibold shrink-0">
                                    <Shield className="w-3 h-3" /> {ch.armorClass}
                                  </span>
                                  <span className="inline-flex items-center gap-0.5 text-[#E88A87] font-semibold shrink-0">
                                    <Heart className="w-3 h-3" /> {ch.hpCurrent}/{ch.hpMax}
                                  </span>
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
                                    hasPdf: Boolean(ch.pdfSheetBlobId || ch.pdfSheetUrl),
                                    hasAvatar: Boolean(ch.avatarBlobId),
                                    isOnline,
                                  })
                                }
                                title={`Remover ${ch.name} da campanha`}
                                aria-label={`Remover ${ch.name} da campanha`}
                                className="w-7 h-7 rounded-md border border-subtle bg-surface text-ink-muted hover:text-[#E88A87] hover:bg-crimson-soft hover:border-crimson flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                              >
                                <UserMinus className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </Card>

                  <div className="grid grid-cols-1 lg:grid-cols-[360px_1fr] gap-4 items-start">
                    <InitiativeTracker
                      campaignId={campaign.id}
                      onlineCharacterIds={onlineCharacterIds}
                      sessionActive={Boolean(roomCode && connected)}
                    />
                    <BestiaryPanel campaignId={campaign.id} />
                  </div>
                </>
              ) : activeTab === 'books' ? (
                <PdfLibrary campaignId={campaign.id} />
              ) : (
                <TacticalMap campaignId={campaign.id} />
              )}
            </motion.div>
          </AnimatePresence>
        )}
      </main>

      {/* Toast do Mestre */}
      <AnimatePresence>
        {toast && (
          <motion.div
            key="dm-toast"
            variants={MODAL_PANEL_VARIANTS}
            initial="initial"
            animate="animate"
            exit="exit"
            className={`fixed bottom-5 right-5 z-50 flex items-center gap-2 px-4 py-2.5 rounded-lg border text-xs font-semibold ${
              toast.type === 'success'
                ? 'bg-verdigris-soft border-verdigris text-[#82C9A0]'
                : toast.type === 'error'
                  ? 'bg-crimson-soft border-crimson text-[#E88A87]'
                  : 'bg-surface border-brass text-ink'
            }`}
          >
            {toast.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : toast.type === 'error' ? (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            ) : (
              <WifiOff className="w-4 h-4 shrink-0 text-brass" />
            )}
            <span>{toast.message}</span>
          </motion.div>
        )}
      </AnimatePresence>

      <RoomConnectModal
        open={roomModalOpen}
        onClose={() => setRoomModalOpen(false)}
        roomCode={roomCode}
        connected={connected}
        players={onlinePlayers}
        onPullToCombat={() => {
          if (campaign) void pullPlayers(campaign.id);
          setRoomModalOpen(false);
          setActiveTab('combat');
        }}
        onRequestRemovePlayer={(target) => {
          setRoomModalOpen(false);
          setRemoveTarget(target);
        }}
      />

      <RemovePlayerModal
        open={Boolean(removeTarget)}
        onClose={() => setRemoveTarget(null)}
        target={removeTarget}
        onConfirmRemove={handleConfirmRemovePlayer}
      />
    </div>
  );
}
