import { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Loader2,
  Sparkles,
  Wand2,
  BookOpenText,
} from 'lucide-react';
import { db } from '../../../db/database';
import { extractSinglePageApi } from '../../../lib/aiApi';
import type { PdfBook } from '../../../types';
import { PdfBatchExtractModal, PdfSummarizeModal } from './PdfAiModals';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PdfViewerProps {
  campaignId: string;
  book: PdfBook;
  page: number;
  zoom: number;
  aiOnline: boolean;
  onPageChange: (page: number) => void;
  onZoomChange: (zoom: number) => void;
  onPageCountResolved?: (count: number) => void;
}

export function PdfViewer({
  campaignId,
  book,
  page,
  zoom,
  aiOnline,
  onPageChange,
  onZoomChange,
  onPageCountResolved,
}: PdfViewerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(book.pageCount || 1);
  const [pageInput, setPageInput] = useState(String(page));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [extractingPage, setExtractingPage] = useState(false);
  const [aiToast, setAiToast] = useState<{ ok: boolean; text: string } | null>(null);
  const [summarizeOpen, setSummarizeOpen] = useState(false);
  const [batchOpen, setBatchOpen] = useState(false);

  useEffect(() => {
    setPageInput(String(page));
  }, [page]);

  // Carrega o documento PDF do IndexedDB
  useEffect(() => {
    let cancelled = false;
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;
    let loadedDoc: pdfjsLib.PDFDocumentProxy | null = null;

    setLoading(true);
    setError(null);

    db.blobs
      .get(book.blobId)
      .then(async (record) => {
        if (cancelled) return;
        if (!record) {
          setError('Arquivo PDF não encontrado no armazenamento local.');
          setLoading(false);
          return;
        }
        const buffer = await record.data.arrayBuffer();
        if (cancelled) return;
        loadingTask = pdfjsLib.getDocument({ data: buffer });
        loadedDoc = await loadingTask.promise;
        if (cancelled) {
          loadingTask?.destroy();
          return;
        }
        setPdfDoc(loadedDoc);
        setNumPages(loadedDoc.numPages);
        if (loadedDoc.numPages !== book.pageCount) {
          db.pdfBooks.update(book.id, { pageCount: loadedDoc.numPages });
          onPageCountResolved?.(loadedDoc.numPages);
        }
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        console.error('Erro ao abrir PDF:', err);
        setError('Não foi possível renderizar este arquivo PDF.');
        setLoading(false);
      });

    return () => {
      cancelled = true;
      if (loadingTask) {
        void loadingTask.destroy();
      }
    };
  }, [book.id, book.blobId]);

  // Renderiza a página atual no canvas
  useEffect(() => {
    if (!pdfDoc || !canvasRef.current) return;
    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;

    const safePage = Math.max(1, Math.min(numPages, page));

    pdfDoc.getPage(safePage).then((pdfPage) => {
      if (cancelled || !canvasRef.current) return;
      const canvas = canvasRef.current;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const viewport = pdfPage.getViewport({ scale: zoom });

      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      renderTask = pdfPage.render({
        canvas,
        canvasContext: ctx,
        viewport,
      });

      renderTask.promise.catch(() => {
        // Ignora cancelamento de renderização ao trocar rápido de página
      });
    });

    return () => {
      cancelled = true;
      if (renderTask) {
        try {
          renderTask.cancel();
        } catch {
          // noop
        }
      }
    };
  }, [pdfDoc, page, zoom, numPages]);

  function goToPage(target: number) {
    const clamped = Math.max(1, Math.min(numPages, target));
    onPageChange(clamped);
    db.pdfBooks.update(book.id, { lastPage: clamped });
  }

  function handlePageSubmit(e: React.FormEvent) {
    e.preventDefault();
    const parsed = parseInt(pageInput, 10);
    if (!Number.isNaN(parsed)) {
      goToPage(parsed);
    } else {
      setPageInput(String(page));
    }
  }

  async function extractCurrentPageText(): Promise<string> {
    if (!pdfDoc) return '';
    const safePage = Math.max(1, Math.min(numPages, page));
    const pdfPage = await pdfDoc.getPage(safePage);
    const content = await pdfPage.getTextContent();
    return content.items
      .map((item) => ('str' in item && typeof item.str === 'string' ? item.str : ''))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  async function handleExtractCurrentPage() {
    if (!aiOnline) {
      setAiToast({ ok: false, text: 'Ollama offline. Conecte em "IA Local" no topo.' });
      return;
    }
    setExtractingPage(true);
    setAiToast(null);
    try {
      const pageText = await extractCurrentPageText();
      if (!pageText) {
        setAiToast({ ok: false, text: 'Nenhum texto selecionável encontrado nesta página.' });
        return;
      }
      const res = await extractSinglePageApi({
        pdfId: book.id,
        campaignId,
        pageNumber: page,
        pageText,
      });
      if (!res.ok) {
        setAiToast({ ok: false, text: res.error || 'Erro ao extrair monstro da página.' });
        return;
      }
      if (res.monsters.length === 0) {
        setAiToast({ ok: true, text: `Nenhum stat block de monstro encontrado na p. ${page}.` });
      } else {
        setAiToast({
          ok: true,
          text: `${res.monsters.length} monstro(s) enviado(s) para a Fila de Revisão no Bestiário!`,
        });
      }
    } catch (err) {
      setAiToast({
        ok: false,
        text: err instanceof Error ? err.message : 'Erro ao comunicar com IA local.',
      });
    } finally {
      setExtractingPage(false);
    }
  }

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Toolbar de navegação, zoom e IA */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-surface border-b border-subtle">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => goToPage(page - 1)}
            aria-label="Página anterior"
            className="w-8 h-8 rounded-md bg-elevated hover:bg-[#2C2823] border border-strong disabled:opacity-40 flex items-center justify-center text-ink cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <form onSubmit={handlePageSubmit} className="flex items-center gap-1.5 text-xs tabular-stat">
            <input
              type="text"
              inputMode="numeric"
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value)}
              onBlur={handlePageSubmit}
              aria-label="Número da página"
              className="w-14 h-8 rounded-md bg-inset border border-strong text-center font-bold text-ink focus:outline-none focus:border-brass"
            />
            <span className="text-ink-secondary">/ {numPages}</span>
          </form>

          <button
            type="button"
            disabled={page >= numPages}
            onClick={() => goToPage(page + 1)}
            aria-label="Próxima página"
            className="w-8 h-8 rounded-md bg-elevated hover:bg-[#2C2823] border border-strong disabled:opacity-40 flex items-center justify-center text-ink cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onZoomChange(Math.max(0.5, Number((zoom - 0.15).toFixed(2))))}
            aria-label="Diminuir zoom"
            className="w-8 h-8 rounded-md bg-elevated hover:bg-[#2C2823] border border-strong flex items-center justify-center text-ink cursor-pointer"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <span className="text-xs font-bold text-ink-secondary w-12 text-center tabular-stat">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => onZoomChange(Math.min(2.5, Number((zoom + 0.15).toFixed(2))))}
            aria-label="Aumentar zoom"
            className="w-8 h-8 rounded-md bg-elevated hover:bg-[#2C2823] border border-strong flex items-center justify-center text-ink cursor-pointer"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => onZoomChange(1.15)}
            title="Resetar zoom"
            className="w-8 h-8 rounded-md bg-elevated hover:bg-[#2C2823] border border-strong flex items-center justify-center text-ink-secondary hover:text-ink cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          <div className="h-5 w-px bg-subtle mx-1 hidden sm:block" />

          <button
            type="button"
            disabled={!aiOnline || extractingPage || loading}
            onClick={handleExtractCurrentPage}
            title={aiOnline ? 'Extrair monstro desta página com IA local' : 'Ollama offline'}
            className="h-8 px-2.5 rounded-md bg-brass-soft hover:bg-[#382F1E] border border-brass text-brass disabled:opacity-40 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            {extractingPage ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Wand2 className="w-3.5 h-3.5" />
            )}
            <span className="hidden md:inline">Extrair Página</span>
          </button>

          <button
            type="button"
            disabled={!aiOnline || loading}
            onClick={() => setBatchOpen(true)}
            title={aiOnline ? 'Extrair bestiário do PDF inteiro ou intervalo' : 'Ollama offline'}
            className="h-8 px-2.5 rounded-md bg-elevated hover:bg-[#2C2823] border border-strong text-ink disabled:opacity-40 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-brass" />
            <span className="hidden xl:inline">Extrair Bestiário</span>
          </button>

          <button
            type="button"
            disabled={!aiOnline || loading}
            onClick={() => setSummarizeOpen(true)}
            title={aiOnline ? 'Explicar ou resumir regras desta página' : 'Ollama offline'}
            className="h-8 px-2.5 rounded-md bg-elevated hover:bg-[#2C2823] border border-strong text-ink disabled:opacity-40 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <BookOpenText className="w-3.5 h-3.5 text-[#8FB7D4]" />
            <span className="hidden xl:inline">Resumir</span>
          </button>
        </div>
      </div>

      {aiToast && (
        <div
          className={`px-3 py-2 text-xs border-b flex items-center justify-between gap-2 ${
            aiToast.ok
              ? 'bg-verdigris-soft border-verdigris text-[#82C9A0]'
              : 'bg-crimson-soft border-crimson text-[#E88A87]'
          }`}
        >
          <span>{aiToast.text}</span>
          <button
            type="button"
            onClick={() => setAiToast(null)}
            className="text-[11px] underline cursor-pointer"
          >
            Fechar
          </button>
        </div>
      )}

      {/* Área de visualização da página */}
      <div className="flex-1 overflow-auto bg-canvas p-4 flex justify-center items-start">
        {loading ? (
          <div className="flex items-center gap-2 text-sm text-ink-secondary py-16">
            <Loader2 className="w-5 h-5 animate-spin text-brass" />
            <span>Carregando livro...</span>
          </div>
        ) : error ? (
          <div className="text-sm text-[#E88A87] py-16 text-center">{error}</div>
        ) : (
          <canvas
            ref={canvasRef}
            className="border border-strong rounded-sm bg-white max-w-none"
          />
        )}
      </div>
      <PdfSummarizeModal
        open={summarizeOpen}
        onClose={() => setSummarizeOpen(false)}
        bookTitle={book.title}
        pageNumber={page}
        getPageText={extractCurrentPageText}
      />

      <PdfBatchExtractModal
        open={batchOpen}
        onClose={() => setBatchOpen(false)}
        campaignId={campaignId}
        book={book}
        currentPage={page}
        numPages={numPages}
      />
    </div>
  );
}
