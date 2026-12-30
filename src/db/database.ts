import { generateUUID } from '../utils/uuid';
import Dexie, { type Table } from 'dexie';
import type {
  Campaign,
  Character,
  CombatSession,
  Monster,
  Note,
  PdfBook,
  PdfBookmark,
  StoredBlob,
  TacticalMapData,
} from '../types';

export class MesaVivaDB extends Dexie {
  campaigns!: Table<Campaign, string>;
  characters!: Table<Character, string>;
  monsters!: Table<Monster, string>;
  notes!: Table<Note, string>;
  pdfBooks!: Table<PdfBook, string>;
  pdfBookmarks!: Table<PdfBookmark, string>;
  maps!: Table<TacticalMapData, string>;
  combats!: Table<CombatSession, string>;
  blobs!: Table<StoredBlob, string>;

  constructor() {
    super('MesaVivaRPG_DB');
    this.version(1).stores({
      campaigns: 'id, name, updatedAt',
      characters: 'id, campaignId, name, updatedAt',
      monsters: 'id, campaignId, name, challengeRating, updatedAt',
      notes: 'id, campaignId, ownerRole, characterId, category, updatedAt',
      pdfBooks: 'id, campaignId, title, addedAt',
      pdfBookmarks: 'id, bookId, campaignId, page',
      maps: 'id, campaignId, name, updatedAt',
      combats: 'id, campaignId, updatedAt',
      blobs: 'id, mimeType, createdAt',
    });
  }
}

export const db = new MesaVivaDB();

export async function saveBlob(blob: Blob, id?: string): Promise<string> {
  const blobId = id ?? generateUUID();
  await db.blobs.put({
    id: blobId,
    mimeType: blob.type || 'application/octet-stream',
    data: blob,
    createdAt: Date.now(),
  });
  return blobId;
}

export async function getBlobUrl(blobId?: string): Promise<string | null> {
  if (!blobId) return null;
  const record = await db.blobs.get(blobId);
  if (!record) return null;
  return URL.createObjectURL(record.data);
}
