import type { ConditionName } from './character';

export type CombatantKind = 'player' | 'monster' | 'npc';

export interface Combatant {
  id: string;
  kind: CombatantKind;
  sourceId?: string; // characterId ou monsterId
  name: string;
  initiative: number;
  hpCurrent: number;
  hpMax: number;
  hpTemp: number;
  armorClass: number;
  conditions: ConditionName[];
  hidden?: boolean;
  avatarBlobId?: string;
  color: string;
}

export interface CombatSession {
  id: string;
  campaignId: string;
  active: boolean;
  round: number;
  turnIndex: number;
  combatants: Combatant[];
  updatedAt: number;
}
