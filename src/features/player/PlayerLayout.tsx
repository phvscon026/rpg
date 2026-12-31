import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  ArrowLeft,
  BookText,
  Check,
  CheckCircle2,
  Dices,
  FileText,
  FileUp,
  Loader2,
  LogOut,
  Plus,
  Save,
  Trash2,
  UploadCloud,
  UserCircle2,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { db } from '../../db/database';
import {
  deleteCharacterComplete,
  purgeCharacterLocally,
  saveCharacterPdfSheet,
} from '../../db/characters';
import {
  pullCharacterFromServer,
  pushCharacterToServer,
  syncCharacterWithServer,
  type SyncConflict,
} from '../../lib/bidirectionalSync';
import { getCharacterSyncMeta } from '../../lib/characterSyncMeta';
import { buildSyncPayload } from '../../lib/socket';
import {
  registerActiveTableController,
  subscribeTableChannel,
  unregisterActiveTableController,
  type TableChannelController,
} from '../../services/supabase/realtime';
import { joinTableSession } from '../../services/supabase/sessions';
import { useSessionStore } from '../../stores/useSessionStore';
import { formatShortcutHint } from '../../utils/platform';
import {
  Badge,
  Button,
  INDICATOR_SPRING,
  Input,
  Modal,
  MODAL_PANEL_VARIANTS,
  TAB_CONTENT_VARIANTS,
  TAP_FEEDBACK,
} from '../../components/ui';
import { CharacterSheet } from './CharacterSheet';
import { DeleteCharacterModal } from './DeleteCharacterModal';
import { DiceRollerDrawer, type QuickRollRequest } from './DiceRollerDrawer';
import { NotesView } from './NotesView';
import { PdfSheetEditor } from './PdfSheetEditor';
import { SyncConflictModal } from './SyncConflictModal';
import {
  createBlankCharacter,
  registerCharacterSyncListener,
  saveCharacterExplicit,
  serializeCharacterSnapshot,
  updateCharacter,
} from './useCharacterSync';
import type { Character } from '../../types';

type PlayerSection = 'sheet' | 'pdf' | 'notes';

export function PlayerLayout() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const importPdfInputRef = useRef<HTMLInputElement>(null);

  const {
    activeCampaignId,
    activeCharacterId,
    setActiveCampaignId,
    setActiveCharacterId,
    roomCode,
    connected,
    setRoom,
    setKickedNotice,
  } = useSessionStore();

  const [section, setSection] = useState<PlayerSection>('sheet');
  const [diceOpen, setDiceOpen] = useState(false);
  const [quickRollRequest, setQuickRollRequest] = useState<QuickRollRequest | null>(null);
  const [charPickerOpen, setCharPickerOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Character | null>(null);
  const [roomModalOpen, setRoomModalOpen] = useState(false);
  const [roomInput, setRoomInput] = useState(roomCode ?? '');
  const [newCharName, setNewCharName] = useState('');
  const [campaignClosedNotice, setCampaignClosedNotice] = useState(false);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saved' | 'error'>('idle');
  const [savedSnapshotVersion, setSavedSnapshotVersion] = useState(0);
  const [syncConflict, setSyncConflict] = useState<SyncConflict | null>(null);
  const [linkingCharId, setLinkingCharId] = useState<string | null>(null);
  const savedSnapshotsRef = useRef<Map<string, string>>(new Map());
  const savedFeedbackTimerRef = useRef<number | null>(null);
  const latestCharacterRef = useRef<Character | null>(null);
  const tableControllerRef = useRef<TableChannelController | null>(null);

  const campaigns = useLiveQuery(() => db.campaigns.toArray(), []);
  const campaignId = activeCampaignId ?? campaigns?.[0]?.id ?? '';

  const allLocalCharacters = useLiveQuery(() => db.characters.toArray(), []);

  const characters = useMemo(
    () => (allLocalCharacters ?? []).filter((c) => c.campaignId === campaignId),
    [allLocalCharacters, campaignId],
  );

  const otherOfflineCharacters = useMemo(
    () => (allLocalCharacters ?? []).filter((c) => c.campaignId !== campaignId),
    [allLocalCharacters, campaignId],
  );

  const activeCharacter =
    characters?.find((c) => c.id === activeCharacterId) ?? characters?.[0] ?? null;

  // Mantém referência síncrona da ficha ativa e inicializa snapshot salvo ao carregar personagem
  useEffect(() => {
    latestCharacterRef.current = activeCharacter;
    if (activeCharacter && !savedSnapshotsRef.current.has(activeCharacter.id)) {
      savedSnapshotsRef.current.set(
        activeCharacter.id,
        serializeCharacterSnapshot(activeCharacter),
      );
      setSavedSnapshotVersion((v) => v + 1);
    }
  }, [activeCharacter]);

  useEffect(() => {
    return () => {
      if (savedFeedbackTimerRef.current) {
        window.clearTimeout(savedFeedbackTimerRef.current);
      }
    };
  }, []);

  const hasUnsavedChanges = useMemo(() => {
    if (!activeCharacter) return false;
    const saved = savedSnapshotsRef.current.get(activeCharacter.id);
    if (!saved) return false;
    return serializeCharacterSnapshot(activeCharacter) !== saved;
  }, [activeCharacter, savedSnapshotVersion]);

  const activeSessionRef = useRef({
    roomCode: roomCode as string | null,
    campaignId: campaignId as string,
    characterId: activeCharacter?.id ?? null,
  });

  useEffect(() => {
    activeSessionRef.current = {
      roomCode,
      campaignId,
      characterId: activeCharacter?.id ?? null,
    };
  }, [roomCode, campaignId, activeCharacter?.id]);

  function showToast(type: 'success' | 'error', message: string) {
    setToast({ type, message });
    window.setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 3200);
  }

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
    const queryRoom = searchParams.get('sala')?.trim().toUpperCase();
    if (queryRoom && queryRoom !== roomCode) {
      setRoom(queryRoom, false);
      setRoomInput(queryRoom);
    }
  }, [searchParams, roomCode, setRoom]);

  // Conexão Supabase Realtime da ficha do jogador com a mesa (Presence + Broadcast + Sync)
  useEffect(() => {
    if (!roomCode || !activeCharacter) return;
    const currentCode = roomCode;
    let cancelled = false;
    let controller: TableChannelController | null = null;
    let unregisterSync: (() => void) | null = null;

    void (async () => {
      let targetCampaignId = campaignId;
      try {
        const sessionInfo = await joinTableSession(currentCode);
        if (cancelled) return;
        targetCampaignId = sessionInfo.campaignId || campaignId;
        if (targetCampaignId && targetCampaignId !== activeCampaignId) {
          const existingCamp = await db.campaigns.get(targetCampaignId);
          if (!existingCamp) {
            const now = Date.now();
            await db.campaigns.put({
              id: targetCampaignId,
              name: sessionInfo.campaignName || 'Sessão Conectada',
              system: 'D&D 5e',
              createdAt: now,
              updatedAt: now,
            });
          }
          setActiveCampaignId(targetCampaignId);
        }
      } catch {
        // Se código não existir no Supabase ou modo offline, segue com fallback local
      }

      if (cancelled || !activeCharacter) return;
      const initialPayload = await buildSyncPayload(activeCharacter);

      controller = subscribeTableChannel({
        roomCode: currentCode,
        campaignId: targetCampaignId,
        presenceKey: activeCharacter.id,
        initialPresence: {
          presenceKey: activeCharacter.id,
          role: 'player',
          characterId: activeCharacter.id,
          character: initialPayload,
          connectedAt: Date.now(),
        },
        handlers: {
          onStatusChange: (isConn) => {
            setRoom(currentCode, isConn);
            if (isConn && targetCampaignId && latestCharacterRef.current) {
              void syncCharacterWithServer(
                targetCampaignId,
                latestCharacterRef.current,
                currentCode,
              )
                .then((syncRes) => {
                  if (syncRes.status === 'pushed') {
                    savedSnapshotsRef.current.set(
                      syncRes.character.id,
                      serializeCharacterSnapshot(syncRes.character),
                    );
                    setSavedSnapshotVersion((v) => v + 1);
                    showToast('success', 'Alterações offline sincronizadas com a mesa.');
                  } else if (syncRes.status === 'pulled') {
                    savedSnapshotsRef.current.set(
                      syncRes.character.id,
                      serializeCharacterSnapshot(syncRes.character),
                    );
                    setSavedSnapshotVersion((v) => v + 1);
                    showToast('success', 'Ficha atualizada com a versão da mesa.');
                  } else if (syncRes.status === 'conflict') {
                    setSyncConflict(syncRes.conflict);
                  } else if (syncRes.status === 'up-to-date') {
                    savedSnapshotsRef.current.set(
                      syncRes.character.id,
                      serializeCharacterSnapshot(syncRes.character),
                    );
                    setSavedSnapshotVersion((v) => v + 1);
                  }
                })
                .catch(() => {});
            }
          },
          onCampaignDeleted: (payload) => {
            if (!payload?.campaignId) return;
            if (payload.campaignId === targetCampaignId || payload.campaignId === activeCampaignId) {
              void controller?.unsubscribe();
              setActiveCharacterId(null);
              setActiveCampaignId(null);
              setRoom(null, false);
              setSearchParams({});
              setCampaignClosedNotice(true);
            }
          },
          onSessionEnded: (payload) => {
            void controller?.unsubscribe();
            setRoom(null, false);
            setSearchParams({});
            showToast('error', payload?.reason || 'A sessão foi encerrada pelo Mestre.');
          },
          onSessionKicked: async (payload) => {
            const kickedCharId = payload?.characterId;
            const kickedCampId = payload?.campaignId ?? activeSessionRef.current.campaignId;
            if (
              kickedCharId &&
              activeSessionRef.current.characterId &&
              kickedCharId !== activeSessionRef.current.characterId
            ) {
              return;
            }
            void controller?.unsubscribe();
            setRoom(null, false);
            setActiveCharacterId(null);
            setActiveCampaignId(null);
            setSearchParams({});

            if (kickedCharId) {
              await purgeCharacterLocally(kickedCampId || '', kickedCharId).catch(() => {});
            }

            setKickedNotice(
              payload?.reason || 'Você e seu personagem foram removidos desta campanha pelo Mestre.',
            );
            navigate('/', { replace: true });
          },
        },
      });

      tableControllerRef.current = controller;
      registerActiveTableController(currentCode, controller);

      unregisterSync = registerCharacterSyncListener(async (updatedChar) => {
        if (updatedChar.id !== activeCharacter.id || !controller) return;
        const payload = await buildSyncPayload(updatedChar);
        await controller.trackPresence({
          presenceKey: updatedChar.id,
          role: 'player',
          characterId: updatedChar.id,
          character: payload,
          connectedAt: Date.now(),
        });
        await controller.broadcast('player:sync-character', {
          campaignId: targetCampaignId,
          character: payload,
        });
      });
    })();

    function handlePageExit() {
      void tableControllerRef.current?.untrackPresence();
    }

    window.addEventListener('pagehide', handlePageExit);
    window.addEventListener('beforeunload', handlePageExit);

    return () => {
      cancelled = true;
      window.removeEventListener('pagehide', handlePageExit);
      window.removeEventListener('beforeunload', handlePageExit);
      unregisterSync?.();
      if (controller) {
        unregisterActiveTableController(currentCode, controller);
        if (tableControllerRef.current === controller) {
          tableControllerRef.current = null;
        }
        void controller.unsubscribe();
      }
    };
  }, [
    roomCode,
    activeCharacter?.id,
    campaignId,
    activeCampaignId,
    navigate,
    setActiveCampaignId,
    setActiveCharacterId,
    setKickedNotice,
    setRoom,
    setSearchParams,
  ]);

  const handleExplicitSave = useCallback(
    async (options?: { silent?: boolean }): Promise<boolean> => {
      if (isSaving || !latestCharacterRef.current) return true;

      // Consolida qualquer input inline focado (perícias, salvaguardas, inspiração, PV) antes de salvar
      const activeEl = document.activeElement as HTMLElement | null;
      if (activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA')) {
        activeEl.blur();
        await new Promise((resolve) => window.setTimeout(resolve, 0));
      }

      const targetChar = latestCharacterRef.current;
      if (!targetChar) return true;

      setIsSaving(true);
      setSaveStatus('idle');
      if (savedFeedbackTimerRef.current) {
        window.clearTimeout(savedFeedbackTimerRef.current);
        savedFeedbackTimerRef.current = null;
      }

      try {
        const result = await saveCharacterExplicit(targetChar, {
          roomCode: activeSessionRef.current.roomCode,
        });
        savedSnapshotsRef.current.set(
          result.character.id,
          serializeCharacterSnapshot(result.character),
        );
        setSavedSnapshotVersion((v) => v + 1);
        setSaveStatus('saved');

        if (!options?.silent) {
          showToast(
            'success',
            result.mode === 'online'
              ? 'Ficha salva e sincronizada com a mesa'
              : result.mode === 'offline-fallback'
                ? 'Sem conexão — alterações salvas localmente e serão enviadas ao reconectar'
                : 'Ficha salva localmente (Modo Offline)',
          );
        }

        savedFeedbackTimerRef.current = window.setTimeout(() => {
          setSaveStatus((prev) => (prev === 'saved' ? 'idle' : prev));
        }, 2000);
        return true;
      } catch (err) {
        setSaveStatus('error');
        showToast(
          'error',
          err instanceof Error
            ? err.message
            : 'Não foi possível salvar a ficha. Tente novamente.',
        );
        return false;
      } finally {
        setIsSaving(false);
      }
    },
    [isSaving],
  );

  // Atalho Ctrl+S / Cmd+S na aba Ficha
  useEffect(() => {
    if (section !== 'sheet' || !activeCharacter) return;

    function handleKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleExplicitSave();
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [section, activeCharacter, handleExplicitSave]);

  async function handleSwitchSection(nextSection: PlayerSection) {
    if (nextSection === section) return;
    if (section === 'sheet' && hasUnsavedChanges) {
      await handleExplicitSave({ silent: true });
    }
    setSection(nextSection);
  }

  async function handleLeaveTable(options?: { navigateHome?: boolean; silent?: boolean }) {
    if (hasUnsavedChanges) {
      await handleExplicitSave({ silent: true });
    }
    if (tableControllerRef.current) {
      await tableControllerRef.current.unsubscribe();
      tableControllerRef.current = null;
    }
    setRoom(null, false);
    setSearchParams({});
    if (options?.navigateHome) {
      navigate('/');
    } else if (!options?.silent) {
      showToast('success', 'Você saiu da sessão da mesa.');
    }
  }

  function handleQuickRoll(label: string, modifier: number) {
    setQuickRollRequest({ id: Date.now(), label, modifier });
    setDiceOpen(true);
  }

  async function handlePatch(patch: Partial<Character>) {
    const base = latestCharacterRef.current ?? activeCharacter;
    if (!base) return;
    const optimistic: Character = {
      ...base,
      ...patch,
      updatedAt: Date.now(),
    };
    latestCharacterRef.current = optimistic;
    if (saveStatus === 'error' || saveStatus === 'saved') {
      setSaveStatus('idle');
    }
    const savedLocal = await updateCharacter(base, patch);
    latestCharacterRef.current = savedLocal;
  }

  async function handleCreateCharacter(e: React.FormEvent) {
    e.preventDefault();
    if (!campaignId || !newCharName.trim()) return;
    const created = createBlankCharacter(campaignId, newCharName.trim());
    await db.characters.add(created);
    setActiveCharacterId(created.id);
    setNewCharName('');
    setCharPickerOpen(false);
    showToast('success', `Ficha "${created.name}" criada.`);
  }

  async function handleQuickImportPdfCharacter(file: File) {
    if (!campaignId) return;
    const baseName = file.name.replace(/\.pdf$/i, '').trim() || 'Personagem PDF';
    const created = createBlankCharacter(campaignId, baseName);
    await db.characters.add(created);
    await saveCharacterPdfSheet(created, file, file.name);
    setActiveCharacterId(created.id);
    setSection('pdf');
    setCharPickerOpen(false);
    showToast('success', `Ficha "${baseName}" importada com PDF.`);
  }

  async function handleConfirmDeleteCharacter(target: Character) {
    const { remainingCharacters } = await deleteCharacterComplete(target);
    if (activeCharacter?.id === target.id || activeCharacterId === target.id) {
      setActiveCharacterId(remainingCharacters[0]?.id ?? null);
    }
    showToast('success', `Ficha "${target.name}" excluída.`);
  }

  async function handleUseOfflineCharacterInSession(offlineChar: Character) {
    if (!campaignId || linkingCharId) return;
    setLinkingCharId(offlineChar.id);
    try {
      if (roomCode && activeCharacter && offlineChar.id !== activeCharacter.id) {
        await tableControllerRef.current?.untrackPresence();
      }

      if (roomCode) {
        const synced = await pushCharacterToServer(campaignId, offlineChar, roomCode);
        savedSnapshotsRef.current.set(synced.id, serializeCharacterSnapshot(synced));
        setSavedSnapshotVersion((v) => v + 1);
        setActiveCharacterId(synced.id);
        setCharPickerOpen(false);
        showToast('success', `"${synced.name}" vinculada e sincronizada com a sessão.`);
      } else {
        const moved: Character = {
          ...offlineChar,
          campaignId,
          updatedAt: Date.now(),
        };
        await db.characters.put(moved);
        setActiveCharacterId(moved.id);
        setCharPickerOpen(false);
        showToast('success', `"${moved.name}" movida para esta campanha.`);
      }
    } catch (err) {
      showToast(
        'error',
        err instanceof Error ? err.message : 'Erro ao vincular ficha offline à sessão.',
      );
    } finally {
      setLinkingCharId(null);
    }
  }

  async function handleResolveSyncConflict(choice: 'local' | 'server') {
    if (!syncConflict) return;
    const { campaignId: cId, localCharacter, serverCharacter } = syncConflict;
    if (choice === 'local') {
      const pushed = await pushCharacterToServer(cId, localCharacter, roomCode);
      savedSnapshotsRef.current.set(pushed.id, serializeCharacterSnapshot(pushed));
      setSavedSnapshotVersion((v) => v + 1);
      showToast('success', 'Versão deste dispositivo enviada para a mesa.');
    } else {
      const pulled = await pullCharacterFromServer(cId, serverCharacter, localCharacter);
      savedSnapshotsRef.current.set(pulled.id, serializeCharacterSnapshot(pulled));
      setSavedSnapshotVersion((v) => v + 1);
      showToast('success', 'Ficha atualizada com a versão da mesa.');
    }
    setSyncConflict(null);
  }

  function handleConnectRoomSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = roomInput.trim().toUpperCase();
    if (roomCode && cleaned !== roomCode) {
      void tableControllerRef.current?.unsubscribe();
      tableControllerRef.current = null;
    }
    if (!cleaned) {
      setRoom(null, false);
      setSearchParams({});
    } else {
      setRoom(cleaned, false);
      setSearchParams({ sala: cleaned });
    }
    setRoomModalOpen(false);
  }

  const saveShortcut = formatShortcutHint('s');
  const saveShortcutSuffix = saveShortcut ? ` (${saveShortcut})` : '';

  return (
    <div className="min-h-dvh bg-canvas text-ink flex flex-col pb-24 md:pb-6">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 border-b border-subtle bg-surface safe-pt">
        <div className="max-w-4xl mx-auto px-4 h-14 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => void handleLeaveTable({ navigateHome: true, silent: true })}
              aria-label="Voltar ao início"
              title={roomCode ? 'Sair da mesa e voltar ao início' : 'Voltar ao início'}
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
                  { id: 'pdf', label: 'PDF' },
                  { id: 'notes', label: 'Anotações' },
                ] as { id: PlayerSection; label: string }[]
              ).map((item) => {
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => void handleSwitchSection(item.id)}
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

            {section === 'sheet' && activeCharacter && (
              <button
                type="button"
                disabled={isSaving}
                onClick={() => void handleExplicitSave()}
                title={
                  isSaving
                    ? 'Salvando ficha...'
                    : saveStatus === 'error'
                      ? `Erro ao salvar — clique para tentar novamente${saveShortcutSuffix}`
                      : hasUnsavedChanges
                        ? `Há alterações pendentes — clique para salvar${saveShortcutSuffix}`
                        : `Forçar salvamento e sincronização da ficha${saveShortcutSuffix}`
                }
                className={`h-8 px-2.5 rounded-md border inline-flex items-center gap-1.5 text-xs font-semibold shrink-0 cursor-pointer transition-colors disabled:opacity-60 disabled:pointer-events-none ${
                  isSaving
                    ? 'bg-inset border-strong text-ink-secondary'
                    : saveStatus === 'error'
                      ? 'bg-crimson-soft border-crimson text-[#E88A87]'
                      : saveStatus === 'saved'
                        ? 'bg-verdigris-soft border-verdigris text-[#82C9A0]'
                        : hasUnsavedChanges
                          ? 'bg-brass border-brass text-canvas hover:bg-brass-hover'
                          : 'bg-inset border-strong text-ink-secondary hover:text-ink hover:border-brass'
                }`}
              >
                {isSaving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : saveStatus === 'error' ? (
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                ) : saveStatus === 'saved' ? (
                  <Check className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <Save className="w-3.5 h-3.5 shrink-0" />
                )}

                {isSaving ? (
                  <span>Salvando...</span>
                ) : saveStatus === 'error' ? (
                  <span>Erro</span>
                ) : saveStatus === 'saved' ? (
                  <span>Salvo</span>
                ) : hasUnsavedChanges ? (
                  <>
                    <span className="hidden sm:inline">Salvar Ficha</span>
                    <span className="sm:hidden">Salvar</span>
                    <span
                      className="w-1.5 h-1.5 rounded-full bg-canvas shrink-0"
                      aria-hidden="true"
                    />
                  </>
                ) : (
                  <span>Salvar</span>
                )}
              </button>
            )}

            {roomCode && (
              <button
                type="button"
                onClick={() => void handleLeaveTable()}
                title="Sair da sessão da mesa (volta ao Modo Offline)"
                className="h-8 px-2.5 rounded-md border border-strong bg-inset text-ink-secondary hover:text-[#E88A87] hover:bg-crimson-soft hover:border-crimson inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Sair da Mesa</span>
              </button>
            )}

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
          <div className="p-8 sm:p-10 rounded-lg surface-card border-dashed border-strong text-center space-y-4 max-w-lg mx-auto mt-6">
            <div className="w-12 h-12 rounded-md bg-brass-soft border border-brass text-brass flex items-center justify-center mx-auto">
              <UserCircle2 className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-xl font-bold text-ink font-editorial">
                Nenhuma ficha nesta campanha
              </h2>
              <p className="text-sm text-ink-secondary">
                Crie uma nova ficha interativa D&D 5e ou importe diretamente uma ficha em PDF para
                preencher e editar na tela.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
              <Button
                variant="primary"
                size="lg"
                icon={<Plus className="w-4 h-4" />}
                onClick={() => setCharPickerOpen(true)}
              >
                Nova Ficha
              </Button>
              <Button
                variant="secondary"
                size="lg"
                icon={<FileUp className="w-4 h-4 text-brass" />}
                onClick={() => importPdfInputRef.current?.click()}
              >
                Importar Ficha em PDF
              </Button>
            </div>
          </div>
        ) : (
          <AnimatePresence mode="wait">
            <motion.div
              key={`${activeCharacter.id}-${section}`}
              variants={TAB_CONTENT_VARIANTS}
              initial="initial"
              animate="animate"
              exit="exit"
            >
              {section === 'sheet' ? (
                <CharacterSheet
                  character={activeCharacter}
                  onPatch={handlePatch}
                  onQuickRoll={handleQuickRoll}
                />
              ) : section === 'pdf' ? (
                <PdfSheetEditor character={activeCharacter} />
              ) : (
                <NotesView campaignId={campaignId} characterId={activeCharacter.id} />
              )}
            </motion.div>
          </AnimatePresence>
        )}
      </main>

      <input
        ref={importPdfInputRef}
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleQuickImportPdfCharacter(file);
          e.target.value = '';
        }}
      />

      {/* Bottom Navigation (Mobile) com 4 itens: Ficha | PDF | Notas | Dados */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-30 border-t border-subtle bg-surface safe-pb">
        <div className="grid grid-cols-4 h-16 max-w-lg mx-auto">
          {(
            [
              { id: 'sheet', label: 'Ficha', icon: <UserCircle2 className="w-5 h-5" /> },
              { id: 'pdf', label: 'PDF', icon: <FileText className="w-5 h-5" /> },
              { id: 'notes', label: 'Notas', icon: <BookText className="w-5 h-5" /> },
            ] as { id: PlayerSection; label: string; icon: React.ReactNode }[]
          ).map((navItem) => {
            const active = section === navItem.id;
            return (
              <motion.button
                key={navItem.id}
                type="button"
                whileTap={TAP_FEEDBACK}
                onClick={() => void handleSwitchSection(navItem.id)}
                className={`relative flex flex-col items-center justify-center gap-1 text-xs font-semibold cursor-pointer ${
                  active ? 'text-brass' : 'text-ink-secondary'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="player-mobile-indicator"
                    transition={INDICATOR_SPRING}
                    className="absolute top-0 inset-x-3 h-[3px] bg-brass"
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

      {/* Toast */}
      <AnimatePresence>
        {toast && (
          <motion.div
            key="player-toast"
            variants={MODAL_PANEL_VARIANTS}
            initial="initial"
            animate="animate"
            exit="exit"
            className={`fixed bottom-20 md:bottom-5 right-4 z-50 flex items-center gap-2 px-4 py-2.5 rounded-lg border text-xs font-semibold ${
              toast.type === 'success'
                ? 'bg-verdigris-soft border-verdigris text-[#82C9A0]'
                : 'bg-crimson-soft border-crimson text-[#E88A87]'
            }`}
          >
            {toast.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{toast.message}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Rolador de Dados */}
      <DiceRollerDrawer
        open={diceOpen}
        onClose={() => setDiceOpen(false)}
        quickRollRequest={quickRollRequest}
      />

      {/* Modal Trocar / Criar / Excluir Personagem */}
      <Modal
        open={charPickerOpen}
        onClose={() => setCharPickerOpen(false)}
        title="Personagens da Campanha"
        subtitle="Selecione uma ficha vinculada, traga uma ficha do Modo Offline para esta sessão ou crie uma nova."
        size="sm"
      >
        <div className="space-y-4">
          <div className="space-y-2 max-h-60 overflow-y-auto">
            {(characters ?? []).length === 0 ? (
              <p className="text-xs text-ink-muted text-center py-4">
                Nenhuma ficha cadastrada nesta campanha.
              </p>
            ) : (
              (characters ?? []).map((c) => {
                const selected = c.id === activeCharacter?.id;
                const hasPdf = Boolean(c.pdfSheetBlobId || c.pdfSheetUrl);
                const syncMeta = getCharacterSyncMeta(c.id);
                const isLinked = syncMeta.linkedCampaignIds.includes(campaignId);
                return (
                  <div
                    key={c.id}
                    onClick={() => {
                      void (async () => {
                        if (hasUnsavedChanges && activeCharacter && c.id !== activeCharacter.id) {
                          await handleExplicitSave({ silent: true });
                        }
                        if (roomCode && activeCharacter && c.id !== activeCharacter.id) {
                          await tableControllerRef.current?.untrackPresence();
                        }
                        setActiveCharacterId(c.id);
                        setCharPickerOpen(false);
                      })();
                    }}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        setActiveCharacterId(c.id);
                        setCharPickerOpen(false);
                      }
                    }}
                    className={`w-full flex items-center justify-between gap-2 p-3 rounded-md border text-left cursor-pointer transition-colors ${
                      selected
                        ? 'bg-brass-soft border-brass border-l-[3px]'
                        : 'bg-inset border-subtle hover:border-strong'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-bold text-ink truncate">{c.name}</span>
                        {hasPdf && (
                          <Badge variant="copper" className="text-[10px]">
                            PDF
                          </Badge>
                        )}
                        {syncMeta.pendingSync ? (
                          <Badge variant="copper" className="text-[10px]">
                            Pendente
                          </Badge>
                        ) : isLinked ? (
                          <Badge variant="success" className="text-[10px]">
                            Sincronizada
                          </Badge>
                        ) : null}
                      </div>
                      <div className="text-xs text-ink-secondary truncate">
                        {c.race} • {c.className} Nv. {c.level}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <Badge variant={selected ? 'gold' : 'neutral'} className="tabular-stat">
                        PV {c.hpCurrent}/{c.hpMax}
                      </Badge>
                      <button
                        type="button"
                        title={`Excluir ${c.name}`}
                        aria-label={`Excluir ficha ${c.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setDeleteTarget(c);
                        }}
                        className="w-8 h-8 rounded-md border border-subtle bg-surface text-ink-muted hover:text-[#E88A87] hover:bg-crimson-soft hover:border-crimson flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Minhas Fichas Offline (deste dispositivo) prontas para vincular à sessão */}
          {otherOfflineCharacters.length > 0 && (
            <div className="pt-3 border-t border-subtle space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-widest text-brass">
                  Minhas Fichas Offline ({otherOfflineCharacters.length})
                </span>
              </div>
              <div className="space-y-2 max-h-40 overflow-y-auto">
                {otherOfflineCharacters.map((c) => {
                  const busy = linkingCharId === c.id;
                  return (
                    <div
                      key={c.id}
                      className="p-2.5 rounded-md bg-inset border border-subtle flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-bold text-ink truncate">{c.name}</div>
                        <div className="text-[11px] text-ink-secondary truncate">
                          {c.race} • {c.className} Nv. {c.level}
                        </div>
                      </div>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={linkingCharId !== null}
                        icon={
                          busy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <UploadCloud className="w-3.5 h-3.5 text-brass" />
                          )
                        }
                        onClick={() => void handleUseOfflineCharacterInSession(c)}
                      >
                        {roomCode ? 'Usar nesta Sessão' : 'Trazer p/ Campanha'}
                      </Button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <form onSubmit={handleCreateCharacter} className="pt-3 border-t border-subtle space-y-3">
            <Input
              label="Criar Nova Ficha"
              placeholder="Nome do personagem..."
              value={newCharName}
              onChange={(e) => setNewCharName(e.target.value)}
              required
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <Button type="submit" variant="primary" fullWidth icon={<Plus className="w-4 h-4" />}>
                Nova Ficha
              </Button>
              <Button
                type="button"
                variant="secondary"
                fullWidth
                icon={<FileUp className="w-4 h-4 text-brass" />}
                onClick={() => importPdfInputRef.current?.click()}
              >
                Importar PDF
              </Button>
            </div>
          </form>
        </div>
      </Modal>

      {/* Modal de Confirmação de Exclusão de Ficha */}
      <DeleteCharacterModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        character={deleteTarget}
        onConfirmDelete={handleConfirmDeleteCharacter}
      />

      {/* Modal de Resolução de Conflitos Offline <-> Online */}
      <SyncConflictModal
        conflict={syncConflict}
        onResolve={handleResolveSyncConflict}
        onClose={() => setSyncConflict(null)}
      />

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
                  void handleLeaveTable();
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
