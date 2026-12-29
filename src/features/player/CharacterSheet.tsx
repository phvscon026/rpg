import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Activity,
  Backpack,
  Camera,
  Check,
  Edit3,
  Footprints,
  Heart,
  Minus,
  Moon,
  Plus,
  Shield,
  Skull,
  Sparkles,
  Star,
  Sun,
  Sword,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CONDITION_TAG_VARIANTS,
  DAMAGE_SHAKE_KEYFRAMES,
  INDICATOR_SPRING,
  Input,
  Modal,
  TAB_CONTENT_VARIANTS,
  TAP_FEEDBACK,
} from '../../components/ui';
import { saveBlob } from '../../db/database';
import { uploadCharacterAvatarToServer } from '../../lib/bidirectionalSync';
import { markCharacterPendingSync, updateCharacterSyncMeta } from '../../lib/characterSyncMeta';
import {
  ALL_CONDITIONS,
  formatModifier,
  getAbilityModifier,
  normalizeInspiration,
} from '../../lib/dnd5e';
import { useBlobUrl } from '../../lib/useBlobUrl';
import type { Character, ConditionName } from '../../types';
import { AttributesPanel } from './AttributesPanel';
import { SkillsTab } from './SkillsTab';
import { ActionsTab } from './ActionsTab';
import { SpellsTab } from './SpellsTab';
import { InventoryTab } from './InventoryTab';
import { TraitsTab } from './TraitsTab';

interface CharacterSheetProps {
  character: Character;
  onPatch: (patch: Partial<Character>) => void;
  onQuickRoll?: (label: string, modifier: number) => void;
}

type SheetTab = 'skills' | 'actions' | 'spells' | 'inventory' | 'traits';

const TOKEN_COLORS = ['#C99A3E', '#4C738F', '#4B8A65', '#B83E3A', '#BD6D38', '#8C6D8A', '#A69D8F'];

export function CharacterSheet({ character, onPatch, onQuickRoll }: CharacterSheetProps) {
  const [activeTab, setActiveTab] = useState<SheetTab>('skills');
  const [hpAmount, setHpAmount] = useState('5');
  const [conditionsModalOpen, setConditionsModalOpen] = useState(false);
  const [editHeaderOpen, setEditHeaderOpen] = useState(false);
  const [shortRestOpen, setShortRestOpen] = useState(false);
  const [shortRestHeal, setShortRestHeal] = useState('8');

  const inspirationCount = normalizeInspiration(character.inspiration);
  const [inspirationDraft, setInspirationDraft] = useState<string | null>(null);
  const inspirationInputRef = useRef<HTMLInputElement>(null);

  function setInspirationValue(next: number) {
    const clamped = Math.max(0, Math.min(99, Math.floor(next)));
    if (clamped !== inspirationCount) {
      onPatch({ inspiration: clamped });
    }
  }

  function commitInspirationDraft() {
    if (inspirationDraft === null) return;
    const cleaned = inspirationDraft.trim();
    setInspirationDraft(null);
    if (cleaned === '') {
      setInspirationValue(0);
      return;
    }
    const parsed = parseInt(cleaned, 10);
    setInspirationValue(Number.isFinite(parsed) ? parsed : 0);
  }

  // Micro-interações do painel de PV
  const [hpFeedback, setHpFeedback] = useState<'idle' | 'damage' | 'heal'>('idle');
  const hpPercent = Math.max(
    0,
    Math.min(100, Math.round((character.hpCurrent / Math.max(1, character.hpMax)) * 100)),
  );
  const [trailingPct, setTrailingPct] = useState(hpPercent);

  useEffect(() => {
    if (hpPercent < trailingPct) {
      const t = window.setTimeout(() => setTrailingPct(hpPercent), 350);
      return () => window.clearTimeout(t);
    }
    setTrailingPct(hpPercent);
  }, [hpPercent, trailingPct]);

  function triggerHpFeedback(kind: 'damage' | 'heal') {
    setHpFeedback(kind);
    window.setTimeout(() => setHpFeedback('idle'), 300);
  }

  const avatarInputRef = useRef<HTMLInputElement>(null);
  const avatarUrl = useBlobUrl(character.avatarBlobId);

  const [editName, setEditName] = useState(character.name);
  const [editRace, setEditRace] = useState(character.race);
  const [editClass, setEditClass] = useState(character.className);
  const [editSubclass, setEditSubclass] = useState(character.subclass ?? '');
  const [editLevel, setEditLevel] = useState(character.level);
  const [editHpMax, setEditHpMax] = useState(character.hpMax);
  const [editAc, setEditAc] = useState(character.armorClass);
  const [editSpeed, setEditSpeed] = useState(character.speed);
  const [editHitDice, setEditHitDice] = useState(character.hitDice);
  const [editColor, setEditColor] = useState(character.avatarColor);

  const initiativeTotal =
    getAbilityModifier(character.abilities.dex) + (character.initiativeBonus ?? 0);

  function openHeaderEdit() {
    setEditName(character.name);
    setEditRace(character.race);
    setEditClass(character.className);
    setEditSubclass(character.subclass ?? '');
    setEditLevel(character.level);
    setEditHpMax(character.hpMax);
    setEditAc(character.armorClass);
    setEditSpeed(character.speed);
    setEditHitDice(character.hitDice);
    setEditColor(character.avatarColor);
    setEditHeaderOpen(true);
  }

  function saveHeaderEdit(e: React.FormEvent) {
    e.preventDefault();
    const newMax = Math.max(1, editHpMax);
    onPatch({
      name: editName.trim() || character.name,
      race: editRace.trim() || character.race,
      className: editClass.trim() || character.className,
      subclass: editSubclass.trim() || undefined,
      level: Math.max(1, Math.min(20, editLevel)),
      hpMax: newMax,
      hpCurrent: Math.min(character.hpCurrent, newMax),
      armorClass: Math.max(1, editAc),
      speed: editSpeed.trim() || '9 m',
      hitDice: editHitDice.trim() || `${editLevel}d8`,
      avatarColor: editColor,
    });
    setEditHeaderOpen(false);
  }

  async function handleAvatarUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const blobId = await saveBlob(file, character.avatarBlobId ?? `sync-avatar-${character.id}`);
    let avatarUrl = character.avatarUrl;
    try {
      const uploaded = await uploadCharacterAvatarToServer(character, file);
      if (uploaded) {
        avatarUrl = uploaded;
        updateCharacterSyncMeta(character.id, { pendingAvatarSync: false });
      } else {
        markCharacterPendingSync(character.id, { avatar: true });
      }
    } catch {
      markCharacterPendingSync(character.id, { avatar: true });
    }
    onPatch({ avatarBlobId: blobId, avatarUrl });
    e.target.value = '';
  }

  function applyDamage(raw?: number) {
    const amount = Math.max(0, raw ?? (parseInt(hpAmount, 10) || 0));
    if (amount === 0) return;
    let remaining = amount;
    let nextTemp = character.hpTemp;
    if (nextTemp > 0) {
      const absorbed = Math.min(nextTemp, remaining);
      nextTemp -= absorbed;
      remaining -= absorbed;
    }
    const nextHp = Math.max(0, character.hpCurrent - remaining);
    triggerHpFeedback('damage');
    onPatch({ hpCurrent: nextHp, hpTemp: nextTemp });
  }

  function applyHeal(raw?: number) {
    const amount = Math.max(0, raw ?? (parseInt(hpAmount, 10) || 0));
    if (amount === 0) return;
    const nextHp = Math.min(character.hpMax, character.hpCurrent + amount);
    triggerHpFeedback('heal');
    onPatch({
      hpCurrent: nextHp,
      deathSaves: nextHp > 0 ? { successes: 0, failures: 0 } : character.deathSaves,
    });
  }

  function applyTempHp() {
    const amount = Math.max(0, parseInt(hpAmount, 10) || 0);
    onPatch({ hpTemp: amount });
  }

  function toggleCondition(cond: ConditionName) {
    const has = character.conditions.includes(cond);
    onPatch({
      conditions: has
        ? character.conditions.filter((c) => c !== cond)
        : [...character.conditions, cond],
    });
  }

  function toggleDeathSave(type: 'successes' | 'failures', idx: number) {
    const cur = character.deathSaves[type];
    const next = idx < cur ? idx : idx + 1;
    onPatch({
      deathSaves: {
        ...character.deathSaves,
        [type]: Math.max(0, Math.min(3, next)),
      },
    });
  }

  function handleLongRest() {
    const recoveredDice = Math.max(1, Math.floor(character.level / 2));
    triggerHpFeedback('heal');
    onPatch({
      hpCurrent: character.hpMax,
      hpTemp: 0,
      deathSaves: { successes: 0, failures: 0 },
      hitDiceRemaining: Math.min(character.level, character.hitDiceRemaining + recoveredDice),
      spellSlots: character.spellSlots.map((s) => ({ ...s, used: 0 })),
      traits: character.traits.map((t) =>
        t.usesMax !== undefined ? { ...t, usesRemaining: t.usesMax } : t,
      ),
    });
  }

  function handleShortRestSubmit(e: React.FormEvent) {
    e.preventDefault();
    const heal = Math.max(0, parseInt(shortRestHeal, 10) || 0);
    triggerHpFeedback('heal');
    onPatch({
      hpCurrent: Math.min(character.hpMax, character.hpCurrent + heal),
      hitDiceRemaining: Math.max(0, character.hitDiceRemaining - 1),
    });
    setShortRestOpen(false);
  }

  const tabs: { id: SheetTab; label: string; icon: React.ReactNode }[] = [
    { id: 'skills', label: 'Perícias', icon: <Activity className="w-4 h-4" /> },
    { id: 'actions', label: 'Ataques', icon: <Sword className="w-4 h-4" /> },
    { id: 'spells', label: 'Magias', icon: <Wand2 className="w-4 h-4" /> },
    { id: 'inventory', label: 'Inventário', icon: <Backpack className="w-4 h-4" /> },
    { id: 'traits', label: 'Traços', icon: <Star className="w-4 h-4" /> },
  ];

  return (
    <div className="space-y-4">
      {/* Cabeçalho do Personagem */}
      <Card className="p-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-3.5 min-w-0">
            <button
              type="button"
              onClick={() => avatarInputRef.current?.click()}
              title="Alterar foto/avatar do token"
              className="relative w-14 h-14 sm:w-16 sm:h-16 rounded-md shrink-0 overflow-hidden flex items-center justify-center text-lg font-bold text-canvas cursor-pointer group border-2"
              style={{
                backgroundColor: avatarUrl ? '#141210' : character.avatarColor,
                borderColor: character.avatarColor,
              }}
            >
              {avatarUrl ? (
                <img src={avatarUrl} alt={character.name} className="w-full h-full object-cover" />
              ) : (
                character.name.slice(0, 2).toUpperCase()
              )}
              <span className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity text-ink">
                <Camera className="w-5 h-5" />
              </span>
            </button>
            <input
              ref={avatarInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={handleAvatarUpload}
            />

            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-xl font-bold text-ink truncate font-editorial">
                  {character.name}
                </h2>
                <button
                  type="button"
                  onClick={openHeaderEdit}
                  aria-label="Editar personagem"
                  className="p-1.5 rounded-md text-ink-secondary hover:text-brass hover:bg-elevated cursor-pointer shrink-0"
                >
                  <Edit3 className="w-4 h-4" />
                </button>
              </div>
              <p className="text-xs sm:text-sm text-ink-secondary truncate">
                {character.race} • {character.className}
                {character.subclass ? ` (${character.subclass})` : ''} • Nível{' '}
                <span className="tabular-stat">{character.level}</span>
              </p>
            </div>
          </div>

          {/* Controle Numérico de Inspiração */}
          <div
            className={`self-start sm:self-center inline-flex items-center gap-2 px-2.5 py-1.5 rounded-md border shrink-0 transition-colors ${
              inspirationCount > 0
                ? 'bg-brass-soft border-brass text-brass'
                : 'bg-inset border-subtle text-ink-secondary'
            }`}
          >
            <button
              type="button"
              onClick={() => inspirationInputRef.current?.focus()}
              className="inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer"
              title="Pontos de Inspiração"
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span>Inspiração</span>
            </button>

            <span
              className={`h-4 w-px shrink-0 ${
                inspirationCount > 0 ? 'bg-brass/40' : 'bg-subtle'
              }`}
              aria-hidden="true"
            />

            <div
              className="inline-flex items-center gap-1"
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
            >
              <motion.button
                type="button"
                whileTap={TAP_FEEDBACK}
                disabled={inspirationCount <= 0}
                onClick={(e) => {
                  e.stopPropagation();
                  setInspirationDraft(null);
                  setInspirationValue(inspirationCount - 1);
                }}
                aria-label="Diminuir pontos de inspiração"
                title="Remover 1 ponto de inspiração"
                className="w-6 h-6 rounded bg-surface/80 hover:bg-elevated border border-strong/70 flex items-center justify-center text-ink disabled:opacity-35 disabled:pointer-events-none cursor-pointer transition-colors"
              >
                <Minus className="w-3 h-3" />
              </motion.button>

              <input
                ref={inspirationInputRef}
                type="text"
                inputMode="numeric"
                aria-label="Pontos de inspiração"
                value={inspirationDraft ?? String(inspirationCount)}
                onFocus={(e) => {
                  setInspirationDraft(String(inspirationCount));
                  e.currentTarget.select();
                }}
                onChange={(e) => {
                  const digits = e.target.value.replace(/\D/g, '').slice(0, 2);
                  setInspirationDraft(digits);
                }}
                onBlur={commitInspirationDraft}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitInspirationDraft();
                    e.currentTarget.blur();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    setInspirationDraft(null);
                    e.currentTarget.blur();
                  }
                }}
                className={`w-9 h-6 rounded bg-surface border text-center text-xs font-bold tabular-stat focus:outline-none ${
                  inspirationCount > 0
                    ? 'border-brass/70 text-brass focus:border-brass'
                    : 'border-strong text-ink focus:border-brass'
                }`}
              />

              <motion.button
                type="button"
                whileTap={TAP_FEEDBACK}
                disabled={inspirationCount >= 99}
                onClick={(e) => {
                  e.stopPropagation();
                  setInspirationDraft(null);
                  setInspirationValue(inspirationCount + 1);
                }}
                aria-label="Aumentar pontos de inspiração"
                title="Adicionar 1 ponto de inspiração"
                className="w-6 h-6 rounded bg-surface/80 hover:bg-elevated border border-strong/70 flex items-center justify-center text-ink disabled:opacity-35 disabled:pointer-events-none cursor-pointer transition-colors"
              >
                <Plus className="w-3 h-3" />
              </motion.button>
            </div>
          </div>
        </div>
      </Card>

      {/* Combate Rápido + Barra de PV Viva */}
      <motion.div
        animate={hpFeedback === 'damage' ? DAMAGE_SHAKE_KEYFRAMES : { x: 0 }}
        className={`rounded-lg bg-surface border p-4 space-y-4 transition-colors duration-200 ${
          hpFeedback === 'heal'
            ? 'border-verdigris'
            : hpFeedback === 'damage'
              ? 'border-crimson'
              : 'border-strong'
        }`}
      >
        <div className="space-y-3">
          <div className="flex items-end justify-between gap-2">
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-ink-secondary flex items-center gap-1.5">
                <Heart className="w-3.5 h-3.5 text-crimson" /> Pontos de Vida
              </span>
              <div className="flex items-baseline gap-2 mt-0.5">
                <motion.span
                  key={character.hpCurrent}
                  initial={{ y: -3, opacity: 0.7 }}
                  animate={{ y: 0, opacity: 1 }}
                  transition={{ duration: 0.14 }}
                  className="text-3xl font-bold text-ink tabular-stat"
                >
                  {character.hpCurrent}
                </motion.span>
                <span className="text-base text-ink-secondary font-medium tabular-stat">
                  / {character.hpMax}
                </span>
                {character.hpTemp > 0 && (
                  <Badge variant="info" className="tabular-stat">
                    +{character.hpTemp} Temp
                  </Badge>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <Button
                variant="secondary"
                size="sm"
                icon={<Sun className="w-3.5 h-3.5 text-brass" />}
                onClick={() => setShortRestOpen(true)}
                title="Descanso Curto"
              >
                Curto
              </Button>
              <Button
                variant="secondary"
                size="sm"
                icon={<Moon className="w-3.5 h-3.5 text-[#8FB7D4]" />}
                onClick={handleLongRest}
                title="Descanso Longo (restaura PV, slots e traços)"
              >
                Longo
              </Button>
            </div>
          </div>

          {/* Barra de PV com Rastro Sólido (Trailing HP Bar) */}
          <div className="relative h-3 w-full rounded-sm bg-inset overflow-hidden border border-subtle">
            <div
              className="absolute inset-y-0 left-0 bg-copper transition-all duration-300"
              style={{ width: `${trailingPct}%` }}
            />
            <div
              className={`absolute inset-y-0 left-0 transition-all duration-150 ${
                hpPercent > 50
                  ? 'bg-verdigris'
                  : hpPercent > 25
                    ? 'bg-brass'
                    : 'bg-crimson'
              }`}
              style={{ width: `${hpPercent}%` }}
            />
          </div>

          {/* Controles rápidos de Dano / Cura / Temp */}
          <div className="grid grid-cols-1 sm:grid-cols-[110px_1fr] gap-2">
            <input
              type="number"
              min={1}
              value={hpAmount}
              onChange={(e) => setHpAmount(e.target.value)}
              aria-label="Valor de dano ou cura"
              className="h-11 rounded-md bg-inset border border-strong text-center text-base font-bold text-ink tabular-stat focus:outline-none focus:border-brass"
            />
            <div className="grid grid-cols-3 gap-2">
              <Button variant="danger" size="md" className="h-11" onClick={() => applyDamage()}>
                - Dano
              </Button>
              <Button variant="success" size="md" className="h-11" onClick={() => applyHeal()}>
                + Cura
              </Button>
              <Button variant="secondary" size="md" className="h-11" onClick={applyTempHp}>
                PV Temp
              </Button>
            </div>
          </div>
        </div>

        {/* CA, Iniciativa, Deslocamento e Testes contra a Morte */}
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5 pt-1">
          <div className="p-2.5 rounded-md bg-inset border border-subtle text-center">
            <span className="text-[10px] font-bold uppercase tracking-wider text-ink-secondary flex items-center justify-center gap-1">
              <Shield className="w-3 h-3 text-brass" /> CA
            </span>
            <div className="text-xl font-bold text-ink mt-0.5 tabular-stat">
              {character.armorClass}
            </div>
          </div>

          <div className="p-2.5 rounded-md bg-inset border border-subtle text-center">
            <span className="text-[10px] font-bold uppercase tracking-wider text-ink-secondary flex items-center justify-center gap-1">
              <Zap className="w-3 h-3 text-[#8FB7D4]" /> Iniciativa
            </span>
            <div className="text-xl font-bold text-ink mt-0.5 tabular-stat">
              {formatModifier(initiativeTotal)}
            </div>
          </div>

          <div className="p-2.5 rounded-md bg-inset border border-subtle text-center">
            <span className="text-[10px] font-bold uppercase tracking-wider text-ink-secondary flex items-center justify-center gap-1">
              <Footprints className="w-3 h-3 text-[#82C9A0]" /> Desloc.
            </span>
            <div className="text-sm font-bold text-ink mt-1 truncate tabular-stat">
              {character.speed}
            </div>
          </div>

          {/* Testes contra a Morte */}
          <div className="col-span-3 sm:col-span-1 p-2.5 rounded-md bg-inset border border-subtle flex sm:flex-col items-center justify-between sm:justify-center gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-ink-secondary flex items-center gap-1">
              <Skull className="w-3 h-3 text-[#E88A87]" /> Morte
            </span>
            <div className="flex items-center gap-3 sm:gap-2">
              <div className="flex items-center gap-1" title="Sucessos">
                {[0, 1, 2].map((i) => (
                  <motion.button
                    key={i}
                    type="button"
                    whileTap={TAP_FEEDBACK}
                    onClick={() => toggleDeathSave('successes', i)}
                    aria-label={`Sucesso contra morte ${i + 1}`}
                    className={`w-4 h-4 rounded-sm border cursor-pointer transition-colors ${
                      i < character.deathSaves.successes
                        ? 'bg-verdigris border-[#82C9A0]'
                        : 'border-strong bg-surface'
                    }`}
                  />
                ))}
              </div>
              <div className="flex items-center gap-1" title="Falhas">
                {[0, 1, 2].map((i) => (
                  <motion.button
                    key={i}
                    type="button"
                    whileTap={TAP_FEEDBACK}
                    onClick={() => toggleDeathSave('failures', i)}
                    aria-label={`Falha contra morte ${i + 1}`}
                    className={`w-4 h-4 rounded-sm border cursor-pointer transition-colors ${
                      i < character.deathSaves.failures
                        ? 'bg-crimson border-[#E88A87]'
                        : 'border-strong bg-surface'
                    }`}
                  />
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Tags Rápidas de Condições com AnimatePresence */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-subtle">
          <span className="text-xs text-ink-secondary mr-1 font-medium">Condições:</span>
          <AnimatePresence>
            {character.conditions.map((cond) => (
              <motion.button
                key={cond}
                type="button"
                variants={CONDITION_TAG_VARIANTS}
                initial="initial"
                animate="animate"
                exit="exit"
                whileTap={TAP_FEEDBACK}
                onClick={() => toggleCondition(cond)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold bg-mineral-soft border border-mineral text-[#8FB7D4] hover:border-crimson hover:bg-crimson-soft hover:text-[#E88A87] cursor-pointer transition-colors"
              >
                {cond}
                <X className="w-3 h-3" />
              </motion.button>
            ))}
          </AnimatePresence>
          <motion.button
            type="button"
            whileTap={TAP_FEEDBACK}
            onClick={() => setConditionsModalOpen(true)}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold bg-elevated border border-strong text-ink-secondary hover:border-brass hover:text-brass cursor-pointer transition-colors"
          >
            <Plus className="w-3 h-3" /> Condição
          </motion.button>
        </div>
      </motion.div>

      {/* Atributos e Testes de Resistência */}
      <AttributesPanel character={character} onPatch={onPatch} onQuickRoll={onQuickRoll} />

      {/* Abas da Ficha com indicador deslizante layoutId */}
      <Card className="p-3 sm:p-4 space-y-4">
        <div className="flex gap-1 overflow-x-auto pb-1 border-b border-subtle">
          {tabs.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`relative flex items-center gap-1.5 px-3.5 py-2.5 text-xs sm:text-sm font-semibold whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                  isActive ? 'text-brass' : 'text-ink-secondary hover:text-ink'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
                {isActive && (
                  <motion.span
                    layoutId="sheet-tab-underline"
                    transition={INDICATOR_SPRING}
                    className="absolute bottom-0 inset-x-1 h-[3px] bg-brass"
                  />
                )}
              </button>
            );
          })}
        </div>

        <AnimatePresence mode="wait">
          <motion.div
            key={activeTab}
            variants={TAB_CONTENT_VARIANTS}
            initial="initial"
            animate="animate"
            exit="exit"
          >
            {activeTab === 'skills' && (
              <SkillsTab character={character} onPatch={onPatch} onQuickRoll={onQuickRoll} />
            )}
            {activeTab === 'actions' && <ActionsTab character={character} onPatch={onPatch} />}
            {activeTab === 'spells' && <SpellsTab character={character} onPatch={onPatch} />}
            {activeTab === 'inventory' && <InventoryTab character={character} onPatch={onPatch} />}
            {activeTab === 'traits' && <TraitsTab character={character} onPatch={onPatch} />}
          </motion.div>
        </AnimatePresence>
      </Card>

      {/* Modal de Condições */}
      <Modal
        open={conditionsModalOpen}
        onClose={() => setConditionsModalOpen(false)}
        title="Condições Ativas"
        subtitle="Toque para ativar ou remover condições do personagem."
        size="sm"
      >
        <div className="grid grid-cols-2 gap-2">
          {ALL_CONDITIONS.map((cond) => {
            const active = character.conditions.includes(cond);
            return (
              <motion.button
                key={cond}
                type="button"
                whileTap={TAP_FEEDBACK}
                onClick={() => toggleCondition(cond)}
                className={`flex items-center justify-between px-3 py-2.5 rounded-md border text-xs font-semibold cursor-pointer transition-colors ${
                  active
                    ? 'bg-mineral-soft border-mineral text-[#8FB7D4]'
                    : 'bg-inset border-subtle text-ink-secondary hover:border-strong hover:text-ink'
                }`}
              >
                <span>{cond}</span>
                {active && <Check className="w-3.5 h-3.5" />}
              </motion.button>
            );
          })}
        </div>
      </Modal>

      {/* Modal de Descanso Curto */}
      <Modal
        open={shortRestOpen}
        onClose={() => setShortRestOpen(false)}
        title="Descanso Curto"
        subtitle={`Dados de Vida disponíveis: ${character.hitDiceRemaining} (${character.hitDice})`}
        size="sm"
      >
        <form onSubmit={handleShortRestSubmit} className="space-y-4">
          <Input
            label="PV recuperados (role seu dado físico + CON)"
            type="number"
            min={0}
            value={shortRestHeal}
            onChange={(e) => setShortRestHeal(e.target.value)}
            autoFocus
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setShortRestOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary">
              Aplicar Cura (-1 Dado de Vida)
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal de Edição de Cabeçalho */}
      <Modal
        open={editHeaderOpen}
        onClose={() => setEditHeaderOpen(false)}
        title="Editar Dados do Personagem"
        size="md"
      >
        <form onSubmit={saveHeaderEdit} className="space-y-3">
          <Input label="Nome" value={editName} onChange={(e) => setEditName(e.target.value)} required />
          <div className="grid grid-cols-2 gap-3">
            <Input label="Raça" value={editRace} onChange={(e) => setEditRace(e.target.value)} />
            <Input label="Classe" value={editClass} onChange={(e) => setEditClass(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Subclasse (opcional)"
              value={editSubclass}
              onChange={(e) => setEditSubclass(e.target.value)}
            />
            <Input
              label="Nível"
              type="number"
              min={1}
              max={20}
              value={editLevel}
              onChange={(e) => setEditLevel(Number(e.target.value) || 1)}
            />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Input
              label="PV Máximo"
              type="number"
              min={1}
              value={editHpMax}
              onChange={(e) => setEditHpMax(Number(e.target.value) || 1)}
            />
            <Input
              label="CA"
              type="number"
              min={1}
              value={editAc}
              onChange={(e) => setEditAc(Number(e.target.value) || 10)}
            />
            <Input
              label="Deslocamento"
              value={editSpeed}
              onChange={(e) => setEditSpeed(e.target.value)}
            />
          </div>
          <Input
            label="Dados de Vida"
            value={editHitDice}
            onChange={(e) => setEditHitDice(e.target.value)}
          />
          <div className="space-y-1.5">
            <span className="text-xs font-semibold text-ink-secondary">Cor do Token</span>
            <div className="flex items-center gap-2">
              {TOKEN_COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  onClick={() => setEditColor(color)}
                  className={`w-7 h-7 rounded-md cursor-pointer transition-transform ${
                    editColor === color ? 'scale-110 ring-2 ring-ink' : ''
                  }`}
                  style={{ backgroundColor: color }}
                />
              ))}
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setEditHeaderOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary">
              Salvar Alterações
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
