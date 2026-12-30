import { generateUUID } from '../../../utils/uuid';
import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Button, Input, Modal, TextArea } from '../../../components/ui';
import { ABILITY_LABELS, ABILITY_ORDER } from '../../../lib/dnd5e';
import type { AbilityKey, CreatureSize, Monster, MonsterAction } from '../../../types';

interface MonsterFormModalProps {
  open: boolean;
  onClose: () => void;
  campaignId: string;
  editingMonster: Monster | null;
  onSave: (monster: Monster) => Promise<void>;
}

const SIZES: CreatureSize[] = ['Miúdo', 'Pequeno', 'Médio', 'Grande', 'Enorme', 'Imenso'];
const COLORS = ['#4B8A65', '#BD6D38', '#B83E3A', '#8C6D8A', '#4C738F', '#C99A3E', '#A69D8F'];

export function MonsterFormModal({
  open,
  onClose,
  campaignId,
  editingMonster,
  onSave,
}: MonsterFormModalProps) {
  const [name, setName] = useState('');
  const [size, setSize] = useState<CreatureSize>('Médio');
  const [type, setType] = useState('Humanoide');
  const [alignment, setAlignment] = useState('Neutro');
  const [armorClass, setArmorClass] = useState(13);
  const [armorDesc, setArmorDesc] = useState('');
  const [hpMax, setHpMax] = useState(15);
  const [hpFormula, setHpFormula] = useState('2d8 + 6');
  const [speed, setSpeed] = useState('9 m');
  const [challengeRating, setChallengeRating] = useState('1/2');
  const [abilities, setAbilities] = useState<Record<AbilityKey, number>>({
    str: 10,
    dex: 12,
    con: 12,
    int: 10,
    wis: 10,
    cha: 10,
  });
  const [skills, setSkills] = useState('');
  const [damageResistances, setDamageResistances] = useState('');
  const [senses, setSenses] = useState('Percepção Passiva 10');
  const [languages, setLanguages] = useState('Comum');
  const [tokenColor, setTokenColor] = useState('#ef4444');
  const [traits, setTraits] = useState<MonsterAction[]>([]);
  const [actions, setActions] = useState<MonsterAction[]>([
    { id: generateUUID(), name: 'Ataque', description: '+4 para atingir, 1d6+2 de dano.' },
  ]);

  useEffect(() => {
    if (!open) return;
    if (editingMonster) {
      setName(editingMonster.name);
      setSize(editingMonster.size);
      setType(editingMonster.type);
      setAlignment(editingMonster.alignment);
      setArmorClass(editingMonster.armorClass);
      setArmorDesc(editingMonster.armorDesc ?? '');
      setHpMax(editingMonster.hpMax);
      setHpFormula(editingMonster.hpFormula);
      setSpeed(editingMonster.speed);
      setChallengeRating(editingMonster.challengeRating);
      setAbilities({ ...editingMonster.abilities });
      setSkills(editingMonster.skills ?? '');
      setDamageResistances(editingMonster.damageResistances ?? '');
      setSenses(editingMonster.senses ?? '');
      setLanguages(editingMonster.languages ?? '');
      setTokenColor(editingMonster.tokenColor);
      setTraits(editingMonster.traits);
      setActions(editingMonster.actions);
    } else {
      setName('');
      setSize('Médio');
      setType('Humanoide');
      setAlignment('Neutro');
      setArmorClass(13);
      setArmorDesc('');
      setHpMax(15);
      setHpFormula('2d8 + 6');
      setSpeed('9 m');
      setChallengeRating('1/2');
      setAbilities({ str: 10, dex: 12, con: 12, int: 10, wis: 10, cha: 10 });
      setSkills('');
      setDamageResistances('');
      setSenses('Percepção Passiva 10');
      setLanguages('Comum');
      setTokenColor('#ef4444');
      setTraits([]);
      setActions([
        {
          id: generateUUID(),
          name: 'Ataque Corpo-a-Corpo',
          description: '+4 para atingir, alcance 1,5 m. Dano: 5 (1d6 + 2) cortante.',
        },
      ]);
    }
  }, [open, editingMonster]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    const monster: Monster = {
      id: editingMonster?.id ?? `mon-${generateUUID().slice(0, 8)}`,
      campaignId,
      name: name.trim(),
      size,
      type: type.trim() || 'Criatura',
      alignment: alignment.trim() || 'Imparcial',
      armorClass: Math.max(1, armorClass),
      armorDesc: armorDesc.trim() || undefined,
      hpMax: Math.max(1, hpMax),
      hpFormula: hpFormula.trim() || `${hpMax}`,
      speed: speed.trim() || '9 m',
      abilities,
      skills: skills.trim() || undefined,
      damageResistances: damageResistances.trim() || undefined,
      senses: senses.trim() || undefined,
      languages: languages.trim() || undefined,
      challengeRating: challengeRating.trim() || '1',
      traits: traits.filter((t) => t.name.trim()),
      actions: actions.filter((a) => a.name.trim()),
      tokenColor,
      updatedAt: Date.now(),
    };
    await onSave(monster);
    onClose();
  }

  function updateList(
    setter: React.Dispatch<React.SetStateAction<MonsterAction[]>>,
    id: string,
    patch: Partial<MonsterAction>,
  ) {
    setter((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editingMonster ? `Editar ${editingMonster.name}` : 'Novo Monstro'}
      size="lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="sm:col-span-2">
            <Input
              label="Nome do Monstro"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              autoFocus
            />
          </div>
          <Input
            label="ND (Desafio)"
            value={challengeRating}
            onChange={(e) => setChallengeRating(e.target.value)}
            placeholder="1/4, 2, 5..."
          />
        </div>

        <div className="grid grid-cols-3 gap-3">
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-semibold text-ink-secondary">Tamanho</label>
            <select
              value={size}
              onChange={(e) => setSize(e.target.value as CreatureSize)}
              className="h-10 rounded-md bg-inset border border-strong px-3 text-sm text-ink"
            >
              {SIZES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
          <Input label="Tipo" value={type} onChange={(e) => setType(e.target.value)} />
          <Input
            label="Alinhamento"
            value={alignment}
            onChange={(e) => setAlignment(e.target.value)}
          />
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <Input
            label="CA"
            type="number"
            min={1}
            value={armorClass}
            onChange={(e) => setArmorClass(Number(e.target.value) || 10)}
          />
          <Input
            label="PV Máx"
            type="number"
            min={1}
            value={hpMax}
            onChange={(e) => setHpMax(Number(e.target.value) || 1)}
          />
          <Input
            label="Fórmula PV"
            value={hpFormula}
            onChange={(e) => setHpFormula(e.target.value)}
          />
          <Input label="Deslocamento" value={speed} onChange={(e) => setSpeed(e.target.value)} />
        </div>

        {/* Atributos */}
        <div className="grid grid-cols-6 gap-2">
          {ABILITY_ORDER.map((k) => (
            <Input
              key={k}
              label={ABILITY_LABELS[k].short}
              type="number"
              min={1}
              max={30}
              value={abilities[k]}
              onChange={(e) =>
                setAbilities((prev) => ({ ...prev, [k]: Number(e.target.value) || 10 }))
              }
            />
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input label="Perícias" value={skills} onChange={(e) => setSkills(e.target.value)} />
          <Input
            label="Resistências a Dano"
            value={damageResistances}
            onChange={(e) => setDamageResistances(e.target.value)}
          />
          <Input label="Sentidos" value={senses} onChange={(e) => setSenses(e.target.value)} />
          <Input label="Idiomas" value={languages} onChange={(e) => setLanguages(e.target.value)} />
        </div>

        <div className="flex items-center gap-3">
          <span className="text-xs font-semibold text-ink-secondary">Cor do Token:</span>
          <div className="flex gap-2">
            {COLORS.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setTokenColor(c)}
                className={`w-6 h-6 rounded-md cursor-pointer ${
                  tokenColor === c ? 'ring-2 ring-ink scale-110' : ''
                }`}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>
        </div>

        <div className="space-y-2 pt-2 border-t border-subtle">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-widest text-brass">
              Habilidades / Traços
            </span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              icon={<Plus className="w-3.5 h-3.5" />}
              onClick={() =>
                setTraits((prev) => [...prev, { id: generateUUID(), name: '', description: '' }])
              }
            >
              Adicionar
            </Button>
          </div>
          {traits.map((t) => (
            <div key={t.id} className="p-2.5 rounded-md bg-inset border border-subtle space-y-2">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  placeholder="Nome da habilidade"
                  value={t.name}
                  onChange={(e) => updateList(setTraits, t.id, { name: e.target.value })}
                  className="flex-1 h-8 rounded bg-surface border border-strong px-2.5 text-xs text-ink"
                />
                <button
                  type="button"
                  onClick={() => setTraits((prev) => prev.filter((x) => x.id !== t.id))}
                  className="p-1 text-ink-muted hover:text-[#E88A87] cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
              <TextArea
                rows={2}
                placeholder="Descrição..."
                value={t.description}
                onChange={(e) => updateList(setTraits, t.id, { description: e.target.value })}
              />
            </div>
          ))}
        </div>

        <div className="space-y-2 pt-2 border-t border-subtle">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-widest text-[#E88A87]">
              Ações
            </span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              icon={<Plus className="w-3.5 h-3.5" />}
              onClick={() =>
                setActions((prev) => [...prev, { id: generateUUID(), name: '', description: '' }])
              }
            >
              Adicionar
            </Button>
          </div>
          {actions.map((a) => (
            <div key={a.id} className="p-2.5 rounded-md bg-inset border border-subtle space-y-2">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  placeholder="Nome da ação"
                  value={a.name}
                  onChange={(e) => updateList(setActions, a.id, { name: e.target.value })}
                  className="flex-1 h-8 rounded bg-surface border border-strong px-2.5 text-xs text-ink"
                />
                <button
                  type="button"
                  onClick={() => setActions((prev) => prev.filter((x) => x.id !== a.id))}
                  className="p-1 text-ink-muted hover:text-[#E88A87] cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
              <TextArea
                rows={2}
                placeholder="Descrição do ataque ou ação..."
                value={a.description}
                onChange={(e) => updateList(setActions, a.id, { description: e.target.value })}
              />
            </div>
          ))}
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" variant="primary">
            Salvar Monstro
          </Button>
        </div>
      </form>
    </Modal>
  );
}
