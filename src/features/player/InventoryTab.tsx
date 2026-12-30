import { generateUUID } from '../../utils/uuid';
import { useState } from 'react';
import { Backpack, Coins, Minus, Plus, Trash2 } from 'lucide-react';
import { Button, Input, Modal } from '../../components/ui';
import type { Character, InventoryItem } from '../../types';

interface InventoryTabProps {
  character: Character;
  onPatch: (patch: Partial<Character>) => void;
}

const CURRENCY_META: { key: keyof Character['currency']; label: string; color: string }[] = [
  { key: 'cp', label: 'PC', color: 'text-[#E59E6E]' },
  { key: 'sp', label: 'PP', color: 'text-ink-secondary' },
  { key: 'ep', label: 'PE', color: 'text-[#8FB7D4]' },
  { key: 'gp', label: 'PO', color: 'text-brass' },
  { key: 'pp', label: 'PL', color: 'text-ink' },
];

export function InventoryTab({ character, onPatch }: InventoryTabProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [name, setName] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [weight, setWeight] = useState('');
  const [notes, setNotes] = useState('');

  const totalWeight = character.inventory.reduce(
    (sum, item) => sum + (item.weight ?? 0) * item.quantity,
    0,
  );

  function updateCurrency(key: keyof Character['currency'], value: string) {
    const parsed = Math.max(0, parseInt(value, 10) || 0);
    onPatch({
      currency: {
        ...character.currency,
        [key]: parsed,
      },
    });
  }

  function changeQty(id: string, delta: number) {
    const updated = character.inventory.map((item) =>
      item.id === id ? { ...item, quantity: Math.max(0, item.quantity + delta) } : item,
    );
    onPatch({ inventory: updated });
  }

  function toggleEquipped(id: string) {
    const updated = character.inventory.map((item) =>
      item.id === id ? { ...item, equipped: !item.equipped } : item,
    );
    onPatch({ inventory: updated });
  }

  function removeItem(id: string) {
    onPatch({ inventory: character.inventory.filter((item) => item.id !== id) });
  }

  function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    const item: InventoryItem = {
      id: generateUUID(),
      name: name.trim(),
      quantity: Math.max(1, quantity),
      weight: weight ? parseFloat(weight) || undefined : undefined,
      notes: notes.trim() || undefined,
      equipped: false,
    };
    onPatch({ inventory: [...character.inventory, item] });
    setName('');
    setQuantity(1);
    setWeight('');
    setNotes('');
    setModalOpen(false);
  }

  return (
    <div className="space-y-4">
      <div className="p-3.5 rounded-md bg-inset border border-subtle space-y-2.5">
        <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-widest text-ink-secondary">
          <Coins className="w-4 h-4 text-brass" />
          <span>Moedas</span>
        </div>
        <div className="grid grid-cols-5 gap-2">
          {CURRENCY_META.map(({ key, label, color }) => (
            <div key={key} className="flex flex-col items-center gap-1">
              <span className={`text-[11px] font-bold font-mono ${color}`}>{label}</span>
              <input
                type="number"
                min={0}
                value={character.currency[key]}
                onChange={(e) => updateCurrency(key, e.target.value)}
                className="w-full h-9 rounded-md bg-surface border border-strong text-center text-sm font-bold text-ink tabular-stat focus:outline-none focus:border-brass"
              />
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-widest text-ink-secondary tabular-stat">
            <Backpack className="w-4 h-4 text-ink-secondary" />
            <span>
              Equipamentos ({character.inventory.length}) • {totalWeight.toFixed(1)} kg
            </span>
          </div>
          <Button
            variant="primary"
            size="sm"
            icon={<Plus className="w-4 h-4" />}
            onClick={() => setModalOpen(true)}
          >
            Novo Item
          </Button>
        </div>

        {character.inventory.length === 0 ? (
          <div className="p-6 rounded-md bg-inset border border-dashed border-strong text-center text-sm text-ink-secondary">
            Mochila vazia.
          </div>
        ) : (
          <div className="space-y-2">
            {character.inventory.map((item) => (
              <div
                key={item.id}
                className="p-3 rounded-md bg-inset border border-subtle flex items-center justify-between gap-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => toggleEquipped(item.id)}
                      className={`px-2 py-0.5 rounded text-[10px] font-bold border cursor-pointer transition-colors ${
                        item.equipped
                          ? 'bg-verdigris-soft border-verdigris text-[#82C9A0]'
                          : 'bg-elevated border-strong text-ink-secondary'
                      }`}
                    >
                      {item.equipped ? 'Equipado' : 'Mochila'}
                    </button>
                    <span className="text-sm font-medium text-ink truncate">{item.name}</span>
                  </div>
                  {(item.notes || item.weight) && (
                    <p className="text-xs text-ink-secondary mt-1 truncate">
                      {item.weight ? `${item.weight} kg un.` : ''}
                      {item.weight && item.notes ? ' • ' : ''}
                      {item.notes ?? ''}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => changeQty(item.id, -1)}
                    className="w-7 h-7 rounded bg-elevated hover:bg-[#2C2823] border border-strong flex items-center justify-center text-ink cursor-pointer"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <span className="w-7 text-center text-sm font-bold text-ink tabular-stat">
                    {item.quantity}
                  </span>
                  <button
                    type="button"
                    onClick={() => changeQty(item.id, 1)}
                    className="w-7 h-7 rounded bg-elevated hover:bg-[#2C2823] border border-strong flex items-center justify-center text-ink cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => removeItem(item.id)}
                    aria-label="Remover item"
                    className="p-1.5 rounded text-ink-muted hover:text-[#E88A87] hover:bg-crimson-soft cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Adicionar Item" size="sm">
        <form onSubmit={handleAdd} className="space-y-3">
          <Input
            label="Nome do Item"
            placeholder="Ex: Corda de Cânhamo (15m)"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            autoFocus
          />
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Quantidade"
              type="number"
              min={1}
              value={quantity}
              onChange={(e) => setQuantity(Math.max(1, Number(e.target.value) || 1))}
            />
            <Input
              label="Peso unitário (kg)"
              type="number"
              step="0.1"
              min={0}
              placeholder="0.5"
              value={weight}
              onChange={(e) => setWeight(e.target.value)}
            />
          </div>
          <Input
            label="Observações (opcional)"
            placeholder="Ex: Recupera 2d4+2 PV"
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
