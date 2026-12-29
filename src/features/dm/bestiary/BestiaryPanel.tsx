import { useCallback, useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { motion } from 'framer-motion';
import { BookMarked, Inbox, Plus, Search, Skull, Sparkles, Trash2, Upload } from 'lucide-react';
import { Button, Card, getStaggerDelay, MOTION_EASE } from '../../../components/ui';
import { db } from '../../../db/database';
import { fetchReviewQueueApi, type ReviewQueueItemDto } from '../../../lib/aiApi';
import { getSocket } from '../../../lib/socket';
import { useCombatStore } from '../../../stores/useCombatStore';
import type { Monster } from '../../../types';
import { GenerateMonsterModal } from './GenerateMonsterModal';
import { MonsterCard } from './MonsterCard';
import { MonsterFormModal } from './MonsterFormModal';
import { ReviewQueuePanel } from './ReviewQueuePanel';

interface BestiaryPanelProps {
  campaignId: string;
  aiOnline: boolean;
}

export function BestiaryPanel({ campaignId, aiOnline }: BestiaryPanelProps) {
  const importInputRef = useRef<HTMLInputElement>(null);
  const [viewMode, setViewMode] = useState<'bestiary' | 'review'>('bestiary');
  const [search, setSearch] = useState('');
  const [openIds, setOpenIds] = useState<string[]>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [generateOpen, setGenerateOpen] = useState(false);
  const [editingMonster, setEditingMonster] = useState<Monster | null>(null);
  const [reviewQueue, setReviewQueue] = useState<ReviewQueueItemDto[]>([]);

  const refreshReviewQueue = useCallback(async () => {
    const items = await fetchReviewQueueApi(campaignId);
    setReviewQueue(items);
  }, [campaignId]);

  useEffect(() => {
    void refreshReviewQueue();
    const socket = getSocket();
    const onExtractionUpdate = () => {
      void refreshReviewQueue();
    };
    socket.on('ai:extraction:progress', onExtractionUpdate);
    socket.on('ai:extraction:complete', onExtractionUpdate);
    return () => {
      socket.off('ai:extraction:progress', onExtractionUpdate);
      socket.off('ai:extraction:complete', onExtractionUpdate);
    };
  }, [refreshReviewQueue]);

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

  async function handleSaveMonster(monster: Monster) {
    await db.monsters.put(monster);
    setOpenIds((prev) => (prev.includes(monster.id) ? prev : [...prev, monster.id]));
  }

  async function handleDuplicate(monster: Monster) {
    const copy: Monster = {
      ...monster,
      id: `mon-${crypto.randomUUID().slice(0, 8)}`,
      name: `${monster.name} (Cópia)`,
      updatedAt: Date.now(),
    };
    await db.monsters.add(copy);
    setOpenIds((prev) => [...prev, copy.id]);
  }

  async function handleDelete(id: string) {
    setOpenIds((prev) => prev.filter((x) => x !== id));
    await db.monsters.delete(id);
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
          id: `mon-${crypto.randomUUID().slice(0, 8)}`,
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
          <div className="flex items-center gap-1 bg-inset p-1 rounded-md border border-subtle">
            <button
              type="button"
              onClick={() => setViewMode('bestiary')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold cursor-pointer transition-colors ${
                viewMode === 'bestiary'
                  ? 'bg-brass text-canvas'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              <Skull className="w-3.5 h-3.5" />
              <span className="tabular-stat">Bestiário ({monsters?.length ?? 0})</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setViewMode('review');
                void refreshReviewQueue();
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold cursor-pointer transition-colors ${
                viewMode === 'review'
                  ? 'bg-copper text-ink'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              <Inbox className="w-3.5 h-3.5" />
              <span className="tabular-stat">Fila de Revisão ({reviewQueue.length})</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={!aiOnline}
              title={aiOnline ? 'Gerar ficha de monstro com IA local' : 'Ollama offline'}
              icon={<Sparkles className="w-3.5 h-3.5 text-brass" />}
              onClick={() => setGenerateOpen(true)}
            >
              Gerar com IA
            </Button>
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

        {viewMode === 'bestiary' && (
          <>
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
          </>
        )}
      </Card>

      {viewMode === 'review' ? (
        <ReviewQueuePanel
          campaignId={campaignId}
          items={reviewQueue}
          onRefresh={refreshReviewQueue}
          onApprovedMonsters={(ids) => {
            setOpenIds((prev) => Array.from(new Set([...prev, ...ids])));
            setViewMode('bestiary');
          }}
        />
      ) : openMonsters.length === 0 ? (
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

      <GenerateMonsterModal
        open={generateOpen}
        onClose={() => setGenerateOpen(false)}
        campaignId={campaignId}
        onGeneratedToQueue={async () => {
          await refreshReviewQueue();
          setViewMode('review');
        }}
      />
    </div>
  );
}
