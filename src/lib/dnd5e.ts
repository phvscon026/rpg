import type { AbilityKey, ConditionName, ProficiencyLevel } from '../types';

export const ABILITY_LABELS: Record<AbilityKey, { short: string; full: string }> = {
  str: { short: 'FOR', full: 'Força' },
  dex: { short: 'DES', full: 'Destreza' },
  con: { short: 'CON', full: 'Constituição' },
  int: { short: 'INT', full: 'Inteligência' },
  wis: { short: 'SAB', full: 'Sabedoria' },
  cha: { short: 'CAR', full: 'Carisma' },
};

export const ABILITY_ORDER: AbilityKey[] = ['str', 'dex', 'con', 'int', 'wis', 'cha'];

export interface SkillDefinition {
  id: string;
  name: string;
  ability: AbilityKey;
}

/** Todas as 18 perícias oficiais de D&D 5e em ordem alfabética (PT-BR) */
export const DND5E_SKILLS: SkillDefinition[] = [
  { id: 'acrobatics', name: 'Acrobacia', ability: 'dex' },
  { id: 'arcana', name: 'Arcanismo', ability: 'int' },
  { id: 'athletics', name: 'Atletismo', ability: 'str' },
  { id: 'performance', name: 'Atuação', ability: 'cha' },
  { id: 'deception', name: 'Enganação', ability: 'cha' },
  { id: 'stealth', name: 'Furtividade', ability: 'dex' },
  { id: 'history', name: 'História', ability: 'int' },
  { id: 'intimidation', name: 'Intimidação', ability: 'cha' },
  { id: 'insight', name: 'Intuição', ability: 'wis' },
  { id: 'investigation', name: 'Investigação', ability: 'int' },
  { id: 'animal_handling', name: 'Lidar com Animais', ability: 'wis' },
  { id: 'medicine', name: 'Medicina', ability: 'wis' },
  { id: 'nature', name: 'Natureza', ability: 'int' },
  { id: 'perception', name: 'Percepção', ability: 'wis' },
  { id: 'persuasion', name: 'Persuasão', ability: 'cha' },
  { id: 'sleight_of_hand', name: 'Prestidigitação', ability: 'dex' },
  { id: 'religion', name: 'Religião', ability: 'int' },
  { id: 'survival', name: 'Sobrevivência', ability: 'wis' },
];

export const ALL_CONDITIONS: ConditionName[] = [
  'Concentrando',
  'Caído',
  'Envenenado',
  'Agarrado',
  'Amedrontado',
  'Atordoado',
  'Cego',
  'Enfeitiçado',
  'Exaustão',
  'Incapacitado',
  'Inconsciente',
  'Invisível',
  'Paralisado',
  'Petrificado',
  'Restrito',
  'Surdo',
];

export function getAbilityModifier(score: number): number {
  return Math.floor((score - 10) / 2);
}

export function formatModifier(mod: number): string {
  return mod >= 0 ? `+${mod}` : `${mod}`;
}

export function getProficiencyBonus(level: number): number {
  if (level <= 4) return 2;
  if (level <= 8) return 3;
  if (level <= 12) return 4;
  if (level <= 16) return 5;
  return 6;
}

export function getEffectiveProficiencyBonus(
  level: number,
  customProficiencyBonus?: number | null,
): { bonus: number; autoBonus: number; isManual: boolean } {
  const autoBonus = getProficiencyBonus(level);
  const isManual =
    typeof customProficiencyBonus === 'number' && Number.isFinite(customProficiencyBonus);
  return {
    bonus: isManual ? customProficiencyBonus : autoBonus,
    autoBonus,
    isManual,
  };
}

export function getEffectiveSavingThrowBonus(
  abilityScore: number,
  proficiencyBonus: number,
  proficient: boolean,
  customBonus?: number | null,
): { bonus: number; autoBonus: number; isManual: boolean } {
  const autoBonus = getAbilityModifier(abilityScore) + (proficient ? proficiencyBonus : 0);
  const isManual = typeof customBonus === 'number' && Number.isFinite(customBonus);
  return {
    bonus: isManual ? customBonus : autoBonus,
    autoBonus,
    isManual,
  };
}

export function getSkillBonus(
  abilityScore: number,
  proficiencyBonus: number,
  level: ProficiencyLevel = 'none',
): number {
  const base = getAbilityModifier(abilityScore);
  if (level === 'proficient') return base + proficiencyBonus;
  if (level === 'expertise') return base + proficiencyBonus * 2;
  return base;
}

export function getEffectiveSkillBonus(
  abilityScore: number,
  proficiencyBonus: number,
  level: ProficiencyLevel = 'none',
  customBonus?: number | null,
): { bonus: number; autoBonus: number; isManual: boolean } {
  const autoBonus = getSkillBonus(abilityScore, proficiencyBonus, level);
  const isManual = typeof customBonus === 'number' && Number.isFinite(customBonus);
  return {
    bonus: isManual ? customBonus : autoBonus,
    autoBonus,
    isManual,
  };
}

/** Normaliza Inspiração de boolean/number/unknown (retrocompatível com fichas antigas) */
export function normalizeInspiration(value: unknown): number {
  if (value === true) return 1;
  if (value === false || value === null || value === undefined) return 0;
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(99, Math.floor(num)));
}

/** Sanitiza entrada de inteiro assinado (-99 a +99) para inputs inline */
export function sanitizeSignedIntInput(raw: string): string {
  const trimmed = raw.replace(/\s+/g, '');
  if (!trimmed) return '';
  const sign = trimmed[0] === '-' || trimmed[0] === '+' ? trimmed[0] : '';
  const digits = trimmed.slice(sign ? 1 : 0).replace(/\D/g, '').slice(0, 2);
  return `${sign}${digits}`;
}
