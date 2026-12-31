import type { Character } from './character';
import type { CombatSession } from './combat';
import type { TacticalMapData } from './map';
import type { Monster } from './monster';
import type { Note } from './note';
import type { PdfBookmark } from './pdf';

export interface Campaign {
  id: string;
  name: string;
  system: string;
  description?: string;
  activeMapId?: string | null;
  isMapLive?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface StoredBlob {
  id: string;
  mimeType: string;
  data: Blob;
  createdAt: number;
}

export interface CampaignBackupPayload {
  version: 1;
  exportedAt: string;
  campaign: Campaign;
  characters: Character[];
  monsters: Monster[];
  notes: Note[];
  maps: TacticalMapData[];
  pdfBookmarks: PdfBookmark[];
  combats: CombatSession[];
}
