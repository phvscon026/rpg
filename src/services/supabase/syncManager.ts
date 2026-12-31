import { create } from 'zustand';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { db } from '../../db/database';
import { createBlankCharacter } from '../../features/player/useCharacterSync';
import { sanitizeMapForPlayers } from '../../lib/mapPermissions';
import type { Campaign, Character, CombatSession, Monster, PdfBook, TacticalMapData } from '../../types';
import { generateUUID } from '../../utils/uuid';
import { isSupabaseConfigured, supabase } from './client';
import { listSessionRulebooks } from './sessions';
import {
  deleteMonsterRemote,
  fetchAllCampaignsRemote,
  fetchAllProfileCharactersRemote,
  fetchCampaignMapsRemote,
  fetchCampaignMonstersRemote,
  upsertCampaignInitiativeRemote,
  upsertCampaignRemote,
  upsertCharacterRemote,
  upsertMonsterRemote,
} from './sync';

const OUTBOX_STORAGE_KEY = 'mesaviva:syncOutbox:v1';

/** Identificador único deste dispositivo/aba para deduplicação de eco. */
export const ORIGIN_DEVICE_ID = generateUUID();

export type SyncBadgeStatus = 'synced' | 'syncing' | 'reconnecting' | 'offline';

export interface OutboxMutation {
  id: string;
  entity: 'campaign' | 'monster' | 'character' | 'initiative';
  op: 'upsert' | 'delete';
  entityId: string;
  payload: unknown;
  updatedAt: string; // ISO timestamp
}

interface SyncStatusState {
  status: SyncBadgeStatus;
  pendingCount: number;
  lastSyncedAt: number | null;
  setStatus: (status: SyncBadgeStatus) => void;
  setPendingCount: (count: number) => void;
  markSynced: () => void;
}

function readOutbox(): OutboxMutation[] {
  try {
    const raw = localStorage.getItem(OUTBOX_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OutboxMutation[]) : [];
  } catch {
    return [];
  }
}

function writeOutbox(items: OutboxMutation[]): void {
  try {
    if (items.length === 0) {
      localStorage.removeItem(OUTBOX_STORAGE_KEY);
    } else {
      localStorage.setItem(OUTBOX_STORAGE_KEY, JSON.stringify(items));
    }
  } catch {
    // localStorage indisponível
  }
  useSyncStatusStore.getState().setPendingCount(items.length);
}

export const useSyncStatusStore = create<SyncStatusState>((set) => ({
  status: !isSupabaseConfigured ? 'offline' : navigator.onLine ? 'synced' : 'offline',
  pendingCount: readOutbox().length,
  lastSyncedAt: null,
  setStatus: (status) => set({ status }),
  setPendingCount: (pendingCount) => set({ pendingCount }),
  markSynced: () => set({ status: 'synced', lastSyncedAt: Date.now() }),
}));

/**
 * Verifica se o usuário está digitando em algum input/textarea no momento
 * (proteção contra sobrescrita mid-keystroke em eventos Realtime).
 */
export function isUserCurrentlyTyping(): boolean {
  if (typeof document === 'undefined') return false;
  const el = document.activeElement;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || (el as HTMLElement).isContentEditable;
}

/**
 * Enfileira uma operação offline no Outbox persistente (deduplicada por entity+entityId).
 */
export function enqueueSyncMutation(mutation: Omit<OutboxMutation, 'id' | 'updatedAt'>): void {
  const current = readOutbox();
  const key = `${mutation.entity}:${mutation.entityId}`;
  const filtered = current.filter((item) => `${item.entity}:${item.entityId}` !== key);
  filtered.push({
    ...mutation,
    id: generateUUID(),
    updatedAt: new Date().toISOString(),
  });
  writeOutbox(filtered);
}

let flushingOutbox = false;

/**
 * Despacha todas as pendências da fila offline para o Supabase assim que houver conexão.
 */
export async function flushSyncOutbox(): Promise<void> {
  if (flushingOutbox || !isSupabaseConfigured || !supabase) return;
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    useSyncStatusStore.getState().setStatus('offline');
    return;
  }

  const queue = readOutbox();
  if (queue.length === 0) return;

  flushingOutbox = true;
  useSyncStatusStore.getState().setStatus('syncing');

  const remaining: OutboxMutation[] = [];

  try {
    for (const item of queue) {
      try {
        if (item.entity === 'campaign' && item.op === 'upsert') {
          await upsertCampaignRemote(item.payload as Campaign);
        } else if (item.entity === 'monster' && item.op === 'upsert') {
          const res = await upsertMonsterRemote(item.payload as Monster);
          if (!res.ok) remaining.push(item);
        } else if (item.entity === 'monster' && item.op === 'delete') {
          const res = await deleteMonsterRemote(item.entityId);
          if (!res.ok) remaining.push(item);
        } else if (item.entity === 'initiative' && item.op === 'upsert') {
          const p = item.payload as { campaignId: string; combat: CombatSession };
          const res = await upsertCampaignInitiativeRemote(p.campaignId, p.combat);
          if (!res.ok) remaining.push(item);
        } else if (item.entity === 'character' && item.op === 'upsert') {
          const c = item.payload as Character;
          await upsertCharacterRemote({ campaignId: c.campaignId, character: c });
        }
      } catch {
        remaining.push(item);
      }
    }
  } finally {
    writeOutbox(remaining);
    flushingOutbox = false;
    if (remaining.length === 0) {
      useSyncStatusStore.getState().markSynced();
    }
  }
}

/**
 * Re-fetch silencioso (catch-up) de todas as entidades no Supabase -> IndexedDB local
 * usando Last-Write-Wins (compara `updatedAt`).
 */
export async function pullFullStateFromSupabase(options?: {
  activeCampaignId?: string | null;
  isPlayerRole?: boolean;
}): Promise<void> {
  if (!isSupabaseConfigured || !supabase) return;
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    useSyncStatusStore.getState().setStatus('offline');
    return;
  }

  useSyncStatusStore.getState().setStatus('syncing');

  try {
    const [remoteCampaigns, remoteCharacters] = await Promise.all([
      fetchAllCampaignsRemote().catch(() => []),
      fetchAllProfileCharactersRemote().catch(() => []),
    ]);

    // 1. Campanhas + Iniciativa (LWW)
    for (const { campaign, initiativeState } of remoteCampaigns) {
      const existing = await db.campaigns.get(campaign.id);
      if (!existing || campaign.updatedAt >= (existing.updatedAt || 0)) {
        await db.campaigns.put(campaign);
      }
      if (initiativeState) {
        const existingCombat = await db.combats.get(initiativeState.id);
        if (!existingCombat || initiativeState.updatedAt >= (existingCombat.updatedAt || 0)) {
          await db.combats.put(initiativeState);
        }
      }
    }

    // 2. Personagens (LWW, sem sobrescrever enquanto o usuário digita)
    if (!isUserCurrentlyTyping()) {
      for (const rc of remoteCharacters) {
        const existing = await db.characters.get(rc.id);
        if (!existing || rc.updatedAt >= (existing.updatedAt || 0)) {
          await db.characters.put({
            ...(existing ?? createBlankCharacter(rc.campaignId || 'offline', rc.name)),
            ...rc,
            avatarBlobId: existing?.avatarBlobId,
            tokenBlobId: existing?.tokenBlobId,
            portraitBlobId: existing?.portraitBlobId,
            organizationSymbolBlobId: existing?.organizationSymbolBlobId,
            pdfSheetBlobId: existing?.pdfSheetBlobId,
          });
        }
      }
    }

    // 3. Se houver campanha ativa, sincroniza mapas, monstros e livros PDF dela
    const targetCampaignId = options?.activeCampaignId;
    if (targetCampaignId) {
      const [remoteMaps, remoteMonsters, remoteBooks] = await Promise.all([
        fetchCampaignMapsRemote(targetCampaignId).catch(() => []),
        options?.isPlayerRole
          ? Promise.resolve([] as Monster[])
          : fetchCampaignMonstersRemote(targetCampaignId).catch(() => []),
        listSessionRulebooks(targetCampaignId).catch(() => []),
      ]);

      for (const rm of remoteMaps) {
        const existing = await db.maps.get(rm.id);
        if (!existing || rm.updatedAt >= (existing.updatedAt || 0)) {
          const safeMap: TacticalMapData = options?.isPlayerRole
            ? sanitizeMapForPlayers(rm)
            : rm;
          await db.maps.put({
            ...safeMap,
            imageBlobId: existing?.imageBlobId,
            fogMaskBlobId: existing?.fogMaskBlobId,
          });
        }
      }

      for (const mon of remoteMonsters) {
        const existing = await db.monsters.get(mon.id);
        if (!existing || mon.updatedAt >= (existing.updatedAt || 0)) {
          await db.monsters.put({
            ...mon,
            avatarBlobId: existing?.avatarBlobId,
          });
        }
      }

      for (const rb of remoteBooks) {
        const existing = await db.pdfBooks.get(rb.id);
        const mergedBook: PdfBook = {
          id: rb.id,
          campaignId: rb.campaignId || targetCampaignId,
          title: rb.title,
          fileName: rb.fileName,
          fileSize: existing?.fileSize ?? 0,
          pageCount: existing?.pageCount ?? 1,
          blobId: existing?.blobId ?? `pdf-cache-${rb.id}`,
          fileUrl: rb.pdfUrl,
          filePath: rb.filePath,
          lastPage: existing?.lastPage ?? 1,
          addedAt: existing?.addedAt ?? rb.addedAt,
        };
        await db.pdfBooks.put(mergedBook);
      }
    }

    useSyncStatusStore.getState().markSynced();
  } catch {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      useSyncStatusStore.getState().setStatus('offline');
    } else {
      useSyncStatusStore.getState().setStatus('reconnecting');
    }
  }
}

let globalChannel: RealtimeChannel | null = null;
let globalChannelSubscribed = false;
let globalListenersAttached = false;
let activeCampaignGetter: () => { campaignId: string | null; isPlayerRole: boolean } = () => ({
  campaignId: null,
  isPlayerRole: false,
});

function createGlobalRealtimeChannel(): void {
  if (!isSupabaseConfigured || !supabase) return;

  if (globalChannel) {
    void supabase.removeChannel(globalChannel).catch(() => {});
    globalChannel = null;
    globalChannelSubscribed = false;
  }

  const channel = supabase
    .channel(`global-sync:${ORIGIN_DEVICE_ID.slice(0, 8)}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'campaigns' },
      async (change) => {
        if (change.eventType === 'DELETE') {
          const oldRow = change.old as { id?: string };
          if (oldRow?.id) await db.campaigns.delete(oldRow.id);
          return;
        }
        const row = change.new as {
          id?: string;
          name?: string;
          system?: string;
          description?: string;
          active_map_id?: string | null;
          initiative_state?: Partial<CombatSession> | null;
          created_at?: string;
          updated_at?: string;
        };
        if (!row?.id) return;
        const remoteUpdatedAt = row.updated_at ? new Date(row.updated_at).getTime() : Date.now();
        const existing = await db.campaigns.get(row.id);
        if (!existing || remoteUpdatedAt >= (existing.updatedAt || 0)) {
          await db.campaigns.put({
            id: row.id,
            name: row.name || existing?.name || 'Mesa de RPG',
            system: row.system || existing?.system || 'D&D 5e',
            description: row.description ?? existing?.description ?? '',
            activeMapId: row.active_map_id ?? null,
            createdAt: row.created_at
              ? new Date(row.created_at).getTime()
              : existing?.createdAt ?? Date.now(),
            updatedAt: remoteUpdatedAt,
          });
        }
        if (row.initiative_state && Array.isArray(row.initiative_state.combatants)) {
          const initId = row.initiative_state.id || `combat-${row.id}`;
          const existingCombat = await db.combats.get(initId);
          const initUpdatedAt =
            typeof row.initiative_state.updatedAt === 'number'
              ? row.initiative_state.updatedAt
              : remoteUpdatedAt;
          if (!existingCombat || initUpdatedAt >= (existingCombat.updatedAt || 0)) {
            await db.combats.put({
              id: initId,
              campaignId: row.id,
              active: Boolean(row.initiative_state.active),
              round:
                typeof row.initiative_state.round === 'number' ? row.initiative_state.round : 1,
              turnIndex:
                typeof row.initiative_state.turnIndex === 'number'
                  ? row.initiative_state.turnIndex
                  : 0,
              combatants: row.initiative_state.combatants,
              updatedAt: initUpdatedAt,
            });
          }
        }
      },
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'characters' },
      async (change) => {
        if (change.eventType === 'DELETE') {
          const oldRow = change.old as { id?: string };
          if (oldRow?.id) await db.characters.delete(oldRow.id);
          return;
        }
        if (isUserCurrentlyTyping()) return;
        const row = change.new as {
          id?: string;
          campaign_id?: string | null;
          name?: string;
          race?: string;
          class_name?: string;
          level?: number;
          data?: Partial<Character>;
          avatar_url?: string;
          token_url?: string;
          portrait_url?: string;
          symbol_url?: string;
          pdf_sheet_url?: string;
          pdf_sheet_name?: string;
          updated_at?: string;
        };
        if (!row?.id) return;
        const remoteUpdatedAt = row.updated_at ? new Date(row.updated_at).getTime() : Date.now();
        const existing = await db.characters.get(row.id);
        if (!existing || remoteUpdatedAt >= (existing.updatedAt || 0)) {
          const raw = row.data ?? {};
          await db.characters.put({
            ...(existing ?? createBlankCharacter(row.campaign_id || 'offline', row.name || 'Personagem')),
            ...(raw as Partial<Character>),
            id: row.id,
            campaignId: row.campaign_id || raw.campaignId || existing?.campaignId || '',
            name: row.name || raw.name || existing?.name || 'Personagem',
            race: row.race || raw.race || existing?.race || 'Humano',
            className: row.class_name || raw.className || existing?.className || 'Guerreiro',
            level: row.level ?? raw.level ?? existing?.level ?? 1,
            avatarUrl: row.avatar_url || raw.avatarUrl || undefined,
            tokenUrl: row.token_url || raw.tokenUrl || undefined,
            portraitUrl: row.portrait_url || raw.portraitUrl || undefined,
            organizationSymbolUrl: row.symbol_url || raw.organizationSymbolUrl || undefined,
            pdfSheetUrl: row.pdf_sheet_url || undefined,
            pdfSheetFileName: row.pdf_sheet_name || undefined,
            avatarBlobId: existing?.avatarBlobId,
            tokenBlobId: existing?.tokenBlobId,
            portraitBlobId: existing?.portraitBlobId,
            organizationSymbolBlobId: existing?.organizationSymbolBlobId,
            pdfSheetBlobId: row.pdf_sheet_url ? existing?.pdfSheetBlobId : undefined,
            updatedAt: remoteUpdatedAt,
          });
        }
      },
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'monsters' },
      async (change) => {
        if (change.eventType === 'DELETE') {
          const oldRow = change.old as { id?: string };
          if (oldRow?.id) await db.monsters.delete(oldRow.id);
          return;
        }
        const row = change.new as {
          id?: string;
          campaign_id?: string;
          name?: string;
          data?: Partial<Monster>;
          updated_at?: string;
        };
        if (!row?.id || !row.campaign_id) return;
        const remoteUpdatedAt = row.updated_at ? new Date(row.updated_at).getTime() : Date.now();
        const existing = await db.monsters.get(row.id);
        if (!existing || remoteUpdatedAt >= (existing.updatedAt || 0)) {
          const raw = row.data ?? {};
          await db.monsters.put({
            ...(raw as Monster),
            id: row.id,
            campaignId: row.campaign_id,
            name: row.name || raw.name || 'Criatura',
            size: raw.size ?? 'Médio',
            type: raw.type ?? 'Criatura',
            alignment: raw.alignment ?? 'Imparcial',
            armorClass: raw.armorClass ?? 12,
            hpMax: raw.hpMax ?? 15,
            hpFormula: raw.hpFormula ?? '2d8+6',
            speed: raw.speed ?? '9 m',
            abilities: raw.abilities ?? { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
            challengeRating: raw.challengeRating ?? '1',
            traits: Array.isArray(raw.traits) ? raw.traits : [],
            actions: Array.isArray(raw.actions) ? raw.actions : [],
            tokenColor: raw.tokenColor ?? '#B83E3A',
            avatarBlobId: existing?.avatarBlobId,
            updatedAt: remoteUpdatedAt,
          });
        }
      },
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'rulebooks' },
      async (change) => {
        if (change.eventType === 'DELETE') {
          const oldRow = change.old as { id?: string };
          if (oldRow?.id) {
            const existing = await db.pdfBooks.get(oldRow.id);
            await db.pdfBooks.delete(oldRow.id);
            if (existing?.blobId) {
              await db.blobs.delete(existing.blobId).catch(() => {});
            }
          }
          return;
        }
        const row = change.new as {
          id?: string;
          campaign_id?: string;
          title?: string;
          file_name?: string;
          file_url?: string;
          file_path?: string;
          created_at?: string;
        };
        if (!row?.id || !row.campaign_id || !row.file_url) return;
        const existing = await db.pdfBooks.get(row.id);
        await db.pdfBooks.put({
          id: row.id,
          campaignId: row.campaign_id,
          title: row.title || row.file_name || 'Livro PDF',
          fileName: row.file_name || 'livro.pdf',
          fileSize: existing?.fileSize ?? 0,
          pageCount: existing?.pageCount ?? 1,
          blobId: existing?.blobId ?? `pdf-cache-${row.id}`,
          fileUrl: row.file_url,
          filePath: row.file_path || '',
          lastPage: existing?.lastPage ?? 1,
          addedAt: existing?.addedAt ?? (row.created_at ? new Date(row.created_at).getTime() : Date.now()),
        });
      },
    )
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        globalChannelSubscribed = true;
        useSyncStatusStore.getState().markSynced();
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        globalChannelSubscribed = false;
        useSyncStatusStore
          .getState()
          .setStatus(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'reconnecting');
      }
    });

  globalChannel = channel;
}

/**
 * Inicializa o SyncManager global (PC <-> Mobile):
 * - Realtime em campaigns, characters, monsters e rulebooks
 * - Listeners de ciclo de vida mobile (visibilitychange, pageshow, focus, online)
 * - Flush automático do Outbox offline + catch-up silencioso
 */
export function startGlobalSyncManager(
  getContext: () => { campaignId: string | null; isPlayerRole: boolean },
): () => void {
  activeCampaignGetter = getContext;

  if (!isSupabaseConfigured || !supabase) {
    useSyncStatusStore.getState().setStatus('offline');
    return () => {};
  }

  createGlobalRealtimeChannel();
  void flushSyncOutbox().then(() => {
    const ctx = activeCampaignGetter();
    return pullFullStateFromSupabase({
      activeCampaignId: ctx.campaignId,
      isPlayerRole: ctx.isPlayerRole,
    });
  });

  let resumeTimer: number | null = null;
  const handleAppResume = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      useSyncStatusStore.getState().setStatus('offline');
      return;
    }

    if (resumeTimer) window.clearTimeout(resumeTimer);
    resumeTimer = window.setTimeout(() => {
      resumeTimer = null;
      if (!globalChannelSubscribed) {
        createGlobalRealtimeChannel();
      }
      void flushSyncOutbox().then(() => {
        const ctx = activeCampaignGetter();
        return pullFullStateFromSupabase({
          activeCampaignId: ctx.campaignId,
          isPlayerRole: ctx.isPlayerRole,
        });
      });
    }, 300);
  };

  const handleOffline = () => {
    useSyncStatusStore.getState().setStatus('offline');
  };

  if (!globalListenersAttached && typeof window !== 'undefined' && typeof document !== 'undefined') {
    globalListenersAttached = true;
    document.addEventListener('visibilitychange', handleAppResume);
    window.addEventListener('pageshow', handleAppResume);
    window.addEventListener('focus', handleAppResume);
    window.addEventListener('online', handleAppResume);
    window.addEventListener('offline', handleOffline);
  }

  return () => {
    if (resumeTimer) window.clearTimeout(resumeTimer);
    if (globalListenersAttached && typeof window !== 'undefined' && typeof document !== 'undefined') {
      globalListenersAttached = false;
      document.removeEventListener('visibilitychange', handleAppResume);
      window.removeEventListener('pageshow', handleAppResume);
      window.removeEventListener('focus', handleAppResume);
      window.removeEventListener('online', handleAppResume);
      window.removeEventListener('offline', handleOffline);
    }
    if (globalChannel && supabase) {
      void supabase.removeChannel(globalChannel).catch(() => {});
      globalChannel = null;
      globalChannelSubscribed = false;
    }
  };
}
