import type { MonsterReviewItem, MonsterSize } from '../../shared/monsterExtractionTypes';
import { saveBlob } from '../db/database';
import { ABILITY_LABELS, formatModifier } from './dnd5e';
import type { CreatureSize, Monster } from '../types';

const SIZE_TO_PT: Record<MonsterSize, CreatureSize> = {
  tiny: 'Miúdo',
  small: 'Pequeno',
  medium: 'Médio',
  large: 'Grande',
  huge: 'Enorme',
  gargantuan: 'Imenso',
};

function formatSpeed(speed: MonsterReviewItem['speed']): string {
  const parts: string[] = [];
  if (speed.walk) parts.push(speed.walk);
  if (speed.fly) parts.push(`voo ${speed.fly}${speed.hover ? ' (pairar)' : ''}`);
  if (speed.swim) parts.push(`natação ${speed.swim}`);
  if (speed.climb) parts.push(`escalada ${speed.climb}`);
  if (speed.burrow) parts.push(`escavação ${speed.burrow}`);
  return parts.join(', ') || '9 m';
}

export async function mapReviewItemToMonster(
  item: MonsterReviewItem,
  campaignId: string,
): Promise<Monster> {
  let avatarBlobId: string | undefined;
  if (item.tokenUrl && item.tokenUrl.startsWith('/uploads/')) {
    try {
      const res = await fetch(item.tokenUrl);
      if (res.ok) {
        const blob = await res.blob();
        avatarBlobId = await saveBlob(blob);
      }
    } catch {
      // ignora se imagem não estiver acessível
    }
  }

  const savingThrows = item.savingThrows
    .map((s) => `${ABILITY_LABELS[s.ability].short} ${formatModifier(s.bonus)}`)
    .join(', ');

  const skills = item.skills
    .map((s) => `${s.name} ${formatModifier(s.bonus)}`)
    .join(', ');

  return {
    id: `mon-${crypto.randomUUID().slice(0, 8)}`,
    campaignId,
    name: item.name || 'Monstro Sem Nome',
    size: SIZE_TO_PT[item.size] ?? 'Médio',
    type: item.type || 'Criatura',
    alignment: item.alignment || 'Imparcial',
    armorClass: item.armorClass.value || 10,
    armorDesc: item.armorClass.note || undefined,
    hpMax: Math.max(1, item.hitPoints.average || 10),
    hpFormula: item.hitPoints.formula || `${Math.max(1, item.hitPoints.average || 10)}`,
    speed: formatSpeed(item.speed),
    abilities: { ...item.abilities },
    savingThrows: savingThrows || undefined,
    skills: skills || undefined,
    damageResistances: item.damageResistances.join(', ') || undefined,
    damageImmunities: item.damageImmunities.join(', ') || undefined,
    conditionImmunities: item.conditionImmunities.join(', ') || undefined,
    senses: item.senses.join(', ') || undefined,
    languages: item.languages.join(', ') || undefined,
    challengeRating: item.challengeRating.cr || '1',
    xp: item.challengeRating.xp || undefined,
    traits: item.traits.map((t) => ({
      id: crypto.randomUUID(),
      name: t.name,
      description: t.description,
    })),
    actions: item.actions.map((a) => ({
      id: crypto.randomUUID(),
      name: a.name,
      description: a.description,
    })),
    bonusActions: item.bonusActions.map((b) => ({
      id: crypto.randomUUID(),
      name: b.name,
      description: b.description,
    })),
    reactions: item.reactions.map((r) => ({
      id: crypto.randomUUID(),
      name: r.name,
      description: r.description,
    })),
    legendaryActions: item.legendaryActions.items.map((l) => ({
      id: crypto.randomUUID(),
      name: l.name,
      description: l.description,
    })),
    avatarBlobId,
    tokenColor: '#ef4444',
    updatedAt: Date.now(),
  };
}
