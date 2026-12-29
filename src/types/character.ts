export type AbilityKey = 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha';

export type ProficiencyLevel = 'none' | 'proficient' | 'expertise';

export type ConditionName =
  | 'Agarrado'
  | 'Amedrontado'
  | 'Atordoado'
  | 'Caído'
  | 'Cego'
  | 'Concentrando'
  | 'Enfeitiçado'
  | 'Envenenado'
  | 'Exaustão'
  | 'Incapacitado'
  | 'Inconsciente'
  | 'Invisível'
  | 'Paralisado'
  | 'Petrificado'
  | 'Restrito'
  | 'Surdo';

export interface CharacterAttack {
  id: string;
  name: string;
  attackBonus: string;
  damage: string;
  damageType: string;
  range?: string;
  notes?: string;
}

export interface SpellSlotPool {
  level: number; // 1..9
  max: number;
  used: number;
}

export interface CharacterSpell {
  id: string;
  name: string;
  level: number; // 0 = truque
  school?: string;
  castingTime?: string;
  range?: string;
  duration?: string;
  concentration?: boolean;
  prepared?: boolean;
  description: string;
}

export interface InventoryItem {
  id: string;
  name: string;
  quantity: number;
  weight?: number;
  equipped?: boolean;
  notes?: string;
}

export interface CharacterTrait {
  id: string;
  name: string;
  source: string; // Raça, Classe, Antecedente, Talento
  description: string;
  usesMax?: number;
  usesRemaining?: number;
}

export interface Character {
  id: string;
  campaignId: string;
  name: string;
  race: string;
  className: string;
  subclass?: string;
  level: number;
  background?: string;
  avatarBlobId?: string;
  avatarColor: string;
  inspiration: boolean;

  abilities: Record<AbilityKey, number>;
  savingThrowProficiencies: Record<AbilityKey, boolean>;
  skills: Record<string, ProficiencyLevel>;

  hpCurrent: number;
  hpMax: number;
  hpTemp: number;
  armorClass: number;
  initiativeBonus?: number; // extra além de DES
  speed: string;
  hitDice: string;
  hitDiceRemaining: number;

  deathSaves: {
    successes: number; // 0..3
    failures: number; // 0..3
  };

  conditions: ConditionName[];
  attacks: CharacterAttack[];

  spellcastingAbility?: AbilityKey;
  spellSlots: SpellSlotPool[];
  spells: CharacterSpell[];

  currency: {
    cp: number;
    sp: number;
    ep: number;
    gp: number;
    pp: number;
  };
  inventory: InventoryItem[];
  traits: CharacterTrait[];
  proficienciesAndLanguages: string;

  updatedAt: number;
}
