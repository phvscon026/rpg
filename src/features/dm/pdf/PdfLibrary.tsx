import { useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { BookOpen, FileUp, Plus, Trash2, X } from 'lucide-react';
import { Button, Card } from '../../../components/ui';
import { db, saveBlob } from '../../../db/database';
import { deleteUploadedPdfOnServer } from '../../../lib/aiApi';
import type { PdfBook } from '../../../types';
import { PdfViewer } from './PdfViewer';
import { BookmarkPanel } from './BookmarkPanel';

interface PdfLibraryProps {
  campaignId: string;
  aiOnline: boolean;
}

interface OpenPdfTab {
  bookId: string;
  page: number;
  zoom: number;
}

export function PdfLibrary({ campaignId, aiOnline }: PdfLibraryProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [openTabs, setOpenTabs] = useState<OpenPdfTab[]>([]);
  const [activeBookId, setActiveBookId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const books = useLiveQuery(
    () => db.pdfBooks.where('campaignId').equals(campaignId).reverse().sortBy('addedAt'),
    [campaignId],
  );

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    setUploading(true);
    try {
      let lastAdded: PdfBook | null = null;
      for (const file of files) {
        const blobId = await saveBlob(file);
        const title = file.name.replace(/\.pdf$/i, '');
        const book: PdfBook = {
          id: `pdf-${crypto.randomUUID().slice(0, 8)}`,
          campaignId,
          title,
          fileName: file.name,
          fileSize: file.size,
          pageCount: 1,
          blobId,
          lastPage: 1,
          addedAt: Date.now(),
        };
        await db.pdfBooks.add(book);
        lastAdded = book;
      }
      if (lastAdded) openBookInTab(lastAdded);
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  }

  function openBookInTab(book: PdfBook) {
    setOpenTabs((prev) => {
      if (prev.some((t) => t.bookId === book.id)) return prev;
      return [...prev, { bookId: book.id, page: book.lastPage || 1, zoom: 1.15 }];
    });
    setActiveBookId(book.id);
  }

  function closeTab(bookId: string) {
    setOpenTabs((prev) => {
      const next = prev.filter((t) => t.bookId !== bookId);
      if (activeBookId === bookId) {
        setActiveBookId(next[next.length - 1]?.bookId ?? null);
      }
      return next;
    });
  }

  async function deleteBook(book: PdfBook) {
    closeTab(book.id);
    await db.transaction('rw', [db.pdfBooks, db.pdfBookmarks, db.blobs], async () => {
      await db.pdfBooks.delete(book.id);
      await db.pdfBookmarks.where('bookId').equals(book.id).delete();
      await db.blobs.delete(book.blobId);
    });
    void deleteUploadedPdfOnServer(book.id);
  }

  function updateTab(bookId: string, patch: Partial<OpenPdfTab>) {
    setOpenTabs((prev) => prev.map((t) => (t.bookId === bookId ? { ...t, ...patch } : t)));
  }

  const activeTab = openTabs.find((t) => t.bookId === activeBookId) ?? null;
  const activeBook = books?.find((b) => b.id === activeTab?.bookId) ?? null;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[260px_1fr] gap-4 h-[calc(100vh-140px)] min-h-[540px]">
      <Card className="flex flex-col overflow-hidden">
        <div className="p-3 border-b border-subtle flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-brass" />
            <h3 className="text-[11px] font-bold uppercase tracking-widest text-ink-secondary tabular-stat">
              Livros ({books?.length ?? 0})
            </h3>
          </div>
          <Button
            variant="primary"
            size="sm"
            icon={<Plus className="w-3.5 h-3.5" />}
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
          >
            PDF
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf,.pdf"
            multiple
            className="hidden"
            onChange={handleUpload}
          />
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
          {!books || books.length === 0 ? (
            <div className="p-5 text-center space-y-3">
              <FileUp className="w-7 h-7 text-ink-muted mx-auto" />
              <p className="text-xs text-ink-secondary">
                Envie livros de regras em PDF. Eles ficam salvos localmente no IndexedDB para consulta
                instantânea offline.
              </p>
              <Button
                variant="secondary"
                size="sm"
                fullWidth
                onClick={() => fileInputRef.current?.click()}
              >
                Carregar PDFs
              </Button>
            </div>
          ) : (
            books.map((book) => {
              const isOpen = openTabs.some((t) => t.bookId === book.id);
              const isActive = activeBookId === book.id;
              const sizeMb = (book.fileSize / (1024 * 1024)).toFixed(1);
              return (
                <div
                  key={book.id}
                  className={`group flex items-center justify-between gap-1.5 rounded-md border p-2.5 transition-colors ${
                    isActive
                      ? 'bg-brass-soft border-brass border-l-[3px]'
                      : 'bg-inset border-subtle hover:border-strong'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => openBookInTab(book)}
                    className="flex-1 text-left min-w-0 cursor-pointer"
                  >
                    <div className="text-xs font-bold text-ink truncate">{book.title}</div>
                    <div className="text-[10px] text-ink-secondary mt-0.5 tabular-stat">
                      {sizeMb} MB • p. {book.lastPage || 1}
                      {isOpen ? ' • Aberto' : ''}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteBook(book)}
                    aria-label="Excluir PDF"
                    className="p-1 rounded text-ink-muted hover:text-[#E88A87] opacity-70 group-hover:opacity-100 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </Card>

      <Card className="flex flex-col overflow-hidden min-h-0">
        <div className="flex items-center gap-1 px-2 pt-2 bg-inset border-b border-subtle overflow-x-auto">
          {openTabs.length === 0 ? (
            <div className="px-3 py-2 text-xs text-ink-muted">
              Nenhuma aba aberta — clique em um livro à esquerda para abrir
            </div>
          ) : (
            openTabs.map((tab) => {
              const b = books?.find((item) => item.id === tab.bookId);
              if (!b) return null;
              const isActive = tab.bookId === activeBookId;
              return (
                <div
                  key={tab.bookId}
                  className={`flex items-center gap-2 px-3 py-2 rounded-t-md border-x border-t text-xs font-semibold max-w-[220px] shrink-0 transition-colors ${
                    isActive
                      ? 'bg-surface border-strong border-t-2 border-t-brass text-brass'
                      : 'bg-canvas border-transparent text-ink-secondary hover:text-ink'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setActiveBookId(tab.bookId)}
                    className="truncate cursor-pointer"
                  >
                    {b.title} <span className="text-[10px] opacity-75 tabular-stat">(p.{tab.page})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => closeTab(tab.bookId)}
                    aria-label="Fechar aba"
                    className="p-0.5 rounded hover:bg-elevated text-ink-secondary hover:text-ink cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              );
            })
          )}
        </div>

        {activeBook && activeTab ? (
          <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
            <div className="flex-1 min-w-0 min-h-0">
              <PdfViewer
                campaignId={campaignId}
                book={activeBook}
                page={activeTab.page}
                zoom={activeTab.zoom}
                aiOnline={aiOnline}
                onPageChange={(page) => updateTab(activeBook.id, { page })}
                onZoomChange={(zoom) => updateTab(activeBook.id, { zoom })}
              />
            </div>
            <BookmarkPanel
              campaignId={campaignId}
              bookId={activeBook.id}
              currentPage={activeTab.page}
              onJumpToPage={(page) => updateTab(activeBook.id, { page })}
            />
          </div>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-ink-secondary space-y-3">
            <BookOpen className="w-10 h-10 text-ink-muted" />
            <div className="max-w-sm space-y-1">
              <p className="text-sm font-bold text-ink font-editorial">
                Consulte múltiplos livros em abas simultâneas
              </p>
              <p className="text-xs text-ink-secondary">
                Abra o Livro do Jogador em uma aba e o Guia do Mestre ou Manual dos Monstros em
                outra, mantendo a página e os marcadores de cada um.
              </p>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
