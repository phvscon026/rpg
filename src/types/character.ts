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

export interface CharacterSyncMeta {
  linkedCampaignIds: string[];
  lastSyncedAt: string | null;
  pendingSync: boolean;
  pendingAvatarSync: boolean;
  pendingPdfSync: boolean;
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
  /** URL relativa do avatar no servidor local (/uploads/avatars/...), nunca Base64 */
  avatarUrl?: string;
  avatarColor: string;
  /** Token personalizado gerado para o Mapa Tático (PNG em ./data/uploads/tokens/) */
  tokenBlobId?: string;
  tokenUrl?: string;
  tokenSize?: 'tiny' | 'small' | 'medium' | 'large' | 'huge' | 'gargantuan';
  inspiration: number;

  /** Campos oficiais D&D 5e — Página 1 (Cabeçalho, Personalidade, Notas) */
  playerName?: string;
  alignment?: string;
  experiencePoints?: number;
  attacksNotes?: string;
  equipmentNotes?: string;
  personalityTraits?: string;
  ideals?: string;
  bonds?: string;
  flaws?: string;

  /** Campos oficiais D&D 5e — Página 2 (História & Aparência) */
  age?: string;
  height?: string;
  weight?: string;
  eyes?: string;
  skin?: string;
  hair?: string;
  portraitBlobId?: string;
  portraitUrl?: string;
  appearanceDescription?: string;
  alliesAndOrganizations?: string;
  organizationName?: string;
  organizationSymbolBlobId?: string;
  organizationSymbolUrl?: string;
  backstory?: string;
  additionalTraits?: string;
  treasure?: string;

  /** Campos oficiais D&D 5e — Página 3 (Conjuração) */
  spellcastingClass?: string;
  customSpellSaveDc?: number | null;
  customSpellAttackBonus?: number | null;

  /** PDF de ficha vinculado (IndexedDB offline e/ou URL relativa no servidor local) */
  pdfSheetBlobId?: string;
  pdfSheetUrl?: string;
  pdfSheetFileName?: string;

  abilities: Record<AbilityKey, number>;
  /** Bônus de proficiência manual (null/undefined usa o cálculo automático pelo nível) */
  customProficiencyBonus?: number | null;
  savingThrowProficiencies: Record<AbilityKey, boolean>;
  /** Bônus manuais por salvaguarda (sobrescreve o cálculo automático quando definido) */
  savingThrowOverrides?: Partial<Record<AbilityKey, number>>;
  skills: Record<string, ProficiencyLevel>;
  /** Bônus manuais por perícia (sobrescreve o cálculo automático quando definido) */
  skillOverrides?: Record<string, number>;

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
