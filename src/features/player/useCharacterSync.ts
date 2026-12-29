import { db } from '../../db/database';
import type { Character } from '../../types';

type SyncListener = (character: Character) => void;
const listeners = new Set<SyncListener>();

export function registerCharacterSyncListener(fn: SyncListener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export async function updateCharacter(
  character: Character,
  patch: Partial<Character>,
): Promise<Character> {
  const updated: Character = {
    ...character,
    ...patch,
    updatedAt: Date.now(),
  };
  await db.characters.put(updated);
  listeners.forEach((fn) => fn(updated));
  return updated;
}

export function createBlankCharacter(campaignId: string, name: string): Character {
  const now = Date.now();
  return {
    id: `char-${crypto.randomUUID().slice(0, 8)}`,
    campaignId,
    name,
    race: 'Humano',
    className: 'Guerreiro',
    level: 1,
    avatarColor: '#38bdf8',
    inspiration: false,
    abilities: { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
    savingThrowProficiencies: {
      str: true,
      dex: false,
      con: true,
      int: false,
      wis: false,
      cha: false,
    },
    skills: { athletics: 'proficient', perception: 'proficient' },
    hpCurrent: 12,
    hpMax: 12,
    hpTemp: 0,
    armorClass: 16,
    initiativeBonus: 0,
    speed: '9 m (30 pés)',
    hitDice: '1d10',
    hitDiceRemaining: 1,
    deathSaves: { successes: 0, failures: 0 },
    conditions: [],
    attacks: [
      {
        id: crypto.randomUUID(),
        name: 'Espada Longa',
        attackBonus: '+4',
        damage: '1d8 + 2',
        damageType: 'Cortante',
        range: '1,5 m',
      },
    ],
    spellSlots: [],
    spells: [],
    currency: { cp: 0, sp: 0, ep: 0, gp: 15, pp: 0 },
    inventory: [],
    traits: [],
    proficienciesAndLanguages: 'Comum.',
    updatedAt: now,
  };
}
