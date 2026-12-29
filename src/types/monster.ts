import type { AbilityKey } from './character';

export type CreatureSize = 'Miúdo' | 'Pequeno' | 'Médio' | 'Grande' | 'Enorme' | 'Imenso';

export interface MonsterAction {
  id: string;
  name: string;
  description: string;
}

export interface Monster {
  id: string;
  campaignId: string;
  name: string;
  size: CreatureSize;
  type: string; // ex: Humanoide (goblinóide), Dragão
  alignment: string;
  armorClass: number;
  armorDesc?: string;
  hpMax: number;
  hpFormula: string;
  speed: string;
  abilities: Record<AbilityKey, number>;
  savingThrows?: string;
  skills?: string;
  damageResistances?: string;
  damageImmunities?: string;
  conditionImmunities?: string;
  senses?: string;
  languages?: string;
  challengeRating: string;
  xp?: number;
  traits: MonsterAction[];
  actions: MonsterAction[];
  bonusActions?: MonsterAction[];
  reactions?: MonsterAction[];
  legendaryActions?: MonsterAction[];
  avatarBlobId?: string;
  tokenColor: string;
  notes?: string;
  updatedAt: number;
}
