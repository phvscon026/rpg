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
  /** URL pública segura (https:// ou caminho relativo /uploads/...) — nunca Base64 nem javascript: */
  avatarUrl?: string;
  /** Nome do jogador na sessão (opcional, exibido em texto secundário no Escudo do Mestre) */
  playerName?: string;
  /** Timestamp de última atualização para reconciliação Presence + Broadcast + Postgres */
  updatedAt?: number;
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

/**
 * Valida URL de avatar contra protocolos perigosos e bloqueia Base64 (`data:`).
 * Aceita apenas URLs `https://` ou caminhos relativos seguros começando com `/`.
 */
export function sanitizeSafeAvatarUrl(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (/^data:/i.test(trimmed) || /^javascript:/i.test(trimmed) || /^vbscript:/i.test(trimmed)) {
    return undefined;
  }
  if (/^https:\/\//i.test(trimmed) || (trimmed.startsWith('/') && !trimmed.startsWith('//'))) {
    return trimmed;
  }
  return undefined;
}

/** Sanitiza valores essenciais da ficha antes de persistir ou transmitir via Realtime */
export function sanitizeLiveNumber(val: unknown, fallback: number, min = 0, max = 9999): number {
  const num = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

export function sanitizeLiveText(val: unknown, fallback: string, maxLen = 80): string {
  if (typeof val !== 'string') return fallback;
  const cleaned = val.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen);
  return cleaned || fallback;
}

export async function buildSyncPayload(
  character: Character,
  playerName?: string | null,
): Promise<SyncedCharacterPayload> {
  const hpMax = sanitizeLiveNumber(character.hpMax, 10, 1, 9999);
  const hpCurrent = sanitizeLiveNumber(character.hpCurrent, hpMax, 0, 9999);
  const hpTemp = sanitizeLiveNumber(character.hpTemp, 0, 0, 9999);
  const level = sanitizeLiveNumber(character.level, 1, 1, 30);

  return {
    id: character.id,
    name: sanitizeLiveText(character.name, 'Personagem', 80),
    race: sanitizeLiveText(character.race, 'Humano', 60),
    className: sanitizeLiveText(character.className, 'Aventureiro', 60),
    level,
    hpCurrent,
    hpMax,
    hpTemp,
    armorClass: sanitizeLiveNumber(character.armorClass, 10, 1, 99),
    inspiration: normalizeInspiration(character.inspiration),
    customProficiencyBonus: character.customProficiencyBonus ?? null,
    savingThrowProficiencies: character.savingThrowProficiencies,
    savingThrowOverrides: character.savingThrowOverrides,
    conditions: Array.isArray(character.conditions) ? character.conditions : [],
    skills: character.skills,
    skillOverrides: character.skillOverrides,
    avatarColor: character.avatarColor || '#2563EB',
    avatarUrl: sanitizeSafeAvatarUrl(character.avatarUrl || character.tokenUrl),
    playerName: playerName ? sanitizeLiveText(playerName, '', 60) || undefined : undefined,
    updatedAt: character.updatedAt || Date.now(),
  };
}
