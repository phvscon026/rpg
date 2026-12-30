import { generateUUID } from '../../utils/uuid';
import { useState } from 'react';
import { motion } from 'framer-motion';
import { Flame, Plus, Sparkles, Trash2 } from 'lucide-react';
import { Badge, Button, Input, Modal, TAP_FEEDBACK, TextArea } from '../../components/ui';
import {
  ABILITY_LABELS,
  formatModifier,
  getAbilityModifier,
  getProficiencyBonus,
} from '../../lib/dnd5e';
import type { AbilityKey, Character, CharacterSpell } from '../../types';

interface SpellsTabProps {
  character: Character;
  onPatch: (patch: Partial<Character>) => void;
}

export function SpellsTab({ character, onPatch }: SpellsTabProps) {
  const [spellModalOpen, setSpellModalOpen] = useState(false);
  const [slotModalOpen, setSlotModalOpen] = useState(false);
  const [newSlotLevel, setNewSlotLevel] = useState(1);
  const [newSlotMax, setNewSlotMax] = useState(2);

  const [name, setName] = useState('');
  const [level, setLevel] = useState(1);
  const [castingTime, setCastingTime] = useState('1 ação');
  const [range, setRange] = useState('9 m');
  const [duration, setDuration] = useState('Instantânea');
  const [concentration, setConcentration] = useState(false);
  const [description, setDescription] = useState('');

  const profBonus = getProficiencyBonus(character.level);
  const castAbility: AbilityKey | undefined = character.spellcastingAbility;
  const castMod = castAbility ? getAbilityModifier(character.abilities[castAbility]) : null;
  const spellSaveDc = castMod !== null ? 8 + profBonus + castMod : null;
  const spellAttack = castMod !== null ? profBonus + castMod : null;

  function toggleSlot(slotLevel: number, index: number) {
    const next = character.spellSlots.map((pool) => {
      if (pool.level !== slotLevel) return pool;
      const nextUsed = index < pool.used ? index : index + 1;
      return { ...pool, used: Math.max(0, Math.min(pool.max, nextUsed)) };
    });
    onPatch({ spellSlots: next });
  }

  function handleSaveSlotPool(e: React.FormEvent) {
    e.preventDefault();
    const exists = character.spellSlots.some((s) => s.level === newSlotLevel);
    const updated = exists
      ? character.spellSlots.map((s) =>
          s.level === newSlotLevel
            ? { ...s, max: newSlotMax, used: Math.min(s.used, newSlotMax) }
            : s,
        )
      : [...character.spellSlots, { level: newSlotLevel, max: newSlotMax, used: 0 }].sort(
          (a, b) => a.level - b.level,
        );
    onPatch({ spellSlots: updated.filter((s) => s.max > 0) });
    setSlotModalOpen(false);
  }

  function handleAddSpell(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    const item: CharacterSpell = {
      id: generateUUID(),
      name: name.trim(),
      level,
      castingTime: castingTime.trim() || undefined,
      range: range.trim() || undefined,
      duration: duration.trim() || undefined,
      concentration,
      prepared: true,
      description: description.trim(),
    };
    onPatch({ spells: [...character.spells, item] });
    setName('');
    setDescription('');
    setConcentration(false);
    setSpellModalOpen(false);
  }

  function handleRemoveSpell(id: string) {
    onPatch({ spells: character.spells.filter((s) => s.id !== id) });
  }

  const groupedLevels = Array.from(new Set(character.spells.map((s) => s.level))).sort(
    (a, b) => a - b,
  );

  return (
    <div className="space-y-4">
      <div className="p-3.5 rounded-md bg-inset border border-subtle flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="text-xs text-ink-secondary">Atributo de Conjuração:</span>
          <select
            value={castAbility ?? ''}
            onChange={(e) =>
              onPatch({
                spellcastingAbility: (e.target.value || undefined) as AbilityKey | undefined,
              })
            }
            className="h-8 rounded-md bg-surface border border-strong px-2 text-xs font-semibold text-ink"
          >
            <option value="">Nenhum</option>
            {(['int', 'wis', 'cha'] as AbilityKey[]).map((k) => (
              <option key={k} value={k}>
                {ABILITY_LABELS[k].full}
              </option>
            ))}
          </select>
        </div>

        {spellSaveDc !== null && spellAttack !== null && (
          <div className="flex items-center gap-2.5 text-xs tabular-stat">
            <span className="px-2.5 py-1 rounded bg-brass-soft border border-brass text-brass font-bold">
              CD {spellSaveDc}
            </span>
            <span className="px-2.5 py-1 rounded bg-mineral-soft border border-mineral text-[#8FB7D4] font-bold">
              Ataque {formatModifier(spellAttack)}
            </span>
          </div>
        )}
      </div>

      {/* Espaços de Magia com marcação de tinta */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h4 className="text-[11px] font-bold uppercase tracking-widest text-ink-secondary">
            Espaços de Magia (Toque para gastar/recuperar)
          </h4>
          <Button variant="secondary" size="sm" onClick={() => setSlotModalOpen(true)}>
            Configurar Slots
          </Button>
        </div>

        {character.spellSlots.length === 0 ? (
          <p className="text-xs text-ink-muted px-1">
            Nenhum espaço de magia configurado. Clique em "Configurar Slots" para adicionar.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {character.spellSlots.map((pool) => {
              const remaining = pool.max - pool.used;
              return (
                <div
                  key={pool.level}
                  className="p-3 rounded-md bg-inset border border-subtle flex items-center justify-between gap-3"
                >
                  <div>
                    <span className="text-sm font-bold text-ink">{pool.level}º Círculo</span>
                    <span className="text-xs text-ink-secondary block tabular-stat">
                      {remaining}/{pool.max} disponíveis
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5 justify-end">
                    {Array.from({ length: pool.max }).map((_, idx) => {
                      const spent = idx < pool.used;
                      return (
                        <motion.button
                          key={idx}
                          type="button"
                          whileTap={TAP_FEEDBACK}
                          onClick={() => toggleSlot(pool.level, idx)}
                          aria-label={`Espaço ${idx + 1} do ${pool.level}º círculo`}
                          className={`w-7 h-7 rounded border flex items-center justify-center transition-colors cursor-pointer ${
                            spent
                              ? 'bg-surface border-subtle text-ink-muted'
                              : 'bg-mineral-soft border-mineral text-[#8FB7D4]'
                          }`}
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                        </motion.button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Lista de Magias */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h4 className="text-[11px] font-bold uppercase tracking-widest text-ink-secondary">
            Magias Conhecidas / Preparadas ({character.spells.length})
          </h4>
          <Button
            variant="primary"
            size="sm"
            icon={<Plus className="w-4 h-4" />}
            onClick={() => setSpellModalOpen(true)}
          >
            Nova Magia
          </Button>
        </div>

        {groupedLevels.length === 0 ? (
          <div className="p-6 rounded-md bg-inset border border-dashed border-strong text-center text-sm text-ink-secondary">
            Nenhuma magia cadastrada.
          </div>
        ) : (
          groupedLevels.map((lvl) => (
            <div key={lvl} className="space-y-2">
              <div className="text-xs font-bold text-brass px-1 uppercase tracking-wider">
                {lvl === 0 ? 'Truques (Nível 0)' : `${lvl}º Círculo`}
              </div>
              {character.spells
                .filter((s) => s.level === lvl)
                .map((spell) => (
                  <div
                    key={spell.id}
                    className="p-3.5 rounded-md bg-inset border border-subtle space-y-1.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-ink">{spell.name}</span>
                        {spell.concentration && (
                          <Badge variant="info">
                            <Flame className="w-3 h-3" /> Conc.
                          </Badge>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveSpell(spell.id)}
                        aria-label="Remover magia"
                        className="p-1 rounded text-ink-muted hover:text-[#E88A87] hover:bg-crimson-soft cursor-pointer transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-ink-secondary">
                      {spell.castingTime && <span>Tempo: {spell.castingTime}</span>}
                      {spell.range && <span>Alcance: {spell.range}</span>}
                      {spell.duration && <span>Duração: {spell.duration}</span>}
                    </div>
                    {spell.description && (
                      <p className="text-xs text-ink-secondary leading-relaxed pt-0.5">
                        {spell.description}
                      </p>
                    )}
                  </div>
                ))}
            </div>
          ))
        )}
      </div>

      <Modal
        open={slotModalOpen}
        onClose={() => setSlotModalOpen(false)}
        title="Configurar Espaços de Magia"
        subtitle="Defina 0 no máximo para remover o círculo."
        size="sm"
      >
        <form onSubmit={handleSaveSlotPool} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Círculo (1 a 9)"
              type="number"
              min={1}
              max={9}
              value={newSlotLevel}
              onChange={(e) => setNewSlotLevel(Math.max(1, Math.min(9, Number(e.target.value) || 1)))}
            />
            <Input
              label="Máximo de Espaços"
              type="number"
              min={0}
              max={10}
              value={newSlotMax}
              onChange={(e) => setNewSlotMax(Math.max(0, Math.min(10, Number(e.target.value) || 0)))}
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setSlotModalOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary">
              Salvar
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={spellModalOpen} onClose={() => setSpellModalOpen(false)} title="Nova Magia" size="sm">
        <form onSubmit={handleAddSpell} className="space-y-3">
          <Input
            label="Nome da Magia"
            placeholder="Ex: Bola de Fogo"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            autoFocus
          />
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Círculo (0 = Truque)"
              type="number"
              min={0}
              max={9}
              value={level}
              onChange={(e) => setLevel(Math.max(0, Math.min(9, Number(e.target.value) || 0)))}
            />
            <Input
              label="Tempo de Conjuração"
              value={castingTime}
              onChange={(e) => setCastingTime(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input label="Alcance" value={range} onChange={(e) => setRange(e.target.value)} />
            <Input label="Duração" value={duration} onChange={(e) => setDuration(e.target.value)} />
          </div>
          <label className="flex items-center gap-2 text-sm text-ink-secondary cursor-pointer">
            <input
              type="checkbox"
              checked={concentration}
              onChange={(e) => setConcentration(e.target.checked)}
              className="accent-brass"
            />
            Requer Concentração
          </label>
          <TextArea
            label="Resumo do Efeito"
            rows={3}
            placeholder="Dano, CD de resistência, efeitos principais..."
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setSpellModalOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary">
              Adicionar
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
