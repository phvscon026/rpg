import { useState } from 'react';
import { motion } from 'framer-motion';
import { Dices, ShieldCheck } from 'lucide-react';
import { Card, TAP_FEEDBACK } from '../../components/ui';
import {
  ABILITY_LABELS,
  ABILITY_ORDER,
  formatModifier,
  getAbilityModifier,
  getEffectiveProficiencyBonus,
  getEffectiveSavingThrowBonus,
  sanitizeSignedIntInput,
} from '../../lib/dnd5e';
import type { AbilityKey, Character } from '../../types';

interface AttributesPanelProps {
  character: Character;
  onPatch: (patch: Partial<Character>) => void;
  onQuickRoll?: (label: string, modifier: number) => void;
}

export function AttributesPanel({ character, onPatch, onQuickRoll }: AttributesPanelProps) {
  const {
    bonus: profBonus,
    autoBonus: autoProfBonus,
    isManual: isProfManual,
  } = getEffectiveProficiencyBonus(character.level, character.customProficiencyBonus);

  const [editingProf, setEditingProf] = useState(false);
  const [profDraft, setProfDraft] = useState('');

  const [editingSaveKey, setEditingSaveKey] = useState<AbilityKey | null>(null);
  const [saveDraft, setSaveDraft] = useState('');

  function handleAbilityChange(key: AbilityKey, rawValue: string) {
    const parsed = Math.max(1, Math.min(30, parseInt(rawValue, 10) || 10));
    onPatch({
      abilities: {
        ...character.abilities,
        [key]: parsed,
      },
    });
  }

  function startEditingProf() {
    setEditingProf(true);
    setProfDraft(formatModifier(profBonus));
  }

  function cancelEditingProf() {
    setEditingProf(false);
    setProfDraft('');
  }

  function commitEditingProf() {
    const cleaned = profDraft.trim();
    setEditingProf(false);
    setProfDraft('');

    if (cleaned === '') {
      if (character.customProficiencyBonus !== null && character.customProficiencyBonus !== undefined) {
        onPatch({ customProficiencyBonus: null });
      }
      return;
    }
    if (cleaned === '+' || cleaned === '-') return;

    const parsed = parseInt(cleaned, 10);
    if (!Number.isFinite(parsed)) return;

    const clamped = Math.max(-99, Math.min(99, parsed));
    if (clamped === autoProfBonus) {
      if (character.customProficiencyBonus !== null && character.customProficiencyBonus !== undefined) {
        onPatch({ customProficiencyBonus: null });
      }
      return;
    }
    onPatch({ customProficiencyBonus: clamped });
  }

  function toggleSaveProficiency(key: AbilityKey) {
    onPatch({
      savingThrowProficiencies: {
        ...character.savingThrowProficiencies,
        [key]: !character.savingThrowProficiencies?.[key],
      },
    });
  }

  function startEditingSave(key: AbilityKey, currentBonus: number) {
    setEditingSaveKey(key);
    setSaveDraft(formatModifier(currentBonus));
  }

  function cancelEditingSave() {
    setEditingSaveKey(null);
    setSaveDraft('');
  }

  function commitEditingSave(key: AbilityKey, autoSaveBonus: number) {
    const cleaned = saveDraft.trim();
    setEditingSaveKey(null);
    setSaveDraft('');

    const nextOverrides: Partial<Record<AbilityKey, number>> = {
      ...(character.savingThrowOverrides ?? {}),
    };

    if (cleaned === '') {
      if (key in nextOverrides) {
        delete nextOverrides[key];
        onPatch({ savingThrowOverrides: nextOverrides });
      }
      return;
    }
    if (cleaned === '+' || cleaned === '-') return;

    const parsed = parseInt(cleaned, 10);
    if (!Number.isFinite(parsed)) return;

    const clamped = Math.max(-99, Math.min(99, parsed));
    if (clamped === autoSaveBonus) {
      if (key in nextOverrides) {
        delete nextOverrides[key];
        onPatch({ savingThrowOverrides: nextOverrides });
      }
      return;
    }

    nextOverrides[key] = clamped;
    onPatch({ savingThrowOverrides: nextOverrides });
  }

  return (
    <Card className="p-3.5 sm:p-4 space-y-4">
      {/* Cabeçalho: Atributos + Bônus de Proficiência Editável */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-subtle pb-2.5">
        <h3 className="text-[11px] font-bold uppercase tracking-widest text-ink-secondary">
          Atributos & Salvaguardas
        </h3>

        <div className="flex items-center gap-2">
          <span className="text-xs text-ink-secondary font-medium">Bônus de Proficiência</span>
          {editingProf ? (
            <input
              type="text"
              inputMode="text"
              autoFocus
              aria-label="Editar Bônus de Proficiência"
              value={profDraft}
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => setProfDraft(sanitizeSignedIntInput(e.target.value))}
              onBlur={commitEditingProf}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitEditingProf();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  cancelEditingProf();
                }
              }}
              placeholder={formatModifier(autoProfBonus)}
              className="w-14 h-7 px-2 rounded bg-inset border border-brass text-right text-xs font-bold text-ink tabular-stat focus:outline-none"
            />
          ) : (
            <button
              type="button"
              onClick={startEditingProf}
              title={
                isProfManual
                  ? `Valor manual (automático Nv. ${character.level}: ${formatModifier(autoProfBonus)} — apague para voltar ao automático)`
                  : `Calculado pelo Nv. ${character.level} — clique para digitar manualmente`
              }
              aria-label={`Bônus de Proficiência: ${formatModifier(profBonus)}. Clique para editar.`}
              className={`min-w-12 h-7 px-2 rounded bg-brass-soft text-brass text-xs font-bold tabular-stat inline-flex items-center justify-center gap-1 cursor-text border transition-colors ${
                isProfManual
                  ? 'border-dashed border-copper'
                  : 'border-brass/60 hover:border-brass'
              }`}
            >
              {isProfManual && (
                <span className="w-1.5 h-1.5 rounded-full bg-copper shrink-0" aria-hidden="true" />
              )}
              <span>{formatModifier(profBonus)}</span>
            </button>
          )}
        </div>
      </div>

      {/* Grade dos 6 Atributos */}
      <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
        {ABILITY_ORDER.map((key) => {
          const score = character.abilities[key];
          const mod = getAbilityModifier(score);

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
            </div>
          );
        })}
      </div>

      {/* Bloco Consolidado de Salvaguardas (Testes de Resistência) */}
      <div className="space-y-2 pt-3 border-t border-subtle">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-secondary">
          <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
            <ShieldCheck className="w-3.5 h-3.5 text-brass" />
            Salvaguardas
          </span>
          <span className="text-[11px] text-ink-muted">
            Toque no nome para proficiência ou no número para editar
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {ABILITY_ORDER.map((key) => {
            const score = character.abilities[key];
            const isProf = Boolean(character.savingThrowProficiencies?.[key]);
            const customBonus = character.savingThrowOverrides?.[key];
            const { bonus, autoBonus, isManual } = getEffectiveSavingThrowBonus(
              score,
              profBonus,
              isProf,
              customBonus,
            );
            const isEditing = editingSaveKey === key;

            return (
              <div
                key={key}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-md bg-inset hover:bg-elevated border border-subtle transition-colors"
              >
                {/* Lado esquerdo: alterna proficiência na salvaguarda */}
                <motion.button
                  type="button"
                  whileTap={TAP_FEEDBACK}
                  onClick={() => toggleSaveProficiency(key)}
                  title={`Alternar proficiência em salvaguarda de ${ABILITY_LABELS[key].full}`}
                  className="flex-1 min-w-0 flex items-center gap-2 py-0.5 text-left cursor-pointer"
                >
                  <span
                    className={`w-3.5 h-3.5 rounded-sm border shrink-0 transition-colors ${
                      isProf
                        ? 'bg-brass border-brass-hover'
                        : 'border-strong bg-surface'
                    }`}
                  />
                  <span className="text-xs sm:text-sm font-medium text-ink truncate">
                    {ABILITY_LABELS[key].full}
                  </span>
                </motion.button>

                {/* Lado direito: rolagem rápida + valor editável inline */}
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
                        onQuickRoll(`Salvaguarda: ${ABILITY_LABELS[key].full}`, bonus);
                      }}
                      title={`Rolar 1d20 ${formatModifier(bonus)} (${ABILITY_LABELS[key].full})`}
                      aria-label={`Rolar salvaguarda de ${ABILITY_LABELS[key].full}`}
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
                      aria-label={`Editar salvaguarda de ${ABILITY_LABELS[key].full}`}
                      value={saveDraft}
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) => setSaveDraft(sanitizeSignedIntInput(e.target.value))}
                      onBlur={() => commitEditingSave(key, autoBonus)}
                      onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          commitEditingSave(key, autoBonus);
                        } else if (e.key === 'Escape') {
                          e.preventDefault();
                          cancelEditingSave();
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
                        startEditingSave(key, bonus);
                      }}
                      title={
                        isManual
                          ? `Valor manual (automático: ${formatModifier(autoBonus)} — apague para voltar ao automático)`
                          : 'Clique para digitar um bônus manual'
                      }
                      aria-label={`Salvaguarda de ${ABILITY_LABELS[key].full}: ${formatModifier(bonus)}. Clique para editar.`}
                      className={`w-14 h-7 px-2 rounded text-right text-sm font-bold tabular-stat inline-flex items-center justify-end gap-1 cursor-text transition-colors border ${
                        isProf
                          ? 'bg-brass-soft text-brass hover:border-brass'
                          : 'bg-surface/60 text-ink-secondary hover:text-ink hover:border-strong'
                      } ${isManual ? 'border-dashed border-copper' : 'border-transparent'}`}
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
    </Card>
  );
}
