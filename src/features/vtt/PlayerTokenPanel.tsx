import { useEffect, useRef, useState } from 'react';
import {
  Crosshair,
  ImageOff,
  MapPin,
  MousePointer2,
  Plus,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { Badge, Button, Input } from '../../components/ui';
import { canControlToken, type MapSessionContext } from '../../lib/mapPermissions';
import { ALL_CONDITIONS } from '../../lib/dnd5e';
import { useBlobUrl } from '../../lib/useBlobUrl';
import { assetUrl } from '../../utils/api';
import type { Character, MapToken, TacticalMapData, TokenSize } from '../../types';

export const PLAYER_TOKEN_COLORS = [
  '#C99A3E',
  '#E0007A',
  '#4C738F',
  '#4B8A65',
  '#B83E3A',
  '#BD6D38',
  '#A69D8F',
];

const TOKEN_SIZE_OPTIONS: { id: TokenSize; label: string }[] = [
  { id: 'tiny', label: 'Miúdo (1x1)' },
  { id: 'small', label: 'Pequeno (1x1)' },
  { id: 'medium', label: 'Médio (1x1)' },
  { id: 'large', label: 'Grande (2x2)' },
  { id: 'huge', label: 'Enorme (3x3)' },
  { id: 'gargantuan', label: 'Colossal (4x4)' },
];

const SIZE_LABELS: Record<TokenSize, string> = {
  tiny: 'Miúdo 1x1',
  small: 'Pequeno 1x1',
  medium: 'Médio 1x1',
  large: 'Grande 2x2',
  huge: 'Enorme 3x3',
  gargantuan: 'Colossal 4x4',
};

export interface PlayerTokenDraft {
  label: string;
  size: TokenSize;
  borderColor: string;
}

export interface PlayerTokenPanelProps {
  map: TacticalMapData;
  session: MapSessionContext;
  /** Ficha ativa do jogador na sessão (espelha "Trocar Ficha" em tempo real) */
  activeCharacter: Character | null;
  /** Token selecionado APENAS quando pertence ao jogador (o pai filtra) */
  selectedToken: MapToken | null;
  tab: 'meus' | 'inspector';
  onTabChange: (tab: 'meus' | 'inspector') => void;
  busy: boolean;
  onPlaceCharacterToken: () => void;
  onCenterToken: (token: MapToken) => void;
  onSelectToken: (tokenId: string | null) => void;
  onCreateToken: (draft: PlayerTokenDraft) => void;
  onUpdateToken: (tokenId: string, patch: Partial<MapToken>) => void;
  onRemoveToken: (tokenId: string) => void;
  onUploadImage: (tokenId: string, file: File) => void;
}

function PanelIconButton({
  title,
  onClick,
  disabled,
  danger = false,
  children,
}: {
  title: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      disabled={disabled}
      className={`w-7 h-7 rounded flex items-center justify-center cursor-pointer transition-colors disabled:opacity-40 disabled:pointer-events-none ${
        danger
          ? 'text-ink-secondary hover:text-[#E88A87] hover:bg-crimson-soft'
          : 'text-ink-secondary hover:text-ink hover:bg-elevated'
      }`}
    >
      {children}
    </button>
  );
}

/**
 * Painel lateral EXCLUSIVO do Jogador — apenas duas abas limpas:
 * "Meus Tokens" (ficha ativa + tokens próprios + criação rápida) e
 * "Inspetor" (edição somente dos próprios tokens). Nunca expõe Bestiário,
 * Grade, PV/CA/atributos de monstros ou tokens ocultos.
 *
 * Responsivo: sidebar no desktop (md+) e sheet inferior no mobile,
 * respeitando 100dvh e safe areas. Inputs com fonte >= 16px no mobile.
 */
export function PlayerTokenPanel({
  map,
  session,
  activeCharacter,
  selectedToken,
  tab,
  onTabChange,
  busy,
  onPlaceCharacterToken,
  onCenterToken,
  onSelectToken,
  onCreateToken,
  onUpdateToken,
  onRemoveToken,
  onUploadImage,
}: PlayerTokenPanelProps) {
  const [newLabel, setNewLabel] = useState('');
  const [newSize, setNewSize] = useState<TokenSize>('medium');
  const [newColor, setNewColor] = useState(PLAYER_TOKEN_COLORS[2]);
  const [labelDraft, setLabelDraft] = useState(selectedToken?.label ?? '');
  const imageInputRef = useRef<HTMLInputElement>(null);
  const labelFocusedRef = useRef(false);
  const labelTimerRef = useRef<number | null>(null);
  const labelDraftRef = useRef(labelDraft);

  // Espelha o rascunho num ref para o timer debounce ler o valor mais recente
  useEffect(() => {
    labelDraftRef.current = labelDraft;
  }, [labelDraft]);

  // Troca de token: o rascunho sempre recomeça do rótulo real
  useEffect(() => {
    setLabelDraft(selectedToken?.label ?? '');
  }, [selectedToken?.id]);

  // Eco de rótulo via Realtime/Broadcast: nunca sobrescreve o rascunho
  // enquanto o jogador está digitando (proteção contra self-reflection)
  useEffect(() => {
    if (labelFocusedRef.current) return;
    setLabelDraft(selectedToken?.label ?? '');
  }, [selectedToken?.label]);

  // Limpeza do timer pendente ao desmontar
  useEffect(
    () => () => {
      if (labelTimerRef.current !== null) window.clearTimeout(labelTimerRef.current);
    },
    [],
  );

  function clearLabelTimer() {
    if (labelTimerRef.current !== null) {
      window.clearTimeout(labelTimerRef.current);
      labelTimerRef.current = null;
    }
  }

  const myTokens = map.tokens.filter((t) => canControlToken(t, session));
  const characterToken = session.characterId
    ? (myTokens.find(
        (t) =>
          t.kind === 'player' &&
          (t.ownerCharacterId === session.characterId || t.sourceId === session.characterId),
      ) ?? null)
    : null;

  const previewBlobUrl = useBlobUrl(selectedToken?.avatarBlobId);
  const previewUrl = previewBlobUrl || assetUrl(selectedToken?.imageUrl) || null;

  function commitLabel() {
    clearLabelTimer();
    if (!selectedToken) return;
    const trimmed = labelDraftRef.current.trim();
    if (!trimmed || trimmed === selectedToken.label) {
      labelDraftRef.current = selectedToken.label;
      setLabelDraft(selectedToken.label);
      return;
    }
    onUpdateToken(selectedToken.id, { label: trimmed.slice(0, 60) });
  }

  // Auto-commit após 450ms de inatividade (sem RPC por tecla);
  // onBlur/Enter fazem flush imediato via commitLabel.
  function handleLabelChange(value: string) {
    labelDraftRef.current = value;
    setLabelDraft(value);
    clearLabelTimer();
    labelTimerRef.current = window.setTimeout(commitLabel, 450);
  }

  function handleImageChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selectedToken) return;
    onUploadImage(selectedToken.id, file);
  }

  const characterInitial = (activeCharacter?.name ?? '?').trim().charAt(0).toUpperCase() || '?';
  const characterAvatarUrl = assetUrl(
    activeCharacter?.tokenUrl ?? activeCharacter?.avatarUrl,
  );

  return (
    <aside
      aria-label="Painel de tokens do jogador"
      className="fixed inset-x-0 bottom-0 z-40 flex max-h-[72dvh] flex-col rounded-t-xl bg-surface border border-strong overflow-hidden pb-[env(safe-area-inset-bottom)] md:static md:z-auto md:w-[300px] md:max-h-none md:shrink-0 md:rounded-lg md:pb-0"
    >
      {/* Abas do painel do jogador — somente Meus Tokens e Inspetor */}
      <div className="grid grid-cols-2 border-b border-subtle bg-inset text-[11px] font-bold">
        {(
          [
            { id: 'meus', label: 'Meus Tokens' },
            { id: 'inspector', label: 'Inspetor' },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => onTabChange(t.id)}
            className={`py-2.5 text-center border-b-2 cursor-pointer transition-colors ${
              tab === t.id
                ? 'border-brass text-brass bg-surface'
                : 'border-transparent text-ink-secondary hover:text-ink'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
        {/* ================= ABA MEUS TOKENS ================= */}
        {tab === 'meus' && (
          <>
            {/* Atalho da ficha ativa */}
            <div className="p-3 rounded-md bg-inset border border-subtle space-y-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                {characterAvatarUrl ? (
                  <span className="w-10 h-10 rounded-md border border-strong overflow-hidden bg-surface shrink-0">
                    <img src={characterAvatarUrl} alt="" className="w-full h-full object-cover" />
                  </span>
                ) : (
                  <span
                    className="w-10 h-10 rounded-md border border-strong bg-surface flex items-center justify-center text-sm font-bold shrink-0"
                    style={{ color: activeCharacter?.avatarColor ?? '#C99A3E' }}
                  >
                    {characterInitial}
                  </span>
                )}
                <div className="min-w-0">
                  <div className="text-xs font-bold text-ink truncate">
                    {activeCharacter ? activeCharacter.name : 'Nenhuma ficha ativa'}
                  </div>
                  <div className="text-[11px] text-ink-muted truncate">
                    {characterToken ? 'Token presente neste mapa' : 'Fora do mapa atual'}
                  </div>
                </div>
              </div>

              {characterToken ? (
                <div className="grid grid-cols-2 gap-1.5">
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={<Crosshair className="w-3.5 h-3.5" />}
                    onClick={() => onCenterToken(characterToken)}
                  >
                    Centralizar
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    icon={<MousePointer2 className="w-3.5 h-3.5" />}
                    onClick={() => onSelectToken(characterToken.id)}
                  >
                    Editar
                  </Button>
                </div>
              ) : (
                <Button
                  variant="primary"
                  size="sm"
                  fullWidth
                  disabled={busy || !activeCharacter}
                  icon={<MapPin className="w-3.5 h-3.5" />}
                  onClick={onPlaceCharacterToken}
                >
                  Colocar no Mapa
                </Button>
              )}
            </div>

            {/* Tokens próprios neste mapa */}
            <div className="space-y-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-brass flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5" /> Meus Tokens ({myTokens.length})
              </span>
              {myTokens.length === 0 ? (
                <p className="text-xs text-ink-muted leading-relaxed">
                  Você ainda não tem tokens neste mapa. Use "Colocar no Mapa" ou crie uma
                  invocação, familiar, montaria ou marcador abaixo.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {myTokens.map((t) => (
                    <div
                      key={t.id}
                      className={`px-2.5 py-2 rounded-md bg-inset border flex items-center gap-2 ${
                        selectedToken?.id === t.id ? 'border-brass' : 'border-subtle'
                      }`}
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-xs shrink-0"
                        style={{ backgroundColor: t.borderColor }}
                      />
                      <button
                        type="button"
                        onClick={() => onSelectToken(t.id)}
                        className="flex-1 min-w-0 text-left cursor-pointer"
                      >
                        <span className="block text-xs font-semibold text-ink truncate">
                          {t.label}
                        </span>
                        <span className="block text-[10px] text-ink-muted">
                          {SIZE_LABELS[t.size] ?? t.size}
                        </span>
                      </button>
                      <span className="flex items-center gap-0.5 shrink-0">
                        <PanelIconButton
                          title="Centralizar no mapa"
                          onClick={() => onCenterToken(t)}
                        >
                          <Crosshair className="w-3.5 h-3.5" />
                        </PanelIconButton>
                        <PanelIconButton
                          title="Selecionar e editar"
                          onClick={() => onSelectToken(t.id)}
                        >
                          <MousePointer2 className="w-3.5 h-3.5" />
                        </PanelIconButton>
                        <PanelIconButton
                          title="Remover do mapa"
                          danger
                          disabled={busy}
                          onClick={() => onRemoveToken(t.id)}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </PanelIconButton>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Criação rápida de token próprio */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newLabel.trim() || busy) return;
                onCreateToken({
                  label: newLabel.trim().slice(0, 60),
                  size: newSize,
                  borderColor: newColor,
                });
                setNewLabel('');
              }}
              className="space-y-2.5 pt-3 border-t border-subtle"
            >
              <span className="text-[11px] font-bold uppercase tracking-wider text-ink-secondary block">
                Novo Token (Invocação, Familiar, Montaria, Marcador)
              </span>
              <Input
                placeholder="Ex: familiar, montaria, marcador..."
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                maxLength={60}
                required
                className="max-md:text-base"
              />
              <select
                value={newSize}
                onChange={(e) => setNewSize(e.target.value as TokenSize)}
                aria-label="Tamanho na grade"
                className="w-full h-9 rounded-md bg-inset border border-strong px-2.5 text-xs max-md:text-base text-ink"
              >
                {TOKEN_SIZE_OPTIONS.map((sz) => (
                  <option key={sz.id} value={sz.id}>
                    {sz.label}
                  </option>
                ))}
              </select>
              <div className="flex items-center justify-between gap-2">
                <div className="flex gap-1.5">
                  {PLAYER_TOKEN_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setNewColor(c)}
                      aria-label={`Cor da borda ${c}`}
                      className={`w-5 h-5 rounded cursor-pointer ${
                        newColor === c ? 'ring-2 ring-ink' : ''
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={busy || !newLabel.trim()}
                  icon={<Plus className="w-3.5 h-3.5" />}
                >
                  Adicionar Token
                </Button>
              </div>
            </form>
          </>
        )}

        {/* ================= ABA INSPETOR ================= */}
        {tab === 'inspector' &&
          (selectedToken ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <Badge variant="gold">MEU TOKEN</Badge>
                <button
                  type="button"
                  onClick={() => onSelectToken(null)}
                  aria-label="Fechar inspetor"
                  className="p-1 text-ink-muted hover:text-ink cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <Input
                label="Rótulo / Nome"
                value={labelDraft}
                onFocus={() => {
                  labelFocusedRef.current = true;
                }}
                onChange={(e) => handleLabelChange(e.target.value)}
                onBlur={() => {
                  labelFocusedRef.current = false;
                  commitLabel(); // flush imediato
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    e.currentTarget.blur(); // commitLabel roda via onBlur
                  }
                }}
                maxLength={60}
                className="max-md:text-base"
              />

              {/* Tamanho na Grade */}
              <div className="space-y-1">
                <span className="text-xs font-semibold text-ink-secondary">Tamanho na Grade</span>
                <div className="grid grid-cols-2 gap-1.5">
                  {TOKEN_SIZE_OPTIONS.map((sz) => (
                    <button
                      key={sz.id}
                      type="button"
                      disabled={busy}
                      onClick={() => onUpdateToken(selectedToken.id, { size: sz.id })}
                      className={`py-1.5 rounded text-[11px] font-semibold border cursor-pointer disabled:opacity-40 ${
                        selectedToken.size === sz.id
                          ? 'bg-brass-soft border-brass text-brass'
                          : 'bg-inset border-subtle text-ink-secondary hover:text-ink'
                      }`}
                    >
                      {sz.label.replace(' (', ' ')}
                    </button>
                  ))}
                </div>
              </div>

              {/* Cor da Borda */}
              <div className="space-y-1">
                <span className="text-xs font-semibold text-ink-secondary">Cor da Borda</span>
                <div className="flex flex-wrap gap-1.5">
                  {PLAYER_TOKEN_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      disabled={busy}
                      onClick={() => onUpdateToken(selectedToken.id, { borderColor: c })}
                      aria-label={`Cor da borda ${c}`}
                      className={`w-6 h-6 rounded cursor-pointer disabled:opacity-40 ${
                        selectedToken.borderColor === c ? 'ring-2 ring-ink scale-110' : ''
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>
              </div>

              {/* Imagem do Token — upload real no Storage (zero Base64, sem SVG) */}
              <div className="space-y-1.5">
                <span className="text-xs font-semibold text-ink-secondary">Imagem do Token</span>
                <div className="flex items-center gap-2.5">
                  {previewUrl ? (
                    <span className="w-12 h-12 rounded-md border border-strong overflow-hidden bg-inset shrink-0">
                      <img src={previewUrl} alt="" className="w-full h-full object-cover" />
                    </span>
                  ) : (
                    <span
                      className="w-12 h-12 rounded-md border border-strong bg-inset flex items-center justify-center text-sm font-bold shrink-0"
                      style={{ color: selectedToken.borderColor }}
                    >
                      {selectedToken.label.trim().charAt(0).toUpperCase() || '?'}
                    </span>
                  )}
                  <div className="flex flex-col gap-1.5 flex-1 min-w-0">
                    <Button
                      variant="secondary"
                      size="sm"
                      fullWidth
                      disabled={busy}
                      icon={<Upload className="w-3.5 h-3.5" />}
                      onClick={() => imageInputRef.current?.click()}
                    >
                      {previewUrl ? 'Trocar Imagem' : 'Enviar Imagem'}
                    </Button>
                    {previewUrl && (
                      <Button
                        variant="ghost"
                        size="sm"
                        fullWidth
                        disabled={busy}
                        icon={<ImageOff className="w-3.5 h-3.5" />}
                        onClick={() =>
                          onUpdateToken(selectedToken.id, {
                            avatarBlobId: undefined,
                            imageUrl: undefined,
                            imagePath: null,
                          })
                        }
                      >
                        Remover Imagem
                      </Button>
                    )}
                  </div>
                </div>
                <p className="text-[10px] text-ink-muted leading-relaxed">
                  PNG, JPEG ou WebP (máx. 2 MB). Sem SVG — a imagem é enviada ao Storage da mesa,
                  nunca em Base64.
                </p>
                <input
                  ref={imageInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={handleImageChange}
                />
              </div>

              {/* Condições do próprio token */}
              <div className="space-y-1.5 pt-2 border-t border-subtle">
                <span className="text-xs font-semibold text-ink-secondary">Condições</span>
                <div className="flex flex-wrap gap-1">
                  {ALL_CONDITIONS.map((cond) => {
                    const active = selectedToken.conditions.includes(cond);
                    return (
                      <button
                        key={cond}
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          onUpdateToken(selectedToken.id, {
                            conditions: active
                              ? selectedToken.conditions.filter((x) => x !== cond)
                              : [...selectedToken.conditions, cond],
                          })
                        }
                        className={`px-2 py-0.5 rounded text-[10px] font-semibold border cursor-pointer disabled:opacity-40 ${
                          active
                            ? 'bg-mineral-soft border-mineral text-[#8FB7D4]'
                            : 'bg-inset border-subtle text-ink-secondary'
                        }`}
                      >
                        {cond}
                      </button>
                    );
                  })}
                </div>
              </div>

              <Button
                variant="danger"
                size="sm"
                fullWidth
                disabled={busy}
                icon={<Trash2 className="w-3.5 h-3.5" />}
                onClick={() => onRemoveToken(selectedToken.id)}
              >
                Remover Token do Mapa
              </Button>
            </div>
          ) : (
            /* Estado neutro — token selecionado não pertence ao jogador */
            <div className="space-y-2">
              <p className="text-xs text-ink-muted leading-relaxed">
                Selecione um dos seus tokens no mapa (ou na aba Meus Tokens) para editar rótulo,
                tamanho, cor, imagem e condições.
              </p>
              <p className="text-[11px] text-ink-muted leading-relaxed">
                Tokens de monstros, NPCs e outros jogadores são somente leitura — PV, CA,
                atributos e notas nunca são exibidos para você.
              </p>
            </div>
          ))}
      </div>
    </aside>
  );
}