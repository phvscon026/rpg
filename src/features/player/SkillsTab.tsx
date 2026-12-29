import { motion } from 'framer-motion';
import { TAP_FEEDBACK } from '../../components/ui';
import {
  ABILITY_LABELS,
  DND5E_SKILLS,
  formatModifier,
  getProficiencyBonus,
  getSkillBonus,
} from '../../lib/dnd5e';
import type { Character, ProficiencyLevel } from '../../types';

interface SkillsTabProps {
  character: Character;
  onPatch: (patch: Partial<Character>) => void;
}

const NEXT_PROF: Record<ProficiencyLevel, ProficiencyLevel> = {
  none: 'proficient',
  proficient: 'expertise',
  expertise: 'none',
};

export function SkillsTab({ character, onPatch }: SkillsTabProps) {
  const profBonus = getProficiencyBonus(character.level);

  function cycleSkill(skillId: string) {
    const current: ProficiencyLevel = character.skills[skillId] ?? 'none';
    const next = NEXT_PROF[current];
    onPatch({
      skills: {
        ...character.skills,
        [skillId]: next,
      },
    });
  }

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between text-xs text-ink-secondary px-1">
        <span>Toque em uma perícia para alternar proficiência</span>
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-sm bg-brass inline-block" /> Prof.
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-sm bg-mineral inline-block" /> Espec.
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {DND5E_SKILLS.map((skill) => {
          const level: ProficiencyLevel = character.skills[skill.id] ?? 'none';
          const bonus = getSkillBonus(character.abilities[skill.ability], profBonus, level);

          return (
            <motion.button
              key={skill.id}
              type="button"
              whileTap={TAP_FEEDBACK}
              onClick={() => cycleSkill(skill.id)}
              className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-md bg-inset hover:bg-elevated border border-subtle transition-colors text-left cursor-pointer"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className={`w-3.5 h-3.5 rounded-sm border shrink-0 flex items-center justify-center ${
                    level === 'expertise'
                      ? 'bg-mineral border-[#8FB7D4]'
                      : level === 'proficient'
                        ? 'bg-brass border-brass-hover'
                        : 'border-strong bg-surface'
                  }`}
                >
                  {level === 'expertise' && <span className="w-1.5 h-1.5 rounded-xs bg-ink" />}
                </span>
                <span className="text-sm font-medium text-ink truncate">{skill.name}</span>
                <span className="text-[11px] text-ink-muted uppercase font-mono">
                  {ABILITY_LABELS[skill.ability].short}
                </span>
              </div>

              <span
                className={`text-sm font-bold tabular-stat px-2 py-0.5 rounded ${
                  level === 'expertise'
                    ? 'bg-mineral-soft text-[#8FB7D4]'
                    : level === 'proficient'
                      ? 'bg-brass-soft text-brass'
                      : 'text-ink-secondary'
                }`}
              >
                {formatModifier(bonus)}
              </span>
            </motion.button>
          );
        })}
      </div>
    </div>
  );
}
