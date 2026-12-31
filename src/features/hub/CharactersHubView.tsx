import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckSquare,
  CircleDot,
  FileText,
  FileUp,
  Heart,
  Plus,
  Shield,
  Swords,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { useBlobUrl } from '../../lib/useBlobUrl';
import { assetUrl } from '../../utils/api';
import type { Character } from '../../types';

interface CharactersHubViewProps {
  characters: Character[];
  onCreateDigitalDnd5e: () => void;
  onOpenPdfImportModal: () => void;
  onOpenCharacterEditor: (character: Character) => void;
  onOpenCharacterTableMode: (character: Character) => void;
  onOpenTokenCreator: (character: Character) => void;
  onRequestDeleteCharacters: (targets: Character[]) => void;
  onCreateGame: () => void;
}

function CharacterHubCard({
  ch,
  selected,
  selectionMode,
  onToggleSelect,
  onOpenEditor,
  onOpenTableMode,
  onOpenToken,
  onDeleteSingle,
}: {
  ch: Character;
  selected: boolean;
  selectionMode: boolean;
  onToggleSelect: () => void;
  onOpenEditor: () => void;
  onOpenTableMode: () => void;
  onOpenToken: () => void;
  onDeleteSingle: () => void;
}) {
  const blobUrl = useBlobUrl(ch.tokenBlobId ?? ch.avatarBlobId);
  const imgSrc = blobUrl || assetUrl(ch.tokenUrl || ch.avatarUrl) || null;

  return (
    <div
      onClick={() => {
        if (selectionMode) onToggleSelect();
        else onOpenEditor();
      }}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          if (selectionMode) onToggleSelect();
          else onOpenEditor();
        }
      }}
      className={`group relative p-4 rounded-lg border text-left flex flex-col justify-between gap-3 transition-colors cursor-pointer ${
        selected
          ? 'bg-accent-soft border-accent ring-2 ring-accent/30'
          : 'bg-surface hover:bg-accent-soft/60 border-subtle hover:border-accent/60'
      }`}
    >
      {/* Topo: Checkbox de seleção + Avatar + Info + Lixeira discreta */}
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleSelect();
            }}
            aria-label={selected ? `Desmarcar ${ch.name}` : `Selecionar ${ch.name}`}
            title={selected ? 'Desmarcar ficha' : 'Selecionar ficha'}
            className={`w-5 h-5 rounded border flex items-center justify-center shrink-0 transition-all cursor-pointer ${
              selected
                ? 'bg-accent border-accent text-accent-contrast'
                : selectionMode
                  ? 'bg-surface border-accent text-transparent'
                  : 'bg-surface border-strong text-transparent opacity-60 group-hover:opacity-100'
            }`}
          >
            <Check className="w-3.5 h-3.5 stroke-[3]" />
          </button>

          <div
            className="w-10 h-10 rounded-full shrink-0 overflow-hidden flex items-center justify-center text-xs font-bold text-accent-contrast border-2"
            style={{
              backgroundColor: imgSrc ? '#1C1C1F' : ch.avatarColor || '#9B0059',
              borderColor: ch.avatarColor || '#9B0059',
            }}
          >
            {imgSrc ? (
              <img src={imgSrc} alt={ch.name} className="w-full h-full object-cover" />
            ) : (
              ch.name.slice(0, 2).toUpperCase()
            )}
          </div>

          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-[14px] font-bold text-ink truncate">{ch.name}</span>
              {(ch.pdfSheetBlobId || ch.pdfSheetUrl) && (
                <span className="px-1.5 py-0.5 rounded bg-accent-soft border border-accent-border text-[10px] font-bold text-accent-text shrink-0">
                  PDF
                </span>
              )}
            </div>
            <div className="text-[12px] text-ink-muted truncate">
              {ch.race} • {ch.className} Nv. {ch.level}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onDeleteSingle();
          }}
          title={`Apagar ${ch.name}`}
          aria-label={`Apagar ficha ${ch.name}`}
          className="w-7 h-7 rounded-md border border-transparent hover:border-crimson/50 hover:bg-crimson-soft text-[#A1A1AA] hover:text-[var(--danger-text)] flex items-center justify-center shrink-0 transition-colors cursor-pointer"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Resumo CA / PV + Ações rápidas */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-[#F0F0F0]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 text-xs font-bold tabular-stat">
          <span className="inline-flex items-center gap-0.5 text-accent">
            <Shield className="w-3.5 h-3.5" /> {ch.armorClass}
          </span>
          <span className="inline-flex items-center gap-0.5 text-accent">
            <Heart className="w-3.5 h-3.5" /> {ch.hpCurrent}/{ch.hpMax}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenEditor}
            className="h-7 px-2 rounded border border-subtle hover:border-accent text-[11px] font-bold text-accent-text inline-flex items-center gap-1 cursor-pointer transition-colors"
          >
            <FileText className="w-3 h-3" />
            Editar 5e
          </button>
          <button
            type="button"
            onClick={onOpenToken}
            className="h-7 px-2 rounded border border-strong bg-surface hover:border-accent text-[11px] font-semibold text-ink-secondary inline-flex items-center gap-1 cursor-pointer"
          >
            <CircleDot className="w-3 h-3 text-accent" />
            Token
          </button>
          <button
            type="button"
            onClick={onOpenTableMode}
            className="h-7 px-2 rounded bg-accent-soft hover:bg-accent border border-accent-border text-[11px] font-bold text-accent-text hover:text-accent-contrast inline-flex items-center gap-1 cursor-pointer transition-colors"
          >
            <Swords className="w-3 h-3" />
            Mesa
          </button>
        </div>
      </div>
    </div>
  );
}

export function CharactersHubView({
  characters,
  onCreateDigitalDnd5e,
  onOpenPdfImportModal,
  onOpenCharacterEditor,
  onOpenCharacterTableMode,
  onOpenTokenCreator,
  onRequestDeleteCharacters,
  onCreateGame,
}: CharactersHubViewProps) {
  const [search, setSearch] = useState('');
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Limpa IDs que foram apagados
  useEffect(() => {
    const validIds = new Set(characters.map((c) => c.id));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (validIds.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [characters]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return characters;
    return characters.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.className.toLowerCase().includes(q) ||
        c.race.toLowerCase().includes(q),
    );
  }, [characters, search]);

  function toggleSelect(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function handleSelectAllFiltered() {
    setSelectedIds(new Set(filtered.map((c) => c.id)));
  }

  function handleClearSelection() {
    setSelectedIds(new Set());
    setSelectionMode(false);
  }

  const selectedCharacters = useMemo(
    () => characters.filter((c) => selectedIds.has(c.id)),
    [characters, selectedIds],
  );

  return (
    <section className="max-w-[1200px] mx-auto px-4 sm:px-8 py-8 sm:py-10 space-y-5">
      {/* Cabeçalho Principal */}
      <div className="space-y-1">
        <h1 className="text-[28px] sm:text-[32px] font-extrabold tracking-[-0.02em] text-ink leading-tight">
          Meus personagens
        </h1>
      </div>

      {/* Barra de ferramentas */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar um personagem (nome, classe ou raça)"
            className="h-10 flex-1 sm:w-72 px-4 rounded-md bg-elevated border border-transparent focus:border-accent focus:bg-surface text-[13px] font-semibold text-ink placeholder:text-ink-muted focus:outline-none transition-colors"
          />

          {characters.length > 0 && (
            <button
              type="button"
              onClick={() => {
                if (selectionMode) handleClearSelection();
                else setSelectionMode(true);
              }}
              className={`h-10 px-3 rounded-md border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                selectionMode || selectedIds.size > 0
                  ? 'bg-accent-soft border-accent text-accent'
                  : 'bg-surface border-strong text-ink-secondary hover:border-accent'
              }`}
            >
              <CheckSquare className="w-3.5 h-3.5" />
              <span>{selectionMode ? 'Concluir' : 'Selecionar'}</span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onCreateDigitalDnd5e}
            className="h-9 px-3.5 rounded-md bg-accent hover:bg-accent-hover text-accent-contrast text-[13px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <UserPlus className="w-4 h-4" />
            <span>Novo Personagem</span>
          </button>

          <button
            type="button"
            onClick={onOpenPdfImportModal}
            className="h-9 px-3.5 rounded-md bg-accent-soft hover:bg-elevated border border-accent-border hover:border-accent text-[13px] font-bold text-accent-text inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <FileUp className="w-4 h-4 text-accent" />
            <span>Subir Ficha em PDF</span>
          </button>

          <button
            type="button"
            onClick={onCreateGame}
            className="h-9 px-2.5 inline-flex items-center gap-1 text-[13px] font-bold text-accent-text hover:text-accent cursor-pointer transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>Criar um jogo</span>
          </button>
        </div>
      </div>

      {/* Barra contextual de seleção em lote */}
      {selectedIds.size > 0 && (
        <div className="px-4 py-3 rounded-lg bg-accent-soft border border-accent flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs sm:text-sm font-bold text-ink tabular-stat">
            {selectedIds.size}{' '}
            {selectedIds.size === 1 ? 'ficha selecionada' : 'fichas selecionadas'}
          </span>

          <div className="flex flex-wrap items-center gap-2">
            {selectedIds.size < filtered.length ? (
              <button
                type="button"
                onClick={handleSelectAllFiltered}
                className="h-8 px-3 rounded-md border border-strong bg-surface hover:bg-inset text-xs font-semibold text-ink cursor-pointer"
              >
                Selecionar todos ({filtered.length})
              </button>
            ) : null}

            <button
              type="button"
              onClick={handleClearSelection}
              className="h-8 px-3 rounded-md border border-strong bg-surface hover:bg-inset text-xs font-semibold text-ink-secondary cursor-pointer"
            >
              Limpar seleção
            </button>

            <button
              type="button"
              onClick={() => onRequestDeleteCharacters(selectedCharacters)}
              className="h-8 px-3.5 rounded-md bg-crimson hover:bg-crimson-hover text-accent-contrast text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Apagar selecionadas</span>
            </button>
          </div>
        </div>
      )}

      {/* Grade de Personagens ou Estado Vazio */}
      {filtered.length === 0 ? (
        <div className="py-12 px-6 rounded-lg border border-dashed border-strong text-center space-y-3">
          <p className="text-[15px] font-bold text-ink">
            {characters.length === 0
              ? 'Você ainda não possui fichas de personagem.'
              : 'Nenhum personagem encontrado para esta busca.'}
          </p>
          <p className="text-[13px] text-ink-muted max-w-md mx-auto">
            Crie uma nova ficha editável de D&amp;D 5e ou importe diretamente um arquivo PDF.
          </p>
          {characters.length === 0 && (
            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={onCreateDigitalDnd5e}
                className="h-9 px-4 rounded-md bg-accent hover:bg-accent-hover text-accent-contrast text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <UserPlus className="w-4 h-4" />
                Novo Personagem
              </button>
              <button
                type="button"
                onClick={onOpenPdfImportModal}
                className="h-9 px-4 rounded-md border border-strong bg-surface hover:border-accent text-ink text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <FileUp className="w-4 h-4 text-accent" />
                Subir Ficha em PDF
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {filtered.map((ch) => (
            <CharacterHubCard
              key={ch.id}
              ch={ch}
              selected={selectedIds.has(ch.id)}
              selectionMode={selectionMode}
              onToggleSelect={() => toggleSelect(ch.id)}
              onOpenEditor={() => onOpenCharacterEditor(ch)}
              onOpenTableMode={() => onOpenCharacterTableMode(ch)}
              onOpenToken={() => onOpenTokenCreator(ch)}
              onDeleteSingle={() => onRequestDeleteCharacters([ch])}
            />
          ))}
        </div>
      )}
    </section>
  );
}
