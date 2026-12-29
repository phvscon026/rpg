import { z } from 'zod';

export const MonsterSizeSchema = z.enum([
  'tiny',
  'small',
  'medium',
  'large',
  'huge',
  'gargantuan',
]);

export const MonsterAbilityKeySchema = z.enum([
  'str',
  'dex',
  'con',
  'int',
  'wis',
  'cha',
]);

export const MonsterAttackTypeSchema = z.enum([
  'none',
  'melee_weapon',
  'ranged_weapon',
  'melee_or_ranged',
  'melee_spell',
  'ranged_spell',
]);

const NamedEntrySchema = z
  .object({
    name: z.string(),
    description: z.string(),
  })
  .strict();

const MonsterActionEntrySchema = z
  .object({
    name: z.string(),
    description: z.string(),
    attackType: MonsterAttackTypeSchema,
    toHit: z.number().int(),
    damageDice: z.string(),
    damageType: z.string(),
  })
  .strict();

export const ExtractedMonsterSchema = z
  .object({
    name: z.string(),
    size: MonsterSizeSchema,
    type: z.string(),
    alignment: z.string(),
    armorClass: z
      .object({
        value: z.number().int(),
        note: z.string(),
      })
      .strict(),
    hitPoints: z
      .object({
        average: z.number().int(),
        formula: z.string(),
      })
      .strict(),
    speed: z
      .object({
        walk: z.string(),
        fly: z.string(),
        swim: z.string(),
        climb: z.string(),
        burrow: z.string(),
        hover: z.boolean(),
      })
      .strict(),
    abilities: z
      .object({
        str: z.number().int(),
        dex: z.number().int(),
        con: z.number().int(),
        int: z.number().int(),
        wis: z.number().int(),
        cha: z.number().int(),
      })
      .strict(),
    savingThrows: z.array(
      z
        .object({
          ability: MonsterAbilityKeySchema,
          bonus: z.number().int(),
        })
        .strict(),
    ),
    skills: z.array(
      z
        .object({
          name: z.string(),
          bonus: z.number().int(),
        })
        .strict(),
    ),
    damageVulnerabilities: z.array(z.string()),
    damageResistances: z.array(z.string()),
    damageImmunities: z.array(z.string()),
    conditionImmunities: z.array(z.string()),
    senses: z.array(z.string()),
    languages: z.array(z.string()),
    challengeRating: z
      .object({
        cr: z.string(),
        xp: z.number().int(),
      })
      .strict(),
    traits: z.array(NamedEntrySchema),
    actions: z.array(MonsterActionEntrySchema),
    bonusActions: z.array(NamedEntrySchema),
    reactions: z.array(NamedEntrySchema),
    legendaryActions: z
      .object({
        intro: z.string(),
        items: z.array(NamedEntrySchema),
      })
      .strict(),
    isTruncated: z.boolean(),
  })
  .strict();

export const MonsterExtractionResponseSchema = z
  .object({
    monsters: z.array(ExtractedMonsterSchema),
  })
  .strict();

export type MonsterSize = z.infer<typeof MonsterSizeSchema>;
export type MonsterAbilityKey = z.infer<typeof MonsterAbilityKeySchema>;
export type MonsterAttackType = z.infer<typeof MonsterAttackTypeSchema>;
export type ExtractedMonster = z.infer<typeof ExtractedMonsterSchema>;
export type MonsterExtractionResponse = z.infer<typeof MonsterExtractionResponseSchema>;

export type MonsterReviewStatus = 'pending' | 'approved' | 'discarded';

export interface MonsterReviewItem extends ExtractedMonster {
  id: string;
  sourcePdfId: string;
  sourcePage: number;
  /** Sempre URL relativa de arquivo salvo em disco (nunca Base64). */
  tokenUrl: string;
  status: MonsterReviewStatus;
}

export function getAbilityModifier(score: number): number {
  return Math.floor((score - 10) / 2);
}

export function getGridSizeFromMonsterSize(size: MonsterSize): number {
  switch (size) {
    case 'tiny':
    case 'small':
    case 'medium':
      return 1;
    case 'large':
      return 2;
    case 'huge':
      return 3;
    case 'gargantuan':
      return 4;
  }
}
