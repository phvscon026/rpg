import { normalizeInspiration } from './dnd5e';
import type { AbilityKey, Character, ConditionName, ProficiencyLevel } from '../types';

export interface SyncedCharacterPayload {
  id: string;
  name: string;
  race: string;
  className: string;
  level: number;
  hpCurrent: number;
  hpMax: number;
  hpTemp: number;
  armorClass: number;
  inspiration?: number;
  customProficiencyBonus?: number | null;
  savingThrowProficiencies?: Record<AbilityKey, boolean>;
  savingThrowOverrides?: Partial<Record<AbilityKey, number>>;
  conditions: ConditionName[];
  skills?: Record<string, ProficiencyLevel>;
  skillOverrides?: Record<string, number>;
  avatarColor: string;
  /** URL pública do avatar/token no Supabase Storage (nunca Base64) */
  avatarUrl?: string;
}

export interface RoomPlayerEntry {
  characterId: string;
  socketId: string;
  socketCount?: number;
  character: SyncedCharacterPayload;
  connectedAt: number;
}

export interface SessionLeavePayload {
  roomCode?: string | null;
  campaignId?: string | null;
  characterId?: string | null;
}

export async function buildSyncPayload(character: Character): Promise<SyncedCharacterPayload> {
  return {
    id: character.id,
    name: character.name,
    race: character.race,
    className: character.className,
    level: character.level,
    hpCurrent: character.hpCurrent,
    hpMax: character.hpMax,
    hpTemp: character.hpTemp,
    armorClass: character.armorClass,
    inspiration: normalizeInspiration(character.inspiration),
    customProficiencyBonus: character.customProficiencyBonus ?? null,
    savingThrowProficiencies: character.savingThrowProficiencies,
    savingThrowOverrides: character.savingThrowOverrides,
    conditions: character.conditions,
    skills: character.skills,
    skillOverrides: character.skillOverrides,
    avatarColor: character.avatarColor,
    avatarUrl: character.tokenUrl || character.avatarUrl || undefined,
  };
}
