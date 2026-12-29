import { io, type Socket } from 'socket.io-client';
import { db } from '../db/database';
import type { Character, ConditionName } from '../types';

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
  conditions: ConditionName[];
  avatarColor: string;
  avatarDataUrl?: string;
}

export interface RoomPlayerEntry {
  socketId: string;
  character: SyncedCharacterPayload;
  connectedAt: number;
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
    conditions: character.conditions,
    avatarColor: character.avatarColor,
    avatarDataUrl,
  };
}
