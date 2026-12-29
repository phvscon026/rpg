import { motion } from 'framer-motion';
import { ShieldCheck } from 'lucide-react';
import { Card, TAP_FEEDBACK } from '../../components/ui';
import {
  ABILITY_LABELS,
  ABILITY_ORDER,
  formatModifier,
  getAbilityModifier,
  getProficiencyBonus,
} from '../../lib/dnd5e';
import type { AbilityKey, Character } from '../../types';

interface AttributesPanelProps {
  character: Character;
  onPatch: (patch: Partial<Character>) => void;
}

export function AttributesPanel({ character, onPatch }: AttributesPanelProps) {
  const profBonus = getProficiencyBonus(character.level);

  function handleAbilityChange(key: AbilityKey, rawValue: string) {
    const parsed = Math.max(1, Math.min(30, parseInt(rawValue, 10) || 10));
    onPatch({
      abilities: {
        ...character.abilities,
        [key]: parsed,
      },
    });
  }

  function toggleSaveProficiency(key: AbilityKey) {
    onPatch({
      savingThrowProficiencies: {
        ...character.savingThrowProficiencies,
        [key]: !character.savingThrowProficiencies[key],
      },
    });
  }

  return (
    <Card className="p-3.5 sm:p-4 space-y-3">
      <div className="flex items-center justify-between border-b border-subtle pb-2">
        <h3 className="text-[11px] font-bold uppercase tracking-widest text-ink-secondary">
          Atributos & Testes de Resistência
        </h3>
        <span className="text-xs text-brass font-bold tabular-stat">
          Proficiência {formatModifier(profBonus)}
        </span>
      </div>

      <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
        {ABILITY_ORDER.map((key) => {
          const score = character.abilities[key];
          const mod = getAbilityModifier(score);
          const isProf = character.savingThrowProficiencies[key];
          const saveMod = mod + (isProf ? profBonus : 0);

          return (
            <div
              key={key}
              className="rounded-md bg-inset border border-subtle p-2.5 flex flex-col items-center gap-1.5"
            >
              <span className="text-[11px] font-bold tracking-widest text-brass">
                {ABILITY_LABELS[key].short}
              </span>

              <div className="text-2xl font-bold text-ink leading-none tabular-stat">
                {formatModifier(mod)}
              </div>

              <input
                type="number"
                min={1}
                max={30}
                aria-label={ABILITY_LABELS[key].full}
                value={score}
                onChange={(e) => handleAbilityChange(key, e.target.value)}
                className="w-12 h-7 rounded bg-surface border border-strong text-center text-xs font-semibold text-ink tabular-stat focus:outline-none focus:border-brass"
              />

              <motion.button
                type="button"
                whileTap={TAP_FEEDBACK}
                onClick={() => toggleSaveProficiency(key)}
                title={`Alternar proficiência em resistência de ${ABILITY_LABELS[key].full}`}
                className={`w-full mt-0.5 py-1 px-1.5 rounded text-[11px] font-semibold flex items-center justify-center gap-1 border transition-colors cursor-pointer tabular-stat ${
                  isProf
                    ? 'bg-brass-soft border-brass text-brass'
                    : 'bg-surface border-subtle text-ink-secondary hover:text-ink'
                }`}
              >
                <ShieldCheck className="w-3 h-3 shrink-0" />
                <span>TR {formatModifier(saveMod)}</span>
              </motion.button>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
