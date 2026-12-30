import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Dices, Minus, Plus, RotateCcw } from 'lucide-react';
import { Badge, Button, DieIcon, Modal, TAP_FEEDBACK } from '../../components/ui';
import { rollDice, type DiceRollResult, type DieSides } from '../../lib/dice';
import { broadcastToTable } from '../../services/supabase/realtime';
import { useSessionStore } from '../../stores/useSessionStore';

export interface QuickRollRequest {
  id: number;
  label: string;
  modifier: number;
}

interface RollHistoryEntry extends DiceRollResult {
  label?: string;
}

interface DiceRollerDrawerProps {
  open: boolean;
  onClose: () => void;
  quickRollRequest?: QuickRollRequest | null;
}

const DICE_OPTIONS: DieSides[] = [4, 6, 8, 10, 12, 20, 100];

export function DiceRollerDrawer({ open, onClose, quickRollRequest }: DiceRollerDrawerProps) {
  const [count, setCount] = useState(1);
  const [modifier, setModifier] = useState(0);
  const [history, setHistory] = useState<RollHistoryEntry[]>([]);
  const [rolling, setRolling] = useState(false);
  const [rollingLabel, setRollingLabel] = useState<string | null>(null);
  const [scrambleDisplay, setScrambleDisplay] = useState<number | null>(null);
  const timerRef = useRef<number | null>(null);
  const lastQuickRollIdRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
    };
  }, []);

  function runRoll(sides: DieSides, diceCount: number, mod: number, label?: string) {
    if (timerRef.current) window.clearInterval(timerRef.current);
    const finalResult: RollHistoryEntry = {
      ...rollDice(sides, diceCount, mod),
      label,
    };
    setRolling(true);
    setRollingLabel(label ?? null);

    const start = performance.now();
    timerRef.current = window.setInterval(() => {
      const elapsed = performance.now() - start;
      if (elapsed >= 220) {
        if (timerRef.current) window.clearInterval(timerRef.current);
        timerRef.current = null;
        setRolling(false);
        setRollingLabel(null);
        setScrambleDisplay(null);
        setHistory((prev) => [finalResult, ...prev].slice(0, 15));
        const { roomCode, playerName, role } = useSessionStore.getState();
        if (roomCode) {
          void broadcastToTable(roomCode, 'session:dice-rolled', {
            playerName: role === 'gm' ? 'Mestre' : playerName || 'Jogador',
            formula: label ? `${label} (${finalResult.formula})` : finalResult.formula,
            total: finalResult.total,
            rolls: finalResult.rolls,
            timestamp: Date.now(),
          });
        }
        return;
      }
      const fake = Math.floor(Math.random() * sides * diceCount) + 1 + mod;
      setScrambleDisplay(fake);
    }, 40);
  }

  useEffect(() => {
    if (!open || !quickRollRequest) return;
    if (lastQuickRollIdRef.current === quickRollRequest.id) return;
    lastQuickRollIdRef.current = quickRollRequest.id;
    setCount(1);
    setModifier(quickRollRequest.modifier);
    runRoll(20, 1, quickRollRequest.modifier, quickRollRequest.label);
  }, [open, quickRollRequest]);

  function handleRoll(sides: DieSides) {
    runRoll(sides, count, modifier);
  }

  const latest = history[0];

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Rolador Rápido (Apoio)"
      subtitle="Para rolagens rápidas quando não quiser usar os dados físicos."
      size="sm"
    >
      <div className="space-y-4">
        {/* Resultado em destaque com impacto em Crítico / Falha Crítica */}
        {rolling || latest ? (
          <motion.div
            key={rolling ? 'rolling' : latest?.id}
            initial={
              !rolling && (latest?.isCrit || latest?.isFumble)
                ? { scale: 1.06 }
                : { scale: 0.98 }
            }
            animate={{ scale: 1 }}
            transition={{ duration: 0.18 }}
            className={`p-4 rounded-lg border text-center space-y-1 ${
              !rolling && latest?.isCrit
                ? 'bg-brass-soft border-brass'
                : !rolling && latest?.isFumble
                  ? 'bg-crimson-soft border-crimson'
                  : 'bg-inset border-strong'
            }`}
          >
            {(rolling ? rollingLabel : latest?.label) && (
              <div className="text-xs font-bold text-brass">
                {rolling ? rollingLabel : latest?.label}
              </div>
            )}
            <div className="flex items-center justify-center gap-2 min-h-[20px]">
              <span className="text-xs font-mono text-ink-secondary">
                {rolling ? 'Rolando...' : latest?.formula}
              </span>
              {!rolling && latest?.isCrit && <Badge variant="gold">20 Natural • Crítico</Badge>}
              {!rolling && latest?.isFumble && <Badge variant="danger">1 Natural • Falha</Badge>}
            </div>
            <div
              className={`text-4xl font-bold tabular-stat ${
                !rolling && latest?.isCrit
                  ? 'text-brass'
                  : !rolling && latest?.isFumble
                    ? 'text-[#E88A87]'
                    : 'text-ink'
              }`}
            >
              {rolling ? scrambleDisplay ?? '—' : latest?.total}
            </div>
            <div className="text-xs text-ink-secondary tabular-stat min-h-[16px]">
              {!rolling && latest ? (
                <>
                  Dados: [{latest.rolls.join(', ')}]
                  {latest.modifier !== 0 &&
                    ` (${latest.modifier > 0 ? '+' : ''}${latest.modifier})`}
                </>
              ) : (
                'Embaralhando...'
              )}
            </div>
          </motion.div>
        ) : (
          <div className="p-4 rounded-lg bg-inset border border-subtle text-center text-sm text-ink-secondary flex flex-col items-center gap-1.5">
            <Dices className="w-6 h-6 text-brass" />
            <span>Toque em um dado abaixo para rolar</span>
          </div>
        )}

        {/* Quantidade e Modificador */}
        <div className="grid grid-cols-2 gap-3">
          <div className="p-3 rounded-md bg-inset border border-subtle space-y-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-secondary block text-center">
              Quantidade
            </span>
            <div className="flex items-center justify-between">
              <motion.button
                type="button"
                whileTap={TAP_FEEDBACK}
                onClick={() => setCount((c) => Math.max(1, c - 1))}
                className="w-9 h-9 rounded-md bg-elevated hover:bg-[#2C2823] border border-strong flex items-center justify-center text-ink cursor-pointer"
              >
                <Minus className="w-4 h-4" />
              </motion.button>
              <span className="text-lg font-bold text-ink tabular-stat">{count}</span>
              <motion.button
                type="button"
                whileTap={TAP_FEEDBACK}
                onClick={() => setCount((c) => Math.min(20, c + 1))}
                className="w-9 h-9 rounded-md bg-elevated hover:bg-[#2C2823] border border-strong flex items-center justify-center text-ink cursor-pointer"
              >
                <Plus className="w-4 h-4" />
              </motion.button>
            </div>
          </div>

          <div className="p-3 rounded-md bg-inset border border-subtle space-y-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-secondary block text-center">
              Modificador
            </span>
            <div className="flex items-center justify-between">
              <motion.button
                type="button"
                whileTap={TAP_FEEDBACK}
                onClick={() => setModifier((m) => m - 1)}
                className="w-9 h-9 rounded-md bg-elevated hover:bg-[#2C2823] border border-strong flex items-center justify-center text-ink cursor-pointer"
              >
                <Minus className="w-4 h-4" />
              </motion.button>
              <span className="text-lg font-bold text-ink tabular-stat">
                {modifier >= 0 ? `+${modifier}` : modifier}
              </span>
              <motion.button
                type="button"
                whileTap={TAP_FEEDBACK}
                onClick={() => setModifier((m) => m + 1)}
                className="w-9 h-9 rounded-md bg-elevated hover:bg-[#2C2823] border border-strong flex items-center justify-center text-ink cursor-pointer"
              >
                <Plus className="w-4 h-4" />
              </motion.button>
            </div>
          </div>
        </div>

        {/* Botões de dados com SVGs geométricos */}
        <div className="grid grid-cols-4 gap-2">
          {DICE_OPTIONS.map((sides) => (
            <motion.button
              key={sides}
              type="button"
              whileTap={TAP_FEEDBACK}
              onClick={() => handleRoll(sides)}
              className="h-14 rounded-md bg-elevated hover:bg-brass-soft hover:border-brass border border-strong text-xs font-bold text-ink transition-colors cursor-pointer flex flex-col items-center justify-center gap-0.5 tabular-stat"
            >
              <DieIcon sides={sides} className="w-4 h-4 text-brass" />
              <span>d{sides}</span>
            </motion.button>
          ))}
          <motion.button
            type="button"
            whileTap={TAP_FEEDBACK}
            onClick={() => {
              setCount(1);
              setModifier(0);
            }}
            title="Zerar quantidade e modificador"
            className="h-14 rounded-md bg-inset hover:bg-elevated border border-subtle text-ink-secondary hover:text-ink flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Zerar</span>
          </motion.button>
        </div>

        {/* Histórico */}
        {history.length > 1 && (
          <div className="space-y-1.5 pt-1">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-ink-secondary">Histórico recente</span>
              <Button variant="ghost" size="sm" onClick={() => setHistory([])}>
                Limpar
              </Button>
            </div>
            <div className="space-y-1 max-h-36 overflow-y-auto pr-1">
              {history.slice(1).map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-2 text-xs px-3 py-1.5 rounded-md bg-inset border border-subtle tabular-stat"
                >
                  <span className="text-ink-secondary truncate">
                    {item.label ? <strong className="text-ink mr-1">{item.label}</strong> : null}
                    {item.formula}{' '}
                    <span className="text-ink-muted">[{item.rolls.join(', ')}]</span>
                  </span>
                  <span className="font-bold text-ink shrink-0">{item.total}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
