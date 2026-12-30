import { generateUUID } from '../../utils/uuid';
import { useState } from 'react';
import { Plus, Sword, Trash2 } from 'lucide-react';
import { Button, Input, Modal, TextArea } from '../../components/ui';
import type { Character, CharacterAttack } from '../../types';

interface ActionsTabProps {
  character: Character;
  onPatch: (patch: Partial<Character>) => void;
}

export function ActionsTab({ character, onPatch }: ActionsTabProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [name, setName] = useState('');
  const [attackBonus, setAttackBonus] = useState('+5');
  const [damage, setDamage] = useState('1d8 + 3');
  const [damageType, setDamageType] = useState('Cortante');
  const [range, setRange] = useState('1,5 m');
  const [notes, setNotes] = useState('');

  function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    const item: CharacterAttack = {
      id: generateUUID(),
      name: name.trim(),
      attackBonus: attackBonus.trim() || '+0',
      damage: damage.trim() || '1d4',
      damageType: damageType.trim() || 'Contundente',
      range: range.trim() || undefined,
      notes: notes.trim() || undefined,
    };
    onPatch({ attacks: [...character.attacks, item] });
    setName('');
    setNotes('');
    setModalOpen(false);
  }

  function handleRemove(id: string) {
    onPatch({ attacks: character.attacks.filter((a) => a.id !== id) });
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h4 className="text-[11px] font-bold uppercase tracking-widest text-ink-secondary">
          Ataques & Ações ({character.attacks.length})
        </h4>
        <Button
          variant="primary"
          size="sm"
          icon={<Plus className="w-4 h-4" />}
          onClick={() => setModalOpen(true)}
        >
          Novo Ataque
        </Button>
      </div>

      {character.attacks.length === 0 ? (
        <div className="p-6 rounded-md bg-inset border border-dashed border-strong text-center text-sm text-ink-secondary">
          Nenhum ataque cadastrado. Adicione armas ou ações de combate acima.
        </div>
      ) : (
        <div className="space-y-2.5">
          {character.attacks.map((atk) => (
            <div
              key={atk.id}
              className="p-3.5 rounded-md bg-inset border border-subtle space-y-2"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Sword className="w-4 h-4 text-brass shrink-0" />
                  <span className="font-bold text-ink truncate">{atk.name}</span>
                  {atk.range && (
                    <span className="text-xs text-ink-secondary shrink-0 tabular-stat">
                      ({atk.range})
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => handleRemove(atk.id)}
                  aria-label="Remover ataque"
                  className="p-1 rounded text-ink-muted hover:text-[#E88A87] hover:bg-crimson-soft cursor-pointer transition-colors"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-1 rounded bg-brass-soft border border-brass text-xs font-bold text-brass tabular-stat">
                  Acerto: {atk.attackBonus}
                </span>
                <span className="px-2.5 py-1 rounded bg-crimson-soft border border-crimson text-xs font-bold text-[#E88A87] tabular-stat">
                  Dano: {atk.damage} {atk.damageType}
                </span>
              </div>

              {atk.notes && (
                <p className="text-xs text-ink-secondary leading-relaxed">{atk.notes}</p>
              )}
            </div>
          ))}
        </div>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Adicionar Ataque / Ação" size="sm">
        <form onSubmit={handleAdd} className="space-y-3">
          <Input
            label="Nome da Arma ou Ação"
            placeholder="Ex: Arco Longo"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            autoFocus
          />
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Bônus de Ataque"
              placeholder="+6"
              value={attackBonus}
              onChange={(e) => setAttackBonus(e.target.value)}
            />
            <Input
              label="Alcance"
              placeholder="1,5 m ou 45/180 m"
              value={range}
              onChange={(e) => setRange(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Dano"
              placeholder="1d8 + 3"
              value={damage}
              onChange={(e) => setDamage(e.target.value)}
            />
            <Input
              label="Tipo de Dano"
              placeholder="Perfurante"
              value={damageType}
              onChange={(e) => setDamageType(e.target.value)}
            />
          </div>
          <TextArea
            label="Observações (opcional)"
            rows={2}
            placeholder="Propriedades, efeito adicional, etc."
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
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
