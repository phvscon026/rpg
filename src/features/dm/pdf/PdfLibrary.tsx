import { generateUUID } from '../../../utils/uuid';
import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { BookOpen, FileUp, Loader2, Plus, Trash2, X } from 'lucide-react';
import { Button, Card, Modal } from '../../../components/ui';
import { db, saveBlob } from '../../../db/database';
import { isSupabaseConfigured } from '../../../services/supabase/client';
import {
  deleteSessionRulebook,
  listSessionRulebooks,
  uploadSessionRulebook,
} from '../../../services/supabase/sessions';
import { useSessionStore } from '../../../stores/useSessionStore';
import type { PdfBook } from '../../../types';
import { PdfViewer } from './PdfViewer';
import { BookmarkPanel } from './BookmarkPanel';

interface PdfLibraryProps {
  campaignId: string;
  heightClassName?: string;
}

interface OpenPdfTab {
  bookId: string;
  page: number;
}

export function PdfLibrary({ campaignId, heightClassName }: PdfLibraryProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [openTabs, setOpenTabs] = useState<OpenPdfTab[]>([]);
  const [activeBookId, setActiveBookId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [mobileFilesOpen, setMobileFilesOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<PdfBook | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  function showNotice(msg: string) {
    setNotice(msg);
    window.setTimeout(() => setNotice((prev) => (prev === msg ? null : prev)), 3200);
  }

  const books = useLiveQuery(
    () => db.pdfBooks.where('campaignId').equals(campaignId).reverse().sortBy('addedAt'),
    [campaignId],
  );

  // Sincroniza livros salvos no Supabase (`public.rulebooks`) com o cache IndexedDB local (PC <-> Mobile)
  useEffect(() => {
    if (!isSupabaseConfigured || !campaignId) return;
    let cancelled = false;
    void listSessionRulebooks(campaignId)
      .then(async (remoteList) => {
        if (cancelled) return;
        for (const rb of remoteList) {
          const existing = await db.pdfBooks.get(rb.id);
          await db.pdfBooks.put({
            id: rb.id,
            campaignId: rb.campaignId || campaignId,
            title: rb.title,
            fileName: rb.fileName,
            fileSize: existing?.fileSize ?? 0,
            pageCount: existing?.pageCount ?? 1,
            blobId: existing?.blobId ?? `pdf-cache-${rb.id}`,
            fileUrl: rb.pdfUrl,
            filePath: rb.filePath,
            lastPage: existing?.lastPage ?? 1,
            addedAt: existing?.addedAt ?? rb.addedAt,
          });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [campaignId]);

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    setUploading(true);
    try {
      const { roomCode } = useSessionStore.getState();
      let lastAdded: PdfBook | null = null;
      for (const file of files) {
        let remoteId: string | null = null;
        let remoteUrl: string | undefined;
        let remotePath: string | undefined;

        if (isSupabaseConfigured) {
          try {
            const uploaded = await uploadSessionRulebook({
              campaignId,
              roomCode: roomCode ?? '',
              file,
              uploadedBy: 'Mestre',
            });
            remoteId = uploaded.id;
            remoteUrl = uploaded.pdfUrl;
            remotePath = uploaded.filePath;
          } catch (err) {
            console.warn('[ProjetoRPG] Upload de PDF ficou apenas offline:', err);
          }
        }

        const bookId = remoteId ?? `pdf-${generateUUID().slice(0, 8)}`;
        const blobId = await saveBlob(file, `pdf-cache-${bookId}`);
        const title = file.name.replace(/\.pdf$/i, '');
        const book: PdfBook = {
          id: bookId,
          campaignId,
          title,
          fileName: file.name,
          fileSize: file.size,
          pageCount: 1,
          blobId,
          fileUrl: remoteUrl,
          filePath: remotePath,
          lastPage: 1,
          addedAt: Date.now(),
        };
        await db.pdfBooks.put(book);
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
      return [...prev, { bookId: book.id, page: book.lastPage || 1 }];
    });
    setActiveBookId(book.id);
    setMobileFilesOpen(false);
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

  async function handleConfirmDeleteBook() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    const book = deleteTarget;
    try {
      if (isSupabaseConfigured && (book.fileUrl || book.filePath)) {
        const { gmToken, roomCode } = useSessionStore.getState();
        await deleteSessionRulebook({
          campaignId,
          rulebookId: book.id,
          gmToken,
          sessionCode: roomCode,
        }).catch((err) => {
          console.warn('[ProjetoRPG] Aviso ao remover PDF no Supabase:', err);
        });
      }

      closeTab(book.id);
      await db.transaction('rw', [db.pdfBooks, db.pdfBookmarks, db.blobs], async () => {
        await db.pdfBooks.delete(book.id);
        await db.pdfBookmarks.where('bookId').equals(book.id).delete();
        await db.blobs.delete(book.blobId);
      });
      setDeleteTarget(null);
      showNotice(`PDF "${book.title}" removido.`);
    } finally {
      setDeleting(false);
    }
  }

  function updateTab(bookId: string, patch: Partial<OpenPdfTab>) {
    setOpenTabs((prev) => prev.map((t) => (t.bookId === bookId ? { ...t, ...patch } : t)));
  }

  const activeTab = openTabs.find((t) => t.bookId === activeBookId) ?? null;
  const activeBook = books?.find((b) => b.id === activeTab?.bookId) ?? null;

  const bookListContent = (
    <>
      <div className="p-3 border-b border-subtle flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2">
          <BookOpen className="w-4 h-4 text-brass" />
          <h3 className="text-[11px] font-bold uppercase tracking-widest text-ink-secondary tabular-stat">
            Livros ({books?.length ?? 0})
          </h3>
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            variant="primary"
            size="sm"
            icon={<Plus className="w-3.5 h-3.5" />}
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
          >
            PDF
          </Button>
          <button
            type="button"
            onClick={() => setMobileFilesOpen(false)}
            aria-label="Fechar lista de arquivos"
            className="lg:hidden w-8 h-8 rounded-md bg-inset border border-strong text-ink-secondary flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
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
                  onClick={(e) => {
                    e.stopPropagation();
                    setDeleteTarget(book);
                  }}
                  title={`Remover "${book.title}"`}
                  aria-label={`Remover PDF ${book.title}`}
                  className="p-1.5 rounded text-ink-secondary hover:text-[#E88A87] hover:bg-crimson-soft cursor-pointer transition-colors shrink-0 touch-target flex items-center justify-center"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })
        )}
      </div>
    </>
  );

  return (
    <div
      className={`grid grid-cols-1 lg:grid-cols-[260px_1fr] gap-4 ${
        heightClassName ?? 'h-[calc(100dvh-140px)] min-h-[540px]'
      }`}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        className="hidden"
        onChange={handleUpload}
      />

      {/* Desktop: Sidebar fixa à esquerda */}
      <Card className="hidden lg:flex flex-col overflow-hidden">{bookListContent}</Card>

      {/* Mobile: Gaveta retrátil de Arquivos */}
      {mobileFilesOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 bg-black/60 flex"
          onClick={() => setMobileFilesOpen(false)}
        >
          <div
            className="w-[min(86vw,320px)] h-dvh bg-surface border-r border-strong flex flex-col overflow-hidden safe-pt safe-pb shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {bookListContent}
          </div>
        </div>
      )}

      <Card className="flex flex-col overflow-hidden min-h-0">
        <div className="flex items-center gap-1.5 px-2 py-2 bg-inset border-b border-subtle overflow-x-auto no-scrollbar shrink-0">
          {/* Botão mobile para abrir a gaveta de Arquivos */}
          <button
            type="button"
            onClick={() => setMobileFilesOpen(true)}
            className="lg:hidden h-8 px-2.5 rounded-md bg-brass-soft border border-brass text-brass text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>Arquivos ({books?.length ?? 0})</span>
          </button>

          {openTabs.length === 0 ? (
            <div className="px-2 py-1 text-xs text-ink-muted truncate">
              <span className="hidden lg:inline">
                Nenhuma aba aberta — clique em um livro à esquerda para abrir
              </span>
              <span className="lg:hidden">Toque em Arquivos para abrir um PDF</span>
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
          <div className="flex-1 min-h-0 overflow-hidden">
            <PdfViewer
              book={activeBook}
              page={activeTab.page}
              onPageChange={(page) => updateTab(activeBook.id, { page })}
              rightSidebar={
                <BookmarkPanel
                  campaignId={campaignId}
                  bookId={activeBook.id}
                  currentPage={activeTab.page}
                  onJumpToPage={(page) => updateTab(activeBook.id, { page })}
                />
              }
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

      {notice && (
        <div className="fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-lg bg-surface border border-brass text-xs font-semibold text-ink shadow-lg">
          {notice}
        </div>
      )}

      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => {
          if (!deleting) setDeleteTarget(null);
        }}
        title="Remover Livro PDF"
        subtitle="Confirme a remoção do arquivo da biblioteca offline."
        size="sm"
      >
        <div className="space-y-4">
          <div className="p-3 rounded-md bg-inset border border-subtle space-y-1">
            <div className="text-sm font-bold text-ink break-words">{deleteTarget?.title}</div>
            {deleteTarget?.fileName && deleteTarget.fileName !== deleteTarget.title && (
              <div className="text-xs text-ink-muted break-all">{deleteTarget.fileName}</div>
            )}
          </div>
          <p className="text-xs text-ink-secondary leading-relaxed">
            O arquivo PDF e os marcadores de página salvos para este livro serão removidos
            permanentemente do armazenamento local.
          </p>
          <div className="flex justify-end gap-2 pt-1">
            <Button
              variant="secondary"
              size="sm"
              disabled={deleting}
              onClick={() => setDeleteTarget(null)}
            >
              Cancelar
            </Button>
            <Button
              variant="danger"
              size="sm"
              disabled={deleting}
              icon={
                deleting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )
              }
              onClick={() => void handleConfirmDeleteBook()}
            >
              {deleting ? 'Removendo...' : 'Remover PDF'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
