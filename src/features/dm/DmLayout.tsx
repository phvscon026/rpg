import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  BookOpen,
  Cpu,
  Map as MapIcon,
  Monitor,
  QrCode,
  Shield,
  Swords,
} from 'lucide-react';
import { Button, INDICATOR_SPRING, TAB_CONTENT_VARIANTS } from '../../components/ui';
import { db, saveBlob } from '../../db/database';
import { fetchAiStatus, type AiStatusDto } from '../../lib/aiApi';
import { postTableMessage } from '../../lib/broadcast';
import { getSocket, type RoomPlayerEntry, type SyncedCharacterPayload } from '../../lib/socket';
import { useCombatStore } from '../../stores/useCombatStore';
import { useSessionStore } from '../../stores/useSessionStore';
import { createBlankCharacter } from '../player/useCharacterSync';
import { RoomConnectModal } from '../sync/RoomConnectModal';
import { TacticalMap } from '../vtt/TacticalMap';
import { AiConfigModal } from './ai/AiConfigModal';
import { BestiaryPanel } from './bestiary/BestiaryPanel';
import { InitiativeTracker } from './combat/InitiativeTracker';
import { PdfLibrary } from './pdf/PdfLibrary';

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
  const { activeCampaignId, roomCode, connected, setRoom } = useSessionStore();
  const syncCharacterIntoCombat = useCombatStore((s) => s.syncCharacterIntoCombat);
  const pullPlayers = useCombatStore((s) => s.pullPlayers);

  const [activeTab, setActiveTab] = useState<DmTab>('combat');
  const [roomModalOpen, setRoomModalOpen] = useState(false);
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [aiStatus, setAiStatus] = useState<AiStatusDto>({
    online: false,
    models: [],
    provider: 'ollama',
    baseUrl: 'http://127.0.0.1:11434',
    model: 'qwen2.5:7b',
    enabled: true,
  });
  const [onlinePlayers, setOnlinePlayers] = useState<RoomPlayerEntry[]>([]);

  useEffect(() => {
    void fetchAiStatus().then(setAiStatus);
  }, []);

  const campaigns = useLiveQuery(() => db.campaigns.toArray(), []);
  const campaign =
    campaigns?.find((c) => c.id === activeCampaignId) ?? campaigns?.[0] ?? null;

  useEffect(() => {
    if (!campaign) return;
    const socket = getSocket();
    const savedCode = localStorage.getItem('mesaviva:dmRoomCode') || undefined;

    function attachRoom() {
      socket.emit(
        'dm:create-room',
        { roomCode: savedCode },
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
            conditions: incoming.conditions,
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
            conditions: incoming.conditions,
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
                borderColor: merged.avatarColor,
                avatarBlobId: merged.avatarBlobId,
                conditions: merged.conditions,
              }
            : t,
        );
        const updatedMap = { ...m, tokens: updatedTokens, updatedAt: Date.now() };
        await db.maps.put(updatedMap);
        postTableMessage({ type: 'MAP_STATE', map: updatedMap });
      }
    }

    function handleRoomPlayers(payload: { players?: RoomPlayerEntry[] }) {
      setOnlinePlayers(payload?.players ?? []);
    }

    function handleDisconnect() {
      setRoom(localStorage.getItem('mesaviva:dmRoomCode'), false);
    }

    socket.on('connect', attachRoom);
    socket.on('disconnect', handleDisconnect);
    socket.on('dm:room-players', handleRoomPlayers);
    socket.on('dm:player-updated', handlePlayerUpdated);

    if (socket.connected) {
      attachRoom();
    }

    return () => {
      socket.off('connect', attachRoom);
      socket.off('disconnect', handleDisconnect);
      socket.off('dm:room-players', handleRoomPlayers);
      socket.off('dm:player-updated', handlePlayerUpdated);
    };
  }, [campaign?.id, setRoom, syncCharacterIntoCombat]);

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
            <button
              type="button"
              onClick={() => setAiModalOpen(true)}
              title={
                aiStatus.online
                  ? `IA Local Online (${aiStatus.model})`
                  : 'IA Local Offline — clique para configurar'
              }
              className="h-8 px-2.5 rounded-md bg-inset hover:bg-elevated border border-strong text-xs font-semibold text-ink inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  aiStatus.online && aiStatus.enabled ? 'bg-verdigris' : 'bg-ink-muted'
                }`}
              />
              <Cpu className="w-3.5 h-3.5 text-brass" />
              <span className="hidden lg:inline">IA Local</span>
            </button>

            <Button
              variant="secondary"
              size="sm"
              icon={<Monitor className="w-4 h-4 text-brass" />}
              onClick={openTableScreen}
              title="Abrir Mapa em Tela Cheia para TV / segundo monitor"
            >
              <span className="hidden md:inline">Projetar Mapa</span>
            </Button>

            <Button
              variant={connected ? 'primary' : 'secondary'}
              size="sm"
              icon={<QrCode className="w-4 h-4" />}
              onClick={() => setRoomModalOpen(true)}
              title="Conectar jogadores via QR Code (Wi-Fi local)"
            >
              <span className="hidden sm:inline tabular-stat">
                {roomCode ? `Sala ${roomCode}` : 'Conectar Wi-Fi'}
              </span>
              {onlinePlayers.length > 0 && (
                <span className="ml-1 px-1.5 py-0.5 rounded bg-black/20 text-[10px] font-bold tabular-stat">
                  {onlinePlayers.length}
                </span>
              )}
            </Button>
          </div>
        </div>
      </header>

      {/* Conteúdo */}
      <main className="flex-1 max-w-[1600px] w-full mx-auto p-4">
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
            >
              {activeTab === 'combat' ? (
                <div className="grid grid-cols-1 lg:grid-cols-[360px_1fr] gap-4 items-start">
                  <InitiativeTracker campaignId={campaign.id} />
                  <BestiaryPanel
                    campaignId={campaign.id}
                    aiOnline={aiStatus.online && aiStatus.enabled}
                  />
                </div>
              ) : activeTab === 'books' ? (
                <PdfLibrary
                  campaignId={campaign.id}
                  aiOnline={aiStatus.online && aiStatus.enabled}
                />
              ) : (
                <TacticalMap campaignId={campaign.id} />
              )}
            </motion.div>
          </AnimatePresence>
        )}
      </main>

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
      />

      <AiConfigModal
        open={aiModalOpen}
        onClose={() => setAiModalOpen(false)}
        onStatusUpdated={setAiStatus}
      />
    </div>
  );
}
