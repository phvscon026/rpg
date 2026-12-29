import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowDownWideNarrow,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Heart,
  Plus,
  RotateCcw,
  Shield,
  Swords,
  Trash2,
  Users,
  WifiOff,
} from 'lucide-react';
import { Badge, Button, Card, FAST_TRANSITION } from '../../../components/ui';
import { db } from '../../../db/database';
import { useCombatStore } from '../../../stores/useCombatStore';

interface InitiativeTrackerProps {
  campaignId: string;
  onlineCharacterIds?: Set<string>;
  sessionActive?: boolean;
}

export function InitiativeTracker({
  campaignId,
  onlineCharacterIds,
  sessionActive = false,
}: InitiativeTrackerProps) {
  const {
    session,
    loadCombat,
    pullPlayers,
    addMonsterInstances,
    updateCombatant,
    applyHpDelta,
    removeCombatant,
    sortByInitiative,
    nextTurn,
    prevTurn,
    resetCombat,
  } = useCombatStore();

  const monsters = useLiveQuery(
    () => db.monsters.where('campaignId').equals(campaignId).sortBy('name'),
    [campaignId],
  );

  const [selectedMonsterId, setSelectedMonsterId] = useState('');
  const [monsterCount, setMonsterCount] = useState(2);
  const [hpStepMap, setHpStepMap] = useState<Record<string, string>>({});

  useEffect(() => {
    if (campaignId) {
      loadCombat(campaignId);
    }
  }, [campaignId, loadCombat]);

  useEffect(() => {
    if (!selectedMonsterId && monsters && monsters.length > 0) {
      setSelectedMonsterId(monsters[0].id);
    }
  }, [monsters, selectedMonsterId]);

  async function handleQuickAddMonster() {
    const monster = monsters?.find((m) => m.id === selectedMonsterId);
    if (!monster) return;
    await addMonsterInstances(monster, monsterCount);
  }

  const combatants = session?.combatants ?? [];
  const activeTurnIndex = session?.turnIndex ?? 0;

  return (
    <Card className="p-4 flex flex-col gap-3.5 h-fit sticky top-20">
      {/* Cabeçalho do Rastreador */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-subtle pb-3">
        <div className="flex items-center gap-2">
          <Swords className="w-4 h-4 text-brass" />
          <h3 className="text-sm font-bold text-ink font-editorial">Iniciativa</h3>
          {session?.active && (
            <Badge variant="gold" className="tabular-stat">
              Rodada {session.round}
            </Badge>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            variant="secondary"
            size="sm"
            icon={<Users className="w-3.5 h-3.5 text-[#8FB7D4]" />}
            onClick={() => pullPlayers(campaignId)}
            title="Puxar jogadores da campanha para a iniciativa"
          >
            Jogadores
          </Button>
          <Button
            variant="secondary"
            size="sm"
            icon={<ArrowDownWideNarrow className="w-3.5 h-3.5" />}
            onClick={sortByInitiative}
            disabled={combatants.length < 2}
            title="Ordenar por iniciativa"
          >
            Ordenar
          </Button>
          {combatants.length > 0 && (
            <button
              type="button"
              onClick={resetCombat}
              title="Limpar combate"
              className="p-1.5 rounded-md text-ink-secondary hover:text-[#E88A87] hover:bg-crimson-soft cursor-pointer transition-colors"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Adição rápida de instâncias de monstro */}
      {monsters && monsters.length > 0 && (
        <div className="flex items-center gap-1.5">
          <select
            value={selectedMonsterId}
            onChange={(e) => setSelectedMonsterId(e.target.value)}
            className="flex-1 min-w-0 h-9 rounded-md bg-inset border border-strong px-2.5 text-xs text-ink"
          >
            {monsters.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} (ND {m.challengeRating})
              </option>
            ))}
          </select>
          <input
            type="number"
            min={1}
            max={12}
            value={monsterCount}
            onChange={(e) => setMonsterCount(Math.max(1, Math.min(12, Number(e.target.value) || 1)))}
            aria-label="Quantidade de monstros"
            className="w-12 h-9 rounded-md bg-inset border border-strong text-center text-xs font-bold text-ink tabular-stat"
          />
          <Button
            variant="secondary"
            size="sm"
            className="h-9"
            icon={<Plus className="w-3.5 h-3.5" />}
            onClick={handleQuickAddMonster}
          >
            Add
          </Button>
        </div>
      )}

      {/* Controles de Turno */}
      {combatants.length > 0 && (
        <div className="grid grid-cols-[40px_1fr] gap-2">
          <Button
            variant="secondary"
            size="sm"
            className="h-10 px-0"
            onClick={prevTurn}
            title="Turno anterior"
          >
            <ChevronLeft className="w-4 h-4" />
          </Button>
          <Button
            variant="primary"
            size="md"
            icon={<ChevronRight className="w-4 h-4" />}
            onClick={nextTurn}
          >
            {session?.active ? 'Próximo Turno' : 'Iniciar Combate'}
          </Button>
        </div>
      )}

      {/* Lista de Combatentes Reordenável (AnimatePresence + layout) */}
      <div className="space-y-2 max-h-[55vh] overflow-y-auto pr-1">
        {combatants.length === 0 ? (
          <div className="p-6 rounded-md bg-inset border border-dashed border-strong text-center text-xs text-ink-secondary space-y-1.5">
            <p className="font-semibold text-ink">Nenhum combatente na iniciativa</p>
            <p>Clique em "Jogadores" acima ou adicione monstros do bestiário.</p>
          </div>
        ) : (
          <AnimatePresence initial={false}>
            {combatants.map((c, idx) => {
              const isTurn = session?.active && idx === activeTurnIndex;
              const hpPct = Math.max(
                0,
                Math.min(100, Math.round((c.hpCurrent / Math.max(1, c.hpMax)) * 100)),
              );
              const stepValue = parseInt(hpStepMap[c.id] ?? '5', 10) || 5;

              return (
                <motion.div
                  key={c.id}
                  layout
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: c.hpCurrent === 0 ? 0.55 : 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96 }}
                  transition={FAST_TRANSITION}
                  className={`p-3 rounded-md border space-y-2 transition-colors ${
                    isTurn
                      ? 'bg-brass-soft border-brass border-l-[3px]'
                      : 'bg-inset border-subtle'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <input
                        type="number"
                        value={c.initiative}
                        onChange={(e) =>
                          updateCombatant(c.id, { initiative: parseInt(e.target.value, 10) || 0 })
                        }
                        aria-label={`Iniciativa de ${c.name}`}
                        className="w-11 h-8 rounded bg-surface border border-strong text-center text-xs font-bold text-brass tabular-stat focus:outline-none focus:border-brass shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span
                            className="w-2.5 h-2.5 rounded-sm shrink-0"
                            style={{ backgroundColor: c.color }}
                          />
                          <span className="text-sm font-bold text-ink truncate">{c.name}</span>
                          {sessionActive &&
                            c.kind === 'player' &&
                            c.sourceId &&
                            (onlineCharacterIds?.has(c.sourceId) ? (
                              <span
                                className="w-2 h-2 rounded-full bg-verdigris shrink-0"
                                title="Conectado na sessão"
                              />
                            ) : (
                              <span
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-surface border border-subtle text-[10px] font-semibold text-ink-muted shrink-0"
                                title="Jogador ausente da sessão"
                              >
                                <WifiOff className="w-2.5 h-2.5" />
                                Ausente
                              </span>
                            ))}
                        </div>
                        <div className="flex items-center gap-2.5 text-[11px] text-ink-secondary tabular-stat">
                          <span className="inline-flex items-center gap-0.5">
                            <Shield className="w-3 h-3 text-brass" /> CA {c.armorClass}
                          </span>
                          <span className="inline-flex items-center gap-0.5">
                            <Heart className="w-3 h-3 text-[#E88A87]" /> {c.hpCurrent}/{c.hpMax}
                            {c.hpTemp > 0 ? ` (+${c.hpTemp})` : ''}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => updateCombatant(c.id, { hidden: !c.hidden })}
                        title={c.hidden ? 'Oculto na Tela da Mesa' : 'Visível na Tela da Mesa'}
                        className={`p-1.5 rounded cursor-pointer transition-colors ${
                          c.hidden
                            ? 'text-brass bg-brass-soft'
                            : 'text-ink-secondary hover:text-ink hover:bg-elevated'
                        }`}
                      >
                        {c.hidden ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => removeCombatant(c.id)}
                        aria-label={`Remover ${c.name}`}
                        className="p-1.5 rounded text-ink-muted hover:text-[#E88A87] hover:bg-crimson-soft cursor-pointer transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Barra de PV sólida */}
                  <div className="h-1.5 rounded-xs bg-surface overflow-hidden">
                    <div
                      className={`h-full transition-all duration-150 ${
                        hpPct > 50
                          ? 'bg-verdigris'
                          : hpPct > 25
                            ? 'bg-brass'
                            : 'bg-crimson'
                      }`}
                      style={{ width: `${hpPct}%` }}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => applyHpDelta(c.id, -stepValue)}
                        className="h-7 px-2 rounded bg-crimson hover:bg-crimson-hover text-[11px] font-bold text-ink tabular-stat cursor-pointer"
                      >
                        -{stepValue}
                      </button>
                      <input
                        type="number"
                        min={1}
                        value={hpStepMap[c.id] ?? '5'}
                        onChange={(e) =>
                          setHpStepMap((prev) => ({ ...prev, [c.id]: e.target.value }))
                        }
                        aria-label="Valor de dano ou cura"
                        className="w-11 h-7 rounded bg-surface border border-strong text-center text-xs font-bold text-ink tabular-stat"
                      />
                      <button
                        type="button"
                        onClick={() => applyHpDelta(c.id, stepValue)}
                        className="h-7 px-2 rounded bg-verdigris hover:bg-verdigris-hover text-[11px] font-bold text-ink tabular-stat cursor-pointer"
                      >
                        +{stepValue}
                      </button>
                    </div>

                    {c.conditions.length > 0 && (
                      <div className="flex flex-wrap gap-1 justify-end">
                        {c.conditions.slice(0, 2).map((cond) => (
                          <Badge key={cond} variant="info">
                            {cond}
                          </Badge>
                        ))}
                        {c.conditions.length > 2 && (
                          <Badge variant="neutral">+{c.conditions.length - 2}</Badge>
                        )}
                      </div>
                    )}
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>
        )}
      </div>
    </Card>
  );
}
