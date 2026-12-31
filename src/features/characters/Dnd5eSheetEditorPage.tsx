import { generateUUID } from '../../utils/uuid';
import { assetUrl } from '../../utils/api';
import { deleteAssets, uploadAsset } from '../../services/supabase/storage';
import { broadcastToTable } from '../../services/supabase/realtime';
import { upsertCharacterRemote } from '../../services/supabase/sync';
import { buildSyncPayload } from '../../lib/socket';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowLeft,
  BookOpen,
  Check,
  CircleDot,
  Eye,
  FileText,
  FileUp,
  Heart,
  ImagePlus,
  Loader2,
  Plus,
  Save,
  Shield,
  Sparkles,
  Swords,
  Trash2,
  User,
  Wand2,
} from 'lucide-react';
import { db, saveBlob } from '../../db/database';
import { removeCharacterPdfSheet, saveCharacterPdfSheet } from '../../db/characters';
import { Button, Modal } from '../../components/ui';
import {
  ABILITY_LABELS,
  ABILITY_ORDER,
  DND5E_SKILLS,
  formatModifier,
  getAbilityModifier,
  getEffectiveProficiencyBonus,
  getEffectiveSavingThrowBonus,
  getEffectiveSkillBonus,
  normalizeInspiration,
  sanitizeSignedIntInput,
} from '../../lib/dnd5e';
import { extractDnd5eFieldsFromPdf } from '../../lib/pdfAcroFormExtractor';
import { useBlobUrl } from '../../lib/useBlobUrl';
import { useSessionStore } from '../../stores/useSessionStore';
import { PdfSheetEditor } from '../player/PdfSheetEditor';
import { createBlankCharacter, updateCharacter } from '../player/useCharacterSync';
import { TokenCreatorModal } from './TokenCreatorModal';
import type { AbilityKey, Character, ProficiencyLevel } from '../../types';

type SheetPageTab = 'geral' | 'historia' | 'magias' | 'pdf';

const NEXT_PROF: Record<ProficiencyLevel, ProficiencyLevel> = {
  none: 'proficient',
  proficient: 'expertise',
  expertise: 'none',
};

const SPELL_LEVELS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

export function Dnd5eSheetEditorPage() {
  const navigate = useNavigate();
  const { id: paramId } = useParams<{ id: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const { activeCampaignId, setActiveCharacterId, setRole } = useSessionStore();

  const initialTab = (searchParams.get('aba') as SheetPageTab) || 'geral';
  const [tab, setTab] = useState<SheetPageTab>(
    ['geral', 'historia', 'magias', 'pdf'].includes(initialTab) ? initialTab : 'geral',
  );
  const [tokenModalOpen, setTokenModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedBadge, setSavedBadge] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Inputs inline para bônus manuais (proficiência, salvaguardas, perícias)
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [draftNumber, setDraftNumber] = useState('');

  // Novo truque / nova magia por círculo
  const [newCantrip, setNewCantrip] = useState('');
  const [newSpellByLevel, setNewSpellByLevel] = useState<Record<number, string>>({});

  const portraitInputRef = useRef<HTMLInputElement>(null);
  const symbolInputRef = useRef<HTMLInputElement>(null);
  const pdfImportRef = useRef<HTMLInputElement>(null);
  const [removePdfModalOpen, setRemovePdfModalOpen] = useState(false);
  const [removingPdf, setRemovingPdf] = useState(false);

  const character = useLiveQuery(
    () => (paramId ? db.characters.get(paramId) : undefined),
    [paramId],
  );

  const portraitBlobUrl = useBlobUrl(character?.portraitBlobId);
  const symbolBlobUrl = useBlobUrl(character?.organizationSymbolBlobId);
  const tokenBlobUrl = useBlobUrl(character?.tokenBlobId ?? character?.avatarBlobId);

  const portraitSrc = portraitBlobUrl || assetUrl(character?.portraitUrl) || null;
  const symbolSrc = symbolBlobUrl || assetUrl(character?.organizationSymbolUrl) || null;
  const tokenSrc =
    tokenBlobUrl || assetUrl(character?.tokenUrl || character?.avatarUrl) || null;

  function showToast(msg: string) {
    setToast(msg);
    window.setTimeout(() => setToast((prev) => (prev === msg ? null : prev)), 3200);
  }

  // Se acessou /personagens/novo sem ID, cria ficha em branco e redireciona
  useEffect(() => {
    if (paramId && paramId !== 'novo') return;
    let cancelled = false;
    (async () => {
      let campId = activeCampaignId;
      if (!campId) {
        const firstCamp = await db.campaigns.orderBy('updatedAt').reverse().first();
        campId = firstCamp?.id ?? `camp-${generateUUID().slice(0, 8)}`;
        if (!firstCamp) {
          await db.campaigns.add({
            id: campId,
            name: 'Campanha Principal',
            system: 'D&D 5e',
            createdAt: Date.now(),
            updatedAt: Date.now(),
          });
        }
      }
      const created = createBlankCharacter(campId, 'Novo Aventureiro');
      await db.characters.add(created);
      if (!cancelled) {
        setActiveCharacterId(created.id);
        const aba = searchParams.get('aba');
        navigate(`/personagens/${created.id}${aba ? `?aba=${aba}` : ''}`, { replace: true });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [paramId, activeCampaignId, navigate, searchParams, setActiveCharacterId]);

  const patchChar = useCallback(
    async (patch: Partial<Character>) => {
      if (!character) return;
      await updateCharacter(character, patch);
    },
    [character],
  );

  const handleManualSave = useCallback(async () => {
    if (!character || saving) return;
    setSaving(true);
    try {
      const normalized: Character = {
        ...character,
        inspiration: normalizeInspiration(character.inspiration),
        updatedAt: Date.now(),
      };
      await db.characters.put(normalized);

      // Envia dados estruturados ao Supabase (zero Base64) + broadcast leve para a mesa ativa
      await upsertCharacterRemote({
        campaignId: normalized.campaignId,
        character: normalized,
      }).catch(() => {});

      const { roomCode, playerName: activePlayerName } = useSessionStore.getState();
      const livePayload = await buildSyncPayload(normalized, activePlayerName);
      const liveEvent = {
        campaignId: normalized.campaignId,
        characterId: livePayload.id,
        name: livePayload.name,
        race: livePayload.race,
        className: livePayload.className,
        level: livePayload.level,
        hpCurrent: livePayload.hpCurrent,
        hpMax: livePayload.hpMax,
        hpTemp: livePayload.hpTemp,
        armorClass: livePayload.armorClass,
        avatarUrl: livePayload.avatarUrl,
        avatarColor: livePayload.avatarColor,
        playerName: livePayload.playerName,
        updatedAt: livePayload.updatedAt || Date.now(),
      };
      void broadcastToTable(normalized.campaignId, 'character:live-updated', liveEvent);
      if (roomCode) {
        void broadcastToTable(roomCode, 'character:live-updated', liveEvent);
      }

      setSavedBadge(true);
      showToast('Ficha D&D 5e salva com sucesso.');
      window.setTimeout(() => setSavedBadge(false), 2000);
    } finally {
      setSaving(false);
    }
  }, [character, saving]);

  // Atalho Ctrl+S / Cmd+S
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleManualSave();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleManualSave]);

  async function handleAssetUpload(kind: 'portrait' | 'symbol', file: File) {
    if (!character) return;
    const blobId = `${kind}-${character.id}`;
    await saveBlob(file, blobId);
    let url = kind === 'symbol' ? character.organizationSymbolUrl : character.portraitUrl;

    try {
      const uploaded = await uploadAsset('avatars', file, `${kind}-${character.id}-${file.name}`);
      if (uploaded) {
        if (url && url !== uploaded.url) {
          await deleteAssets([url]);
        }
        url = uploaded.url;
      }
    } catch {
      // Offline — segue com IndexedDB
    }

    if (kind === 'symbol') {
      await patchChar({ organizationSymbolBlobId: blobId, organizationSymbolUrl: url });
      showToast('Símbolo da organização salvo.');
    } else {
      await patchChar({ portraitBlobId: blobId, portraitUrl: url });
      showToast('Retrato do personagem salvo.');
    }
  }

  async function handleImportPdfWithExtraction(file: File) {
    if (!character) return;
    const saved = await saveCharacterPdfSheet(character, file, file.name);
    const { patch, matchedCount } = await extractDnd5eFieldsFromPdf(file);
    if (matchedCount > 0) {
      await updateCharacter(saved, patch);
      showToast(`PDF anexado e ${matchedCount} campos AcroForm pré-preenchidos na ficha.`);
    } else {
      showToast('PDF anexado com sucesso. Você pode visualizar e editar na aba PDF Anexado.');
    }
  }

  if (!character) {
    return (
      <div className="min-h-dvh bg-surface text-ink-muted flex items-center justify-center text-sm">
        Carregando ficha D&amp;D 5e...
      </div>
    );
  }

  const {
    bonus: profBonus,
    autoBonus: autoProfBonus,
    isManual: isProfManual,
  } = getEffectiveProficiencyBonus(character.level, character.customProficiencyBonus);

  const perceptionLevel: ProficiencyLevel = character.skills?.perception ?? 'none';
  const { bonus: perceptionBonus } = getEffectiveSkillBonus(
    character.abilities.wis,
    profBonus,
    perceptionLevel,
    character.skillOverrides?.perception,
  );
  const passivePerception = 10 + perceptionBonus;

  const initiativeTotal =
    getAbilityModifier(character.abilities.dex) + (character.initiativeBonus ?? 0);

  const spellAbility: AbilityKey = character.spellcastingAbility ?? 'int';
  const spellAbilityMod = getAbilityModifier(character.abilities[spellAbility]);
  const autoSpellSaveDc = 8 + profBonus + spellAbilityMod;
  const autoSpellAttack = profBonus + spellAbilityMod;
  const effectiveSpellSaveDc =
    character.customSpellSaveDc !== null && character.customSpellSaveDc !== undefined
      ? character.customSpellSaveDc
      : autoSpellSaveDc;
  const effectiveSpellAttack =
    character.customSpellAttackBonus !== null && character.customSpellAttackBonus !== undefined
      ? character.customSpellAttackBonus
      : autoSpellAttack;

  const inspirationCount = normalizeInspiration(character.inspiration);

  function switchTab(next: SheetPageTab) {
    setTab(next);
    setSearchParams(next === 'geral' ? {} : { aba: next }, { replace: true });
  }

  return (
    <div className="min-h-dvh bg-canvas text-ink flex flex-col">
      {/* Barra Superior Fixa — Design Editorial Claro MesaViva */}
      <header className="sticky top-0 z-30 bg-surface border-b border-subtle">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 min-h-16 py-2 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => navigate('/?view=personagens')}
              className="h-9 px-2.5 rounded-md border border-subtle hover:border-strong text-ink-secondary hover:text-ink inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span className="hidden sm:inline">Personagens</span>
            </button>

            <button
              type="button"
              onClick={() => setTokenModalOpen(true)}
              title="Editar Token do Mapa"
              className="w-10 h-10 rounded-full border-2 overflow-hidden shrink-0 bg-[#1C1C1F] flex items-center justify-center text-xs font-bold text-accent-contrast cursor-pointer"
              style={{ borderColor: character.avatarColor || '#E0007A' }}
            >
              {tokenSrc ? (
                <img src={tokenSrc} alt={character.name} className="w-full h-full object-cover" />
              ) : (
                character.name.slice(0, 2).toUpperCase()
              )}
            </button>

            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-extrabold text-ink truncate leading-tight">
                {character.name}
              </h1>
              <p className="text-xs text-ink-muted truncate">
                {character.race} • {character.className} Nv. {character.level}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setTokenModalOpen(true)}
              className="h-9 px-3 rounded-md border border-strong bg-surface hover:border-accent text-ink text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <CircleDot className="w-3.5 h-3.5 text-accent" />
              <span>Token do Mapa</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveCharacterId(character.id);
                setRole('player');
                navigate('/jogador');
              }}
              className="h-9 px-3 rounded-md border border-strong bg-surface hover:bg-inset text-ink-secondary text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Swords className="w-3.5 h-3.5 text-accent-text" />
              <span className="hidden md:inline">Modo Mesa</span>
            </button>

            <button
              type="button"
              disabled={saving}
              onClick={() => void handleManualSave()}
              className={`h-9 px-4 rounded-md text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                savedBadge
                  ? 'bg-[#2E9E5B] text-accent-contrast'
                  : 'bg-accent hover:bg-accent-hover text-accent-contrast'
              }`}
            >
              {saving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : savedBadge ? (
                <Check className="w-3.5 h-3.5" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span>{saving ? 'Salvando...' : savedBadge ? 'Salvo' : 'Salvar Ficha'}</span>
            </button>
          </div>
        </div>

        {/* Sub-barra das 3 Abas Oficiais + PDF Anexado */}
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 flex items-center gap-1 overflow-x-auto border-t border-[#F0F0F0]">
          {(
            [
              { id: 'geral', label: '1. Geral e Combate', icon: <Shield className="w-3.5 h-3.5" /> },
              { id: 'historia', label: '2. História e Aparência', icon: <User className="w-3.5 h-3.5" /> },
              { id: 'magias', label: '3. Magias / Grimório', icon: <Wand2 className="w-3.5 h-3.5" /> },
              { id: 'pdf', label: 'PDF Anexado', icon: <FileText className="w-3.5 h-3.5" /> },
            ] as { id: SheetPageTab; label: string; icon: React.ReactNode }[]
          ).map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => switchTab(item.id)}
                className={`px-3.5 py-2.5 text-xs sm:text-sm font-bold whitespace-nowrap inline-flex items-center gap-1.5 border-b-2 transition-colors cursor-pointer ${
                  active
                    ? 'border-accent text-accent'
                    : 'border-transparent text-ink-secondary hover:text-ink'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </header>

      {/* Conteúdo */}
      <main className="flex-1 max-w-[1280px] w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
        {/* ================= ABA 1 — GERAL E COMBATE ================= */}
        {tab === 'geral' && (
          <div className="space-y-6">
            {/* Cabeçalho Oficial Página 1 */}
            <section className="p-5 rounded-lg bg-surface border border-subtle grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              <label className="space-y-1">
                <span className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
                  Nome do Personagem
                </span>
                <input
                  type="text"
                  value={character.name}
                  onChange={(e) => void patchChar({ name: e.target.value })}
                  className="w-full h-9 px-3 rounded-md border border-strong text-sm font-bold text-ink focus:outline-none focus:border-accent"
                />
              </label>

              <div className="grid grid-cols-[1fr_76px] gap-2">
                <label className="space-y-1">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
                    Classe
                  </span>
                  <input
                    type="text"
                    value={character.className}
                    onChange={(e) => void patchChar({ className: e.target.value })}
                    className="w-full h-9 px-3 rounded-md border border-strong text-sm text-ink focus:outline-none focus:border-accent"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
                    Nível
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={character.level}
                    onChange={(e) =>
                      void patchChar({
                        level: Math.max(1, Math.min(20, parseInt(e.target.value, 10) || 1)),
                      })
                    }
                    className="w-full h-9 px-2 rounded-md border border-strong text-sm font-bold text-center tabular-stat focus:outline-none focus:border-accent"
                  />
                </label>
              </div>

              <label className="space-y-1">
                <span className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
                  Antecedente
                </span>
                <input
                  type="text"
                  value={character.background ?? ''}
                  onChange={(e) => void patchChar({ background: e.target.value })}
                  placeholder="Ex: Soldado, Sábio..."
                  className="w-full h-9 px-3 rounded-md border border-strong text-sm text-ink focus:outline-none focus:border-accent"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
                  Nome do Jogador
                </span>
                <input
                  type="text"
                  value={character.playerName ?? ''}
                  onChange={(e) => void patchChar({ playerName: e.target.value })}
                  placeholder="Seu nome"
                  className="w-full h-9 px-3 rounded-md border border-strong text-sm text-ink focus:outline-none focus:border-accent"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
                  Raça / Espécie
                </span>
                <input
                  type="text"
                  value={character.race}
                  onChange={(e) => void patchChar({ race: e.target.value })}
                  className="w-full h-9 px-3 rounded-md border border-strong text-sm text-ink focus:outline-none focus:border-accent"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
                  Alinhamento
                </span>
                <input
                  type="text"
                  value={character.alignment ?? ''}
                  onChange={(e) => void patchChar({ alignment: e.target.value })}
                  placeholder="Ex: Leal e Bom"
                  className="w-full h-9 px-3 rounded-md border border-strong text-sm text-ink focus:outline-none focus:border-accent"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
                  Pontos de Experiência (XP)
                </span>
                <input
                  type="number"
                  min={0}
                  value={character.experiencePoints ?? 0}
                  onChange={(e) =>
                    void patchChar({
                      experiencePoints: Math.max(0, parseInt(e.target.value, 10) || 0),
                    })
                  }
                  className="w-full h-9 px-3 rounded-md border border-strong text-sm tabular-stat text-ink focus:outline-none focus:border-accent"
                />
              </label>

              <div className="flex items-end gap-2">
                <button
                  type="button"
                  onClick={() => void patchChar({ inspiration: inspirationCount > 0 ? 0 : 1 })}
                  className={`flex-1 h-9 px-3 rounded-md border text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                    inspirationCount > 0
                      ? 'bg-accent-soft border-accent text-accent'
                      : 'bg-surface border-strong text-ink-secondary'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Inspiração: {inspirationCount}</span>
                </button>
              </div>
            </section>

            {/* Grid Principal de 3 Colunas (Página 1 Oficial) */}
            <div className="grid grid-cols-1 lg:grid-cols-[300px_1fr_320px] gap-5 items-start">
              {/* COLUNA ESQUERDA: Atributos + Proficiência + Salvaguardas + Perícias */}
              <div className="space-y-4">
                {/* 6 Atributos */}
                <div className="p-4 rounded-lg bg-surface border border-subtle space-y-3">
                  <div className="flex items-center justify-between border-b border-[#F0F0F0] pb-2">
                    <h2 className="text-xs font-extrabold uppercase tracking-wider text-ink">
                      Atributos
                    </h2>
                    <div className="flex items-center gap-1.5 text-xs">
                      <span className="text-ink-muted font-semibold">Proficiência</span>
                      {editingKey === 'prof' ? (
                        <input
                          type="text"
                          inputMode="text"
                          autoFocus
                          value={draftNumber}
                          onFocus={(e) => e.currentTarget.select()}
                          onChange={(e) => setDraftNumber(sanitizeSignedIntInput(e.target.value))}
                          onBlur={() => {
                            const cleaned = draftNumber.trim();
                            setEditingKey(null);
                            if (cleaned === '') {
                              void patchChar({ customProficiencyBonus: null });
                              return;
                            }
                            const n = parseInt(cleaned, 10);
                            if (Number.isFinite(n)) {
                              void patchChar({
                                customProficiencyBonus: n === autoProfBonus ? null : n,
                              });
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                            if (e.key === 'Escape') setEditingKey(null);
                          }}
                          className="w-12 h-6 px-1.5 rounded border border-accent text-right font-bold tabular-stat"
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingKey('prof');
                            setDraftNumber(formatModifier(profBonus));
                          }}
                          title="Clique para editar manualmente o Bônus de Proficiência"
                          className={`px-2 py-0.5 rounded font-bold tabular-stat cursor-text border ${
                            isProfManual
                              ? 'bg-accent-soft border-dashed border-accent text-accent'
                              : 'bg-accent-soft border-accent-border text-accent-text'
                          }`}
                        >
                          {formatModifier(profBonus)}
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    {ABILITY_ORDER.map((ab) => {
                      const score = character.abilities[ab];
                      const mod = getAbilityModifier(score);
                      return (
                        <div
                          key={ab}
                          className="p-2 rounded-md bg-canvas border border-subtle flex flex-col items-center gap-1"
                        >
                          <span className="text-[10px] font-extrabold text-accent-text">
                            {ABILITY_LABELS[ab].short}
                          </span>
                          <span className="text-xl font-extrabold text-ink tabular-stat leading-none">
                            {formatModifier(mod)}
                          </span>
                          <input
                            type="number"
                            min={1}
                            max={30}
                            value={score}
                            aria-label={ABILITY_LABELS[ab].full}
                            onChange={(e) =>
                              void patchChar({
                                abilities: {
                                  ...character.abilities,
                                  [ab]: Math.max(1, Math.min(30, parseInt(e.target.value, 10) || 10)),
                                },
                              })
                            }
                            className="w-12 h-6 rounded border border-strong bg-surface text-center text-xs font-bold tabular-stat focus:outline-none focus:border-accent"
                          />
                        </div>
                      );
                    })}
                  </div>

                  {/* Sabedoria Passiva (Percepção) */}
                  <div className="flex items-center justify-between px-3 py-2 rounded-md bg-accent-soft border border-accent-border text-xs font-bold">
                    <span className="inline-flex items-center gap-1.5 text-ink-secondary">
                      <Eye className="w-3.5 h-3.5 text-accent" />
                      Sabedoria Passiva (Percepção)
                    </span>
                    <span className="text-sm text-accent-text tabular-stat">{passivePerception}</span>
                  </div>
                </div>

                {/* Salvaguardas (6 Atributos) */}
                <div className="p-4 rounded-lg bg-surface border border-subtle space-y-2">
                  <h2 className="text-xs font-extrabold uppercase tracking-wider text-ink border-b border-[#F0F0F0] pb-2">
                    Salvaguardas
                  </h2>
                  <div className="space-y-1">
                    {ABILITY_ORDER.map((ab) => {
                      const isProf = Boolean(character.savingThrowProficiencies?.[ab]);
                      const { bonus, autoBonus, isManual } = getEffectiveSavingThrowBonus(
                        character.abilities[ab],
                        profBonus,
                        isProf,
                        character.savingThrowOverrides?.[ab],
                      );
                      const editId = `save:${ab}`;
                      return (
                        <div
                          key={ab}
                          className="flex items-center justify-between gap-2 py-1 px-2 rounded hover:bg-canvas"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              void patchChar({
                                savingThrowProficiencies: {
                                  ...character.savingThrowProficiencies,
                                  [ab]: !isProf,
                                },
                              })
                            }
                            className="flex-1 flex items-center gap-2 text-left text-xs font-semibold text-ink cursor-pointer"
                          >
                            <span
                              className={`w-3.5 h-3.5 rounded-sm border shrink-0 ${
                                isProf
                                  ? 'bg-accent border-accent'
                                  : 'bg-surface border-strong'
                              }`}
                            />
                            <span>{ABILITY_LABELS[ab].full}</span>
                          </button>

                          {editingKey === editId ? (
                            <input
                              type="text"
                              inputMode="text"
                              autoFocus
                              value={draftNumber}
                              onFocus={(e) => e.currentTarget.select()}
                              onChange={(e) => setDraftNumber(sanitizeSignedIntInput(e.target.value))}
                              onBlur={() => {
                                const cleaned = draftNumber.trim();
                                setEditingKey(null);
                                const next = { ...(character.savingThrowOverrides ?? {}) };
                                if (cleaned === '') {
                                  delete next[ab];
                                  void patchChar({ savingThrowOverrides: next });
                                  return;
                                }
                                const n = parseInt(cleaned, 10);
                                if (Number.isFinite(n)) {
                                  if (n === autoBonus) delete next[ab];
                                  else next[ab] = n;
                                  void patchChar({ savingThrowOverrides: next });
                                }
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                                if (e.key === 'Escape') setEditingKey(null);
                              }}
                              className="w-12 h-6 px-1.5 rounded border border-accent text-right text-xs font-bold tabular-stat"
                            />
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingKey(editId);
                                setDraftNumber(formatModifier(bonus));
                              }}
                              className={`w-12 h-6 px-1.5 rounded text-right text-xs font-bold tabular-stat cursor-text border ${
                                isManual
                                  ? 'bg-accent-soft border-dashed border-accent text-accent'
                                  : 'bg-inset border-transparent text-ink-secondary hover:border-strong'
                              }`}
                            >
                              {formatModifier(bonus)}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* 18 Perícias */}
                <div className="p-4 rounded-lg bg-surface border border-subtle space-y-2">
                  <div className="flex items-center justify-between border-b border-[#F0F0F0] pb-2">
                    <h2 className="text-xs font-extrabold uppercase tracking-wider text-ink">
                      Perícias (18)
                    </h2>
                    <span className="text-[10px] text-ink-muted">Clique no número p/ editar</span>
                  </div>
                  <div className="space-y-1">
                    {DND5E_SKILLS.map((sk) => {
                      const lvl: ProficiencyLevel = character.skills?.[sk.id] ?? 'none';
                      const { bonus, autoBonus, isManual } = getEffectiveSkillBonus(
                        character.abilities[sk.ability],
                        profBonus,
                        lvl,
                        character.skillOverrides?.[sk.id],
                      );
                      const editId = `skill:${sk.id}`;
                      return (
                        <div
                          key={sk.id}
                          className="flex items-center justify-between gap-2 py-1 px-2 rounded hover:bg-canvas"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              void patchChar({
                                skills: { ...character.skills, [sk.id]: NEXT_PROF[lvl] },
                              })
                            }
                            className="flex-1 min-w-0 flex items-center gap-2 text-left text-xs font-medium text-ink cursor-pointer"
                          >
                            <span
                              className={`w-3.5 h-3.5 rounded-sm border shrink-0 flex items-center justify-center ${
                                lvl === 'expertise'
                                  ? 'bg-[#2563EB] border-[#2563EB]'
                                  : lvl === 'proficient'
                                    ? 'bg-accent border-accent'
                                    : 'bg-surface border-strong'
                              }`}
                            >
                              {lvl === 'expertise' && (
                                <span className="w-1.5 h-1.5 rounded-xs bg-surface" />
                              )}
                            </span>
                            <span className="truncate">{sk.name}</span>
                            <span className="text-[10px] font-mono text-ink-muted shrink-0">
                              ({ABILITY_LABELS[sk.ability].short})
                            </span>
                          </button>

                          {editingKey === editId ? (
                            <input
                              type="text"
                              inputMode="text"
                              autoFocus
                              value={draftNumber}
                              onFocus={(e) => e.currentTarget.select()}
                              onChange={(e) => setDraftNumber(sanitizeSignedIntInput(e.target.value))}
                              onBlur={() => {
                                const cleaned = draftNumber.trim();
                                setEditingKey(null);
                                const next = { ...(character.skillOverrides ?? {}) };
                                if (cleaned === '') {
                                  delete next[sk.id];
                                  void patchChar({ skillOverrides: next });
                                  return;
                                }
                                const n = parseInt(cleaned, 10);
                                if (Number.isFinite(n)) {
                                  if (n === autoBonus) delete next[sk.id];
                                  else next[sk.id] = n;
                                  void patchChar({ skillOverrides: next });
                                }
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                                if (e.key === 'Escape') setEditingKey(null);
                              }}
                              className="w-12 h-6 px-1.5 rounded border border-accent text-right text-xs font-bold tabular-stat"
                            />
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingKey(editId);
                                setDraftNumber(formatModifier(bonus));
                              }}
                              className={`w-12 h-6 px-1.5 rounded text-right text-xs font-bold tabular-stat cursor-text border ${
                                isManual
                                  ? 'bg-accent-soft border-dashed border-accent text-accent'
                                  : 'bg-inset border-transparent text-ink-secondary hover:border-strong'
                              }`}
                            >
                              {formatModifier(bonus)}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* COLUNA CENTRAL: Combate + Ataques & Conjuração + Equipamento & Moedas */}
              <div className="space-y-4">
                {/* Bloco de Combate */}
                <div className="p-4 rounded-lg bg-surface border border-subtle space-y-4">
                  <h2 className="text-xs font-extrabold uppercase tracking-wider text-ink border-b border-[#F0F0F0] pb-2">
                    Combate
                  </h2>

                  <div className="grid grid-cols-3 gap-3">
                    <label className="p-3 rounded-md bg-canvas border border-subtle text-center space-y-1">
                      <span className="text-[10px] font-bold uppercase text-ink-muted block">
                        Classe de Armadura
                      </span>
                      <input
                        type="number"
                        value={character.armorClass}
                        onChange={(e) =>
                          void patchChar({ armorClass: parseInt(e.target.value, 10) || 10 })
                        }
                        className="w-full text-center text-xl font-extrabold text-ink bg-transparent tabular-stat focus:outline-none"
                      />
                    </label>

                    <label className="p-3 rounded-md bg-canvas border border-subtle text-center space-y-1">
                      <span className="text-[10px] font-bold uppercase text-ink-muted block">
                        Iniciativa ({formatModifier(initiativeTotal)})
                      </span>
                      <input
                        type="number"
                        value={character.initiativeBonus ?? 0}
                        onChange={(e) =>
                          void patchChar({ initiativeBonus: parseInt(e.target.value, 10) || 0 })
                        }
                        title="Bônus extra de iniciativa além de DES"
                        className="w-full text-center text-xl font-extrabold text-ink bg-transparent tabular-stat focus:outline-none"
                      />
                    </label>

                    <label className="p-3 rounded-md bg-canvas border border-subtle text-center space-y-1">
                      <span className="text-[10px] font-bold uppercase text-ink-muted block">
                        Deslocamento
                      </span>
                      <input
                        type="text"
                        value={character.speed}
                        onChange={(e) => void patchChar({ speed: e.target.value })}
                        className="w-full text-center text-sm font-extrabold text-ink bg-transparent focus:outline-none"
                      />
                    </label>
                  </div>

                  {/* PV Máx / Atual / Temp */}
                  <div className="grid grid-cols-3 gap-3">
                    <label className="p-3 rounded-md bg-accent-soft border border-accent-border space-y-1">
                      <span className="text-[10px] font-bold uppercase text-accent-text block">
                        PV Máximos
                      </span>
                      <input
                        type="number"
                        min={1}
                        value={character.hpMax}
                        onChange={(e) =>
                          void patchChar({ hpMax: Math.max(1, parseInt(e.target.value, 10) || 1) })
                        }
                        className="w-full text-lg font-extrabold text-ink bg-transparent tabular-stat focus:outline-none"
                      />
                    </label>
                    <label className="p-3 rounded-md bg-accent-soft border border-accent space-y-1">
                      <span className="text-[10px] font-bold uppercase text-accent inline-flex items-center gap-1">
                        <Heart className="w-3 h-3" /> PV Atuais
                      </span>
                      <input
                        type="number"
                        min={0}
                        value={character.hpCurrent}
                        onChange={(e) =>
                          void patchChar({
                            hpCurrent: Math.max(0, parseInt(e.target.value, 10) || 0),
                          })
                        }
                        className="w-full text-lg font-extrabold text-accent bg-transparent tabular-stat focus:outline-none"
                      />
                    </label>
                    <label className="p-3 rounded-md bg-canvas border border-subtle space-y-1">
                      <span className="text-[10px] font-bold uppercase text-ink-muted block">
                        PV Temporários
                      </span>
                      <input
                        type="number"
                        min={0}
                        value={character.hpTemp}
                        onChange={(e) =>
                          void patchChar({ hpTemp: Math.max(0, parseInt(e.target.value, 10) || 0) })
                        }
                        className="w-full text-lg font-extrabold text-ink bg-transparent tabular-stat focus:outline-none"
                      />
                    </label>
                  </div>

                  {/* Dado de Vida + Salvaguardas contra Morte */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="p-3 rounded-md bg-canvas border border-subtle grid grid-cols-2 gap-2">
                      <label className="space-y-1">
                        <span className="text-[10px] font-bold uppercase text-ink-muted block">
                          Dado de Vida
                        </span>
                        <input
                          type="text"
                          value={character.hitDice}
                          onChange={(e) => void patchChar({ hitDice: e.target.value })}
                          className="w-full h-8 px-2 rounded border border-strong bg-surface text-xs font-bold tabular-stat"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[10px] font-bold uppercase text-ink-muted block">
                          Restantes
                        </span>
                        <input
                          type="number"
                          min={0}
                          value={character.hitDiceRemaining}
                          onChange={(e) =>
                            void patchChar({
                              hitDiceRemaining: Math.max(0, parseInt(e.target.value, 10) || 0),
                            })
                          }
                          className="w-full h-8 px-2 rounded border border-strong bg-surface text-xs font-bold tabular-stat"
                        />
                      </label>
                    </div>

                    <div className="p-3 rounded-md bg-canvas border border-subtle space-y-2">
                      <span className="text-[10px] font-bold uppercase text-ink-muted block">
                        Salvaguardas contra Morte
                      </span>
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-[#2E9E5B]">Sucessos</span>
                        <div className="flex gap-1.5">
                          {[0, 1, 2].map((i) => (
                            <button
                              key={i}
                              type="button"
                              onClick={() =>
                                void patchChar({
                                  deathSaves: {
                                    ...character.deathSaves,
                                    successes: i < character.deathSaves.successes ? i : i + 1,
                                  },
                                })
                              }
                              className={`w-4 h-4 rounded-full border cursor-pointer ${
                                i < character.deathSaves.successes
                                  ? 'bg-[#2E9E5B] border-[#2E9E5B]'
                                  : 'bg-surface border-strong'
                              }`}
                            />
                          ))}
                        </div>
                      </div>
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-[var(--danger-text)]">Falhas</span>
                        <div className="flex gap-1.5">
                          {[0, 1, 2].map((i) => (
                            <button
                              key={i}
                              type="button"
                              onClick={() =>
                                void patchChar({
                                  deathSaves: {
                                    ...character.deathSaves,
                                    failures: i < character.deathSaves.failures ? i : i + 1,
                                  },
                                })
                              }
                              className={`w-4 h-4 rounded-full border cursor-pointer ${
                                i < character.deathSaves.failures
                                  ? 'bg-crimson border-crimson'
                                  : 'bg-surface border-strong'
                              }`}
                            />
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Ataques & Conjuração */}
                <div className="p-4 rounded-lg bg-surface border border-subtle space-y-3">
                  <div className="flex items-center justify-between border-b border-[#F0F0F0] pb-2">
                    <h2 className="text-xs font-extrabold uppercase tracking-wider text-ink">
                      Ataques &amp; Conjuração
                    </h2>
                    <button
                      type="button"
                      onClick={() =>
                        void patchChar({
                          attacks: [
                            ...character.attacks,
                            {
                              id: generateUUID(),
                              name: 'Novo Ataque',
                              attackBonus: '+2',
                              damage: '1d6',
                              damageType: 'Cortante',
                            },
                          ],
                        })
                      }
                      className="text-xs font-bold text-accent hover:text-accent-hover inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" /> Adicionar
                    </button>
                  </div>

                  <div className="space-y-2">
                    {character.attacks.map((atk) => (
                      <div
                        key={atk.id}
                        className="grid grid-cols-[1fr_72px_1fr_32px] gap-2 items-center"
                      >
                        <input
                          type="text"
                          value={atk.name}
                          placeholder="Nome"
                          onChange={(e) =>
                            void patchChar({
                              attacks: character.attacks.map((a) =>
                                a.id === atk.id ? { ...a, name: e.target.value } : a,
                              ),
                            })
                          }
                          className="h-8 px-2.5 rounded border border-strong text-xs font-semibold"
                        />
                        <input
                          type="text"
                          value={atk.attackBonus}
                          placeholder="+5"
                          onChange={(e) =>
                            void patchChar({
                              attacks: character.attacks.map((a) =>
                                a.id === atk.id ? { ...a, attackBonus: e.target.value } : a,
                              ),
                            })
                          }
                          className="h-8 px-2 rounded border border-strong text-xs font-bold text-center tabular-stat"
                        />
                        <input
                          type="text"
                          value={`${atk.damage}${atk.damageType ? ` ${atk.damageType}` : ''}`}
                          placeholder="1d8+3 Cortante"
                          onChange={(e) => {
                            const [dmg, ...rest] = e.target.value.split(' ');
                            void patchChar({
                              attacks: character.attacks.map((a) =>
                                a.id === atk.id
                                  ? { ...a, damage: dmg ?? '', damageType: rest.join(' ') }
                                  : a,
                              ),
                            });
                          }}
                          className="h-8 px-2.5 rounded border border-strong text-xs"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            void patchChar({
                              attacks: character.attacks.filter((a) => a.id !== atk.id),
                            })
                          }
                          aria-label="Remover ataque"
                          className="h-8 w-8 rounded border border-subtle hover:border-crimson text-ink-muted hover:text-[var(--danger-text)] flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>

                  <textarea
                    rows={3}
                    value={character.attacksNotes ?? ''}
                    onChange={(e) => void patchChar({ attacksNotes: e.target.value })}
                    placeholder="Notas rápidas de ataques, alcance, propriedades e conjuração..."
                    className="w-full p-2.5 rounded-md border border-strong text-xs text-ink focus:outline-none focus:border-accent"
                  />
                </div>

                {/* Equipamento e Moedas (PC, PP, PE, PO, PL) */}
                <div className="p-4 rounded-lg bg-surface border border-subtle space-y-3">
                  <h2 className="text-xs font-extrabold uppercase tracking-wider text-ink border-b border-[#F0F0F0] pb-2">
                    Equipamento e Moedas
                  </h2>
                  <div className="grid grid-cols-5 gap-2">
                    {(
                      [
                        { k: 'cp', label: 'PC' },
                        { k: 'sp', label: 'PP' },
                        { k: 'ep', label: 'PE' },
                        { k: 'gp', label: 'PO' },
                        { k: 'pp', label: 'PL' },
                      ] as const
                    ).map((coin) => (
                      <label
                        key={coin.k}
                        className="p-2 rounded bg-canvas border border-subtle text-center space-y-1"
                      >
                        <span className="text-[10px] font-extrabold text-accent-text block">
                          {coin.label}
                        </span>
                        <input
                          type="number"
                          min={0}
                          value={character.currency[coin.k]}
                          onChange={(e) =>
                            void patchChar({
                              currency: {
                                ...character.currency,
                                [coin.k]: Math.max(0, parseInt(e.target.value, 10) || 0),
                              },
                            })
                          }
                          className="w-full text-center text-xs font-bold tabular-stat bg-transparent focus:outline-none"
                        />
                      </label>
                    ))}
                  </div>
                  <textarea
                    rows={5}
                    value={character.equipmentNotes ?? ''}
                    onChange={(e) => void patchChar({ equipmentNotes: e.target.value })}
                    placeholder="Liste armaduras, mochilas, poções, ferramentas e itens carregados..."
                    className="w-full p-2.5 rounded-md border border-strong text-xs text-ink focus:outline-none focus:border-accent"
                  />
                </div>
              </div>

              {/* COLUNA DIREITA: Personalidade + Proficiências & Idiomas + Características & Talentos */}
              <div className="space-y-4">
                <div className="p-4 rounded-lg bg-surface border border-subtle space-y-3">
                  <h2 className="text-xs font-extrabold uppercase tracking-wider text-ink border-b border-[#F0F0F0] pb-2">
                    Personalidade
                  </h2>
                  {(
                    [
                      { key: 'personalityTraits', label: 'Traços de Personalidade' },
                      { key: 'ideals', label: 'Ideais' },
                      { key: 'bonds', label: 'Vínculos' },
                      { key: 'flaws', label: 'Fraquezas' },
                    ] as const
                  ).map((field) => (
                    <label key={field.key} className="block space-y-1">
                      <span className="text-[11px] font-bold text-ink-secondary">{field.label}</span>
                      <textarea
                        rows={2}
                        value={character[field.key] ?? ''}
                        onChange={(e) => void patchChar({ [field.key]: e.target.value })}
                        className="w-full p-2 rounded-md border border-strong text-xs text-ink focus:outline-none focus:border-accent"
                      />
                    </label>
                  ))}
                </div>

                <div className="p-4 rounded-lg bg-surface border border-subtle space-y-2">
                  <h2 className="text-xs font-extrabold uppercase tracking-wider text-ink border-b border-[#F0F0F0] pb-2">
                    Outras Proficiências &amp; Idiomas
                  </h2>
                  <textarea
                    rows={4}
                    value={character.proficienciesAndLanguages}
                    onChange={(e) => void patchChar({ proficienciesAndLanguages: e.target.value })}
                    placeholder="Armas, armaduras, ferramentas e idiomas..."
                    className="w-full p-2.5 rounded-md border border-strong text-xs text-ink focus:outline-none focus:border-accent"
                  />
                </div>

                <div className="p-4 rounded-lg bg-surface border border-subtle space-y-2">
                  <div className="flex items-center justify-between border-b border-[#F0F0F0] pb-2">
                    <h2 className="text-xs font-extrabold uppercase tracking-wider text-ink">
                      Características &amp; Talentos
                    </h2>
                    <button
                      type="button"
                      onClick={() =>
                        void patchChar({
                          traits: [
                            ...character.traits,
                            {
                              id: generateUUID(),
                              name: 'Nova Característica',
                              source: 'Classe',
                              description: '',
                            },
                          ],
                        })
                      }
                      className="text-xs font-bold text-accent inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" /> Novo
                    </button>
                  </div>
                  <div className="space-y-2">
                    {character.traits.map((tr) => (
                      <div
                        key={tr.id}
                        className="p-2.5 rounded-md bg-canvas border border-subtle space-y-1.5"
                      >
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={tr.name}
                            onChange={(e) =>
                              void patchChar({
                                traits: character.traits.map((x) =>
                                  x.id === tr.id ? { ...x, name: e.target.value } : x,
                                ),
                              })
                            }
                            className="flex-1 h-7 px-2 rounded border border-strong bg-surface text-xs font-bold"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              void patchChar({
                                traits: character.traits.filter((x) => x.id !== tr.id),
                              })
                            }
                            className="p-1 text-ink-muted hover:text-[var(--danger-text)] cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <textarea
                          rows={2}
                          value={tr.description}
                          onChange={(e) =>
                            void patchChar({
                              traits: character.traits.map((x) =>
                                x.id === tr.id ? { ...x, description: e.target.value } : x,
                              ),
                            })
                          }
                          placeholder="Descrição da habilidade ou talento..."
                          className="w-full p-2 rounded border border-strong bg-surface text-xs"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ================= ABA 2 — HISTÓRIA E APARÊNCIA ================= */}
        {tab === 'historia' && (
          <div className="space-y-6">
            {/* Dados Físicos */}
            <section className="p-5 rounded-lg bg-surface border border-subtle grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              {(
                [
                  { k: 'age', label: 'Idade', ph: '25 anos' },
                  { k: 'height', label: 'Altura', ph: '1,78 m' },
                  { k: 'weight', label: 'Peso', ph: '75 kg' },
                  { k: 'eyes', label: 'Cor dos Olhos', ph: 'Âmbar' },
                  { k: 'skin', label: 'Cor da Pele', ph: 'Bronzeada' },
                  { k: 'hair', label: 'Cor do Cabelo', ph: 'Castanho' },
                ] as const
              ).map((f) => (
                <label key={f.k} className="space-y-1">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
                    {f.label}
                  </span>
                  <input
                    type="text"
                    value={character[f.k] ?? ''}
                    placeholder={f.ph}
                    onChange={(e) => void patchChar({ [f.k]: e.target.value })}
                    className="w-full h-9 px-3 rounded-md border border-strong text-sm text-ink focus:outline-none focus:border-accent"
                  />
                </label>
              ))}
            </section>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
              {/* Esquerda: Retrato & Aparência + História */}
              <div className="space-y-5">
                <div className="p-5 rounded-lg bg-surface border border-subtle space-y-3">
                  <div className="flex items-center justify-between border-b border-[#F0F0F0] pb-2">
                    <h2 className="text-xs font-extrabold uppercase tracking-wider text-ink">
                      Aparência do Personagem
                    </h2>
                    <button
                      type="button"
                      onClick={() => portraitInputRef.current?.click()}
                      className="text-xs font-bold text-accent hover:text-accent-hover inline-flex items-center gap-1 cursor-pointer"
                    >
                      <ImagePlus className="w-3.5 h-3.5" /> Subir Retrato
                    </button>
                    <input
                      ref={portraitInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void handleAssetUpload('portrait', file);
                        e.target.value = '';
                      }}
                    />
                  </div>

                  {portraitSrc ? (
                    <img
                      src={portraitSrc}
                      alt={`Retrato de ${character.name}`}
                      className="w-full max-h-72 object-contain rounded-md bg-canvas border border-subtle"
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => portraitInputRef.current?.click()}
                      className="w-full h-40 rounded-md border border-dashed border-strong bg-canvas hover:border-accent flex flex-col items-center justify-center gap-1.5 text-xs text-ink-muted cursor-pointer"
                    >
                      <ImagePlus className="w-5 h-5 text-accent" />
                      <span>Clique para enviar imagem do retrato (PNG, JPG ou WebP)</span>
                    </button>
                  )}

                  <textarea
                    rows={4}
                    value={character.appearanceDescription ?? ''}
                    onChange={(e) => void patchChar({ appearanceDescription: e.target.value })}
                    placeholder="Cicatrizes, vestimentas, postura, símbolos visíveis..."
                    className="w-full p-3 rounded-md border border-strong text-sm text-ink focus:outline-none focus:border-accent"
                  />
                </div>

                <div className="p-5 rounded-lg bg-surface border border-subtle space-y-2">
                  <h2 className="text-xs font-extrabold uppercase tracking-wider text-ink border-b border-[#F0F0F0] pb-2">
                    História do Personagem
                  </h2>
                  <textarea
                    rows={10}
                    value={character.backstory ?? ''}
                    onChange={(e) => void patchChar({ backstory: e.target.value })}
                    placeholder="Escreva a origem, motivações e eventos marcantes do personagem..."
                    className="w-full p-3 rounded-md border border-strong text-sm text-ink leading-relaxed focus:outline-none focus:border-accent"
                  />
                </div>
              </div>

              {/* Direita: Aliados & Organizações + Características Adicionais + Tesouros */}
              <div className="space-y-5">
                <div className="p-5 rounded-lg bg-surface border border-subtle space-y-3">
                  <div className="flex items-center justify-between border-b border-[#F0F0F0] pb-2">
                    <h2 className="text-xs font-extrabold uppercase tracking-wider text-ink">
                      Aliados &amp; Organizações
                    </h2>
                    <button
                      type="button"
                      onClick={() => symbolInputRef.current?.click()}
                      className="text-xs font-bold text-accent inline-flex items-center gap-1 cursor-pointer"
                    >
                      <ImagePlus className="w-3.5 h-3.5" /> Subir Símbolo
                    </button>
                    <input
                      ref={symbolInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void handleAssetUpload('symbol', file);
                        e.target.value = '';
                      }}
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-[1fr_140px] gap-3 items-start">
                    <div className="space-y-2">
                      <label className="block space-y-1">
                        <span className="text-[11px] font-bold text-ink-muted">
                          Nome da Organização
                        </span>
                        <input
                          type="text"
                          value={character.organizationName ?? ''}
                          onChange={(e) => void patchChar({ organizationName: e.target.value })}
                          placeholder="Ex: Ordem da Manopla, Harpistas..."
                          className="w-full h-9 px-3 rounded-md border border-strong text-sm"
                        />
                      </label>
                      <textarea
                        rows={5}
                        value={character.alliesAndOrganizations ?? ''}
                        onChange={(e) => void patchChar({ alliesAndOrganizations: e.target.value })}
                        placeholder="Contatos, mentores, facções aliadas e juramentos..."
                        className="w-full p-2.5 rounded-md border border-strong text-sm"
                      />
                    </div>

                    <div className="space-y-1">
                      <span className="text-[11px] font-bold text-ink-muted block text-center">
                        Símbolo
                      </span>
                      <button
                        type="button"
                        onClick={() => symbolInputRef.current?.click()}
                        className="w-full h-36 rounded-md border border-dashed border-strong bg-canvas hover:border-accent flex items-center justify-center overflow-hidden cursor-pointer"
                      >
                        {symbolSrc ? (
                          <img
                            src={symbolSrc}
                            alt="Símbolo da Organização"
                            className="w-full h-full object-contain p-1"
                          />
                        ) : (
                          <span className="text-[11px] text-ink-muted text-center px-2">
                            Enviar brasão / símbolo
                          </span>
                        )}
                      </button>
                    </div>
                  </div>
                </div>

                <div className="p-5 rounded-lg bg-surface border border-subtle space-y-2">
                  <h2 className="text-xs font-extrabold uppercase tracking-wider text-ink border-b border-[#F0F0F0] pb-2">
                    Características e Talentos Adicionais
                  </h2>
                  <textarea
                    rows={5}
                    value={character.additionalTraits ?? ''}
                    onChange={(e) => void patchChar({ additionalTraits: e.target.value })}
                    placeholder="Talentos extras, bênçãos, maldições ou habilidades raciais..."
                    className="w-full p-3 rounded-md border border-strong text-sm"
                  />
                </div>

                <div className="p-5 rounded-lg bg-surface border border-subtle space-y-2">
                  <h2 className="text-xs font-extrabold uppercase tracking-wider text-ink border-b border-[#F0F0F0] pb-2">
                    Tesouros
                  </h2>
                  <textarea
                    rows={4}
                    value={character.treasure ?? ''}
                    onChange={(e) => void patchChar({ treasure: e.target.value })}
                    placeholder="Gemas, relíquias, itens mágicos guardados, cartas de crédito..."
                    className="w-full p-3 rounded-md border border-strong text-sm"
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ================= ABA 3 — MAGIAS / GRIMÓRIO ================= */}
        {tab === 'magias' && (
          <div className="space-y-6">
            {/* Cabeçalho de Conjuração */}
            <section className="p-5 rounded-lg bg-surface border border-subtle grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <label className="space-y-1">
                <span className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
                  Classe Conjuradora
                </span>
                <input
                  type="text"
                  value={character.spellcastingClass ?? character.className}
                  onChange={(e) => void patchChar({ spellcastingClass: e.target.value })}
                  className="w-full h-9 px-3 rounded-md border border-strong text-sm font-bold"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
                  Atributo de Conjuração
                </span>
                <select
                  value={spellAbility}
                  onChange={(e) =>
                    void patchChar({ spellcastingAbility: e.target.value as AbilityKey })
                  }
                  className="w-full h-9 px-3 rounded-md border border-strong bg-surface text-sm font-bold"
                >
                  {ABILITY_ORDER.map((ab) => (
                    <option key={ab} value={ab}>
                      {ABILITY_LABELS[ab].full} ({ABILITY_LABELS[ab].short})
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
                  CD para Evitar Magias (Auto: {autoSpellSaveDc})
                </span>
                <input
                  type="number"
                  value={effectiveSpellSaveDc}
                  onChange={(e) => {
                    const v = e.target.value.trim();
                    if (!v) void patchChar({ customSpellSaveDc: null });
                    else void patchChar({ customSpellSaveDc: parseInt(v, 10) || autoSpellSaveDc });
                  }}
                  className="w-full h-9 px-3 rounded-md border border-strong text-sm font-extrabold tabular-stat"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
                  Mod. Ataque Mágico (Auto: {formatModifier(autoSpellAttack)})
                </span>
                <input
                  type="number"
                  value={effectiveSpellAttack}
                  onChange={(e) => {
                    const v = e.target.value.trim();
                    if (!v) void patchChar({ customSpellAttackBonus: null });
                    else
                      void patchChar({
                        customSpellAttackBonus: parseInt(v, 10) || autoSpellAttack,
                      });
                  }}
                  className="w-full h-9 px-3 rounded-md border border-strong text-sm font-extrabold tabular-stat"
                />
              </label>
            </section>

            {/* Truques (Nível 0) */}
            <section className="p-5 rounded-lg bg-surface border border-subtle space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F0F0F0] pb-2">
                <h2 className="text-xs font-extrabold uppercase tracking-wider text-accent-text inline-flex items-center gap-1.5">
                  <BookOpen className="w-4 h-4" /> Truques (Nível 0)
                </h2>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!newCantrip.trim()) return;
                    void patchChar({
                      spells: [
                        ...character.spells,
                        {
                          id: generateUUID(),
                          name: newCantrip.trim(),
                          level: 0,
                          prepared: true,
                          description: '',
                        },
                      ],
                    });
                    setNewCantrip('');
                  }}
                  className="flex items-center gap-1.5"
                >
                  <input
                    type="text"
                    value={newCantrip}
                    onChange={(e) => setNewCantrip(e.target.value)}
                    placeholder="Adicionar truque..."
                    className="h-8 px-2.5 rounded border border-strong text-xs"
                  />
                  <button
                    type="submit"
                    className="h-8 px-3 rounded bg-accent hover:bg-accent-hover text-accent-contrast text-xs font-bold cursor-pointer"
                  >
                    + Add
                  </button>
                </form>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {character.spells
                  .filter((sp) => sp.level === 0)
                  .map((sp) => (
                    <div
                      key={sp.id}
                      className="flex items-center justify-between px-3 py-2 rounded-md bg-canvas border border-subtle text-xs font-semibold"
                    >
                      <span className="truncate">{sp.name}</span>
                      <button
                        type="button"
                        onClick={() =>
                          void patchChar({
                            spells: character.spells.filter((x) => x.id !== sp.id),
                          })
                        }
                        className="text-ink-muted hover:text-[var(--danger-text)] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
              </div>
            </section>

            {/* Círculos de Magia 1º ao 9º Nível */}
            <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {SPELL_LEVELS.map((lvl) => {
                const pool = character.spellSlots.find((s) => s.level === lvl) ?? {
                  level: lvl,
                  max: 0,
                  used: 0,
                };
                const levelSpells = character.spells.filter((sp) => sp.level === lvl);

                function updateSlotPool(nextMax: number, nextUsed: number) {
                  const safeMax = Math.max(0, Math.min(9, nextMax));
                  const safeUsed = Math.max(0, Math.min(safeMax, nextUsed));
                  const exists = character!.spellSlots.some((s) => s.level === lvl);
                  const updatedPools = exists
                    ? character!.spellSlots.map((s) =>
                        s.level === lvl ? { ...s, max: safeMax, used: safeUsed } : s,
                      )
                    : [...character!.spellSlots, { level: lvl, max: safeMax, used: safeUsed }];
                  void patchChar({ spellSlots: updatedPools });
                }

                return (
                  <div
                    key={lvl}
                    className="p-4 rounded-lg bg-surface border border-subtle space-y-3 flex flex-col"
                  >
                    <div className="flex items-center justify-between border-b border-[#F0F0F0] pb-2">
                      <span className="text-xs font-extrabold uppercase tracking-wider text-ink">
                        {lvl}º Círculo
                      </span>
                      <div className="flex items-center gap-2 text-[11px] tabular-stat">
                        <label className="inline-flex items-center gap-1">
                          <span className="text-ink-muted">Total:</span>
                          <input
                            type="number"
                            min={0}
                            max={9}
                            value={pool.max}
                            onChange={(e) =>
                              updateSlotPool(parseInt(e.target.value, 10) || 0, pool.used)
                            }
                            className="w-10 h-6 rounded border border-strong text-center font-bold"
                          />
                        </label>
                      </div>
                    </div>

                    {/* Caixas marcáveis de Espaços Utilizados */}
                    {pool.max > 0 && (
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-ink-muted font-semibold">
                          Gastos ({pool.used}/{pool.max})
                        </span>
                        <div className="flex flex-wrap gap-1">
                          {Array.from({ length: pool.max }).map((_, idx) => {
                            const spent = idx < pool.used;
                            return (
                              <button
                                key={idx}
                                type="button"
                                onClick={() =>
                                  updateSlotPool(pool.max, spent ? idx : idx + 1)
                                }
                                aria-label={`Espaço ${idx + 1} do ${lvl}º círculo`}
                                className={`w-4 h-4 rounded-sm border cursor-pointer ${
                                  spent
                                    ? 'bg-accent border-accent'
                                    : 'bg-surface border-strong'
                                }`}
                              />
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Lista de Magias Conhecidas com checkbox Preparada */}
                    <div className="space-y-1.5 flex-1">
                      {levelSpells.map((sp) => (
                        <div
                          key={sp.id}
                          className="flex items-center justify-between gap-2 px-2 py-1.5 rounded bg-canvas border border-[#F0F0F0] text-xs"
                        >
                          <label className="flex items-center gap-2 min-w-0 cursor-pointer flex-1">
                            <input
                              type="checkbox"
                              checked={Boolean(sp.prepared)}
                              onChange={() =>
                                void patchChar({
                                  spells: character.spells.map((x) =>
                                    x.id === sp.id ? { ...x, prepared: !x.prepared } : x,
                                  ),
                                })
                              }
                              className="accent-accent shrink-0"
                            />
                            <span
                              className={`truncate ${
                                sp.prepared ? 'font-bold text-ink' : 'text-ink-secondary'
                              }`}
                            >
                              {sp.name}
                            </span>
                          </label>
                          <button
                            type="button"
                            onClick={() =>
                              void patchChar({
                                spells: character.spells.filter((x) => x.id !== sp.id),
                              })
                            }
                            className="text-ink-muted hover:text-[var(--danger-text)] cursor-pointer shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const name = (newSpellByLevel[lvl] ?? '').trim();
                        if (!name) return;
                        void patchChar({
                          spells: [
                            ...character.spells,
                            {
                              id: generateUUID(),
                              name,
                              level: lvl,
                              prepared: false,
                              description: '',
                            },
                          ],
                        });
                        setNewSpellByLevel((prev) => ({ ...prev, [lvl]: '' }));
                      }}
                      className="flex items-center gap-1.5 pt-1"
                    >
                      <input
                        type="text"
                        value={newSpellByLevel[lvl] ?? ''}
                        onChange={(e) =>
                          setNewSpellByLevel((prev) => ({ ...prev, [lvl]: e.target.value }))
                        }
                        placeholder={`Nova magia de ${lvl}º círculo...`}
                        className="flex-1 min-w-0 h-8 px-2.5 rounded border border-strong text-xs"
                      />
                      <button
                        type="submit"
                        className="h-8 px-2.5 rounded bg-accent-soft hover:bg-accent border border-accent-border text-accent-text hover:text-accent-contrast text-xs font-bold cursor-pointer transition-colors"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </form>
                  </div>
                );
              })}
            </section>
          </div>
        )}

        {/* ================= ABA 4 — PDF ANEXADO ================= */}
        {tab === 'pdf' && (
          <div className="space-y-4">
            <div className="p-4 rounded-lg bg-surface border border-subtle flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-extrabold text-ink">
                  Importar Ficha em PDF com Extração Automática (AcroForm)
                </h2>
                <p className="text-xs text-ink-muted">
                  Envie uma ficha D&amp;D 5e preenchível para pré-preencher a ficha digital e
                  visualizar/editar o PDF diretamente abaixo.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {(character.pdfSheetBlobId || character.pdfSheetUrl) && (
                  <button
                    type="button"
                    disabled={removingPdf}
                    onClick={() => setRemovePdfModalOpen(true)}
                    className="h-9 px-3.5 rounded-md bg-crimson-soft border border-crimson text-[var(--danger-text)] hover:bg-crimson hover:text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-60"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>Remover PDF</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => pdfImportRef.current?.click()}
                  className="h-9 px-4 rounded-md bg-accent hover:bg-accent-hover text-accent-contrast text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <FileUp className="w-4 h-4" />
                  <span>
                    {character.pdfSheetBlobId || character.pdfSheetUrl
                      ? 'Substituir PDF'
                      : 'Subir / Extrair PDF'}
                  </span>
                </button>
              </div>
              <input
                ref={pdfImportRef}
                type="file"
                accept="application/pdf,.pdf"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleImportPdfWithExtraction(file);
                  e.target.value = '';
                }}
              />
            </div>

            <div className="rounded-lg bg-[#1A1815] p-3 text-[#F1ECE1]">
              <PdfSheetEditor
                character={character}
                onCharacterUpdated={(updated) => {
                  if (!updated.pdfSheetBlobId && !updated.pdfSheetUrl) {
                    showToast('PDF removido. Dados da ficha D&D 5e mantidos intactos.');
                  }
                }}
              />
            </div>
          </div>
        )}
      </main>

      {/* Modal de Confirmação para Remover PDF da Ficha */}
      <Modal
        open={removePdfModalOpen}
        onClose={() => {
          if (!removingPdf) setRemovePdfModalOpen(false);
        }}
        title="Remover PDF Anexado"
        subtitle="Apenas o arquivo PDF será removido desta ficha."
        size="sm"
      >
        <div className="space-y-4">
          <div className="p-3 rounded-md bg-inset border border-subtle space-y-1">
            <div className="text-sm font-bold text-ink break-words">
              {character.pdfSheetFileName || 'Ficha.pdf'}
            </div>
            <div className="text-xs text-ink-muted">Personagem: {character.name}</div>
          </div>
          <p className="text-xs text-ink-secondary leading-relaxed">
            Apenas o arquivo PDF anexado será apagado (do navegador e do armazenamento online).
            Todos os dados editáveis da ficha D&amp;D 5e permanecerão intactos.
          </p>
          <div className="flex justify-end gap-2 pt-1">
            <Button
              variant="secondary"
              size="sm"
              disabled={removingPdf}
              onClick={() => setRemovePdfModalOpen(false)}
            >
              Cancelar
            </Button>
            <Button
              variant="danger"
              size="sm"
              disabled={removingPdf}
              icon={
                removingPdf ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )
              }
              onClick={async () => {
                if (removingPdf) return;
                setRemovingPdf(true);
                try {
                  await removeCharacterPdfSheet(character);
                  setRemovePdfModalOpen(false);
                  showToast('PDF removido. Dados da ficha D&D 5e mantidos intactos.');
                } catch (err) {
                  showToast(err instanceof Error ? err.message : 'Erro ao remover PDF.');
                } finally {
                  setRemovingPdf(false);
                }
              }}
            >
              {removingPdf ? 'Removendo...' : 'Remover PDF'}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-lg bg-ink text-canvas text-xs font-semibold shadow-lg">
          {toast}
        </div>
      )}

      {/* Modal Criador de Token do Mapa */}
      <TokenCreatorModal
        open={tokenModalOpen}
        onClose={() => setTokenModalOpen(false)}
        character={character}
        onSaved={() => showToast('Token salvo e sincronizado com o Mapa Tático.')}
      />
    </div>
  );
}
