import { generateUUID } from '../../utils/uuid';
import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { BookText, Check, Plus, Search, Trash2 } from 'lucide-react';
import { Badge, Button, Card } from '../../components/ui';
import { db } from '../../db/database';
import { markCharacterPendingSync } from '../../lib/characterSyncMeta';
import type { Note, NoteCategory } from '../../types';

interface NotesViewProps {
  campaignId: string;
  characterId: string;
}

const CATEGORIES: { id: NoteCategory | 'all'; label: string }[] = [
  { id: 'all', label: 'Todas' },
  { id: 'session', label: 'Diário de Sessão' },
  { id: 'npc', label: 'NPCs' },
  { id: 'quest', label: 'Missões/Pistas' },
  { id: 'general', label: 'Geral' },
];

const CATEGORY_LABELS: Record<NoteCategory, string> = {
  session: 'Sessão',
  npc: 'NPC',
  quest: 'Missão/Pista',
  general: 'Geral',
};

export function NotesView({ campaignId, characterId }: NotesViewProps) {
  const [filterCategory, setFilterCategory] = useState<NoteCategory | 'all'>('all');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [savedFlag, setSavedFlag] = useState(false);

  const notes = useLiveQuery(
    () =>
      db.notes
        .where('campaignId')
        .equals(campaignId)
        .filter((n) => n.ownerRole === 'player' && (!n.characterId || n.characterId === characterId))
        .reverse()
        .sortBy('updatedAt'),
    [campaignId, characterId],
  );

  const filtered = (notes ?? []).filter((n) => {
    if (filterCategory !== 'all' && n.category !== filterCategory) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return n.title.toLowerCase().includes(q) || n.content.toLowerCase().includes(q);
    }
    return true;
  });

  const activeNote = filtered.find((n) => n.id === selectedId) ?? filtered[0] ?? null;

  const [draftTitle, setDraftTitle] = useState('');
  const [draftCategory, setDraftCategory] = useState<NoteCategory>('session');
  const [draftContent, setDraftContent] = useState('');

  useEffect(() => {
    if (activeNote) {
      setDraftTitle(activeNote.title);
      setDraftCategory(activeNote.category);
      setDraftContent(activeNote.content);
    }
  }, [activeNote?.id]);

  const activeNoteId = activeNote?.id ?? null;
  const activeNoteTitle = activeNote?.title ?? '';
  const activeNoteCategory = activeNote?.category ?? 'session';
  const activeNoteContent = activeNote?.content ?? '';

  useEffect(() => {
    if (!activeNoteId) return;
    if (
      draftTitle === activeNoteTitle &&
      draftCategory === activeNoteCategory &&
      draftContent === activeNoteContent
    ) {
      return;
    }

    const timer = window.setTimeout(async () => {
      const now = Date.now();
      await db.notes.update(activeNoteId, {
        title: draftTitle || 'Sem título',
        category: draftCategory,
        content: draftContent,
        updatedAt: now,
      });
      await db.characters.update(characterId, { updatedAt: now }).catch(() => {});
      markCharacterPendingSync(characterId);
      setSavedFlag(true);
      window.setTimeout(() => setSavedFlag(false), 1200);
    }, 350);

    return () => window.clearTimeout(timer);
  }, [
    draftTitle,
    draftCategory,
    draftContent,
    activeNoteId,
    activeNoteTitle,
    activeNoteCategory,
    activeNoteContent,
  ]);

  async function handleCreateNote() {
    const now = Date.now();
    const cat: NoteCategory = filterCategory === 'all' ? 'session' : filterCategory;
    const newNote: Note = {
      id: `note-${generateUUID().slice(0, 8)}`,
      campaignId,
      ownerRole: 'player',
      characterId,
      title: 'Nova Anotação',
      category: cat,
      content: '',
      createdAt: now,
      updatedAt: now,
    };
    await db.notes.add(newNote);
    await db.characters.update(characterId, { updatedAt: now }).catch(() => {});
    markCharacterPendingSync(characterId);
    setSelectedId(newNote.id);
  }

  async function handleDeleteNote(id: string) {
    await db.notes.delete(id);
    await db.characters.update(characterId, { updatedAt: Date.now() }).catch(() => {});
    markCharacterPendingSync(characterId);
    if (selectedId === id) setSelectedId(null);
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Buscar nas anotações..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-10 w-full rounded-md bg-surface border border-strong pl-9 pr-3 text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:border-brass"
          />
        </div>
        <Button variant="primary" icon={<Plus className="w-4 h-4" />} onClick={handleCreateNote}>
          Nova
        </Button>
      </div>

      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {CATEGORIES.map((cat) => (
          <button
            key={cat.id}
            type="button"
            onClick={() => setFilterCategory(cat.id)}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors border ${
              filterCategory === cat.id
                ? 'bg-brass text-canvas border-brass'
                : 'bg-surface text-ink-secondary border-subtle hover:border-strong hover:text-ink'
            }`}
          >
            {cat.label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[280px_1fr] gap-4">
        <div className="space-y-2 max-h-64 lg:max-h-[540px] overflow-y-auto pr-1">
          {filtered.length === 0 ? (
            <Card className="p-5 text-center text-sm text-ink-secondary space-y-2">
              <BookText className="w-6 h-6 mx-auto text-ink-muted" />
              <p>Nenhuma anotação encontrada.</p>
            </Card>
          ) : (
            filtered.map((note) => {
              const isSelected = activeNote?.id === note.id;
              return (
                <button
                  key={note.id}
                  type="button"
                  onClick={() => setSelectedId(note.id)}
                  className={`w-full text-left p-3 rounded-md border transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-brass-soft border-brass border-l-[3px]'
                      : 'bg-surface border-subtle hover:border-strong'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-ink truncate">{note.title}</span>
                    <Badge variant={isSelected ? 'gold' : 'neutral'}>
                      {CATEGORY_LABELS[note.category]}
                    </Badge>
                  </div>
                  <p className="text-xs text-ink-secondary line-clamp-2 mt-1">
                    {note.content || 'Nota vazia...'}
                  </p>
                </button>
              );
            })
          )}
        </div>

        {activeNote ? (
          <Card className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <select
                value={draftCategory}
                onChange={(e) => setDraftCategory(e.target.value as NoteCategory)}
                className="h-8 rounded-md bg-inset border border-strong px-2.5 text-xs font-semibold text-ink"
              >
                <option value="session">Diário de Sessão</option>
                <option value="npc">NPCs</option>
                <option value="quest">Missões/Pistas</option>
                <option value="general">Geral</option>
              </select>

              <div className="flex items-center gap-2">
                <span className="text-xs text-[#82C9A0] inline-flex items-center gap-1 min-w-[64px] justify-end">
                  {savedFlag && (
                    <>
                      <Check className="w-3.5 h-3.5" /> Salvo
                    </>
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => handleDeleteNote(activeNote.id)}
                  aria-label="Excluir anotação"
                  className="p-1.5 rounded text-ink-muted hover:text-[#E88A87] hover:bg-crimson-soft cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>

            <input
              type="text"
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              placeholder="Título da anotação..."
              className="w-full bg-transparent text-lg font-bold font-editorial text-ink placeholder:text-ink-muted focus:outline-none border-b border-subtle pb-2"
            />

            <textarea
              value={draftContent}
              onChange={(e) => setDraftContent(e.target.value)}
              placeholder="Escreva pistas, nomes de NPCs, eventos da sessão..."
              rows={12}
              className="w-full rounded-md bg-inset border border-subtle p-3.5 text-sm text-ink placeholder:text-ink-muted leading-relaxed focus:outline-none focus:border-brass resize-y"
            />
          </Card>
        ) : (
          <Card className="p-8 text-center text-sm text-ink-secondary flex flex-col items-center justify-center gap-3">
            <p>Crie sua primeira anotação para registrar pistas e eventos da mesa.</p>
            <Button variant="primary" icon={<Plus className="w-4 h-4" />} onClick={handleCreateNote}>
              Criar Anotação
            </Button>
          </Card>
        )}
      </div>
    </div>
  );
}
