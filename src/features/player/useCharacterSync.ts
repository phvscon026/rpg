import { generateUUID } from '../../utils/uuid';
import { db } from '../../db/database';
import { pushCharacterToServer } from '../../lib/bidirectionalSync';
import { markCharacterPendingSync } from '../../lib/characterSyncMeta';
import { normalizeInspiration } from '../../lib/dnd5e';
import type { Character } from '../../types';

type SyncListener = (character: Character) => void;
const listeners = new Set<SyncListener>();

export function registerCharacterSyncListener(fn: SyncListener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * Gera um snapshot normalizado e determinístico de todos os campos editáveis da ficha
 * (ignorando updatedAt) para detectar alterações pendentes com precisão.
 */
export function serializeCharacterSnapshot(character: Character): string {
  const normalized = {
    id: character.id,
    campaignId: character.campaignId,
    name: character.name,
    race: character.race,
    className: character.className,
    subclass: character.subclass ?? '',
    level: character.level,
    background: character.background ?? '',
    avatarBlobId: character.avatarBlobId ?? '',
    avatarColor: character.avatarColor,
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
    spellcastingAbility: character.spellcastingAbility ?? '',
    spellSlots: character.spellSlots,
    spells: character.spells,
    currency: character.currency,
    inventory: character.inventory,
    traits: character.traits,
    proficienciesAndLanguages: character.proficienciesAndLanguages,
  };
  return JSON.stringify(normalized);
}

export async function updateCharacter(
  character: Character,
  patch: Partial<Character>,
): Promise<Character> {
  const updated: Character = {
    ...character,
    ...patch,
    inspiration: normalizeInspiration(
      patch.inspiration !== undefined ? patch.inspiration : character.inspiration,
    ),
    updatedAt: Date.now(),
  };
  await db.characters.put(updated);
  markCharacterPendingSync(updated.id);
  listeners.forEach((fn) => fn(updated));
  return updated;
}

/**
 * Salvamento explícito da ficha do jogador (botão "Salvar Ficha" ou Ctrl+S / Cmd+S).
 * - Modo Offline (!roomCode): grava no IndexedDB e marca pendingSync para sincronizar ao reconectar.
 * - Modo Online (roomCode ativo): envia ficha + anotações + binários pendentes via multipart
 *   (zero Base64) e atualiza o espelho offline local simultaneamente.
 * - Queda de conexão durante sessão: protege localmente com pendingSync = true.
 */
export async function saveCharacterExplicit(
  character: Character,
  options: { roomCode: string | null },
): Promise<{ mode: 'online' | 'offline' | 'offline-fallback'; character: Character }> {
  const normalized: Character = {
    ...character,
    inspiration: normalizeInspiration(character.inspiration),
    updatedAt: Date.now(),
  };

  // 1. Sempre grava localmente no IndexedDB (espelho offline)
  await db.characters.put(normalized);
  try {
    localStorage.setItem(`mesaviva:charSavedAt:${normalized.id}`, String(normalized.updatedAt));
  } catch {
    // Quota localStorage ignorada
  }

  // 2. Modo Offline explícito
  if (!options.roomCode) {
    markCharacterPendingSync(normalized.id);
    return { mode: 'offline', character: normalized };
  }

  // 3. Modo Online: envia para servidor + atualiza espelho offline + Socket.io
  try {
    const synced = await pushCharacterToServer(
      normalized.campaignId,
      normalized,
      options.roomCode,
    );
    return { mode: 'online', character: synced };
  } catch (err) {
    // Se a conexão caiu no meio da sessão (erro de rede), protege localmente para sync futuro
    if (err instanceof TypeError) {
      markCharacterPendingSync(normalized.id);
      return { mode: 'offline-fallback', character: normalized };
    }
    throw err;
  }
}

export function createBlankCharacter(campaignId: string, name: string): Character {
  const now = Date.now();
  return {
    id: `char-${generateUUID().slice(0, 8)}`,
    campaignId,
    name,
    race: 'Humano',
    className: 'Guerreiro',
    level: 1,
    avatarColor: '#38bdf8',
    inspiration: 0,
    abilities: { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
    savingThrowProficiencies: {
      str: true,
      dex: false,
      con: true,
      int: false,
      wis: false,
      cha: false,
    },
    skills: { athletics: 'proficient', perception: 'proficient' },
    hpCurrent: 12,
    hpMax: 12,
    hpTemp: 0,
    armorClass: 16,
    initiativeBonus: 0,
    speed: '9 m (30 pés)',
    hitDice: '1d10',
    hitDiceRemaining: 1,
    deathSaves: { successes: 0, failures: 0 },
    conditions: [],
    attacks: [
      {
        id: generateUUID(),
        name: 'Espada Longa',
        attackBonus: '+4',
        damage: '1d8 + 2',
        damageType: 'Cortante',
        range: '1,5 m',
      },
    ],
    spellSlots: [],
    spells: [],
    currency: { cp: 0, sp: 0, ep: 0, gp: 15, pp: 0 },
    inventory: [],
    traits: [],
    proficienciesAndLanguages: 'Comum.',
    updatedAt: now,
  };
}
