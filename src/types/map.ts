import type { ConditionName } from './character';

export type TokenSize = 'small' | 'medium' | 'large' | 'huge' | 'gargantuan';

export interface MapToken {
  id: string;
  label: string;
  kind: 'player' | 'monster' | 'npc';
  sourceId?: string;
  x: number; // coordenadas no espaço do mapa (px)
  y: number;
  size: TokenSize;
  borderColor: string;
  avatarBlobId?: string;
  conditions: ConditionName[];
  hidden: boolean;
}

export interface TacticalMapData {
  id: string;
  campaignId: string;
  name: string;
  imageBlobId?: string;
  width: number;
  height: number;
  gridEnabled: boolean;
  gridSize: number; // px por quadrado (5 pés / 1,5m)
  gridOpacity: number; // 0..1
  gridColor: string;
  fogEnabled: boolean;
  fogMaskBlobId?: string; // PNG com área revelada/oculta
  tokens: MapToken[];
  updatedAt: number;
}
