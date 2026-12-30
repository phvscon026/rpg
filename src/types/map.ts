import type { ConditionName } from './character';

export type TokenSize = 'tiny' | 'small' | 'medium' | 'large' | 'huge' | 'gargantuan';

export interface MapDrawingStroke {
  id: string;
  kind: 'freehand' | 'circle' | 'line';
  color: string;
  strokeWidth: number;
  points: Array<{ x: number; y: number }>;
}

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
  /** URL relativa do token físico no servidor (/uploads/tokens/...) */
  imageUrl?: string;
  /** PV rápido (uso exclusivo do Mestre para monstros/NPCs — nunca exibido em /mesa) */
  hpCurrent?: number;
  hpMax?: number;
  conditions: ConditionName[];
  hidden: boolean;
}

export interface TacticalMapData {
  id: string;
  campaignId: string;
  name: string;
  imageBlobId?: string;
  /** URL relativa da imagem de fundo no servidor (/uploads/maps/...), nunca Base64 */
  imageUrl?: string;
  width: number;
  height: number;
  gridEnabled: boolean;
  gridSize: number; // px por quadrado (5 pés / 1,5m)
  gridOffsetX?: number;
  gridOffsetY?: number;
  gridOpacity: number; // 0..1
  gridColor: string;
  snapToGrid?: boolean;
  fogEnabled: boolean;
  fogMaskBlobId?: string; // PNG com área revelada/oculta
  tokens: MapToken[];
  drawings?: MapDrawingStroke[];
  updatedAt: number;
}
