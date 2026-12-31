import { generateUUID } from '../../utils/uuid';
import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  ChevronsLeft,
  Dices,
  Filter,
  Lightbulb,
  MessageSquare,
  Plus,
  Printer,
  ScrollText,
  Search,
  Shield,
  SlidersHorizontal,
  User,
  UserCheck,
  Wrench,
  X,
} from 'lucide-react';
import { db, saveBlob } from '../../db/database';
import {
  ABILITY_LABELS,
  DND5E_SKILLS,
  formatModifier,
  getAbilityModifier,
  getProficiencyBonus,
  getSkillBonus,
} from '../../lib/dnd5e';
import { useSessionStore } from '../../stores/useSessionStore';
import { createBlankCharacter } from '../player/useCharacterSync';
import { DiceRollerDrawer } from '../player/DiceRollerDrawer';
import type { AbilityKey, Character, ProficiencyLevel } from '../../types';
import {
  BUILDER_BACKGROUNDS,
  BUILDER_CLASSES,
  BUILDER_SPECIES,
  STANDARD_LANGUAGES,
} from './builderCatalog';

type BuilderStepId = 1 | 2 | 3 | 4 | 5;

const STEPS: { id: BuilderStepId; label: string }[] = [
  { id: 1, label: 'Classe' },
  { id: 2, label: 'Espécie' },
  { id: 3, label: 'Antecedente' },
  { id: 4, label: 'Perícias' },
  { id: 5, label: 'Sobre' },
];

const NEXT_PROF: Record<ProficiencyLevel, ProficiencyLevel> = {
  none: 'proficient',
  proficient: 'expertise',
  expertise: 'none',
};

export function CharacterBuilderPage() {
  const navigate = useNavigate();
  const { activeCampaignId, setActiveCampaignId, setActiveCharacterId, setRole } = useSessionStore();
  const campaigns = useLiveQuery(() => db.campaigns.orderBy('updatedAt').reverse().toArray(), []);

  const [step, setStep] = useState<BuilderStepId>(1);
  const [topHeaderOpen, setTopHeaderOpen] = useState(true);
  const [diceOpen, setDiceOpen] = useState(false);

  // Avatar
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreviewUrl, setAvatarPreviewUrl] = useState<string | null>(null);

  // Buscas
  const [classSearch, setClassSearch] = useState('');
  const [speciesSearch, setSpeciesSearch] = useState('');
  const [bgSearch, setBgSearch] = useState('');

  // Seleções
  const [selectedClassId, setSelectedClassId] = useState<string | null>(null);
  const [customClassName, setCustomClassName] = useState('');
  const [addingCustomClass, setAddingCustomClass] = useState(false);

  const [selectedSpeciesId, setSelectedSpeciesId] = useState<string | null>(null);
  const [customSpeciesName, setCustomSpeciesName] = useState('');
  const [addingCustomSpecies, setAddingCustomSpecies] = useState(false);

  const [selectedBgId, setSelectedBgId] = useState<string | null>(null);
  const [customBgName, setCustomBgName] = useState('');
  const [addingCustomBg, setAddingCustomBg] = useState(false);

  // Perícias (Etapa 4)
  const [skills, setSkills] = useState<Record<string, ProficiencyLevel>>({});

  // Sobre (Etapa 5)
  const [charName, setCharName] = useState('Novo Personagem');
  const [pronouns, setPronouns] = useState('');
  const [alignment, setAlignment] = useState('');
  const [faith, setFaith] = useState('');
  const [lifestyle, setLifestyle] = useState('');
  const [selectedLanguages, setSelectedLanguages] = useState<string[]>(['Comum']);
  const [hair, setHair] = useState('');
  const [skin, setSkin] = useState('');
  const [eyes, setEyes] = useState('');
  const [height, setHeight] = useState('');
  const [weight, setWeight] = useState('');
  const [age, setAge] = useState('');
  const [gender, setGender] = useState('');

  // Cards recolhíveis na Etapa 5
  const [openCards, setOpenCards] = useState({
    you: true,
    details: true,
    languages: true,
    physical: true,
  });

  const [saving, setSaving] = useState(false);

  const selectedClass = BUILDER_CLASSES.find((c) => c.id === selectedClassId) ?? null;
  const selectedSpecies = BUILDER_SPECIES.find((s) => s.id === selectedSpeciesId) ?? null;
  const selectedBg = BUILDER_BACKGROUNDS.find((b) => b.id === selectedBgId) ?? null;

  const baseAbilities: Record<AbilityKey, number> = useMemo(() => {
    const scores: Record<AbilityKey, number> = {
      str: 10,
      dex: 10,
      con: 12,
      int: 10,
      wis: 10,
      cha: 10,
    };
    if (selectedClass) {
      scores[selectedClass.primaryAbility] = 15;
    }
    return scores;
  }, [selectedClass]);

  const profBonus = getProficiencyBonus(1);

  const stepCompleted: Record<BuilderStepId, boolean> = {
    1: Boolean(selectedClassId && (selectedClassId !== 'custom' || customClassName.trim())),
    2: Boolean(selectedSpeciesId && (selectedSpeciesId !== 'custom' || customSpeciesName.trim())),
    3: Boolean(selectedBgId && (selectedBgId !== 'custom' || customBgName.trim())),
    4: Object.values(skills).some((v) => v !== 'none'),
    5: Boolean(charName.trim()),
  };

  const filteredClasses = useMemo(() => {
    const q = classSearch.trim().toLowerCase();
    if (!q) return BUILDER_CLASSES;
    return BUILDER_CLASSES.filter((c) => c.name.toLowerCase().includes(q));
  }, [classSearch]);

  const filteredSpecies = useMemo(() => {
    const q = speciesSearch.trim().toLowerCase();
    if (!q) return BUILDER_SPECIES;
    return BUILDER_SPECIES.filter((s) => s.name.toLowerCase().includes(q));
  }, [speciesSearch]);

  const filteredBgs = useMemo(() => {
    const q = bgSearch.trim().toLowerCase();
    if (!q) return BUILDER_BACKGROUNDS;
    return BUILDER_BACKGROUNDS.filter((b) => b.name.toLowerCase().includes(q));
  }, [bgSearch]);

  function handleSelectSpecies(id: string) {
    setSelectedSpeciesId(id);
    const sp = BUILDER_SPECIES.find((s) => s.id === id);
    if (sp && sp.languages.length > 0) {
      setSelectedLanguages((prev) => Array.from(new Set([...prev, ...sp.languages])));
    }
  }

  function handleSelectBackground(id: string) {
    setSelectedBgId(id);
    const bg = BUILDER_BACKGROUNDS.find((b) => b.id === id);
    if (bg && bg.skills.length > 0) {
      setSkills((prev) => {
        const next = { ...prev };
        for (const sk of bg.skills) {
          if (!next[sk] || next[sk] === 'none') next[sk] = 'proficient';
        }
        return next;
      });
    }
  }

  function cycleSkill(skillId: string) {
    setSkills((prev) => {
      const cur: ProficiencyLevel = prev[skillId] ?? 'none';
      return { ...prev, [skillId]: NEXT_PROF[cur] };
    });
  }

  function toggleLanguage(lang: string) {
    setSelectedLanguages((prev) =>
      prev.includes(lang) ? prev.filter((l) => l !== lang) : [...prev, lang],
    );
  }

  function handleAvatarPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setAvatarFile(file);
    if (avatarPreviewUrl) URL.revokeObjectURL(avatarPreviewUrl);
    setAvatarPreviewUrl(URL.createObjectURL(file));
    e.target.value = '';
  }

  async function handleFinishAndReview() {
    if (saving) return;
    setSaving(true);
    try {
      let targetCampaignId = activeCampaignId ?? campaigns?.[0]?.id ?? '';
      if (!targetCampaignId) {
        const now = Date.now();
        targetCampaignId = `camp-${generateUUID().slice(0, 8)}`;
        await db.campaigns.add({
          id: targetCampaignId,
          name: 'Minha Primeira Campanha',
          system: 'D&D 5e',
          createdAt: now,
          updatedAt: now,
        });
        setActiveCampaignId(targetCampaignId);
      }

      const finalName = charName.trim() || 'Novo Personagem';
      const finalClass =
        selectedClassId === 'custom'
          ? customClassName.trim() || 'Personalizada'
          : selectedClass?.name || 'Guerreiro';
      const finalSpecies =
        selectedSpeciesId === 'custom'
          ? customSpeciesName.trim() || 'Personalizada'
          : selectedSpecies?.name || 'Humano';
      const finalBg =
        selectedBgId === 'custom'
          ? customBgName.trim() || 'Personalizado'
          : selectedBg?.name || undefined;

      const base = createBlankCharacter(targetCampaignId, finalName);
      let avatarBlobId: string | undefined;
      if (avatarFile) {
        avatarBlobId = await saveBlob(avatarFile, `sync-avatar-${base.id}`);
      }

      const saveProfs = { ...base.savingThrowProficiencies };
      if (selectedClass) {
        for (const k of Object.keys(saveProfs) as AbilityKey[]) {
          saveProfs[k] = selectedClass.saveProficiencies.includes(k);
        }
      }

      const physicalSummary = [
        pronouns && `Pronomes: ${pronouns}`,
        alignment && `Alinhamento: ${alignment}`,
        faith && `Fé: ${faith}`,
        lifestyle && `Estilo de Vida: ${lifestyle}`,
        hair && `Cabelo: ${hair}`,
        skin && `Pele: ${skin}`,
        eyes && `Olhos: ${eyes}`,
        height && `Altura: ${height}`,
        weight && `Peso: ${weight}`,
        age && `Idade: ${age}`,
        gender && `Gênero: ${gender}`,
      ]
        .filter(Boolean)
        .join(' • ');

      const created: Character = {
        ...base,
        race: finalSpecies,
        className: finalClass,
        background: finalBg,
        avatarBlobId,
        avatarColor: selectedClass?.accentColor ?? '#C99A3E',
        abilities: baseAbilities,
        savingThrowProficiencies: saveProfs,
        skills,
        hpCurrent: selectedClass?.hpBase ?? 12,
        hpMax: selectedClass?.hpBase ?? 12,
        armorClass: selectedClass?.acBase ?? 14,
        hitDice: selectedClass?.hitDie ?? '1d8',
        speed: selectedSpecies?.speed ?? '9 m (30 pés)',
        proficienciesAndLanguages: [
          selectedLanguages.length > 0 ? `Idiomas: ${selectedLanguages.join(', ')}.` : '',
          physicalSummary,
        ]
          .filter(Boolean)
          .join('\n'),
        updatedAt: Date.now(),
      };

      await db.characters.add(created);
      setActiveCharacterId(created.id);
      setRole('player');
      navigate('/jogador');
    } finally {
      setSaving(false);
    }
  }

  const currentStepMeta = STEPS.find((s) => s.id === step)!;

  return (
    <div className="min-h-dvh flex flex-col bg-[#0A0A0B] text-[#F2F2F2]">
      {/* Header Branco Compacto Recolhível — fiel à referência */}
      <div className="relative bg-surface text-ink border-b border-subtle shrink-0">
        {topHeaderOpen && (
          <>
            <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-12 flex items-center justify-between border-b border-[#F0F0F0]">
              <div className="w-24 hidden sm:block" />
              <button
                type="button"
                onClick={() => navigate('/?view=personagens')}
                className="text-[18px] font-extrabold tracking-tight text-ink cursor-pointer"
              >
                ProjetoRPG<span className="font-normal text-ink-muted">Personagens</span>
              </button>
              <div className="flex items-center gap-3 text-ink-secondary">
                <button
                  type="button"
                  onClick={() => window.print()}
                  title="Imprimir"
                  className="p-1 hover:text-ink cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  title="Dicas de criação"
                  className="p-1 hover:text-ink cursor-pointer"
                >
                  <Lightbulb className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  title="Notas rápidas"
                  className="hidden sm:inline-flex p-1 hover:text-ink cursor-pointer"
                >
                  <MessageSquare className="w-4 h-4" />
                </button>
                <span className="hidden md:inline-flex items-center gap-1 text-xs font-semibold text-ink-secondary">
                  Mesa Local
                </span>
              </div>
            </div>

            {/* Sub-barra com Avatar Central Sobreposto */}
            <div className="max-w-[1100px] mx-auto px-4 h-12 flex items-center justify-center gap-4 sm:gap-8 text-xs font-semibold text-ink-secondary">
              <button
                type="button"
                onClick={() => setDiceOpen(true)}
                className="inline-flex items-center gap-1.5 hover:text-accent cursor-pointer"
              >
                <Wrench className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Ferramentas</span>
              </button>

              <button
                type="button"
                onClick={() => setStep(5)}
                className="inline-flex items-center gap-1.5 hover:text-accent cursor-pointer"
              >
                <ScrollText className="w-3.5 h-3.5" />
                <span className="hidden md:inline">Biografia e informações</span>
                <span className="md:hidden">Bio</span>
              </button>

              {/* Avatar Circular Central */}
              <button
                type="button"
                onClick={() => avatarInputRef.current?.click()}
                className="relative -mt-3 flex flex-col items-center group cursor-pointer"
                title="Enviar avatar do personagem"
              >
                <span className="w-11 h-11 rounded-full bg-[#1C1C1F] border-2 border-[#FFFFFF] shadow-sm overflow-hidden flex items-center justify-center text-accent-contrast">
                  {avatarPreviewUrl ? (
                    <img
                      src={avatarPreviewUrl}
                      alt="Avatar"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <User className="w-5 h-5 text-[#A69D8F]" />
                  )}
                </span>
                <span className="text-[10px] font-bold text-ink group-hover:text-accent inline-flex items-center gap-0.5 mt-0.5">
                  <Camera className="w-2.5 h-2.5" /> Editar Avatar
                </span>
              </button>
              <input
                ref={avatarInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={handleAvatarPick}
              />

              <button
                type="button"
                onClick={() => setDiceOpen(true)}
                className="inline-flex items-center gap-1.5 hover:text-accent cursor-pointer"
              >
                <Dices className="w-3.5 h-3.5" />
                <span className="hidden md:inline">Registro de rolagem</span>
                <span className="md:hidden">Dados</span>
              </button>

              <button
                type="button"
                onClick={() => navigate('/mestre')}
                className="inline-flex items-center gap-1.5 hover:text-accent cursor-pointer"
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Compêndio</span>
              </button>
            </div>
          </>
        )}

        {/* Botão circular pequeno para recolher/expandir o header branco */}
        <button
          type="button"
          onClick={() => setTopHeaderOpen((v) => !v)}
          aria-label={topHeaderOpen ? 'Recolher cabeçalho' : 'Expandir cabeçalho'}
          className="absolute -bottom-3 left-3 z-20 w-6 h-6 rounded-full bg-surface border border-strong text-ink flex items-center justify-center cursor-pointer hover:border-accent"
        >
          {topHeaderOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>
      </div>

      {/* Sub-header da Etapa (Dark Mode + Borda inferior carmesim #5C1A1B) */}
      <div className="border-b border-[#5C1A1B] bg-[#0A0A0B] shrink-0">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-8 h-12 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <h1 className="text-[18px] font-bold text-accent-contrast">{currentStepMeta.label}</h1>
            {stepCompleted[step] ? (
              <span
                className="w-5 h-5 rounded-full border border-[#2E9E5B] text-[#2E9E5B] flex items-center justify-center"
                title="Etapa concluída"
              >
                <Check className="w-3 h-3 stroke-[3]" />
              </span>
            ) : (
              <span
                className="w-5 h-5 rounded-full border border-[#D4A72C] text-[#D4A72C] flex items-center justify-center"
                title="Etapa pendente"
              >
                <AlertCircle className="w-3 h-3" />
              </span>
            )}
          </div>

          <div className="flex items-center gap-3 sm:gap-4 text-xs font-semibold text-[#D4D4D8]">
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleFinishAndReview()}
              className="inline-flex items-center gap-1.5 hover:text-accent-contrast cursor-pointer transition-colors"
            >
              <span className="hidden sm:inline">Revisar Personagem</span>
              <span className="sm:hidden">Revisar</span>
              <UserCheck className="w-3.5 h-3.5" />
            </button>
            <span className="text-[#3F3F46]">|</span>
            <button
              type="button"
              onClick={() => navigate('/mestre')}
              className="hidden sm:inline-flex items-center gap-1.5 hover:text-accent-contrast cursor-pointer transition-colors"
            >
              <span>Compêndio</span>
              <BookOpen className="w-3.5 h-3.5" />
            </button>
            <span className="hidden sm:inline text-[#3F3F46]">|</span>
            <button
              type="button"
              onClick={() => navigate('/?view=personagens')}
              className="inline-flex items-center gap-1 hover:text-accent-contrast cursor-pointer transition-colors"
            >
              <span>Sair</span>
              <X className="w-4 h-4 stroke-[2.5]" />
            </button>
          </div>
        </div>
      </div>

      {/* Área Principal do Wizard (2 colunas com scroll independente) */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-8 py-5 pb-28">
        {/* ETAPA 1 — CLASSE */}
        {step === 1 && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
            {/* Coluna Esquerda: Busca + Grid 3 colunas de cards verticais */}
            <div className="space-y-3 lg:max-h-[calc(100vh-260px)] lg:overflow-y-auto lg:pr-2">
              <div className="flex items-center gap-2 h-10 px-3 rounded-md bg-[#141416] border border-[#6E2426]">
                <Search className="w-4 h-4 text-[#8E8E93] shrink-0" />
                <input
                  type="text"
                  value={classSearch}
                  onChange={(e) => setClassSearch(e.target.value)}
                  placeholder="Buscar Classes"
                  className="flex-1 bg-transparent text-sm text-[#F2F2F2] placeholder:text-[#71717A] focus:outline-none"
                />
                <Filter className="w-4 h-4 text-[#D4D4D8] shrink-0" />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {filteredClasses.map((cls) => {
                  const selected = selectedClassId === cls.id;
                  return (
                    <button
                      key={cls.id}
                      type="button"
                      onClick={() => {
                        setSelectedClassId(cls.id);
                        if (cls.id === 'custom') setAddingCustomClass(true);
                      }}
                      className={`relative aspect-[3/4] rounded-md overflow-hidden border text-left flex flex-col justify-between transition-colors duration-150 cursor-pointer bg-[#1C1C1F] ${
                        selected
                          ? 'border-accent ring-2 ring-accent/60'
                          : 'border-[#2A2A2D] hover:border-[#8A2B2E]'
                      }`}
                    >
                      {/* Badge topo direito */}
                      <div className="p-2 flex items-center justify-between">
                        <span className="w-5 h-5 rounded-sm bg-[#0A0A0B]/70 text-[#A1A1AA] flex items-center justify-center">
                          <Shield className="w-3 h-3" />
                        </span>
                        {cls.badge && (
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold text-accent-contrast ${
                              cls.badge === 'Personalizado' ? 'bg-[#8C7242]' : 'bg-[#7A1C1E]'
                            }`}
                          >
                            {cls.badge}
                          </span>
                        )}
                      </div>

                      {/* Silhueta / ícone central limpo */}
                      <div className="flex-1 flex items-center justify-center">
                        <div
                          className="w-16 h-16 rounded-full flex items-center justify-center border-2"
                          style={{
                            backgroundColor: '#111113',
                            borderColor: cls.accentColor,
                            color: cls.accentColor,
                          }}
                        >
                          <Shield className="w-7 h-7" />
                        </div>
                      </div>

                      {/* Faixa escura inferior com nome */}
                      <div className="px-2.5 py-2.5 bg-[#121214]/95 border-t border-[#2A2A2D] text-center">
                        <span className="text-xs font-bold text-accent-contrast truncate block">
                          {cls.name}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Coluna Direita: Painéis explicativos com borda carmesim */}
            <div className="space-y-4 lg:max-h-[calc(100vh-260px)] lg:overflow-y-auto lg:pr-1">
              <div className="p-5 rounded-md bg-[#141416] border border-[#4A1E20] space-y-5">
                <div className="space-y-2">
                  <h2 className="text-[22px] font-bold text-accent-contrast">
                    {selectedClass ? selectedClass.name : 'Escolha sua Classe'}
                  </h2>
                  <p className="text-[14px] text-[#D4D4D8] leading-relaxed">
                    {selectedClass
                      ? `${selectedClass.description} Dado de Vida ${selectedClass.hitDie}, CA inicial sugerida ${selectedClass.acBase} e atributo principal ${ABILITY_LABELS[selectedClass.primaryAbility].full}.`
                      : 'Aqui você escolhe a classe do seu personagem. Todo aventureiro possui uma vocação que define seus talentos especiais, pontos de vida iniciais e táticas em combate.'}
                  </p>
                </div>

                <div className="space-y-2.5 pt-2 border-t border-[#2A2426]">
                  <h3 className="text-[18px] font-bold text-accent-contrast">Classe Personalizada</h3>
                  <p className="text-[13px] text-[#A1A1AA] leading-relaxed">
                    Tem uma ideia de classe diferente ou homebrew da sua mesa? Crie manualmente com
                    suas próprias características e proficiências.
                  </p>

                  {addingCustomClass ? (
                    <div className="flex items-center gap-2 pt-1">
                      <input
                        type="text"
                        autoFocus
                        value={customClassName}
                        onChange={(e) => setCustomClassName(e.target.value)}
                        placeholder="Nome da classe personalizada..."
                        className="flex-1 h-9 px-3 rounded bg-[#0D0D0E] border border-[#8A2B2E] text-sm text-accent-contrast focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedClassId('custom');
                          setAddingCustomClass(false);
                        }}
                        className="h-9 px-3 rounded bg-[#7A1C1E] hover:bg-[#962225] text-xs font-bold text-accent-contrast cursor-pointer"
                      >
                        Aplicar
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedClassId('custom');
                        setAddingCustomClass(true);
                      }}
                      className="h-9 px-4 rounded bg-[#1A1213] hover:bg-[#261618] border border-[#8A2B2E] text-xs font-semibold text-[#F2F2F2] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Adicionar Classe Personalizada</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="p-5 rounded-md bg-[#141416] border border-[#4A1E20] space-y-2">
                <h3 className="text-[18px] font-bold text-accent-contrast">Por onde começar?</h3>
                <p className="text-[13px] text-[#A1A1AA] leading-relaxed">
                  Não sabe qual escolher? Pense no papel que você imagina na mesa: linha de frente
                  (Guerreiro, Bárbaro, Paladino), suporte e magia divina (Clérigo, Druida) ou
                  astúcia e dano arcano (Ladino, Mago, Bardo).
                </p>
              </div>
            </div>
          </div>
        )}

        {/* ETAPA 2 — ESPÉCIE */}
        {step === 2 && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
            <div className="space-y-3 lg:max-h-[calc(100vh-260px)] lg:overflow-y-auto lg:pr-2">
              <div className="flex items-center gap-2 h-10 px-3 rounded-md bg-[#141416] border border-[#6E2426]">
                <Search className="w-4 h-4 text-[#8E8E93] shrink-0" />
                <input
                  type="text"
                  value={speciesSearch}
                  onChange={(e) => setSpeciesSearch(e.target.value)}
                  placeholder="Buscar Espécies"
                  className="flex-1 bg-transparent text-sm text-[#F2F2F2] placeholder:text-[#71717A] focus:outline-none"
                />
                <Filter className="w-4 h-4 text-[#D4D4D8] shrink-0" />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {filteredSpecies.map((sp) => {
                  const selected = selectedSpeciesId === sp.id;
                  return (
                    <button
                      key={sp.id}
                      type="button"
                      onClick={() => {
                        handleSelectSpecies(sp.id);
                        if (sp.id === 'custom') setAddingCustomSpecies(true);
                      }}
                      className={`relative aspect-[3/4] rounded-md overflow-hidden border text-left flex flex-col justify-between transition-colors duration-150 cursor-pointer bg-[#1C1C1F] ${
                        selected
                          ? 'border-accent ring-2 ring-accent/60'
                          : 'border-[#2A2A2D] hover:border-[#8A2B2E]'
                      }`}
                    >
                      <div className="p-2 flex items-center justify-end">
                        {sp.badge && (
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold text-accent-contrast ${
                              sp.badge === 'Personalizado' ? 'bg-[#8C7242]' : 'bg-[#7A1C1E]'
                            }`}
                          >
                            {sp.badge}
                          </span>
                        )}
                      </div>

                      <div className="flex-1 flex items-center justify-center">
                        <div className="w-16 h-16 rounded-full bg-[#111113] border border-[#3F3F46] text-[#D4D4D8] flex items-center justify-center">
                          <User className="w-7 h-7" />
                        </div>
                      </div>

                      <div className="px-2.5 py-2.5 bg-[#121214]/95 border-t border-[#2A2A2D] text-center">
                        <span className="text-xs font-bold text-accent-contrast truncate block">
                          {sp.name}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-4 lg:max-h-[calc(100vh-260px)] lg:overflow-y-auto lg:pr-1">
              <div className="p-5 rounded-md bg-[#141416] border border-[#4A1E20] space-y-5">
                <div className="space-y-2">
                  <h2 className="text-[22px] font-bold text-accent-contrast">
                    {selectedSpecies ? selectedSpecies.name : 'Selecione sua Espécie'}
                  </h2>
                  <p className="text-[14px] text-[#D4D4D8] leading-relaxed">
                    {selectedSpecies
                      ? `${selectedSpecies.description} Deslocamento base: ${selectedSpecies.speed}. Idiomas iniciais: ${selectedSpecies.languages.join(', ')}.`
                      : 'A espécie define traços físicos, deslocamento, idiomas e herança ancestral do seu personagem no mundo da campanha.'}
                  </p>
                </div>

                <div className="space-y-2.5 pt-2 border-t border-[#2A2426]">
                  <h3 className="text-[18px] font-bold text-accent-contrast">Espécie Personalizada</h3>
                  <p className="text-[13px] text-[#A1A1AA] leading-relaxed">
                    Quer jogar com uma ancestralidade exclusiva do cenário? Adicione manualmente o
                    nome da sua espécie personalizada.
                  </p>
                  {addingCustomSpecies ? (
                    <div className="flex items-center gap-2 pt-1">
                      <input
                        type="text"
                        autoFocus
                        value={customSpeciesName}
                        onChange={(e) => setCustomSpeciesName(e.target.value)}
                        placeholder="Nome da espécie personalizada..."
                        className="flex-1 h-9 px-3 rounded bg-[#0D0D0E] border border-[#8A2B2E] text-sm text-accent-contrast focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedSpeciesId('custom');
                          setAddingCustomSpecies(false);
                        }}
                        className="h-9 px-3 rounded bg-[#7A1C1E] hover:bg-[#962225] text-xs font-bold text-accent-contrast cursor-pointer"
                      >
                        Aplicar
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedSpeciesId('custom');
                        setAddingCustomSpecies(true);
                      }}
                      className="h-9 px-4 rounded bg-[#1A1213] hover:bg-[#261618] border border-[#8A2B2E] text-xs font-semibold text-[#F2F2F2] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Adicionar Espécie Personalizada</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="p-5 rounded-md bg-[#141416] border border-[#4A1E20] space-y-2">
                <h3 className="text-[18px] font-bold text-accent-contrast">Por onde começar?</h3>
                <p className="text-[13px] text-[#A1A1AA] leading-relaxed">
                  Escolha a espécie que melhor combina com a história que você quer interpretar. Você
                  poderá ajustar deslocamento, idiomas e traços livres na ficha depois.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* ETAPA 3 — ANTECEDENTE (Lista vertical retangular à esquerda) */}
        {step === 3 && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
            <div className="space-y-2.5 lg:max-h-[calc(100vh-260px)] lg:overflow-y-auto lg:pr-2">
              <div className="flex items-center gap-2 h-10 px-3 rounded-md bg-[#141416] border border-[#6E2426]">
                <Search className="w-4 h-4 text-[#8E8E93] shrink-0" />
                <input
                  type="text"
                  value={bgSearch}
                  onChange={(e) => setBgSearch(e.target.value)}
                  placeholder="Buscar Antecedentes"
                  className="flex-1 bg-transparent text-sm text-[#F2F2F2] placeholder:text-[#71717A] focus:outline-none"
                />
                <Filter className="w-4 h-4 text-[#D4D4D8] shrink-0" />
              </div>

              <div className="space-y-2">
                {filteredBgs.map((bg) => {
                  const selected = selectedBgId === bg.id;
                  return (
                    <button
                      key={bg.id}
                      type="button"
                      onClick={() => {
                        handleSelectBackground(bg.id);
                        if (bg.id === 'custom') setAddingCustomBg(true);
                      }}
                      className={`w-full h-12 px-4 rounded-md border flex items-center justify-between gap-3 text-left transition-colors duration-150 cursor-pointer ${
                        selected
                          ? 'bg-[#221417] border-accent'
                          : 'bg-[#171618] border-[#2B2528] hover:border-[#8A2B2E]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="text-[14px] font-bold text-accent-contrast truncate">
                          {bg.name}
                        </span>
                        {bg.badge && (
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold text-accent-contrast shrink-0 ${
                              bg.badge === 'Personalizado' ? 'bg-[#8C7242]' : 'bg-[#7A1C1E]'
                            }`}
                          >
                            {bg.badge}
                          </span>
                        )}
                      </div>
                      <SlidersHorizontal className="w-4 h-4 text-[#A1A1AA] shrink-0" />
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-4 lg:max-h-[calc(100vh-260px)] lg:overflow-y-auto lg:pr-1">
              <div className="p-5 rounded-md bg-[#141416] border border-[#4A1E20] space-y-5">
                <div className="space-y-2">
                  <h2 className="text-[22px] font-bold text-accent-contrast">
                    {selectedBg ? selectedBg.name : 'Selecione seu Antecedente'}
                  </h2>
                  <p className="text-[14px] text-[#D4D4D8] leading-relaxed">
                    {selectedBg
                      ? selectedBg.description
                      : 'Toda história tem um começo. O antecedente revela de onde seu personagem veio, como se tornou aventureiro e quais perícias aprendeu antes da campanha.'}
                  </p>
                </div>

                <div className="space-y-2.5 pt-2 border-t border-[#2A2426]">
                  <h3 className="text-[18px] font-bold text-accent-contrast">Antecedente Personalizado</h3>
                  <p className="text-[13px] text-[#A1A1AA] leading-relaxed">
                    Crie um passado próprio e selecione livremente suas proficiências na próxima
                    etapa.
                  </p>
                  {addingCustomBg ? (
                    <div className="flex items-center gap-2 pt-1">
                      <input
                        type="text"
                        autoFocus
                        value={customBgName}
                        onChange={(e) => setCustomBgName(e.target.value)}
                        placeholder="Nome do antecedente personalizado..."
                        className="flex-1 h-9 px-3 rounded bg-[#0D0D0E] border border-[#8A2B2E] text-sm text-accent-contrast focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedBgId('custom');
                          setAddingCustomBg(false);
                        }}
                        className="h-9 px-3 rounded bg-[#7A1C1E] hover:bg-[#962225] text-xs font-bold text-accent-contrast cursor-pointer"
                      >
                        Aplicar
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedBgId('custom');
                        setAddingCustomBg(true);
                      }}
                      className="h-9 px-4 rounded bg-[#1A1213] hover:bg-[#261618] border border-[#8A2B2E] text-xs font-semibold text-[#F2F2F2] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Adicionar Antecedente Personalizado</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="p-5 rounded-md bg-[#141416] border border-[#4A1E20] space-y-2">
                <h3 className="text-[18px] font-bold text-accent-contrast">Por onde começar?</h3>
                <p className="text-[13px] text-[#A1A1AA] leading-relaxed">
                  Ao escolher um antecedente padrão, suas perícias sugeridas já são marcadas
                  automaticamente na etapa de Perícias.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* ETAPA 4 — PERÍCIAS (Tabela limpa à direita + aba Todas com sublinhado vermelho) */}
        {step === 4 && (
          <div className="grid grid-cols-1 lg:grid-cols-[280px_1fr] gap-6 items-start">
            <div className="space-y-4">
              <div className="flex justify-center lg:justify-start border-b border-[#2A2A2D]">
                <span className="pb-2 px-3 text-sm font-bold text-[#D13438] border-b-2 border-[#D13438]">
                  Todas
                </span>
              </div>
              <div className="space-y-2">
                <h2 className="text-[20px] font-bold text-accent-contrast">Perícias</h2>
                <p className="text-xs text-[#A1A1AA] leading-relaxed">
                  Clique na coluna <strong className="text-accent-contrast">PROFICIÊNCIA</strong> de cada
                  perícia para alternar entre Nenhuma, Proficiente (+{profBonus}) e Especialista (+
                  {profBonus * 2}).
                </p>
              </div>
            </div>

            <div className="rounded-lg bg-[#141416] border border-[#2A2426] overflow-hidden lg:max-h-[calc(100vh-260px)] lg:overflow-y-auto">
              <div className="grid grid-cols-[1fr_64px_56px_96px_56px] gap-2 px-4 py-3 border-b border-[#2A2A2D] text-[11px] font-bold uppercase tracking-wider text-[#8E8E93] sticky top-0 bg-[#141416]">
                <span>Perícia</span>
                <span className="text-center">Atrib.</span>
                <span className="text-center">Mod</span>
                <span className="text-center">Proficiência</span>
                <span className="text-right">Total</span>
              </div>

              <div className="divide-y divide-[#1E1E22]">
                {DND5E_SKILLS.map((sk) => {
                  const lvl: ProficiencyLevel = skills[sk.id] ?? 'none';
                  const mod = getAbilityModifier(baseAbilities[sk.ability]);
                  const total = getSkillBonus(baseAbilities[sk.ability], profBonus, lvl);

                  return (
                    <div
                      key={sk.id}
                      onClick={() => cycleSkill(sk.id)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') cycleSkill(sk.id);
                      }}
                      className="grid grid-cols-[1fr_64px_56px_96px_56px] gap-2 items-center px-4 py-2.5 hover:bg-[#1B1B1F] transition-colors cursor-pointer"
                    >
                      <span className="text-[14px] font-semibold text-accent-contrast truncate">
                        {sk.name}
                      </span>

                      <span className="justify-self-center px-2 py-0.5 rounded bg-[#232327] text-[11px] font-bold text-[#D4D4D8] font-mono">
                        {ABILITY_LABELS[sk.ability].short}
                      </span>

                      <span className="text-center text-sm text-[#A1A1AA] tabular-stat">
                        {formatModifier(mod)}
                      </span>

                      <span className="text-center">
                        {lvl === 'none' ? (
                          <span className="text-sm text-[#71717A]">—</span>
                        ) : lvl === 'proficient' ? (
                          <span className="inline-flex px-2 py-0.5 rounded bg-[#2A2316] border border-[#C99A3E] text-[11px] font-bold text-[#C99A3E]">
                            Prof.
                          </span>
                        ) : (
                          <span className="inline-flex px-2 py-0.5 rounded bg-[#16212A] border border-[#4C738F] text-[11px] font-bold text-[#8FB7D4]">
                            Espec.
                          </span>
                        )}
                      </span>

                      <span className="justify-self-end w-10 h-8 rounded bg-[#0D0D0E] border border-[#242428] flex items-center justify-center text-sm font-bold text-accent-contrast tabular-stat">
                        {formatModifier(total)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* ETAPA 5 — SOBRE (Grid 2 colunas de cards escuros recolhíveis) */}
        {step === 5 && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
            {/* Coluna Esquerda */}
            <div className="space-y-4">
              {/* Card Você */}
              <div className="rounded-lg bg-[#161618] border border-[#2A2A2D] p-4 space-y-3">
                <button
                  type="button"
                  onClick={() => setOpenCards((p) => ({ ...p, you: !p.you }))}
                  className="w-full flex items-center justify-between text-left cursor-pointer"
                >
                  <div className="space-y-1.5">
                    <h2 className="text-[18px] font-bold text-accent-contrast">Você</h2>
                    <div className="flex flex-wrap gap-1.5">
                      <span className="px-2 py-0.5 rounded bg-[#0D0D0E] text-[11px] font-semibold text-[#D4D4D8]">
                        Nome
                      </span>
                      <span className="px-2 py-0.5 rounded bg-[#0D0D0E] text-[11px] font-semibold text-[#D4D4D8]">
                        Pronomes
                      </span>
                    </div>
                  </div>
                  {openCards.you ? (
                    <ChevronUp className="w-4 h-4 text-[#D4D4D8]" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-[#D4D4D8]" />
                  )}
                </button>

                {openCards.you && (
                  <div className="space-y-3 pt-1">
                    <div className="space-y-1">
                      <label className="text-xs text-[#A1A1AA] block">Nome</label>
                      <input
                        type="text"
                        value={charName}
                        onChange={(e) => setCharName(e.target.value)}
                        placeholder="Nome do personagem"
                        className="w-full h-10 px-3 rounded bg-[#111113] border border-[#3A3A3E] text-sm text-accent-contrast focus:outline-none focus:border-[#8A2B2E]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs text-[#A1A1AA] block">Pronomes</label>
                      <input
                        type="text"
                        value={pronouns}
                        onChange={(e) => setPronouns(e.target.value)}
                        placeholder="Ex: ele/dele, ela/dela..."
                        className="w-full h-10 px-3 rounded bg-[#111113] border border-[#3A3A3E] text-sm text-accent-contrast placeholder:text-[#71717A] focus:outline-none focus:border-[#8A2B2E]"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Card Detalhes do Personagem */}
              <div className="rounded-lg bg-[#161618] border border-[#2A2A2D] p-4 space-y-3">
                <button
                  type="button"
                  onClick={() => setOpenCards((p) => ({ ...p, details: !p.details }))}
                  className="w-full flex items-center justify-between text-left cursor-pointer"
                >
                  <div className="space-y-1.5">
                    <h2 className="text-[18px] font-bold text-accent-contrast">Detalhes do Personagem</h2>
                    <div className="flex flex-wrap gap-1.5">
                      {['Alinhamento', 'Fé', 'Estilo de Vida'].map((t) => (
                        <span
                          key={t}
                          className="px-2 py-0.5 rounded bg-[#0D0D0E] text-[11px] font-semibold text-[#D4D4D8]"
                        >
                          {t}
                        </span>
                      ))}
                    </div>
                  </div>
                  {openCards.details ? (
                    <ChevronUp className="w-4 h-4 text-[#D4D4D8]" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-[#D4D4D8]" />
                  )}
                </button>

                {openCards.details && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                    <div className="space-y-1">
                      <label className="text-xs text-[#A1A1AA] block">Alinhamento</label>
                      <input
                        type="text"
                        value={alignment}
                        onChange={(e) => setAlignment(e.target.value)}
                        placeholder="Ex: Neutro e Bom"
                        className="w-full h-9 px-3 rounded bg-[#111113] border border-[#3A3A3E] text-xs text-accent-contrast placeholder:text-[#71717A] focus:outline-none focus:border-[#8A2B2E]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs text-[#A1A1AA] block">Fé</label>
                      <input
                        type="text"
                        value={faith}
                        onChange={(e) => setFaith(e.target.value)}
                        placeholder="Divindade ou credo"
                        className="w-full h-9 px-3 rounded bg-[#111113] border border-[#3A3A3E] text-xs text-accent-contrast placeholder:text-[#71717A] focus:outline-none focus:border-[#8A2B2E]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs text-[#A1A1AA] block">Estilo de Vida</label>
                      <input
                        type="text"
                        value={lifestyle}
                        onChange={(e) => setLifestyle(e.target.value)}
                        placeholder="Ex: Modesto"
                        className="w-full h-9 px-3 rounded bg-[#111113] border border-[#3A3A3E] text-xs text-accent-contrast placeholder:text-[#71717A] focus:outline-none focus:border-[#8A2B2E]"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Coluna Direita */}
            <div className="space-y-4">
              {/* Card Idiomas */}
              <div className="rounded-lg bg-[#161618] border border-[#2A2A2D] p-4 space-y-3">
                <button
                  type="button"
                  onClick={() => setOpenCards((p) => ({ ...p, languages: !p.languages }))}
                  className="w-full flex items-center justify-between text-left cursor-pointer"
                >
                  <div>
                    <h2 className="text-[18px] font-bold text-accent-contrast">Idiomas</h2>
                    <p className="text-xs italic text-[#A1A1AA]">
                      Escolha os idiomas conhecidos pelo seu personagem
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="w-5 h-5 rounded-full border border-[#2E9E5B] text-[#2E9E5B] flex items-center justify-center">
                      <Check className="w-3 h-3 stroke-[3]" />
                    </span>
                    {openCards.languages ? (
                      <ChevronUp className="w-4 h-4 text-[#D4D4D8]" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-[#D4D4D8]" />
                    )}
                  </div>
                </button>

                {openCards.languages && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {STANDARD_LANGUAGES.map((lang) => {
                      const active = selectedLanguages.includes(lang);
                      return (
                        <button
                          key={lang}
                          type="button"
                          onClick={() => toggleLanguage(lang)}
                          className={`px-2.5 py-1 rounded text-xs font-semibold border cursor-pointer transition-colors ${
                            active
                              ? 'bg-[#16251D] border-[#2E9E5B] text-[#82C9A0]'
                              : 'bg-[#111113] border-[#3A3A3E] text-[#A1A1AA] hover:text-accent-contrast'
                          }`}
                        >
                          {lang}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Card Características Físicas */}
              <div className="rounded-lg bg-[#161618] border border-[#2A2A2D] p-4 space-y-3">
                <button
                  type="button"
                  onClick={() => setOpenCards((p) => ({ ...p, physical: !p.physical }))}
                  className="w-full flex items-center justify-between text-left cursor-pointer"
                >
                  <div className="space-y-1.5">
                    <h2 className="text-[18px] font-bold text-accent-contrast">
                      Características Físicas
                    </h2>
                    <div className="flex flex-wrap gap-1.5">
                      {['Cabelo', 'Pele', 'Olhos', 'Altura', 'Peso', 'Idade', 'Gênero'].map((t) => (
                        <span
                          key={t}
                          className="px-2 py-0.5 rounded bg-[#0D0D0E] text-[11px] font-semibold text-[#D4D4D8]"
                        >
                          {t}
                        </span>
                      ))}
                    </div>
                  </div>
                  {openCards.physical ? (
                    <ChevronUp className="w-4 h-4 text-[#D4D4D8]" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-[#D4D4D8]" />
                  )}
                </button>

                {openCards.physical && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    {[
                      { label: 'Cabelo', val: hair, set: setHair, ph: 'Descreva o cabelo...' },
                      { label: 'Pele', val: skin, set: setSkin, ph: 'Descreva a pele...' },
                      { label: 'Olhos', val: eyes, set: setEyes, ph: 'Descreva os olhos...' },
                      { label: 'Altura', val: height, set: setHeight, ph: 'Ex: 1,78 m' },
                      { label: 'Peso', val: weight, set: setWeight, ph: 'Ex: 74 kg' },
                      { label: 'Idade', val: age, set: setAge, ph: 'Ex: 24 anos' },
                      { label: 'Gênero', val: gender, set: setGender, ph: 'Ex: Feminino' },
                    ].map((field) => (
                      <div key={field.label} className="space-y-1">
                        <label className="text-xs text-[#A1A1AA] block">{field.label}</label>
                        <input
                          type="text"
                          value={field.val}
                          onChange={(e) => field.set(e.target.value)}
                          placeholder={field.ph}
                          className="w-full h-9 px-3 rounded bg-[#111113] border border-[#3A3A3E] text-xs text-accent-contrast placeholder:text-[#71717A] focus:outline-none focus:border-[#8A2B2E]"
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Rodapé Fixo de Navegação (Bottom Stepper — fiel às referências) */}
      <footer className="fixed bottom-0 inset-x-0 z-30 bg-[#0A0A0B]/95 border-t border-[#242428] py-3 px-4">
        <div className="max-w-[900px] mx-auto flex flex-col items-center gap-1.5">
          <div className="flex items-center justify-center gap-3 sm:gap-5">
            {/* Botão Anterior */}
            <div className="flex flex-col items-center gap-0.5 min-w-[56px]">
              <button
                type="button"
                disabled={step === 1}
                onClick={() => setStep((s) => Math.max(1, s - 1) as BuilderStepId)}
                aria-label="Etapa anterior"
                className="w-10 h-10 rounded-full bg-[#0E0E10] border border-[#6E2426] hover:border-accent text-accent-contrast disabled:opacity-30 disabled:pointer-events-none flex items-center justify-center cursor-pointer transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <span className="text-[10px] font-semibold text-[#A1A1AA]">Anterior</span>
            </div>

            {/* Pílula central com borda carmesim contendo os 5 passos */}
            <div className="flex items-center gap-1.5 px-2 py-1.5 rounded-full bg-[#111113] border border-[#8A2B2E]">
              {STEPS.map((st) => {
                const isActive = st.id === step;
                const isDone = stepCompleted[st.id];
                const isPastOrVisited = st.id < step;

                if (isActive) {
                  return (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setStep(st.id)}
                      className={`h-7 px-3 rounded-full text-xs font-bold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                        isDone
                          ? 'bg-[#2E9E5B] text-accent-contrast'
                          : 'bg-[#D4A72C] text-ink'
                      }`}
                    >
                      <span>{st.label}</span>
                      {isDone ? (
                        <Check className="w-3.5 h-3.5 stroke-[3]" />
                      ) : (
                        <span className="font-extrabold">!</span>
                      )}
                    </button>
                  );
                }

                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setStep(st.id)}
                    title={st.label}
                    aria-label={`Ir para etapa ${st.id}: ${st.label}`}
                    className={`w-7 h-7 rounded-full text-xs font-bold flex items-center justify-center cursor-pointer transition-colors ${
                      isDone
                        ? 'bg-[#2E9E5B] text-accent-contrast'
                        : isPastOrVisited
                          ? 'bg-[#D4A72C] text-ink'
                          : 'bg-[#2E2E32] text-[#A1A1AA] hover:bg-[#3F3F46]'
                    }`}
                  >
                    {isDone ? (
                      <Check className="w-3.5 h-3.5 stroke-[3]" />
                    ) : isPastOrVisited ? (
                      '!'
                    ) : (
                      '—'
                    )}
                  </button>
                );
              })}
            </div>

            {/* Botão Próximo / Revisar Personagem */}
            <div className="flex flex-col items-center gap-0.5 min-w-[56px]">
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  if (step < 5) setStep((s) => (s + 1) as BuilderStepId);
                  else void handleFinishAndReview();
                }}
                aria-label={step < 5 ? 'Próxima etapa' : 'Revisar Personagem'}
                className="w-10 h-10 rounded-full bg-[#0E0E10] border border-[#6E2426] hover:border-accent text-accent-contrast flex items-center justify-center cursor-pointer transition-colors"
              >
                <ArrowRight className="w-4 h-4" />
              </button>
              <span className="text-[10px] font-semibold text-[#A1A1AA] whitespace-nowrap">
                {step < 5 ? 'Próximo' : saving ? 'Salvando...' : 'Revisar'}
              </span>
            </div>
          </div>

          <span className="text-[11px] font-semibold text-[#A1A1AA] tabular-stat">
            Passo {step} de 5: {currentStepMeta.label}
          </span>
        </div>

        {/* FAB de Dados Magenta (#E0007A) + aba lateral cinza (#4A4A52) */}
        <div className="fixed bottom-4 right-0 z-40 flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setDiceOpen(true)}
            title="Rolador rápido de dados"
            aria-label="Abrir rolador rápido de dados"
            className="w-11 h-11 rounded-full bg-accent hover:bg-accent-hover text-accent-contrast flex items-center justify-center cursor-pointer transition-colors shadow-md"
          >
            <Dices className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => setDiceOpen(true)}
            aria-label="Expandir painel lateral"
            className="h-9 w-6 rounded-l-md bg-[#4A4A52] hover:bg-[#5B5B66] text-accent-contrast flex items-center justify-center cursor-pointer transition-colors"
          >
            <ChevronsLeft className="w-4 h-4" />
          </button>
        </div>
      </footer>

      <DiceRollerDrawer open={diceOpen} onClose={() => setDiceOpen(false)} />
    </div>
  );
}
