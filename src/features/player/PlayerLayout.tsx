import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  ArrowLeft,
  BookText,
  Dices,
  Plus,
  UserCircle2,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { db } from '../../db/database';
import { buildSyncPayload, getSocket } from '../../lib/socket';
import { useSessionStore } from '../../stores/useSessionStore';
import {
  Badge,
  Button,
  INDICATOR_SPRING,
  Input,
  Modal,
  TAB_CONTENT_VARIANTS,
  TAP_FEEDBACK,
} from '../../components/ui';
import { CharacterSheet } from './CharacterSheet';
import { NotesView } from './NotesView';
import { DiceRollerDrawer } from './DiceRollerDrawer';
import {
  createBlankCharacter,
  registerCharacterSyncListener,
  updateCharacter,
} from './useCharacterSync';
import type { Character } from '../../types';

type PlayerSection = 'sheet' | 'notes';

export function PlayerLayout() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    activeCampaignId,
    activeCharacterId,
    setActiveCampaignId,
    setActiveCharacterId,
    roomCode,
    connected,
    setRoom,
  } = useSessionStore();

  const [section, setSection] = useState<PlayerSection>('sheet');
  const [diceOpen, setDiceOpen] = useState(false);
  const [charPickerOpen, setCharPickerOpen] = useState(false);
  const [roomModalOpen, setRoomModalOpen] = useState(false);
  const [roomInput, setRoomInput] = useState(roomCode ?? '');
  const [newCharName, setNewCharName] = useState('');
  const [campaignClosedNotice, setCampaignClosedNotice] = useState(false);

  const campaigns = useLiveQuery(() => db.campaigns.toArray(), []);
  const campaignId = activeCampaignId ?? campaigns?.[0]?.id ?? '';

  const characters = useLiveQuery(
    () => (campaignId ? db.characters.where('campaignId').equals(campaignId).toArray() : []),
    [campaignId],
  );

  const activeCharacter =
    characters?.find((c) => c.id === activeCharacterId) ?? characters?.[0] ?? null;

  // Auto-limpa localStorage caso o último personagem salvo não exista mais nesta campanha
  useEffect(() => {
    if (characters === undefined) return;
    if (characters.length === 0) {
      if (activeCharacterId !== null) setActiveCharacterId(null);
      return;
    }
    if (activeCharacterId && !characters.some((c) => c.id === activeCharacterId)) {
      setActiveCharacterId(characters[0].id);
    }
  }, [characters, activeCharacterId, setActiveCharacterId]);

  useEffect(() => {
    const socket = getSocket();
    function handleCampaignDeleted(payload?: { campaignId?: string }) {
      if (!payload?.campaignId) return;
      if (payload.campaignId === campaignId || payload.campaignId === activeCampaignId) {
        setActiveCharacterId(null);
        setActiveCampaignId(null);
        setRoom(null, false);
        setSearchParams({});
        setCampaignClosedNotice(true);
      }
    }
    socket.on('campaign:deleted', handleCampaignDeleted);
    return () => {
      socket.off('campaign:deleted', handleCampaignDeleted);
    };
  }, [campaignId, activeCampaignId, setActiveCampaignId, setActiveCharacterId, setRoom, setSearchParams]);

  useEffect(() => {
    const queryRoom = searchParams.get('sala')?.trim().toUpperCase();
    if (queryRoom && queryRoom !== roomCode) {
      setRoom(queryRoom, false);
      setRoomInput(queryRoom);
    }
  }, [searchParams, roomCode, setRoom]);

  useEffect(() => {
    if (!roomCode || !activeCharacter) return;
    const socket = getSocket();
    const currentCode = roomCode;

    async function joinAndSync() {
      if (!activeCharacter) return;
      const payload = await buildSyncPayload(activeCharacter);
      socket.emit(
        'player:join-room',
        { roomCode: currentCode, character: payload },
        (res?: { ok: boolean }) => {
          if (res?.ok) {
            setRoom(currentCode, true);
          }
        },
      );
    }

    function handleDisconnect() {
      setRoom(currentCode, false);
    }

    socket.on('connect', joinAndSync);
    socket.on('disconnect', handleDisconnect);

    if (socket.connected) {
      void joinAndSync();
    }

    const unregister = registerCharacterSyncListener(async (updatedChar) => {
      if (updatedChar.id !== activeCharacter.id) return;
      const payload = await buildSyncPayload(updatedChar);
      socket.emit('player:sync-character', {
        roomCode: currentCode,
        character: payload,
      });
    });

    return () => {
      unregister();
      socket.off('connect', joinAndSync);
      socket.off('disconnect', handleDisconnect);
    };
  }, [roomCode, activeCharacter?.id, setRoom]);

  async function handlePatch(patch: Partial<Character>) {
    if (!activeCharacter) return;
    await updateCharacter(activeCharacter, patch);
  }

  async function handleCreateCharacter(e: React.FormEvent) {
    e.preventDefault();
    if (!campaignId || !newCharName.trim()) return;
    const created = createBlankCharacter(campaignId, newCharName.trim());
    await db.characters.add(created);
    setActiveCharacterId(created.id);
    setNewCharName('');
    setCharPickerOpen(false);
  }

  function handleConnectRoomSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = roomInput.trim().toUpperCase();
    if (!cleaned) {
      setRoom(null, false);
      setSearchParams({});
    } else {
      setRoom(cleaned, false);
      setSearchParams({ sala: cleaned });
    }
    setRoomModalOpen(false);
  }

  return (
    <div className="min-h-screen bg-canvas text-ink flex flex-col pb-20 md:pb-6">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 border-b border-subtle bg-surface">
        <div className="max-w-4xl mx-auto px-4 h-14 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => navigate('/')}
              aria-label="Voltar ao início"
              className="p-2 rounded-md text-ink-secondary hover:text-ink hover:bg-elevated cursor-pointer transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <div className="text-sm font-bold text-ink truncate font-editorial">
                {activeCharacter?.name ?? 'Modo Jogador'}
              </div>
              <button
                type="button"
                onClick={() => {
                  setRoomInput(roomCode ?? '');
                  setRoomModalOpen(true);
                }}
                className="flex items-center gap-1.5 text-[11px] text-ink-secondary hover:text-brass cursor-pointer"
              >
                {roomCode ? (
                  <span
                    className={`inline-flex items-center gap-1 ${
                      connected ? 'text-[#82C9A0]' : 'text-brass'
                    }`}
                  >
                    <Wifi className="w-3 h-3" /> Sala {roomCode}{' '}
                    {connected ? '• Sincronizado' : '• Conectando...'}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1">
                    <WifiOff className="w-3 h-3" /> Modo Offline (tocar p/ conectar)
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* Navegação desktop + ações */}
          <div className="flex items-center gap-1.5">
            <div className="hidden md:flex items-center gap-1 mr-2 bg-inset p-1 rounded-md border border-subtle">
              {(
                [
                  { id: 'sheet', label: 'Ficha' },
                  { id: 'notes', label: 'Anotações' },
                ] as { id: PlayerSection; label: string }[]
              ).map((item) => {
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSection(item.id)}
                    className={`relative px-3 py-1.5 rounded text-xs font-semibold cursor-pointer transition-colors ${
                      active ? 'text-canvas' : 'text-ink-secondary hover:text-ink'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="player-desktop-tab"
                        transition={INDICATOR_SPRING}
                        className="absolute inset-0 rounded bg-brass"
                      />
                    )}
                    <span className="relative z-10">{item.label}</span>
                  </button>
                );
              })}
            </div>

            <Button
              variant="secondary"
              size="sm"
              icon={<Users className="w-4 h-4" />}
              onClick={() => setCharPickerOpen(true)}
            >
              <span className="hidden sm:inline">Fichas</span>
            </Button>

            <Button
              variant="secondary"
              size="sm"
              icon={<Dices className="w-4 h-4 text-brass" />}
              onClick={() => setDiceOpen(true)}
              className="hidden md:inline-flex"
            >
              Dados
            </Button>
          </div>
        </div>
      </header>

      {/* Conteúdo Principal */}
      <main className="flex-1 max-w-4xl w-full mx-auto px-3.5 sm:px-6 py-4 sm:py-6">
        {campaignClosedNotice ? (
          <div className="p-8 rounded-lg surface-card border-brass text-center space-y-4 max-w-md mx-auto mt-8">
            <div className="w-11 h-11 rounded-md bg-brass-soft border border-brass text-brass flex items-center justify-center mx-auto">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <h2 className="text-lg font-bold text-ink font-editorial">
              Campanha encerrada pelo Mestre
            </h2>
            <p className="text-sm text-ink-secondary">
              A campanha em que você estava conectado foi removida pelo Mestre. O estado local foi
              limpo com segurança.
            </p>
            <Button variant="primary" fullWidth onClick={() => navigate('/')}>
              Voltar à Tela Inicial
            </Button>
          </div>
        ) : !activeCharacter ? (
          <div className="p-8 rounded-lg surface-card text-center space-y-4">
            <p className="text-ink-secondary">Nenhuma ficha nesta campanha ainda.</p>
            <Button
              variant="primary"
              icon={<Plus className="w-4 h-4" />}
              onClick={() => setCharPickerOpen(true)}
            >
              Criar Personagem
            </Button>
          </div>
        ) : (
          <AnimatePresence mode="wait">
            <motion.div
              key={section}
              variants={TAB_CONTENT_VARIANTS}
              initial="initial"
              animate="animate"
              exit="exit"
            >
              {section === 'sheet' ? (
                <CharacterSheet character={activeCharacter} onPatch={handlePatch} />
              ) : (
                <NotesView campaignId={campaignId} characterId={activeCharacter.id} />
              )}
            </motion.div>
          </AnimatePresence>
        )}
      </main>

      {/* Bottom Navigation (Mobile) com indicador deslizante layoutId */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 border-t border-subtle bg-surface">
        <div className="grid grid-cols-3 h-16 max-w-lg mx-auto">
          {(
            [
              { id: 'sheet', label: 'Ficha', icon: <UserCircle2 className="w-5 h-5" /> },
              { id: 'notes', label: 'Notas', icon: <BookText className="w-5 h-5" /> },
            ] as { id: PlayerSection; label: string; icon: React.ReactNode }[]
          ).map((navItem) => {
            const active = section === navItem.id;
            return (
              <motion.button
                key={navItem.id}
                type="button"
                whileTap={TAP_FEEDBACK}
                onClick={() => setSection(navItem.id)}
                className={`relative flex flex-col items-center justify-center gap-1 text-xs font-semibold cursor-pointer ${
                  active ? 'text-brass' : 'text-ink-secondary'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="player-mobile-indicator"
                    transition={INDICATOR_SPRING}
                    className="absolute top-0 inset-x-4 h-[3px] bg-brass"
                  />
                )}
                {navItem.icon}
                <span>{navItem.label}</span>
              </motion.button>
            );
          })}

          <motion.button
            type="button"
            whileTap={TAP_FEEDBACK}
            onClick={() => setDiceOpen(true)}
            className="flex flex-col items-center justify-center gap-1 text-xs font-semibold text-ink-secondary active:text-brass cursor-pointer"
          >
            <Dices className="w-5 h-5 text-brass" />
            <span>Dados</span>
          </motion.button>
        </div>
      </nav>

      {/* Rolador de Dados */}
      <DiceRollerDrawer open={diceOpen} onClose={() => setDiceOpen(false)} />

      {/* Modal Trocar / Criar Personagem */}
      <Modal
        open={charPickerOpen}
        onClose={() => setCharPickerOpen(false)}
        title="Personagens da Campanha"
        subtitle="Selecione uma ficha existente ou crie uma nova."
        size="sm"
      >
        <div className="space-y-4">
          <div className="space-y-2 max-h-60 overflow-y-auto">
            {(characters ?? []).map((c) => {
              const selected = c.id === activeCharacter?.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setActiveCharacterId(c.id);
                    setCharPickerOpen(false);
                  }}
                  className={`w-full flex items-center justify-between p-3 rounded-md border text-left cursor-pointer transition-colors ${
                    selected
                      ? 'bg-brass-soft border-brass border-l-[3px]'
                      : 'bg-inset border-subtle hover:border-strong'
                  }`}
                >
                  <div>
                    <div className="text-sm font-bold text-ink">{c.name}</div>
                    <div className="text-xs text-ink-secondary">
                      {c.race} • {c.className} Nv. {c.level}
                    </div>
                  </div>
                  <Badge variant={selected ? 'gold' : 'neutral'} className="tabular-stat">
                    PV {c.hpCurrent}/{c.hpMax}
                  </Badge>
                </button>
              );
            })}
          </div>

          <form onSubmit={handleCreateCharacter} className="pt-3 border-t border-subtle space-y-3">
            <Input
              label="Criar Nova Ficha"
              placeholder="Nome do personagem..."
              value={newCharName}
              onChange={(e) => setNewCharName(e.target.value)}
              required
            />
            <Button type="submit" variant="primary" fullWidth icon={<Plus className="w-4 h-4" />}>
              Criar Personagem
            </Button>
          </form>
        </div>
      </Modal>

      {/* Modal Conexão de Sala */}
      <Modal
        open={roomModalOpen}
        onClose={() => setRoomModalOpen(false)}
        title="Sincronização com o Mestre"
        subtitle="Informe o código da sala exibido no QR Code do Mestre, ou deixe vazio para Modo Offline."
        size="sm"
      >
        <form onSubmit={handleConnectRoomSubmit} className="space-y-4">
          <Input
            label="Código da Sala"
            placeholder="Ex: K7M2P9"
            value={roomInput}
            onChange={(e) => setRoomInput(e.target.value.toUpperCase())}
            autoFocus
          />
          <div className="flex justify-between gap-2 pt-1">
            {roomCode ? (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setRoom(null, false);
                  setSearchParams({});
                  setRoomModalOpen(false);
                }}
              >
                Ficar Offline
              </Button>
            ) : (
              <span />
            )}
            <div className="flex gap-2">
              <Button type="button" variant="ghost" onClick={() => setRoomModalOpen(false)}>
                Cancelar
              </Button>
              <Button type="submit" variant="primary">
                Conectar
              </Button>
            </div>
          </div>
        </form>
      </Modal>
    </div>
  );
}
