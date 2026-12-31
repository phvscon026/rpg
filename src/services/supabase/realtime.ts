import type { RealtimeChannel } from '@supabase/supabase-js';
import type { RoomPlayerEntry, SyncedCharacterPayload } from '../../lib/socket';
import type { TacticalMapData } from '../../types';
import type { SharedRulebookItem } from './sessions';
import { isSupabaseConfigured, supabase } from './client';

export interface TablePresencePayload {
  presenceKey: string;
  role: 'gm' | 'player';
  characterId?: string;
  character?: SyncedCharacterPayload;
  connectedAt: number;
}

export interface TableDiceRollEvent {
  playerName: string;
  formula: string;
  total: number;
  rolls?: number[];
  timestamp: number;
}

export interface MapActiveChangedEvent {
  campaignId: string;
  activeMapId: string | null;
  map?: TacticalMapData | null;
}

export interface MapDeletedEvent {
  campaignId: string;
  deletedMapId: string;
  nextActiveMapId: string | null;
}

export interface RulebookDeletedEvent {
  campaignId: string;
  rulebookId: string;
}

export interface MapTokenMovingEvent {
  campaignId: string;
  mapId: string;
  tokenId: string;
  x: number;
  y: number;
  senderRole: 'gm' | 'player';
  senderCharacterId?: string | null;
  senderPlayerId?: string | null;
}

export interface CharacterLiveUpdatedEvent {
  campaignId: string;
  characterId: string;
  name: string;
  race?: string;
  className: string;
  level: number;
  hpCurrent: number;
  hpMax: number;
  hpTemp: number;
  armorClass?: number;
  avatarUrl?: string;
  avatarColor?: string;
  playerName?: string;
  updatedAt: number;
}

/**
 * Evento `map:updated`. Quando originado por um jogador (senderRole='player'),
 * os receptores DEVEM aplicar apenas os tokens cujo dono coincide com o
 * remetente (ver `mergePlayerMapUpdate` em src/lib/mapSync.ts). Eventos sem
 * senderRole vêm do Mestre ou do Postgres (fonte da verdade) e aplicam o mapa
 * inteiro.
 */
export interface MapUpdatedEvent {
  campaignId: string;
  map: TacticalMapData;
  senderRole?: 'gm' | 'player' | null;
  senderPlayerId?: string | null;
  senderCharacterId?: string | null;
}

export interface TableChannelHandlers {
  onStatusChange?: (connected: boolean) => void;
  onPlayersChange?: (players: RoomPlayerEntry[]) => void;
  onPlayerLeft?: (payload: { characterId: string; name?: string }) => void;
  onCharacterSynced?: (payload: { campaignId: string; character: SyncedCharacterPayload }) => void;
  onCharacterLiveUpdated?: (payload: CharacterLiveUpdatedEvent) => void;
  onSessionEnded?: (payload: { code: string; reason?: string }) => void;
  onSessionKicked?: (payload: { campaignId?: string; characterId?: string; reason?: string }) => void;
  onDiceRolled?: (payload: TableDiceRollEvent) => void;
  onMapUpdated?: (payload: MapUpdatedEvent) => void;
  onMapActiveChanged?: (payload: MapActiveChangedEvent) => void;
  onMapDeleted?: (payload: MapDeletedEvent) => void;
  onMapTokenMoving?: (payload: MapTokenMovingEvent) => void;
  onCampaignDeleted?: (payload: { campaignId: string }) => void;
  onCharacterRemoved?: (payload: { campaignId: string; characterId: string }) => void;
  onPdfUploaded?: (payload: { code: string; campaignId: string; pdf: SharedRulebookItem }) => void;
  onRulebookDeleted?: (payload: RulebookDeletedEvent) => void;
  onNeedReconnect?: () => void;
}

export interface TableChannelController {
  channel: RealtimeChannel | null;
  trackPresence: (payload: TablePresencePayload) => Promise<void>;
  untrackPresence: () => Promise<void>;
  broadcast: (event: string, payload: Record<string, unknown>) => Promise<void>;
  unsubscribe: () => Promise<void>;
}

function extractPlayersFromPresence(channel: RealtimeChannel): RoomPlayerEntry[] {
  const state = channel.presenceState<TablePresencePayload>();
  const byCharId = new Map<string, RoomPlayerEntry>();

  for (const [key, presences] of Object.entries(state)) {
    for (const p of presences) {
      if (p.role !== 'player' || !p.character) continue;
      const charId = p.characterId || p.character.id || key;
      const existing = byCharId.get(charId);
      if (!existing) {
        byCharId.set(charId, {
          characterId: charId,
          socketId: p.presenceKey || key,
          socketCount: 1,
          character: p.character,
          connectedAt: p.connectedAt || Date.now(),
        });
      } else {
        existing.socketCount = (existing.socketCount ?? 1) + 1;
        if ((p.connectedAt || 0) >= existing.connectedAt) {
          existing.character = p.character;
          existing.connectedAt = p.connectedAt || existing.connectedAt;
        }
      }
    }
  }

  return Array.from(byCharId.values()).sort((a, b) => a.connectedAt - b.connectedAt);
}

/**
 * Cria e conecta um canal unificado do Supabase Realtime (`table:${roomCode}`)
 * combinando Presence (quem está online), Broadcast (eventos instantâneos) e Postgres Changes.
 */
export function subscribeTableChannel(params: {
  roomCode: string;
  campaignId?: string | null;
  channelNameOverride?: string;
  presenceKey: string;
  initialPresence?: TablePresencePayload;
  handlers: TableChannelHandlers;
}): TableChannelController {
  const cleanCode = params.roomCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const resolvedChannelName =
    params.channelNameOverride?.trim() || (cleanCode ? `table:${cleanCode}` : '');

  if (!isSupabaseConfigured || !supabase || !resolvedChannelName) {
    params.handlers.onStatusChange?.(false);
    return {
      channel: null,
      trackPresence: async () => {},
      untrackPresence: async () => {},
      broadcast: async () => {},
      unsubscribe: async () => {},
    };
  }

  const channelName = resolvedChannelName;
  const channel = supabase.channel(channelName, {
    config: {
      presence: { key: params.presenceKey },
      broadcast: { self: false },
    },
  });

  // 1. Presence — lista de jogadores online + detecção automática de saída/fechamento de aba
  channel.on('presence', { event: 'sync' }, () => {
    const players = extractPlayersFromPresence(channel);
    params.handlers.onPlayersChange?.(players);
  });

  channel.on('presence', { event: 'leave' }, ({ leftPresences }) => {
    for (const raw of leftPresences as unknown as TablePresencePayload[]) {
      if (raw?.role === 'player' && (raw.characterId || raw.character?.id)) {
        params.handlers.onPlayerLeft?.({
          characterId: raw.characterId || raw.character!.id,
          name: raw.character?.name,
        });
      }
    }
  });

  // 2. Broadcast — eventos instantâneos de mesa
  channel.on('broadcast', { event: 'session:ended' }, ({ payload }) => {
    params.handlers.onSessionEnded?.(payload as { code: string; reason?: string });
  });

  channel.on('broadcast', { event: 'session:kicked' }, ({ payload }) => {
    params.handlers.onSessionKicked?.(
      payload as { campaignId?: string; characterId?: string; reason?: string },
    );
  });

  channel.on('broadcast', { event: 'session:dice-rolled' }, ({ payload }) => {
    params.handlers.onDiceRolled?.(payload as TableDiceRollEvent);
  });

  channel.on('broadcast', { event: 'player:sync-character' }, ({ payload }) => {
    params.handlers.onCharacterSynced?.(
      payload as { campaignId: string; character: SyncedCharacterPayload },
    );
  });

  channel.on('broadcast', { event: 'character:live-updated' }, ({ payload }) => {
    params.handlers.onCharacterLiveUpdated?.(payload as CharacterLiveUpdatedEvent);
  });

  channel.on('broadcast', { event: 'map:updated' }, ({ payload }) => {
    params.handlers.onMapUpdated?.(payload as MapUpdatedEvent);
  });

  channel.on('broadcast', { event: 'map:active-changed' }, ({ payload }) => {
    params.handlers.onMapActiveChanged?.(payload as MapActiveChangedEvent);
  });

  channel.on('broadcast', { event: 'map:deleted' }, ({ payload }) => {
    params.handlers.onMapDeleted?.(payload as MapDeletedEvent);
  });

  channel.on('broadcast', { event: 'map:token-moving' }, ({ payload }) => {
    params.handlers.onMapTokenMoving?.(payload as MapTokenMovingEvent);
  });

  channel.on('broadcast', { event: 'campaign:deleted' }, ({ payload }) => {
    params.handlers.onCampaignDeleted?.(payload as { campaignId: string });
  });

  channel.on('broadcast', { event: 'campaign:character-removed' }, ({ payload }) => {
    params.handlers.onCharacterRemoved?.(payload as { campaignId: string; characterId: string });
  });

  channel.on('broadcast', { event: 'session:pdfs-updated' }, ({ payload }) => {
    params.handlers.onPdfUploaded?.(
      payload as { code: string; campaignId: string; pdf: SharedRulebookItem },
    );
  });

  channel.on('broadcast', { event: 'rulebook:deleted' }, ({ payload }) => {
    params.handlers.onRulebookDeleted?.(payload as RulebookDeletedEvent);
  });

  // 3. Postgres Changes — garante sincronização mesmo após reconexão ou upload feito por outro dispositivo
  if (params.campaignId) {
    channel.on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'rulebooks',
        filter: `campaign_id=eq.${params.campaignId}`,
      },
      (change) => {
        const row = change.new as {
          id?: string;
          campaign_id?: string;
          session_code?: string;
          title?: string;
          file_name?: string;
          file_url?: string;
          file_path?: string;
          uploaded_by?: string;
          created_at?: string;
        };
        if (!row?.id || !row.file_url) return;
        params.handlers.onPdfUploaded?.({
          code: row.session_code || cleanCode,
          campaignId: row.campaign_id || params.campaignId!,
          pdf: {
            id: row.id,
            code: row.session_code || cleanCode,
            campaignId: row.campaign_id || params.campaignId!,
            title: row.title || row.file_name || 'Livro PDF',
            fileName: row.file_name || 'livro.pdf',
            pdfUrl: row.file_url,
            filePath: row.file_path || '',
            uploadedBy: row.uploaded_by || 'Mesa',
            addedAt: row.created_at ? new Date(row.created_at).getTime() : Date.now(),
          },
        });
      },
    );

    channel.on(
      'postgres_changes',
      {
        event: 'DELETE',
        schema: 'public',
        table: 'rulebooks',
        filter: `campaign_id=eq.${params.campaignId}`,
      },
      (change) => {
        const oldRow = change.old as { id?: string; campaign_id?: string };
        if (!oldRow?.id) return;
        params.handlers.onRulebookDeleted?.({
          campaignId: oldRow.campaign_id || params.campaignId!,
          rulebookId: oldRow.id,
        });
      },
    );

    channel.on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'campaigns',
        filter: `id=eq.${params.campaignId}`,
      },
      (change) => {
        const row = change.new as {
          id?: string;
          active_map_id?: string | null;
        };
        if (!row?.id) return;
        params.handlers.onMapActiveChanged?.({
          campaignId: row.id,
          activeMapId: row.active_map_id ?? null,
        });
      },
    );

    channel.on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'maps',
        filter: `campaign_id=eq.${params.campaignId}`,
      },
      (change) => {
        if (change.eventType === 'DELETE') {
          const oldRow = change.old as { id?: string; campaign_id?: string };
          if (oldRow?.id) {
            params.handlers.onMapDeleted?.({
              campaignId: oldRow.campaign_id || params.campaignId!,
              deletedMapId: oldRow.id,
              nextActiveMapId: null,
            });
          }
          return;
        }
        const row = change.new as {
          id?: string;
          campaign_id?: string;
          name?: string;
          image_url?: string;
          data?: Partial<TacticalMapData>;
          updated_at?: string;
        };
        if (!row?.id || !row.data) return;
        const mergedMap: TacticalMapData = {
          ...(row.data as TacticalMapData),
          id: row.id,
          campaignId: row.campaign_id || params.campaignId!,
          name: row.name || row.data.name || 'Mapa Tático',
          imageUrl: row.image_url || row.data.imageUrl,
          updatedAt: row.updated_at ? new Date(row.updated_at).getTime() : Date.now(),
        };
        params.handlers.onMapUpdated?.({
          campaignId: mergedMap.campaignId,
          map: mergedMap,
        });
      },
    );

    channel.on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'characters',
        filter: `campaign_id=eq.${params.campaignId}`,
      },
      (change) => {
        const row = change.new as {
          id?: string;
          campaign_id?: string;
          name?: string;
          race?: string;
          class_name?: string;
          level?: number;
          avatar_url?: string;
          token_url?: string;
          data?: {
            hpCurrent?: number;
            hpMax?: number;
            hpTemp?: number;
            armorClass?: number;
            avatarColor?: string;
          };
          updated_at?: string;
        };
        if (!row?.id) return;
        const rawData = row.data ?? {};
        params.handlers.onCharacterLiveUpdated?.({
          campaignId: row.campaign_id || params.campaignId!,
          characterId: row.id,
          name: row.name || 'Personagem',
          race: row.race || 'Humano',
          className: row.class_name || 'Aventureiro',
          level: typeof row.level === 'number' ? row.level : 1,
          hpCurrent: typeof rawData.hpCurrent === 'number' ? rawData.hpCurrent : 10,
          hpMax: typeof rawData.hpMax === 'number' ? rawData.hpMax : 10,
          hpTemp: typeof rawData.hpTemp === 'number' ? rawData.hpTemp : 0,
          armorClass: typeof rawData.armorClass === 'number' ? rawData.armorClass : 10,
          avatarUrl: row.avatar_url || row.token_url || undefined,
          avatarColor: rawData.avatarColor,
          updatedAt: row.updated_at ? new Date(row.updated_at).getTime() : Date.now(),
        });
      },
    );
  }

  let isSubscribed = false;
  let pendingPresence: TablePresencePayload | null = params.initialPresence ?? null;

  async function reassertPresenceAndStatus() {
    if (isSubscribed) {
      if (pendingPresence) {
        await channel.track(pendingPresence).catch(() => {});
      }
      params.handlers.onStatusChange?.(true);
    } else {
      params.handlers.onNeedReconnect?.();
    }
  }

  function handleResume() {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    void reassertPresenceAndStatus();
  }

  function handlePageHide() {
    if (isSubscribed) {
      void channel.untrack().catch(() => {});
    }
  }

  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleResume);
    window.addEventListener('pageshow', handleResume);
    window.addEventListener('focus', handleResume);
    window.addEventListener('online', handleResume);
    window.addEventListener('pagehide', handlePageHide);
  }

  channel.subscribe(async (status) => {
    if (status === 'SUBSCRIBED') {
      isSubscribed = true;
      params.handlers.onStatusChange?.(true);
      if (pendingPresence) {
        await channel.track(pendingPresence).catch(() => {});
      }
    } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
      isSubscribed = false;
      params.handlers.onStatusChange?.(false);
    }
  });

  return {
    channel,
    async trackPresence(payload) {
      pendingPresence = payload;
      if (isSubscribed) {
        await channel.track(payload).catch(() => {});
      }
    },
    async untrackPresence() {
      pendingPresence = null;
      if (isSubscribed) {
        await channel.untrack().catch(() => {});
      }
    },
    async broadcast(event, payload) {
      if (!isSubscribed) return;
      await channel
        .send({
          type: 'broadcast',
          event,
          payload,
        })
        .catch(() => {});
    },
    async unsubscribe() {
      pendingPresence = null;
      if (typeof window !== 'undefined' && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleResume);
        window.removeEventListener('pageshow', handleResume);
        window.removeEventListener('focus', handleResume);
        window.removeEventListener('online', handleResume);
        window.removeEventListener('pagehide', handlePageHide);
      }
      try {
        if (isSubscribed) {
          await channel.untrack().catch(() => {});
        }
        await supabase?.removeChannel(channel);
      } catch {
        // Ignora erro de teardown
      }
    },
  };
}

/**
 * Envia um broadcast pontual para uma sala ativa (útil fora de um hook com canal aberto,
 * como no rolador de dados ou ao salvar mapa/ficha).
 */
const activeControllers = new Map<string, TableChannelController>();

export function registerActiveTableController(
  roomCode: string,
  controller: TableChannelController,
): void {
  const key = roomCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (key) activeControllers.set(key, controller);
}

export function unregisterActiveTableController(
  roomCode: string,
  controller: TableChannelController,
): void {
  const key = roomCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (key && activeControllers.get(key) === controller) {
    activeControllers.delete(key);
  }
}

export async function broadcastToTable(
  roomCode: string | null | undefined,
  event: string,
  payload: Record<string, unknown>,
): Promise<void> {
  if (!roomCode) return;
  const key = roomCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const existing = activeControllers.get(key);
  if (existing) {
    await existing.broadcast(event, payload);
  }
}
