import { generateUUID } from '../../../utils/uuid';
import { useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { motion } from 'framer-motion';
import { BookMarked, Plus, Search, Skull, Trash2, Upload } from 'lucide-react';
import { Badge, Button, Card, getStaggerDelay, MOTION_EASE } from '../../../components/ui';
import { db } from '../../../db/database';
import { deleteMonsterRemote, upsertMonsterRemote } from '../../../services/supabase/sync';
import { enqueueSyncMutation } from '../../../services/supabase/syncManager';
import { useCombatStore } from '../../../stores/useCombatStore';
import type { Monster } from '../../../types';
import { MonsterCard } from './MonsterCard';
import { MonsterFormModal } from './MonsterFormModal';

interface BestiaryPanelProps {
  campaignId: string;
}

export function BestiaryPanel({ campaignId }: BestiaryPanelProps) {
  const importInputRef = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState('');
  const [openIds, setOpenIds] = useState<string[]>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [editingMonster, setEditingMonster] = useState<Monster | null>(null);

  const addMonsterInstances = useCombatStore((s) => s.addMonsterInstances);

  const monsters = useLiveQuery(
    () => db.monsters.where('campaignId').equals(campaignId).sortBy('name'),
    [campaignId],
  );

  const filtered = (monsters ?? []).filter((m) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      m.name.toLowerCase().includes(q) ||
      m.type.toLowerCase().includes(q) ||
      m.challengeRating.toLowerCase().includes(q)
    );
  });

  const openMonsters = openIds
    .map((id) => monsters?.find((m) => m.id === id))
    .filter((m): m is Monster => Boolean(m));

  function toggleOpen(id: string) {
    setOpenIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function syncMonsterUpsert(monster: Monster) {
    const res = await upsertMonsterRemote(monster).catch(() => ({ ok: false }));
    if (!res.ok) {
      enqueueSyncMutation({
        entity: 'monster',
        op: 'upsert',
        entityId: monster.id,
        payload: monster,
      });
    }
  }

  async function handleSaveMonster(monster: Monster) {
    await db.monsters.put(monster);
    setOpenIds((prev) => (prev.includes(monster.id) ? prev : [...prev, monster.id]));
    void syncMonsterUpsert(monster);
  }

  async function handleDuplicate(monster: Monster) {
    const copy: Monster = {
      ...monster,
      id: `mon-${generateUUID().slice(0, 8)}`,
      name: `${monster.name} (Cópia)`,
      updatedAt: Date.now(),
    };
    await db.monsters.add(copy);
    setOpenIds((prev) => [...prev, copy.id]);
    void syncMonsterUpsert(copy);
  }

  async function handleDelete(id: string) {
    setOpenIds((prev) => prev.filter((x) => x !== id));
    await db.monsters.delete(id);
    const res = await deleteMonsterRemote(id).catch(() => ({ ok: false }));
    if (!res.ok) {
      enqueueSyncMutation({
        entity: 'monster',
        op: 'delete',
        entityId: id,
        payload: null,
      });
    }
  }

  async function handleImportJson(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const list: Partial<Monster>[] = Array.isArray(parsed) ? parsed : [parsed];
      const now = Date.now();
      for (const item of list) {
        if (!item.name) continue;
        const imported: Monster = {
          id: `mon-${generateUUID().slice(0, 8)}`,
          campaignId,
          name: item.name,
          size: item.size ?? 'Médio',
          type: item.type ?? 'Criatura',
          alignment: item.alignment ?? 'Imparcial',
          armorClass: item.armorClass ?? 12,
          armorDesc: item.armorDesc,
          hpMax: item.hpMax ?? 15,
          hpFormula: item.hpFormula ?? '2d8+6',
          speed: item.speed ?? '9 m',
          abilities: item.abilities ?? { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
          skills: item.skills,
          damageResistances: item.damageResistances,
          senses: item.senses,
          languages: item.languages,
          challengeRating: item.challengeRating ?? '1',
          traits: Array.isArray(item.traits) ? item.traits : [],
          actions: Array.isArray(item.actions) ? item.actions : [],
          tokenColor: item.tokenColor ?? '#B83E3A',
          updatedAt: now,
        };
        await db.monsters.add(imported);
        void syncMonsterUpsert(imported);
      }
    } catch {
      alert('Arquivo JSON inválido para importação de monstros.');
    } finally {
      e.target.value = '';
    }
  }

  return (
    <div className="space-y-4">
      <Card className="p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Skull className="w-4 h-4 text-brass" />
            <h3 className="text-sm font-bold text-ink font-editorial tabular-stat">
              Bestiário ({monsters?.length ?? 0})
            </h3>
            {openMonsters.length > 0 && (
              <Badge variant="gold" className="tabular-stat">
                {openMonsters.length} abertos
              </Badge>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              icon={<Upload className="w-3.5 h-3.5" />}
              onClick={() => importInputRef.current?.click()}
            >
              Importar JSON
            </Button>
            <input
              ref={importInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={handleImportJson}
            />
            <Button
              variant="primary"
              size="sm"
              icon={<Plus className="w-3.5 h-3.5" />}
              onClick={() => {
                setEditingMonster(null);
                setFormOpen(true);
              }}
            >
              Novo Monstro
            </Button>
          </div>
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Buscar monstro por nome, tipo ou ND..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-9 w-full rounded-md bg-inset border border-strong pl-9 pr-3 text-xs text-ink placeholder:text-ink-muted focus:outline-none focus:border-brass"
          />
        </div>

        <div className="flex flex-wrap gap-2 max-h-40 overflow-y-auto pr-1">
          {filtered.map((m) => {
            const isOpen = openIds.includes(m.id);
            return (
              <div
                key={m.id}
                className={`inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1.5 rounded-md border text-xs transition-colors ${
                  isOpen
                    ? 'bg-brass-soft border-brass text-brass'
                    : 'bg-inset border-subtle text-ink hover:border-strong'
                }`}
              >
                <button
                  type="button"
                  onClick={() => toggleOpen(m.id)}
                  className="inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <span
                    className="w-2.5 h-2.5 rounded-xs"
                    style={{ backgroundColor: m.tokenColor }}
                  />
                  <span className="font-semibold">{m.name}</span>
                  <span className="text-[10px] text-ink-secondary tabular-stat">
                    ND {m.challengeRating}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(m.id)}
                  aria-label={`Excluir ${m.name}`}
                  className="p-0.5 rounded text-ink-muted hover:text-[#E88A87] cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            );
          })}
        </div>
      </Card>

      {openMonsters.length === 0 ? (
        <Card className="p-8 text-center text-ink-secondary space-y-2 border-dashed border-strong">
          <BookMarked className="w-8 h-8 mx-auto text-ink-muted" />
          <p className="text-sm font-semibold text-ink">
            Clique nos monstros acima para abrir várias fichas ao mesmo tempo
          </p>
          <p className="text-xs text-ink-muted">
            Consulte vários stat blocks lado a lado e envie instâncias direto para o rastreador de
            iniciativa.
          </p>
        </Card>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {openMonsters.map((monster, idx) => (
            <motion.div
              key={monster.id}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.16, ease: MOTION_EASE, delay: getStaggerDelay(idx) }}
            >
              <MonsterCard
                monster={monster}
                onClose={() => toggleOpen(monster.id)}
                onEdit={(m) => {
                  setEditingMonster(m);
                  setFormOpen(true);
                }}
                onDuplicate={handleDuplicate}
                onSendToCombat={(m, count) => addMonsterInstances(m, count)}
              />
            </motion.div>
          ))}
        </div>
      )}

      <MonsterFormModal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        campaignId={campaignId}
        editingMonster={editingMonster}
        onSave={handleSaveMonster}
      />
    </div>
  );
}
