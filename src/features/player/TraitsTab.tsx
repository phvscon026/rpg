import { generateUUID } from '../../utils/uuid';
import { useState } from 'react';
import { Minus, Plus, Star, Trash2 } from 'lucide-react';
import { Badge, Button, Input, Modal, TextArea } from '../../components/ui';
import type { Character, CharacterTrait } from '../../types';

interface TraitsTabProps {
  character: Character;
  onPatch: (patch: Partial<Character>) => void;
}

export function TraitsTab({ character, onPatch }: TraitsTabProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [name, setName] = useState('');
  const [source, setSource] = useState('Classe');
  const [description, setDescription] = useState('');
  const [usesMax, setUsesMax] = useState('');

  function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    const maxNum = usesMax ? Math.max(0, parseInt(usesMax, 10) || 0) : undefined;
    const item: CharacterTrait = {
      id: generateUUID(),
      name: name.trim(),
      source: source.trim() || 'Classe',
      description: description.trim(),
      usesMax: maxNum && maxNum > 0 ? maxNum : undefined,
      usesRemaining: maxNum && maxNum > 0 ? maxNum : undefined,
    };
    onPatch({ traits: [...character.traits, item] });
    setName('');
    setDescription('');
    setUsesMax('');
    setModalOpen(false);
  }

  function changeUses(id: string, delta: number) {
    const updated = character.traits.map((t) => {
      if (t.id !== id || t.usesMax === undefined) return t;
      const cur = t.usesRemaining ?? t.usesMax;
      return { ...t, usesRemaining: Math.max(0, Math.min(t.usesMax, cur + delta)) };
    });
    onPatch({ traits: updated });
  }

  function removeTrait(id: string) {
    onPatch({ traits: character.traits.filter((t) => t.id !== id) });
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h4 className="text-[11px] font-bold uppercase tracking-widest text-ink-secondary">
          Características & Traços ({character.traits.length})
        </h4>
        <Button
          variant="primary"
          size="sm"
          icon={<Plus className="w-4 h-4" />}
          onClick={() => setModalOpen(true)}
        >
          Novo Traço
        </Button>
      </div>

      {character.traits.length === 0 ? (
        <div className="p-6 rounded-md bg-inset border border-dashed border-strong text-center text-sm text-ink-secondary">
          Nenhuma característica adicionada.
        </div>
      ) : (
        <div className="space-y-2.5">
          {character.traits.map((trait) => (
            <div
              key={trait.id}
              className="p-3.5 rounded-md bg-inset border border-subtle space-y-2"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Star className="w-4 h-4 text-brass shrink-0" />
                  <span className="font-bold text-ink">{trait.name}</span>
                  <Badge variant="neutral">{trait.source}</Badge>
                </div>
                <button
                  type="button"
                  onClick={() => removeTrait(trait.id)}
                  aria-label="Remover traço"
                  className="p-1 rounded text-ink-muted hover:text-[#E88A87] hover:bg-crimson-soft cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>

              {trait.description && (
                <p className="text-xs text-ink-secondary leading-relaxed">{trait.description}</p>
              )}

              {trait.usesMax !== undefined && (
                <div className="flex items-center justify-between pt-2 border-t border-subtle">
                  <span className="text-xs text-ink-secondary">Usos disponíveis</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => changeUses(trait.id, -1)}
                      className="w-7 h-7 rounded bg-elevated hover:bg-[#2C2823] border border-strong flex items-center justify-center text-ink cursor-pointer"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <span className="text-sm font-bold text-brass tabular-stat min-w-[3.5rem] text-center">
                      {trait.usesRemaining ?? trait.usesMax} / {trait.usesMax}
                    </span>
                    <button
                      type="button"
                      onClick={() => changeUses(trait.id, 1)}
                      className="w-7 h-7 rounded bg-elevated hover:bg-[#2C2823] border border-strong flex items-center justify-center text-ink cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="p-3.5 rounded-md bg-inset border border-subtle space-y-2">
        <TextArea
          label="Proficiências & Idiomas"
          rows={3}
          value={character.proficienciesAndLanguages}
          onChange={(e) => onPatch({ proficienciesAndLanguages: e.target.value })}
          placeholder="Armaduras, armas, ferramentas e idiomas..."
        />
      </div>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Nova Característica / Traço" size="sm">
        <form onSubmit={handleAdd} className="space-y-3">
          <Input
            label="Nome"
            placeholder="Ex: Surto de Ação"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            autoFocus
          />
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Origem"
              placeholder="Classe, Raça, Talento..."
              value={source}
              onChange={(e) => setSource(e.target.value)}
            />
            <Input
              label="Usos máximos (opcional)"
              type="number"
              min={0}
              placeholder="Ex: 1"
              value={usesMax}
              onChange={(e) => setUsesMax(e.target.value)}
            />
          </div>
          <TextArea
            label="Descrição"
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setModalOpen(false)}>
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
