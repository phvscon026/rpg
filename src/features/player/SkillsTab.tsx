import { useState } from 'react';
import { motion } from 'framer-motion';
import { Dices, Eye } from 'lucide-react';
import { TAP_FEEDBACK } from '../../components/ui';
import {
  ABILITY_LABELS,
  DND5E_SKILLS,
  formatModifier,
  getEffectiveProficiencyBonus,
  getEffectiveSkillBonus,
  sanitizeSignedIntInput,
} from '../../lib/dnd5e';
import type { Character, ProficiencyLevel } from '../../types';

interface SkillsTabProps {
  character: Character;
  onPatch: (patch: Partial<Character>) => void;
  onQuickRoll?: (label: string, modifier: number) => void;
}

const NEXT_PROF: Record<ProficiencyLevel, ProficiencyLevel> = {
  none: 'proficient',
  proficient: 'expertise',
  expertise: 'none',
};

export function SkillsTab({ character, onPatch, onQuickRoll }: SkillsTabProps) {
  const { bonus: profBonus } = getEffectiveProficiencyBonus(
    character.level,
    character.customProficiencyBonus,
  );
  const [editingSkillId, setEditingSkillId] = useState<string | null>(null);
  const [draftValue, setDraftValue] = useState('');

  const perceptionLevel: ProficiencyLevel = character.skills?.perception ?? 'none';
  const { bonus: effectivePerceptionBonus } = getEffectiveSkillBonus(
    character.abilities.wis,
    profBonus,
    perceptionLevel,
    character.skillOverrides?.perception,
  );
  const passivePerception = 10 + effectivePerceptionBonus;

  function cycleSkill(skillId: string) {
    const current: ProficiencyLevel = character.skills?.[skillId] ?? 'none';
    const next = NEXT_PROF[current];
    onPatch({
      skills: {
        ...character.skills,
        [skillId]: next,
      },
    });
  }

  function startEditing(skillId: string, currentEffectiveBonus: number) {
    setEditingSkillId(skillId);
    setDraftValue(formatModifier(currentEffectiveBonus));
  }

  function cancelEditing() {
    setEditingSkillId(null);
    setDraftValue('');
  }

  function commitEditing(skillId: string, autoBonus: number) {
    const cleaned = draftValue.trim();
    setEditingSkillId(null);
    setDraftValue('');

    const currentOverrides = { ...(character.skillOverrides ?? {}) };

    // Campo apagado -> volta ao cálculo automático
    if (cleaned === '') {
      if (skillId in currentOverrides) {
        delete currentOverrides[skillId];
        onPatch({ skillOverrides: currentOverrides });
      }
      return;
    }

    // Sinal isolado sem número -> cancela
    if (cleaned === '+' || cleaned === '-') {
      return;
    }

    const parsed = parseInt(cleaned, 10);
    if (!Number.isFinite(parsed)) {
      return;
    }

    const clamped = Math.max(-99, Math.min(99, parsed));

    // Se o valor digitado for igual ao cálculo automático, limpa o override
    if (clamped === autoBonus) {
      if (skillId in currentOverrides) {
        delete currentOverrides[skillId];
        onPatch({ skillOverrides: currentOverrides });
      }
      return;
    }

    currentOverrides[skillId] = clamped;
    onPatch({ skillOverrides: currentOverrides });
  }

  return (
    <div className="space-y-3">
      {/* Orientação + Percepção Passiva + Legenda */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-secondary px-1">
        <span>Toque na perícia para alternar proficiência ou no número para digitar o bônus</span>
        <div className="flex flex-wrap items-center gap-3">
          <span
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-inset border border-subtle text-ink font-semibold tabular-stat"
            title={`10 + Percepção (${formatModifier(effectivePerceptionBonus)})`}
          >
            <Eye className="w-3.5 h-3.5 text-brass" />
            <span>Percepção Passiva</span>
            <span className="text-brass font-bold">{passivePerception}</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-sm bg-brass inline-block" /> Prof.
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-sm bg-mineral inline-block" /> Espec.
          </span>
        </div>
      </div>

      {/* Lista completa das 18 perícias oficiais de D&D 5e em ordem alfabética */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {DND5E_SKILLS.map((skill) => {
          const level: ProficiencyLevel = character.skills?.[skill.id] ?? 'none';
          const customBonus = character.skillOverrides?.[skill.id];
          const { bonus, autoBonus, isManual } = getEffectiveSkillBonus(
            character.abilities[skill.ability],
            profBonus,
            level,
            customBonus,
          );
          const isEditing = editingSkillId === skill.id;

          return (
            <div
              key={skill.id}
              className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-md bg-inset hover:bg-elevated border border-subtle transition-colors"
            >
              {/* Lado esquerdo: alterna proficiência */}
              <motion.button
                type="button"
                whileTap={TAP_FEEDBACK}
                onClick={() => cycleSkill(skill.id)}
                className="flex-1 min-w-0 flex items-center gap-2.5 py-0.5 text-left cursor-pointer"
              >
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
                <span className="text-[11px] text-ink-muted uppercase font-mono shrink-0">
                  {ABILITY_LABELS[skill.ability].short}
                </span>
              </motion.button>

              {/* Lado direito: rolagem rápida + bônus numérico editável inline */}
              <div
                className="shrink-0 flex items-center gap-1.5"
                onClick={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
              >
                {onQuickRoll && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onQuickRoll(`Perícia: ${skill.name}`, bonus);
                    }}
                    title={`Rolar 1d20 ${formatModifier(bonus)} (${skill.name})`}
                    aria-label={`Rolar perícia ${skill.name}`}
                    className="w-7 h-7 rounded bg-surface/70 hover:bg-brass-soft border border-subtle hover:border-brass text-ink-muted hover:text-brass flex items-center justify-center cursor-pointer transition-colors"
                  >
                    <Dices className="w-3.5 h-3.5" />
                  </button>
                )}

                {isEditing ? (
                  <input
                    type="text"
                    inputMode="text"
                    autoFocus
                    aria-label={`Editar bônus de ${skill.name}`}
                    value={draftValue}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) => setDraftValue(sanitizeSignedIntInput(e.target.value))}
                    onBlur={() => commitEditing(skill.id, autoBonus)}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        commitEditing(skill.id, autoBonus);
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        cancelEditing();
                      }
                    }}
                    placeholder={formatModifier(autoBonus)}
                    className="w-14 h-7 px-2 rounded bg-surface border border-brass text-right text-sm font-bold text-ink tabular-stat focus:outline-none"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      startEditing(skill.id, bonus);
                    }}
                    title={
                      isManual
                        ? `Valor manual (automático: ${formatModifier(autoBonus)} — apague para voltar ao automático)`
                        : 'Clique para digitar um bônus manual'
                    }
                    aria-label={`Bônus de ${skill.name}: ${formatModifier(bonus)}. Clique para editar.`}
                    className={`w-14 h-7 px-2 rounded text-right text-sm font-bold tabular-stat inline-flex items-center justify-end gap-1 cursor-text transition-colors ${
                      level === 'expertise'
                        ? 'bg-mineral-soft text-[#8FB7D4] hover:border-[#8FB7D4]'
                        : level === 'proficient'
                          ? 'bg-brass-soft text-brass hover:border-brass'
                          : 'bg-surface/60 text-ink-secondary hover:text-ink hover:border-strong'
                    } border ${
                      isManual ? 'border-dashed border-copper' : 'border-transparent'
                    }`}
                  >
                    {isManual && (
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-copper shrink-0"
                        aria-hidden="true"
                      />
                    )}
                    <span>{formatModifier(bonus)}</span>
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
