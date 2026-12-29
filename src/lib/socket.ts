import { io, type Socket } from 'socket.io-client';
import { db } from '../db/database';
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
  avatarDataUrl?: string;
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

let socketInstance: Socket | null = null;

export function getSocket(): Socket {
  if (!socketInstance) {
    socketInstance = io({
      path: '/socket.io',
      autoConnect: true,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
    });
  }
  return socketInstance;
}

export function emitSessionLeave(payload: SessionLeavePayload): void {
  if (!payload.roomCode && !payload.characterId) return;
  const socket = getSocket();
  if (socket.connected) {
    socket.emit('session:leave', {
      roomCode: payload.roomCode ?? undefined,
      campaignId: payload.campaignId ?? undefined,
      characterId: payload.characterId ?? undefined,
    });
  }
}

export function sendBeaconSessionLeave(payload: SessionLeavePayload): void {
  if (!payload.roomCode && !payload.characterId) return;
  const socket = getSocket();
  const body = JSON.stringify({
    roomCode: payload.roomCode ?? undefined,
    campaignId: payload.campaignId ?? undefined,
    characterId: payload.characterId ?? undefined,
    socketId: socket.id ?? undefined,
  });

  if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    const blob = new Blob([body], { type: 'application/json' });
    navigator.sendBeacon('/api/sessions/leave', blob);
  }
  emitSessionLeave(payload);
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

export async function buildSyncPayload(character: Character): Promise<SyncedCharacterPayload> {
  let avatarDataUrl: string | undefined;
  if (character.avatarBlobId) {
    const rec = await db.blobs.get(character.avatarBlobId);
    if (rec && rec.data.size <= 1_500_000) {
      avatarDataUrl = await blobToDataUrl(rec.data);
    }
  }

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
    avatarDataUrl,
  };
}
