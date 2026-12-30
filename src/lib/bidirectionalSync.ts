import { db, saveBlob } from '../db/database';
import {
  getCharacterSyncMeta,
  markCharacterSynced,
  toEpochMs,
  toIsoTimestamp,
} from './characterSyncMeta';
import { normalizeInspiration } from './dnd5e';
import { buildSyncPayload } from './socket';
import { isSupabaseConfigured } from '../services/supabase/client';
import { broadcastToTable } from '../services/supabase/realtime';
import { deleteAssets, uploadAsset } from '../services/supabase/storage';
import {
  fetchCharacterRemote,
  upsertCharacterRemote,
  type CharacterStoragePaths,
} from '../services/supabase/sync';
import { assetUrl } from '../utils/api';
import type { AbilityKey, Character, Note, ProficiencyLevel } from '../types';

export interface ServerCharacterPayload {
  id: string;
  campaignId?: string;
  name: string;
  race?: string;
  className?: string;
  subclass?: string;
  level?: number;
  background?: string;
  avatarColor?: string;
  avatarUrl?: string;
  tokenUrl?: string;
  portraitUrl?: string;
  organizationSymbolUrl?: string;
  pdfSheetUrl?: string;
  pdfSheetFileName?: string;
  inspiration?: number | boolean;
  abilities?: Record<AbilityKey, number>;
  customProficiencyBonus?: number | null;
  savingThrowProficiencies?: Record<AbilityKey, boolean>;
  savingThrowOverrides?: Partial<Record<AbilityKey, number>>;
  skills?: Record<string, ProficiencyLevel>;
  skillOverrides?: Record<string, number>;
  hpCurrent?: number;
  hpMax?: number;
  hpTemp?: number;
  armorClass?: number;
  initiativeBonus?: number;
  speed?: string;
  hitDice?: string;
  hitDiceRemaining?: number;
  deathSaves?: { successes: number; failures: number };
  conditions?: Character['conditions'];
  attacks?: Character['attacks'];
  spellcastingAbility?: AbilityKey;
  spellSlots?: Character['spellSlots'];
  spells?: Character['spells'];
  currency?: Character['currency'];
  inventory?: Character['inventory'];
  traits?: Character['traits'];
  proficienciesAndLanguages?: string;
  notes?: Note[];
  updatedAt?: number;
  updatedAtIso?: string;
}

export interface SyncConflict {
  campaignId: string;
  characterId: string;
  localCharacter: Character;
  serverCharacter: ServerCharacterPayload;
  lastSyncedAt: string | null;
}

export type SyncResult =
  | { status: 'pushed'; character: Character }
  | { status: 'pulled'; character: Character }
  | { status: 'up-to-date'; character: Character }
  | { status: 'conflict'; character: Character; conflict: SyncConflict }
  | { status: 'offline'; character: Character };

export async function uploadCharacterAvatarToServer(
  character: Character,
  blob: Blob,
): Promise<string | null> {
  const ext = blob.type.includes('webp')
    ? 'webp'
    : blob.type.includes('jpeg') || blob.type.includes('jpg')
      ? 'jpg'
      : 'png';
  const uploaded = await uploadAsset('avatars', blob, `avatar-${character.id}.${ext}`);
  if (!uploaded) return null;
  if (character.avatarUrl && character.avatarUrl !== uploaded.url) {
    await deleteAssets([character.avatarUrl]);
  }
  return uploaded.url;
}

async function cacheRemoteAssetToIndexedDb(url: string, blobId: string): Promise<string | null> {
  try {
    const res = await fetch(assetUrl(url));
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob.size) return null;
    return await saveBlob(blob, blobId);
  } catch {
    return null;
  }
}

/**
 * Envia a ficha local (incluindo anotações + binários pendentes de avatar/PDF para o Supabase Storage)
 * para o Postgres da campanha, preservando o mesmo `character.id` (zero Base64).
 */
export async function pushCharacterToServer(
  campaignId: string,
  localChar: Character,
  roomCode?: string | null,
): Promise<Character> {
  const meta = getCharacterSyncMeta(localChar.id);
  let nextAvatarUrl = localChar.avatarUrl;
  let nextPdfUrl = localChar.pdfSheetUrl;
  const storagePaths: CharacterStoragePaths = {};

  // 1. Reenvia binário de avatar do IndexedDB para Storage se alterado offline ou ainda não enviado
  if (localChar.avatarBlobId && (meta.pendingAvatarSync || !nextAvatarUrl)) {
    const avatarRec = await db.blobs.get(localChar.avatarBlobId);
    if (avatarRec?.data) {
      const uploaded = await uploadAsset('avatars', avatarRec.data, `avatar-${localChar.id}.png`);
      if (uploaded) {
        if (nextAvatarUrl && nextAvatarUrl !== uploaded.url) {
          await deleteAssets([nextAvatarUrl]);
        }
        nextAvatarUrl = uploaded.url;
        storagePaths.avatarPath = uploaded.path;
      }
    }
  }

  // 2. Reenvia binário de PDF do IndexedDB para Storage se editado offline ou ainda não enviado
  if (localChar.pdfSheetBlobId && (meta.pendingPdfSync || !nextPdfUrl)) {
    const pdfRec = await db.blobs.get(localChar.pdfSheetBlobId);
    if (pdfRec?.data) {
      const uploaded = await uploadAsset(
        'sheets',
        pdfRec.data,
        localChar.pdfSheetFileName || `${localChar.name}.pdf`,
      );
      if (uploaded) {
        if (nextPdfUrl && nextPdfUrl !== uploaded.url) {
          await deleteAssets([nextPdfUrl]);
        }
        nextPdfUrl = uploaded.url;
        storagePaths.pdfSheetPath = uploaded.path;
      }
    }
  }

  // 3. Coleta anotações do jogador vinculadas a esta ficha
  const playerNotes = await db.notes.where('characterId').equals(localChar.id).toArray();

  const updatedChar: Character = {
    ...localChar,
    campaignId,
    avatarUrl: nextAvatarUrl,
    pdfSheetUrl: nextPdfUrl,
    inspiration: normalizeInspiration(localChar.inspiration),
    updatedAt: localChar.updatedAt || Date.now(),
  };

  // 4. Upsert estruturado no Postgres (zero Base64)
  const remoteRes = await upsertCharacterRemote({
    campaignId,
    character: updatedChar,
    notes: playerNotes.map((n) => ({ ...n, campaignId })),
    storagePaths,
  });

  const syncedAtIso = toIsoTimestamp(remoteRes?.updatedAtIso ?? updatedChar.updatedAt);

  // 5. Atualiza espelho offline no IndexedDB + metadados de sincronização
  await db.characters.put(updatedChar);
  if (playerNotes.length > 0) {
    await db.notes.bulkPut(playerNotes.map((n) => ({ ...n, campaignId })));
  }
  markCharacterSynced(updatedChar.id, campaignId, syncedAtIso);

  // 6. Notifica Escudo do Mestre / Iniciativa / Mapa em tempo real via Supabase Realtime
  if (roomCode) {
    const syncPayload = await buildSyncPayload(updatedChar);
    await broadcastToTable(roomCode, 'player:sync-character', {
      campaignId,
      character: syncPayload,
    });
  }

  return updatedChar;
}

/**
 * Aplica a versão do Supabase no espelho offline local (IndexedDB + cache de avatar/PDF).
 */
export async function pullCharacterFromServer(
  campaignId: string,
  serverChar: ServerCharacterPayload,
  existingLocal?: Character | null,
): Promise<Character> {
  let avatarBlobId = existingLocal?.avatarBlobId;
  if (serverChar.avatarUrl) {
    const cached = await cacheRemoteAssetToIndexedDb(
      serverChar.avatarUrl,
      existingLocal?.avatarBlobId ?? `sync-avatar-${serverChar.id}`,
    );
    if (cached) avatarBlobId = cached;
  }

  let pdfSheetBlobId = existingLocal?.pdfSheetBlobId;
  if (serverChar.pdfSheetUrl) {
    const cached = await cacheRemoteAssetToIndexedDb(
      serverChar.pdfSheetUrl,
      existingLocal?.pdfSheetBlobId ?? `char-pdf-${serverChar.id}`,
    );
    if (cached) pdfSheetBlobId = cached;
  }

  const merged: Character = {
    id: serverChar.id,
    campaignId,
    name: serverChar.name || existingLocal?.name || 'Personagem',
    race: serverChar.race ?? existingLocal?.race ?? 'Humano',
    className: serverChar.className ?? existingLocal?.className ?? 'Guerreiro',
    subclass: serverChar.subclass ?? existingLocal?.subclass,
    level: serverChar.level ?? existingLocal?.level ?? 1,
    background: serverChar.background ?? existingLocal?.background,
    avatarBlobId,
    avatarUrl: serverChar.avatarUrl || existingLocal?.avatarUrl,
    tokenUrl: serverChar.tokenUrl || existingLocal?.tokenUrl,
    portraitUrl: serverChar.portraitUrl || existingLocal?.portraitUrl,
    organizationSymbolUrl:
      serverChar.organizationSymbolUrl || existingLocal?.organizationSymbolUrl,
    avatarColor: serverChar.avatarColor ?? existingLocal?.avatarColor ?? '#C99A3E',
    inspiration: normalizeInspiration(
      serverChar.inspiration !== undefined ? serverChar.inspiration : existingLocal?.inspiration,
    ),
    pdfSheetBlobId,
    pdfSheetUrl: serverChar.pdfSheetUrl || existingLocal?.pdfSheetUrl,
    pdfSheetFileName: serverChar.pdfSheetFileName || existingLocal?.pdfSheetFileName,
    abilities: serverChar.abilities ??
      existingLocal?.abilities ?? { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    customProficiencyBonus:
      serverChar.customProficiencyBonus !== undefined
        ? serverChar.customProficiencyBonus
        : existingLocal?.customProficiencyBonus ?? null,
    savingThrowProficiencies: serverChar.savingThrowProficiencies ??
      existingLocal?.savingThrowProficiencies ?? {
        str: false,
        dex: false,
        con: false,
        int: false,
        wis: false,
        cha: false,
      },
    savingThrowOverrides:
      serverChar.savingThrowOverrides ?? existingLocal?.savingThrowOverrides,
    skills: serverChar.skills ?? existingLocal?.skills ?? {},
    skillOverrides: serverChar.skillOverrides ?? existingLocal?.skillOverrides,
    hpCurrent: serverChar.hpCurrent ?? existingLocal?.hpCurrent ?? 10,
    hpMax: serverChar.hpMax ?? existingLocal?.hpMax ?? 10,
    hpTemp: serverChar.hpTemp ?? existingLocal?.hpTemp ?? 0,
    armorClass: serverChar.armorClass ?? existingLocal?.armorClass ?? 10,
    initiativeBonus: serverChar.initiativeBonus ?? existingLocal?.initiativeBonus ?? 0,
    speed: serverChar.speed ?? existingLocal?.speed ?? '9 m (30 pés)',
    hitDice: serverChar.hitDice ?? existingLocal?.hitDice ?? '1d8',
    hitDiceRemaining: serverChar.hitDiceRemaining ?? existingLocal?.hitDiceRemaining ?? 1,
    deathSaves: serverChar.deathSaves ?? existingLocal?.deathSaves ?? { successes: 0, failures: 0 },
    conditions: serverChar.conditions ?? existingLocal?.conditions ?? [],
    attacks: serverChar.attacks ?? existingLocal?.attacks ?? [],
    spellcastingAbility: serverChar.spellcastingAbility ?? existingLocal?.spellcastingAbility,
    spellSlots: serverChar.spellSlots ?? existingLocal?.spellSlots ?? [],
    spells: serverChar.spells ?? existingLocal?.spells ?? [],
    currency: serverChar.currency ??
      existingLocal?.currency ?? { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 },
    inventory: serverChar.inventory ?? existingLocal?.inventory ?? [],
    traits: serverChar.traits ?? existingLocal?.traits ?? [],
    proficienciesAndLanguages:
      serverChar.proficienciesAndLanguages ?? existingLocal?.proficienciesAndLanguages ?? '',
    updatedAt: toEpochMs(serverChar.updatedAtIso ?? serverChar.updatedAt) || Date.now(),
  };

  await db.characters.put(merged);

  if (Array.isArray(serverChar.notes) && serverChar.notes.length > 0) {
    await db.notes.bulkPut(
      serverChar.notes.map((n) => ({
        ...n,
        campaignId,
        characterId: merged.id,
      })),
    );
  }

  markCharacterSynced(merged.id, campaignId, toIsoTimestamp(merged.updatedAt));
  return merged;
}

/**
 * Reconciliação inteligente 3-way (Local vs Supabase vs lastSyncedAt):
 * - Supabase não possui a ficha -> Push local -> Supabase.
 * - Caso A: Local editado offline e Supabase inalterado -> Push local -> Supabase.
 * - Caso B: Supabase mais novo e local sem alterações pendentes -> Pull Supabase -> local.
 * - Caso C: Ambos alterados após lastSyncedAt -> Retorna `conflict` para escolha do jogador.
 */
export async function syncCharacterWithServer(
  campaignId: string,
  localChar: Character,
  roomCode?: string | null,
): Promise<SyncResult> {
  if (!campaignId || !isSupabaseConfigured) {
    return { status: 'offline', character: localChar };
  }

  const meta = getCharacterSyncMeta(localChar.id);

  let serverChar: ServerCharacterPayload | null = null;
  try {
    const remote = await fetchCharacterRemote(localChar.id);
    if (remote) {
      serverChar = remote.character as unknown as ServerCharacterPayload;
    }
  } catch {
    return { status: 'offline', character: localChar };
  }

  // Supabase ainda não tem esta ficha -> envia do dispositivo local
  if (!serverChar) {
    const pushed = await pushCharacterToServer(campaignId, localChar, roomCode);
    return { status: 'pushed', character: pushed };
  }

  const lastSyncedMs = toEpochMs(meta.lastSyncedAt);
  const localMs = toEpochMs(localChar.updatedAt);
  const serverMs = toEpochMs(serverChar.updatedAtIso ?? serverChar.updatedAt);

  const localChanged = meta.pendingSync || (lastSyncedMs > 0 && localMs > lastSyncedMs + 1000);
  const serverChanged = lastSyncedMs > 0 ? serverMs > lastSyncedMs + 1000 : serverMs > localMs + 1500;

  // Caso C: Conflito real (ambos lados alterados depois da última sincronização)
  if (localChanged && serverChanged && Math.abs(localMs - serverMs) > 1500) {
    return {
      status: 'conflict',
      character: localChar,
      conflict: {
        campaignId,
        characterId: localChar.id,
        localCharacter: localChar,
        serverCharacter: serverChar,
        lastSyncedAt: meta.lastSyncedAt,
      },
    };
  }

  // Caso A: Alterações locais pendentes -> Push local -> Supabase
  if (localChanged || !meta.linkedCampaignIds.includes(campaignId)) {
    const pushed = await pushCharacterToServer(campaignId, localChar, roomCode);
    return { status: 'pushed', character: pushed };
  }

  // Caso B: Supabase mais recente e local limpo -> Pull Supabase -> local
  if (serverChanged) {
    const pulled = await pullCharacterFromServer(campaignId, serverChar, localChar);
    return { status: 'pulled', character: pulled };
  }

  markCharacterSynced(localChar.id, campaignId, toIsoTimestamp(Math.max(localMs, serverMs)));
  return { status: 'up-to-date', character: localChar };
}
