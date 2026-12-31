import { useCallback, useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import { purgeCharacterLocally } from '../db/characters';
import { pushCharacterToServer } from '../lib/bidirectionalSync';
import { postTableMessage } from '../lib/broadcast';
import { normalizeInspiration } from '../lib/dnd5e';
import { canControlToken, sanitizeMapForPlayers } from '../lib/mapPermissions';
import { isPlayerOriginatedUpdate, mergePlayerMapUpdate } from '../lib/mapSync';
import {
  buildSyncPayload,
  sanitizeSafeAvatarUrl,
  type RoomPlayerEntry,
  type SyncedCharacterPayload,
} from '../lib/socket';
import { isSupabaseConfigured } from '../services/supabase/client';
import {
  registerActiveTableController,
  subscribeTableChannel,
  unregisterActiveTableController,
  type CharacterLiveUpdatedEvent,
  type TableChannelController,
  type TableDiceRollEvent,
} from '../services/supabase/realtime';
import {
  endTableSession,
  joinTableSession,
  validateGmToken,
} from '../services/supabase/sessions';
import {
  fetchCampaignCharactersRemote,
  fetchCampaignMapsRemote,
  fetchCampaignRemote,
  fetchMapByIdRemote,
  upsertCharacterRemote,
} from '../services/supabase/sync';
import { pullFullStateFromSupabase } from '../services/supabase/syncManager';
import { useCombatStore } from '../stores/useCombatStore';
import { useSessionStore } from '../stores/useSessionStore';
import { createBlankCharacter } from '../features/player/useCharacterSync';
import type { Campaign, Character, TacticalMapData } from '../types';

export type RoomStatus = 'loading' | 'not-found' | 'gate' | 'ready';
export type ConnectionBadgeState = 'online' | 'reconnecting' | 'offline';

export interface TableRoomState {
  status: RoomStatus;
  campaign: Campaign | null;
  role: 'gm' | 'player' | null;
  roomCode: string | null;
  formattedCode: string | null;
  connectionState: ConnectionBadgeState;
  onlinePlayers: RoomPlayerEntry[];
  participantCount: number;
  sessionCharacterId: string | null;
  lastDiceRoll: TableDiceRollEvent | null;
  roomNotice: string | null;
  leaveNotice: string | null;
  selectCharacterForRoom: (character: Character) => Promise<void>;
  publishLiveCharacterUpdate: (character: Character) => Promise<void>;
  leaveRoom: () => Promise<void>;
  endSessionAsGm: () => Promise<void>;
}

/**
 * Hook isolado por `campaignId` para a página dedicada `/sala/:campaignId`.
 * - Limpa estado em memória sempre que `campaignId` muda (zero vazamento entre mesas).
 * - Revalida `gmToken` (Mestre) ou código ativo (Jogador) ao recarregar a página (F5).
 * - Conecta ao canal Realtime exclusivo `mesa:${campaignId}` (Presence + Broadcast + Postgres Changes).
 */
export function useTableRoom(campaignId: string | undefined): TableRoomState {
  const {
    role,
    roomCode,
    formattedCode,
    gmToken,
    playerId,
    playerName,
    sessionCharacterId,
    activeCampaignId,
    setActiveCampaignId,
    setSessionCharacterId,
    clearActiveSession,
    setKickedNotice,
  } = useSessionStore();
  const syncCharacterIntoCombat = useCombatStore((s) => s.syncCharacterIntoCombat);

  const [status, setStatus] = useState<RoomStatus>('loading');
  const [loadedCampaign, setLoadedCampaign] = useState<Campaign | null>(null);
  const [connectionState, setConnectionState] = useState<ConnectionBadgeState>(
    isSupabaseConfigured ? 'reconnecting' : 'offline',
  );
  const [onlinePlayers, setOnlinePlayers] = useState<RoomPlayerEntry[]>([]);
  const [lastDiceRoll, setLastDiceRoll] = useState<TableDiceRollEvent | null>(null);
  const [roomNotice] = useState<string | null>(null);
  const [leaveNotice, setLeaveNotice] = useState<string | null>(null);
  const [reconnectNonce, setReconnectNonce] = useState(0);

  const controllerRef = useRef<TableChannelController | null>(null);
  const liveUpdatesCacheRef = useRef<Map<string, CharacterLiveUpdatedEvent>>(new Map());
  const loadedCampaignRef = useRef<Campaign | null>(null);
  const playerNameRef = useRef<string | null>(playerName);
  const syncCharacterIntoCombatRef = useRef(syncCharacterIntoCombat);
  const clearActiveSessionRef = useRef(clearActiveSession);
  const setKickedNoticeRef = useRef(setKickedNotice);

  useEffect(() => {
    loadedCampaignRef.current = loadedCampaign;
  }, [loadedCampaign]);

  useEffect(() => {
    playerNameRef.current = playerName;
  }, [playerName]);

  useEffect(() => {
    syncCharacterIntoCombatRef.current = syncCharacterIntoCombat;
  }, [syncCharacterIntoCombat]);

  useEffect(() => {
    clearActiveSessionRef.current = clearActiveSession;
  }, [clearActiveSession]);

  useEffect(() => {
    setKickedNoticeRef.current = setKickedNotice;
  }, [setKickedNotice]);

  const liveLocalCampaign = useLiveQuery(
    () => (campaignId ? db.campaigns.get(campaignId) : undefined),
    [campaignId],
  );

  const campaign = liveLocalCampaign ?? loadedCampaign;

  // Sessão na aba atual pertence a ESTA mesa?
  const hasMatchingSession =
    Boolean(campaignId) &&
    activeCampaignId === campaignId &&
    (role === 'gm' || role === 'player') &&
    Boolean(roomCode);

  // 1. Limpeza imediata ao trocar de `campaignId` + carregamento isolado dos dados da mesa
  useEffect(() => {
    let cancelled = false;

    setStatus('loading');
    setLoadedCampaign(null);
    setOnlinePlayers([]);
    setLastDiceRoll(null);
    setLeaveNotice(null);
    setConnectionState(isSupabaseConfigured ? 'reconnecting' : 'offline');

    if (!campaignId) {
      setStatus('not-found');
      return;
    }

    void (async () => {
      try {
        // Busca local primeiro, depois Supabase para manter atualizado
        const localCamp = await db.campaigns.get(campaignId);
        const remoteCamp = await fetchCampaignRemote(campaignId).catch(() => null);
        if (cancelled) return;

        const resolvedCamp = remoteCamp ?? localCamp ?? null;
        if (!resolvedCamp) {
          setStatus('not-found');
          return;
        }

        // Espelha campanha no IndexedDB local
        if (remoteCamp) {
          await db.campaigns.put(remoteCamp);
        }
        if (cancelled) return;
        setLoadedCampaign(resolvedCamp);

        // Verifica se a sessão salva no sessionStorage corresponde a esta mesa e continua válida (suporte a F5)
        const currentStore = useSessionStore.getState();
        const sessionMatches =
          currentStore.activeCampaignId === campaignId &&
          Boolean(currentStore.roomCode) &&
          (currentStore.role === 'gm' || currentStore.role === 'player');

        if (!sessionMatches) {
          setStatus('gate');
          return;
        }

        if (currentStore.role === 'gm') {
          if (!currentStore.gmToken) {
            currentStore.clearActiveSession();
            setStatus('gate');
            return;
          }
          if (isSupabaseConfigured && currentStore.sessionId) {
            const valid = await validateGmToken(currentStore.sessionId, currentStore.gmToken);
            if (cancelled) return;
            if (!valid) {
              currentStore.clearActiveSession();
              setStatus('gate');
              return;
            }
          }
        } else if (currentStore.role === 'player' && isSupabaseConfigured && currentStore.roomCode) {
          try {
            await joinTableSession(currentStore.roomCode);
          } catch {
            if (cancelled) return;
            currentStore.clearActiveSession();
            setStatus('gate');
            return;
          }
        }

        // Carrega mapas e personagens exclusivos desta mesa
        const [remoteMaps, remoteChars] = await Promise.all([
          fetchCampaignMapsRemote(campaignId).catch(() => []),
          fetchCampaignCharactersRemote(campaignId).catch(() => []),
        ]);
        if (cancelled) return;

        if (remoteMaps.length > 0) {
          for (const rm of remoteMaps) {
            const existing = await db.maps.get(rm.id);
            await db.maps.put({
              ...rm,
              imageBlobId: existing?.imageBlobId,
              fogMaskBlobId: existing?.fogMaskBlobId,
            });
          }
        }
        if (remoteChars.length > 0) {
          for (const rc of remoteChars) {
            const existing = await db.characters.get(rc.id);
            await db.characters.put({
              ...(existing ?? createBlankCharacter(campaignId, rc.name)),
              ...rc,
              avatarBlobId: existing?.avatarBlobId,
              tokenBlobId: existing?.tokenBlobId,
              pdfSheetBlobId: existing?.pdfSheetBlobId,
            });
          }
        }

        if (!cancelled) {
          setActiveCampaignId(campaignId);
          setStatus('ready');
        }
      } catch {
        if (!cancelled) {
          const fallbackLocal = await db.campaigns.get(campaignId).catch(() => null);
          if (fallbackLocal) {
            setLoadedCampaign(fallbackLocal);
            setStatus(hasMatchingSession ? 'ready' : 'gate');
          } else {
            setStatus('not-found');
          }
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [campaignId, hasMatchingSession, setActiveCampaignId]);

  // 2. Canal Supabase Realtime exclusivo da mesa (`mesa:${campaignId}`)
  useEffect(() => {
    if (status !== 'ready' || !campaignId || !roomCode || !role) return;
    // Para jogador: só entra no canal com presença quando já escolheu uma ficha (ou aguarda escolha)
    const activeCharId = role === 'player' ? sessionCharacterId : null;
    const myPresenceKey =
      role === 'gm' ? `gm-${campaignId}` : activeCharId || playerId || `plr-${roomCode}`;

    let cancelled = false;
    let controller: TableChannelController | null = null;

    function mergeWithLiveCache(players: RoomPlayerEntry[]): RoomPlayerEntry[] {
      return players.map((entry) => {
        const cid = entry.characterId || entry.character?.id;
        const cached = cid ? liveUpdatesCacheRef.current.get(cid) : undefined;
        const presenceUpdatedAt = entry.character?.updatedAt ?? 0;
        if (!cached || cached.updatedAt < presenceUpdatedAt) return entry;
        return {
          ...entry,
          character: {
            ...entry.character,
            name: cached.name || entry.character.name,
            race: cached.race ?? entry.character.race,
            className: cached.className || entry.character.className,
            level: cached.level || entry.character.level,
            hpCurrent: cached.hpCurrent,
            hpMax: cached.hpMax,
            hpTemp: cached.hpTemp,
            armorClass: cached.armorClass ?? entry.character.armorClass,
            avatarUrl: sanitizeSafeAvatarUrl(cached.avatarUrl) ?? entry.character.avatarUrl,
            avatarColor: cached.avatarColor ?? entry.character.avatarColor,
            playerName: cached.playerName ?? entry.character.playerName,
            updatedAt: cached.updatedAt,
          },
        };
      });
    }

    async function handleCharacterSynced(payload: {
      campaignId: string;
      character: SyncedCharacterPayload;
    }) {
      if (!campaignId || payload.campaignId !== campaignId || !payload.character) return;
      const incoming = payload.character;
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
            conditions: incoming.conditions,
            avatarColor: incoming.avatarColor,
            avatarUrl: sanitizeSafeAvatarUrl(incoming.avatarUrl) || existing.avatarUrl,
            updatedAt: incoming.updatedAt || Date.now(),
          }
        : {
            ...createBlankCharacter(campaignId, incoming.name),
            id: incoming.id,
            race: incoming.race,
            className: incoming.className,
            level: incoming.level,
            hpCurrent: incoming.hpCurrent,
            hpMax: incoming.hpMax,
            hpTemp: incoming.hpTemp,
            armorClass: incoming.armorClass,
            inspiration: normalizeInspiration(incoming.inspiration),
            conditions: incoming.conditions,
            avatarColor: incoming.avatarColor,
            avatarUrl: sanitizeSafeAvatarUrl(incoming.avatarUrl),
          };

      await db.characters.put(merged);
      await syncCharacterIntoCombatRef.current(merged);
    }

    void (async () => {
      let initialPresence:
        | {
            presenceKey: string;
            role: 'gm' | 'player';
            characterId?: string;
            character?: SyncedCharacterPayload;
            connectedAt: number;
          }
        | undefined;

      if (role === 'gm') {
        initialPresence = {
          presenceKey: myPresenceKey,
          role: 'gm',
          connectedAt: Date.now(),
        };
      } else if (activeCharId) {
        const chosen = await db.characters.get(activeCharId);
        if (cancelled) return;
        const currentPlayerName = playerNameRef.current;
        const charPayload = chosen
          ? await buildSyncPayload(chosen, currentPlayerName)
          : {
              id: activeCharId,
              name: currentPlayerName || 'Jogador',
              race: 'Humano',
              className: 'Aventureiro',
              level: 1,
              hpCurrent: 10,
              hpMax: 10,
              hpTemp: 0,
              armorClass: 10,
              conditions: [],
              avatarColor: '#2563EB',
              playerName: currentPlayerName || undefined,
              updatedAt: Date.now(),
            };
        initialPresence = {
          presenceKey: myPresenceKey,
          role: 'player',
          characterId: activeCharId,
          character: charPayload,
          connectedAt: Date.now(),
        };
      }

      if (cancelled) return;

      controller = subscribeTableChannel({
        roomCode,
        campaignId,
        channelNameOverride: `mesa:${campaignId}`,
        presenceKey: myPresenceKey,
        initialPresence,
        handlers: {
          onStatusChange: (isConn) => {
            setConnectionState(
              !isSupabaseConfigured ? 'offline' : isConn ? 'online' : 'reconnecting',
            );
          },
          onNeedReconnect: () => {
            setConnectionState('reconnecting');
            setReconnectNonce((n) => n + 1);
            void pullFullStateFromSupabase({
              activeCampaignId: campaignId,
              isPlayerRole: role === 'player',
            });
          },
          onPlayersChange: (players) => {
            setOnlinePlayers(mergeWithLiveCache(players));
          },
          onPlayerLeft: (payload) => {
            setOnlinePlayers((prev) =>
              prev.filter((p) => (p.characterId || p.character?.id) !== payload.characterId),
            );
          },
          onCharacterSynced: (payload) => {
            void handleCharacterSynced(payload);
          },
          onCharacterLiveUpdated: (evt) => {
            if (!evt?.characterId) return;
            const prevCached = liveUpdatesCacheRef.current.get(evt.characterId);
            if (prevCached && prevCached.updatedAt > evt.updatedAt) return;
            liveUpdatesCacheRef.current.set(evt.characterId, evt);

            setOnlinePlayers((prev) => mergeWithLiveCache(prev));

            // Atualiza também espelho local para consistência entre abas/componentes
            void db.characters.get(evt.characterId).then(async (existing) => {
              if (!existing || (existing.updatedAt || 0) >= evt.updatedAt) return;
              const updated = {
                ...existing,
                name: evt.name || existing.name,
                race: evt.race ?? existing.race,
                className: evt.className || existing.className,
                level: evt.level || existing.level,
                hpCurrent: evt.hpCurrent,
                hpMax: evt.hpMax,
                hpTemp: evt.hpTemp,
                armorClass: evt.armorClass ?? existing.armorClass,
                avatarUrl: sanitizeSafeAvatarUrl(evt.avatarUrl) ?? existing.avatarUrl,
                updatedAt: evt.updatedAt,
              };
              await db.characters.put(updated);
              await syncCharacterIntoCombatRef.current(updated);
            });
          },
          onDiceRolled: (payload) => {
            setLastDiceRoll(payload);
          },
          onMapUpdated: async (payload) => {
            if (!payload?.map || payload.campaignId !== campaignId) return;
            const existing = await db.maps.get(payload.map.id);
            const rawIncoming: TacticalMapData = {
              ...payload.map,
              imageBlobId: existing?.imageBlobId,
              fogMaskBlobId: existing?.fogMaskBlobId,
            };
            const incoming =
              role === 'player' ? sanitizeMapForPlayers(rawIncoming) : rawIncoming;
            // AppSec: broadcast originado por jogador só aplica alterações nos
            // tokens cujo dono coincide com o remetente; o resto do mapa
            // permanece como o receptor já conhece (GM é a fonte da verdade).
            const mergedMap =
              existing && isPlayerOriginatedUpdate(payload)
                ? mergePlayerMapUpdate(existing, incoming, payload)
                : incoming;
            await db.maps.put(mergedMap);
            postTableMessage({ type: 'MAP_STATE', map: mergedMap });
          },
          onMapActiveChanged: async (payload) => {
            if (!payload || payload.campaignId !== campaignId) return;
            const existingCamp = (await db.campaigns.get(campaignId)) ?? loadedCampaignRef.current;
            if (existingCamp) {
              const updatedCamp = {
                ...existingCamp,
                activeMapId: payload.activeMapId,
                updatedAt: Date.now(),
              };
              await db.campaigns.put(updatedCamp);
              setLoadedCampaign(updatedCamp);
            }

            if (payload.map && payload.map.id) {
              const existing = await db.maps.get(payload.map.id);
              const rawIncoming: TacticalMapData = {
                ...payload.map,
                imageBlobId: existing?.imageBlobId,
                fogMaskBlobId: existing?.fogMaskBlobId,
              };
              const safeMap =
                role === 'player' ? sanitizeMapForPlayers(rawIncoming) : rawIncoming;
              await db.maps.put(safeMap);
              postTableMessage({ type: 'MAP_STATE', map: safeMap });
              return;
            }

            if (payload.activeMapId) {
              const localTarget = await db.maps.get(payload.activeMapId);
              if (!localTarget) {
                const remoteMap =
                  (await fetchMapByIdRemote(campaignId, payload.activeMapId).catch(() => null)) ??
                  (await fetchCampaignMapsRemote(campaignId)
                    .then((list) => list.find((m) => m.id === payload.activeMapId) ?? list[0] ?? null)
                    .catch(() => null));
                if (remoteMap) {
                  const safeMap =
                    role === 'player' ? sanitizeMapForPlayers(remoteMap) : remoteMap;
                  await db.maps.put(safeMap);
                  postTableMessage({ type: 'MAP_STATE', map: safeMap });
                }
              }
            }
          },
          onMapDeleted: async (payload) => {
            if (!payload || payload.campaignId !== campaignId) return;
            await db.maps.delete(payload.deletedMapId);
            const existingCamp = (await db.campaigns.get(campaignId)) ?? loadedCampaignRef.current;
            let resolvedNextId = payload.nextActiveMapId ?? null;
            if (!resolvedNextId) {
              const remainingLocal = await db.maps
                .where('campaignId')
                .equals(campaignId)
                .reverse()
                .sortBy('updatedAt');
              resolvedNextId = remainingLocal[0]?.id ?? null;
            }
            if (existingCamp) {
              const updatedCamp = {
                ...existingCamp,
                activeMapId: resolvedNextId,
                updatedAt: Date.now(),
              };
              await db.campaigns.put(updatedCamp);
              setLoadedCampaign(updatedCamp);
            }
            if (resolvedNextId) {
              const existing = await db.maps.get(resolvedNextId);
              if (!existing) {
                const remoteMap = await fetchMapByIdRemote(campaignId, resolvedNextId).catch(
                  () => null,
                );
                if (remoteMap) {
                  const safeMap =
                    role === 'player' ? sanitizeMapForPlayers(remoteMap) : remoteMap;
                  await db.maps.put(safeMap);
                }
              }
            }
          },
          onMapTokenMoving: async (payload) => {
            if (!payload || payload.campaignId !== campaignId) return;
            const localMap = await db.maps.get(payload.mapId);
            if (!localMap) return;
            const targetToken = localMap.tokens.find((t) => t.id === payload.tokenId);
            if (!targetToken) return;

            if (payload.senderRole !== 'gm') {
              const allowed = canControlToken(targetToken, {
                role: 'player',
                characterId: payload.senderCharacterId,
                playerId: payload.senderPlayerId,
              });
              if (!allowed) return;
            }

            const updatedMap = {
              ...localMap,
              tokens: localMap.tokens.map((t) =>
                t.id === payload.tokenId ? { ...t, x: payload.x, y: payload.y } : t,
              ),
              updatedAt: Date.now(),
            };
            await db.maps.put(updatedMap);
          },
          onCharacterRemoved: async (payload) => {
            if (!payload?.characterId || payload.campaignId !== campaignId) return;
            await purgeCharacterLocally(campaignId, payload.characterId);
            setOnlinePlayers((prev) =>
              prev.filter((p) => (p.characterId || p.character?.id) !== payload.characterId),
            );
          },
          onSessionEnded: (payload) => {
            if (role === 'gm') return;
            clearActiveSessionRef.current();
            const msg = payload?.reason || 'A sessão foi encerrada pelo Mestre.';
            setKickedNoticeRef.current(msg);
            setLeaveNotice(msg);
          },
          onSessionKicked: (payload) => {
            if (role === 'gm') return;
            if (
              payload?.characterId &&
              payload.characterId !== myPresenceKey &&
              payload.characterId !== activeCharId
            ) {
              return;
            }
            clearActiveSessionRef.current();
            const msg = payload?.reason || 'Você foi removido desta mesa pelo Mestre.';
            setKickedNoticeRef.current(msg);
            setLeaveNotice(msg);
          },
          onCampaignDeleted: (payload) => {
            if (payload?.campaignId && payload.campaignId !== campaignId) return;
            clearActiveSessionRef.current();
            const msg = 'Esta mesa foi apagada pelo Mestre.';
            setKickedNoticeRef.current(msg);
            setLeaveNotice(msg);
            setStatus('not-found');
          },
        },
      });

      controllerRef.current = controller;
      registerActiveTableController(roomCode, controller);
      registerActiveTableController(campaignId, controller);
    })();

    return () => {
      cancelled = true;
      if (controller) {
        unregisterActiveTableController(roomCode, controller);
        unregisterActiveTableController(campaignId, controller);
        if (controllerRef.current === controller) {
          controllerRef.current = null;
        }
        void controller.unsubscribe();
      }
    };
  }, [status, campaignId, roomCode, role, playerId, sessionCharacterId, reconnectNonce]);

  const publishLiveCharacterUpdate = useCallback(
    async (character: Character) => {
      if (!campaignId) return;
      const syncedChar: Character = {
        ...character,
        campaignId,
        updatedAt: Date.now(),
      };
      await db.characters.put(syncedChar);

      // Persiste no Supabase sem bloquear a UI em modo offline
      void upsertCharacterRemote({
        campaignId,
        character: syncedChar,
      }).catch(() => {});

      const payload = await buildSyncPayload(syncedChar, playerName);
      const liveEvent: CharacterLiveUpdatedEvent = {
        campaignId,
        characterId: payload.id,
        name: payload.name,
        race: payload.race,
        className: payload.className,
        level: payload.level,
        hpCurrent: payload.hpCurrent,
        hpMax: payload.hpMax,
        hpTemp: payload.hpTemp,
        armorClass: payload.armorClass,
        avatarUrl: payload.avatarUrl,
        avatarColor: payload.avatarColor,
        playerName: payload.playerName,
        updatedAt: payload.updatedAt || Date.now(),
      };

      if (controllerRef.current) {
        await controllerRef.current.trackPresence({
          presenceKey: payload.id,
          role: 'player',
          characterId: payload.id,
          character: payload,
          connectedAt: Date.now(),
        });
        await controllerRef.current.broadcast(
          'character:live-updated',
          liveEvent as unknown as Record<string, unknown>,
        );
      }
    },
    [campaignId, playerName],
  );

  const selectCharacterForRoom = useCallback(
    async (character: Character) => {
      if (!campaignId) return;
      // 1. Vincula ficha à campanha e faz sync completo (enviando avatar pendente para Storage sem Base64)
      let synced = { ...character, campaignId, updatedAt: Date.now() };
      await db.characters.put(synced);
      try {
        synced = await pushCharacterToServer(campaignId, synced, roomCode);
      } catch {
        // Modo offline — segue com espelho local
      }

      // 2. Salva na sessão desta aba (sessionStorage + activeCharacterId para canControlToken)
      setSessionCharacterId(synced.id);

      // 3. Publica presença + broadcast imediato caso canal já esteja conectado
      await publishLiveCharacterUpdate(synced);
    },
    [campaignId, roomCode, setSessionCharacterId, publishLiveCharacterUpdate],
  );

  const leaveRoom = useCallback(async () => {
    if (controllerRef.current) {
      await controllerRef.current.unsubscribe();
      controllerRef.current = null;
    }
    clearActiveSession();
  }, [clearActiveSession]);

  const endSessionAsGm = useCallback(async () => {
    if (controllerRef.current && roomCode) {
      await controllerRef.current.broadcast('session:ended', {
        code: roomCode,
        reason: 'A sessão foi encerrada pelo Mestre.',
      });
    }
    if (roomCode && gmToken) {
      await endTableSession(roomCode, gmToken).catch(() => {});
    }
    if (controllerRef.current) {
      await controllerRef.current.unsubscribe();
      controllerRef.current = null;
    }
    clearActiveSession();
  }, [roomCode, gmToken, clearActiveSession]);

  // Participantes totais = jogadores online + 1 (Mestre) quando o usuário é Mestre ou há presença ativa
  const participantCount = onlinePlayers.length + (role === 'gm' ? 1 : 0);

  return {
    status,
    campaign,
    role: hasMatchingSession ? role : null,
    roomCode: hasMatchingSession ? roomCode : null,
    formattedCode: hasMatchingSession ? formattedCode : null,
    connectionState,
    onlinePlayers,
    participantCount,
    sessionCharacterId: hasMatchingSession ? sessionCharacterId : null,
    lastDiceRoll,
    roomNotice,
    leaveNotice,
    selectCharacterForRoom,
    publishLiveCharacterUpdate,
    leaveRoom,
    endSessionAsGm,
  };
}
