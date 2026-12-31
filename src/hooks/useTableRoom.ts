import { useCallback, useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import { purgeCharacterLocally } from '../db/characters';
import { postTableMessage } from '../lib/broadcast';
import { normalizeInspiration } from '../lib/dnd5e';
import { canControlToken } from '../lib/mapPermissions';
import type { RoomPlayerEntry, SyncedCharacterPayload } from '../lib/socket';
import { isSupabaseConfigured } from '../services/supabase/client';
import {
  registerActiveTableController,
  subscribeTableChannel,
  unregisterActiveTableController,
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
} from '../services/supabase/sync';
import { useCombatStore } from '../stores/useCombatStore';
import { useSessionStore } from '../stores/useSessionStore';
import { createBlankCharacter } from '../features/player/useCharacterSync';
import type { Campaign } from '../types';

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
  lastDiceRoll: TableDiceRollEvent | null;
  roomNotice: string | null;
  leaveNotice: string | null;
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
    activeCampaignId,
    setActiveCampaignId,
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
  const [roomNotice, setRoomNotice] = useState<string | null>(null);
  const [leaveNotice, setLeaveNotice] = useState<string | null>(null);

  const controllerRef = useRef<TableChannelController | null>(null);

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

    const myPresenceKey =
      role === 'gm' ? `gm-${campaignId}` : playerId || `plr-${roomCode}`;

    const initialPresence =
      role === 'gm'
        ? {
            presenceKey: myPresenceKey,
            role: 'gm' as const,
            connectedAt: Date.now(),
          }
        : {
            presenceKey: myPresenceKey,
            role: 'player' as const,
            characterId: myPresenceKey,
            connectedAt: Date.now(),
            character: {
              id: myPresenceKey,
              name: playerName || 'Jogador',
              race: 'Jogador',
              className: 'Sessão',
              level: 1,
              hpCurrent: 10,
              hpMax: 10,
              hpTemp: 0,
              armorClass: 10,
              conditions: [],
              avatarColor: '#2563EB',
            },
          };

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
            avatarUrl: incoming.avatarUrl || existing.avatarUrl,
            updatedAt: Date.now(),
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
            avatarUrl: incoming.avatarUrl,
          };

      await db.characters.put(merged);
      await syncCharacterIntoCombat(merged);
    }

    const controller = subscribeTableChannel({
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
        onPlayersChange: (players) => {
          setOnlinePlayers(players);
        },
        onPlayerLeft: (payload) => {
          setOnlinePlayers((prev) =>
            prev.filter((p) => (p.characterId || p.character?.id) !== payload.characterId),
          );
        },
        onCharacterSynced: (payload) => {
          void handleCharacterSynced(payload);
        },
        onDiceRolled: (payload) => {
          setLastDiceRoll(payload);
        },
        onMapUpdated: async (payload) => {
          if (!payload?.map || payload.campaignId !== campaignId) return;
          const existing = await db.maps.get(payload.map.id);
          const mergedMap = {
            ...payload.map,
            imageBlobId: existing?.imageBlobId,
            fogMaskBlobId: existing?.fogMaskBlobId,
          };
          await db.maps.put(mergedMap);
          postTableMessage({ type: 'MAP_STATE', map: mergedMap });
        },
        onMapBroadcastChanged: async (payload) => {
          if (!payload || payload.campaignId !== campaignId) return;
          const existingCamp = await db.campaigns.get(campaignId);
          if (existingCamp) {
            await db.campaigns.put({
              ...existingCamp,
              activeMapId: payload.activeMapId,
              isMapLive: payload.isMapLive,
              updatedAt: Date.now(),
            });
          }
          if (payload.isMapLive && payload.activeMapId) {
            const remoteMaps = await fetchCampaignMapsRemote(campaignId).catch(() => []);
            const liveRemote = remoteMaps.find((m) => m.id === payload.activeMapId);
            if (liveRemote) {
              const existing = await db.maps.get(liveRemote.id);
              await db.maps.put({
                ...liveRemote,
                imageBlobId: existing?.imageBlobId,
                fogMaskBlobId: existing?.fogMaskBlobId,
              });
            }
            if (role === 'player') {
              setRoomNotice('O Mestre transmitiu um novo mapa.');
            }
          } else if (role === 'player') {
            setRoomNotice('O Mestre encerrou a transmissão do mapa.');
          }
        },
        onMapDeleted: async (payload) => {
          if (!payload || payload.campaignId !== campaignId) return;
          await db.maps.delete(payload.mapId);
          if (payload.wasLive) {
            const existingCamp = await db.campaigns.get(campaignId);
            if (existingCamp) {
              await db.campaigns.put({
                ...existingCamp,
                activeMapId: null,
                isMapLive: false,
                updatedAt: Date.now(),
              });
            }
            if (role === 'player') {
              setRoomNotice('Nenhum mapa está sendo transmitido no momento.');
            }
          }
        },
        onMapTokenMoving: async (payload) => {
          if (!payload || payload.campaignId !== campaignId) return;
          const localMap = await db.maps.get(payload.mapId);
          if (!localMap) return;
          const targetToken = localMap.tokens.find((t) => t.id === payload.tokenId);
          if (!targetToken) return;

          // Validação AppSec no receptor: jogador só pode mover seu próprio token visível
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
          clearActiveSession();
          const msg = payload?.reason || 'A sessão foi encerrada pelo Mestre.';
          setKickedNotice(msg);
          setLeaveNotice(msg);
        },
        onSessionKicked: (payload) => {
          if (role === 'gm') return;
          if (payload?.characterId && payload.characterId !== myPresenceKey) return;
          clearActiveSession();
          const msg = payload?.reason || 'Você foi removido desta mesa pelo Mestre.';
          setKickedNotice(msg);
          setLeaveNotice(msg);
        },
        onCampaignDeleted: (payload) => {
          if (payload?.campaignId && payload.campaignId !== campaignId) return;
          clearActiveSession();
          const msg = 'Esta mesa foi apagada pelo Mestre.';
          setKickedNotice(msg);
          setLeaveNotice(msg);
          setStatus('not-found');
        },
      },
    });

    controllerRef.current = controller;
    registerActiveTableController(roomCode, controller);
    registerActiveTableController(campaignId, controller);

    return () => {
      unregisterActiveTableController(roomCode, controller);
      unregisterActiveTableController(campaignId, controller);
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
      void controller.unsubscribe();
    };
  }, [
    status,
    campaignId,
    roomCode,
    role,
    playerId,
    playerName,
    clearActiveSession,
    setKickedNotice,
    syncCharacterIntoCombat,
  ]);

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
    lastDiceRoll,
    roomNotice,
    leaveNotice,
    leaveRoom,
    endSessionAsGm,
  };
}
