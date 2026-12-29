import { db, saveBlob } from '../db/database';
import {
  getCharacterSyncMeta,
  markCharacterSynced,
  toEpochMs,
  toIsoTimestamp,
} from './characterSyncMeta';
import { normalizeInspiration } from './dnd5e';
import { buildSyncPayload, getSocket } from './socket';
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
  const formData = new FormData();
  formData.append('file', blob, `avatar-${character.id}.${ext}`);
  formData.append('campaignId', character.campaignId);
  formData.append('name', character.name);

  const res = await fetch(`/api/characters/${encodeURIComponent(character.id)}/avatar`, {
    method: 'POST',
    body: formData,
  });
  if (!res.ok) return null;
  const data = (await res.json().catch(() => null)) as { ok?: boolean; avatarUrl?: string } | null;
  return data?.ok && data.avatarUrl ? data.avatarUrl : null;
}

async function uploadCharacterPdfBlobToServer(
  character: Character,
  blob: Blob,
  fileName: string,
): Promise<string | null> {
  const formData = new FormData();
  formData.append('file', blob, fileName || `${character.name}.pdf`);
  formData.append('campaignId', character.campaignId);
  formData.append('name', character.name);

  const res = await fetch(`/api/characters/${encodeURIComponent(character.id)}/pdf`, {
    method: 'POST',
    body: formData,
  });
  if (!res.ok) return null;
  const data = (await res.json().catch(() => null)) as { ok?: boolean; pdfSheetUrl?: string } | null;
  return data?.ok && data.pdfSheetUrl ? data.pdfSheetUrl : null;
}

async function cacheRemoteAssetToIndexedDb(url: string, blobId: string): Promise<string | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob.size) return null;
    return await saveBlob(blob, blobId);
  } catch {
    return null;
  }
}

export function buildStructuredServerCharacter(character: Character, campaignId: string) {
  return {
    id: character.id,
    campaignId,
    name: character.name,
    race: character.race,
    className: character.className,
    subclass: character.subclass,
    level: character.level,
    background: character.background,
    avatarColor: character.avatarColor,
    avatarUrl: character.avatarUrl ?? '',
    pdfSheetUrl: character.pdfSheetUrl ?? '',
    pdfSheetFileName: character.pdfSheetFileName ?? '',
    inspiration: normalizeInspiration(character.inspiration),
    abilities: character.abilities,
    customProficiencyBonus: character.customProficiencyBonus ?? null,
    savingThrowProficiencies: character.savingThrowProficiencies,
    savingThrowOverrides: character.savingThrowOverrides ?? {},
    skills: character.skills,
    skillOverrides: character.skillOverrides ?? {},
    hpCurrent: character.hpCurrent,
    hpMax: character.hpMax,
    hpTemp: character.hpTemp,
    armorClass: character.armorClass,
    initiativeBonus: character.initiativeBonus ?? 0,
    speed: character.speed,
    hitDice: character.hitDice,
    hitDiceRemaining: character.hitDiceRemaining,
    deathSaves: character.deathSaves,
    conditions: character.conditions,
    attacks: character.attacks,
    spellcastingAbility: character.spellcastingAbility,
    spellSlots: character.spellSlots,
    spells: character.spells,
    currency: character.currency,
    inventory: character.inventory,
    traits: character.traits,
    proficienciesAndLanguages: character.proficienciesAndLanguages,
    updatedAt: character.updatedAt,
    updatedAtIso: toIsoTimestamp(character.updatedAt),
  };
}

/**
 * Envia a ficha local (incluindo anotações + binários pendentes de avatar/PDF via multipart)
 * para o servidor da campanha, preservando o mesmo `character.id` (zero Base64).
 */
export async function pushCharacterToServer(
  campaignId: string,
  localChar: Character,
  roomCode?: string | null,
): Promise<Character> {
  const meta = getCharacterSyncMeta(localChar.id);
  let nextAvatarUrl = localChar.avatarUrl;
  let nextPdfUrl = localChar.pdfSheetUrl;

  // 1. Reenvia binário de avatar do IndexedDB se alterado offline ou ainda não enviado
  if (localChar.avatarBlobId && (meta.pendingAvatarSync || !nextAvatarUrl)) {
    const avatarRec = await db.blobs.get(localChar.avatarBlobId);
    if (avatarRec?.data) {
      const uploaded = await uploadCharacterAvatarToServer(
        { ...localChar, campaignId },
        avatarRec.data,
      );
      if (uploaded) nextAvatarUrl = uploaded;
    }
  }

  // 2. Reenvia binário de PDF do IndexedDB se editado offline ou ainda não enviado
  if (localChar.pdfSheetBlobId && (meta.pendingPdfSync || !nextPdfUrl)) {
    const pdfRec = await db.blobs.get(localChar.pdfSheetBlobId);
    if (pdfRec?.data) {
      const uploaded = await uploadCharacterPdfBlobToServer(
        { ...localChar, campaignId },
        pdfRec.data,
        localChar.pdfSheetFileName || `${localChar.name}.pdf`,
      );
      if (uploaded) nextPdfUrl = uploaded;
    }
  }

  // 3. Coleta anotações do jogador vinculadas a esta ficha
  const playerNotes = await db.notes
    .where('characterId')
    .equals(localChar.id)
    .toArray();

  const updatedChar: Character = {
    ...localChar,
    campaignId,
    avatarUrl: nextAvatarUrl,
    pdfSheetUrl: nextPdfUrl,
    inspiration: normalizeInspiration(localChar.inspiration),
    updatedAt: localChar.updatedAt || Date.now(),
  };

  // 4. Upsert estruturado no servidor (zero Base64)
  const res = await fetch(`/api/campaigns/${encodeURIComponent(campaignId)}/characters/sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      character: buildStructuredServerCharacter(updatedChar, campaignId),
      notes: playerNotes.map((n) => ({ ...n, campaignId })),
    }),
  });

  if (!res.ok) {
    const errBody = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(errBody?.error || `Erro ao sincronizar ficha (HTTP ${res.status}).`);
  }

  const data = (await res.json()) as { ok: boolean; character?: ServerCharacterPayload };
  const syncedAtIso = toIsoTimestamp(data.character?.updatedAtIso ?? updatedChar.updatedAt);

  // 5. Atualiza espelho offline no IndexedDB + metadados de sincronização
  await db.characters.put(updatedChar);
  if (playerNotes.length > 0) {
    await db.notes.bulkPut(playerNotes.map((n) => ({ ...n, campaignId })));
  }
  markCharacterSynced(updatedChar.id, campaignId, syncedAtIso);

  // 6. Notifica Escudo do Mestre / Iniciativa / Mapa em tempo real via Socket.io
  if (roomCode) {
    const socket = getSocket();
    if (socket.connected) {
      const syncPayload = await buildSyncPayload(updatedChar);
      socket.emit('player:sync-character', {
        roomCode,
        campaignId,
        character: syncPayload,
      });
    }
  }

  return updatedChar;
}

/**
 * Aplica a versão do servidor no espelho offline local (IndexedDB + cache de avatar/PDF).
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
 * Reconciliação inteligente 3-way (Local vs Servidor vs lastSyncedAt):
 * - Servidor não possui a ficha -> Push local -> servidor.
 * - Caso A: Local editado offline e servidor inalterado -> Push local -> servidor.
 * - Caso B: Servidor mais novo e local sem alterações pendentes -> Pull servidor -> local.
 * - Caso C: Ambos alterados após lastSyncedAt -> Retorna `conflict` para escolha do jogador.
 */
export async function syncCharacterWithServer(
  campaignId: string,
  localChar: Character,
  roomCode?: string | null,
): Promise<SyncResult> {
  if (!campaignId) {
    return { status: 'offline', character: localChar };
  }

  const meta = getCharacterSyncMeta(localChar.id);

  let serverChar: ServerCharacterPayload | null = null;
  try {
    const res = await fetch(`/api/characters/${encodeURIComponent(localChar.id)}`);
    if (res.status === 404) {
      serverChar = null;
    } else if (!res.ok) {
      return { status: 'offline', character: localChar };
    } else {
      const data = (await res.json()) as { ok?: boolean; character?: ServerCharacterPayload };
      serverChar = data.ok && data.character ? data.character : null;
    }
  } catch {
    return { status: 'offline', character: localChar };
  }

  // Servidor ainda não tem esta ficha -> envia do dispositivo local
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

  // Caso A: Alterações locais pendentes -> Push local -> servidor
  if (localChanged || !meta.linkedCampaignIds.includes(campaignId)) {
    const pushed = await pushCharacterToServer(campaignId, localChar, roomCode);
    return { status: 'pushed', character: pushed };
  }

  // Caso B: Servidor mais recente e local limpo -> Pull servidor -> local
  if (serverChanged) {
    const pulled = await pullCharacterFromServer(campaignId, serverChar, localChar);
    return { status: 'pulled', character: pulled };
  }

  markCharacterSynced(localChar.id, campaignId, toIsoTimestamp(Math.max(localMs, serverMs)));
  return { status: 'up-to-date', character: localChar };
}
