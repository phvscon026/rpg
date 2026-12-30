import { generateUUID } from '../../../utils/uuid';
import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Bookmark, Plus, Trash2 } from 'lucide-react';
import { Button } from '../../../components/ui';
import { db } from '../../../db/database';
import type { PdfBookmark } from '../../../types';

interface BookmarkPanelProps {
  campaignId: string;
  bookId: string;
  currentPage: number;
  onJumpToPage: (page: number) => void;
}

export function BookmarkPanel({
  campaignId,
  bookId,
  currentPage,
  onJumpToPage,
}: BookmarkPanelProps) {
  const [label, setLabel] = useState('');

  const bookmarks = useLiveQuery(
    () => db.pdfBookmarks.where('bookId').equals(bookId).sortBy('page'),
    [bookId],
  );

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = label.trim() || `Página ${currentPage}`;
    const item: PdfBookmark = {
      id: `bm-${generateUUID().slice(0, 8)}`,
      bookId,
      campaignId,
      label: trimmed,
      page: currentPage,
      createdAt: Date.now(),
    };
    await db.pdfBookmarks.add(item);
    setLabel('');
  }

  async function handleDelete(id: string) {
    await db.pdfBookmarks.delete(id);
  }

  return (
    <div className="flex flex-col h-full bg-surface border-l border-subtle w-full lg:w-64 shrink-0">
      <div className="px-3 py-2.5 border-b border-subtle flex items-center gap-2">
        <Bookmark className="w-4 h-4 text-brass" />
        <span className="text-[11px] font-bold uppercase tracking-widest text-ink-secondary">
          Marcadores
        </span>
      </div>

      <form onSubmit={handleAdd} className="p-2.5 border-b border-subtle space-y-2">
        <input
          type="text"
          placeholder={`Ex: Condições (p. ${currentPage})`}
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          className="h-8 w-full rounded-md bg-inset border border-strong px-2.5 text-xs text-ink placeholder:text-ink-muted focus:outline-none focus:border-brass"
        />
        <Button type="submit" variant="secondary" size="sm" fullWidth icon={<Plus className="w-3.5 h-3.5" />}>
          Marcar pág. {currentPage}
        </Button>
      </form>

      <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
        {!bookmarks || bookmarks.length === 0 ? (
          <p className="text-xs text-ink-muted text-center py-6 px-2">
            Salve páginas frequentes como Condições, Combate ou Magias para saltar em 1 clique.
          </p>
        ) : (
          bookmarks.map((bm) => (
            <div
              key={bm.id}
              className={`group flex items-center justify-between gap-1.5 rounded-md border px-2.5 py-2 transition-colors ${
                bm.page === currentPage
                  ? 'bg-brass-soft border-brass border-l-[3px] text-brass'
                  : 'bg-inset border-subtle text-ink hover:border-strong'
              }`}
            >
              <button
                type="button"
                onClick={() => onJumpToPage(bm.page)}
                className="flex-1 text-left min-w-0 cursor-pointer"
              >
                <div className="text-xs font-semibold truncate">{bm.label}</div>
                <div className="text-[10px] text-ink-secondary tabular-stat">p. {bm.page}</div>
              </button>
              <button
                type="button"
                onClick={() => handleDelete(bm.id)}
                aria-label="Remover marcador"
                className="p-1 rounded text-ink-muted hover:text-[#E88A87] opacity-70 group-hover:opacity-100 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
