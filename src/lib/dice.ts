import { generateUUID } from '../utils/uuid';
export type DieSides = 4 | 6 | 8 | 10 | 12 | 20 | 100;

export interface DiceRollResult {
  id: string;
  formula: string;
  sides: DieSides;
  count: number;
  modifier: number;
  rolls: number[];
  total: number;
  timestamp: number;
  isCrit?: boolean;
  isFumble?: boolean;
}

export function rollDice(sides: DieSides, count = 1, modifier = 0): DiceRollResult {
  const safeCount = Math.max(1, Math.min(20, Math.floor(count)));
  const rolls: number[] = [];
  for (let i = 0; i < safeCount; i++) {
    rolls.push(Math.floor(Math.random() * sides) + 1);
  }
  const sum = rolls.reduce((acc, n) => acc + n, 0);
  const total = sum + modifier;
  const modText = modifier === 0 ? '' : modifier > 0 ? ` + ${modifier}` : ` - ${Math.abs(modifier)}`;
  return {
    id: generateUUID(),
    formula: `${safeCount}d${sides}${modText}`,
    sides,
    count: safeCount,
    modifier,
    rolls,
    total,
    timestamp: Date.now(),
    isCrit: sides === 20 && safeCount === 1 && rolls[0] === 20,
    isFumble: sides === 20 && safeCount === 1 && rolls[0] === 1,
  };
}
