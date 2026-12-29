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

export const DND5E_SKILLS: SkillDefinition[] = [
  { id: 'acrobatics', name: 'Acrobacia', ability: 'dex' },
  { id: 'animal_handling', name: 'Adestrar Animais', ability: 'wis' },
  { id: 'arcana', name: 'Arcanismo', ability: 'int' },
  { id: 'athletics', name: 'Atletismo', ability: 'str' },
  { id: 'performance', name: 'Atuação', ability: 'cha' },
  { id: 'deception', name: 'Enganação', ability: 'cha' },
  { id: 'stealth', name: 'Furtividade', ability: 'dex' },
  { id: 'history', name: 'História', ability: 'int' },
  { id: 'intimidation', name: 'Intimidação', ability: 'cha' },
  { id: 'insight', name: 'Intuição', ability: 'wis' },
  { id: 'investigation', name: 'Investigação', ability: 'int' },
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
