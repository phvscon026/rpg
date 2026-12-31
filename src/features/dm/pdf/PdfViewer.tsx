import { useEffect, useState, type ReactNode } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { Loader2 } from 'lucide-react';
import { PdfReaderCore } from '../../../components/pdf/PdfReaderCore';
import { db, saveBlob } from '../../../db/database';
import { assetUrl } from '../../../utils/api';
import type { PdfBook } from '../../../types';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PdfViewerProps {
  book: PdfBook;
  page: number;
  onPageChange: (page: number) => void;
  onPageCountResolved?: (count: number) => void;
  rightSidebar?: ReactNode;
}

export function PdfViewer({
  book,
  page,
  onPageChange,
  onPageCountResolved,
  rightSidebar,
}: PdfViewerProps) {
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;

    setLoading(true);
    setError(null);
    setPdfDoc(null);

    db.blobs
      .get(book.blobId)
      .then(async (record) => {
        if (cancelled) return;
        let buffer: ArrayBuffer;
        if (record) {
          buffer = await record.data.arrayBuffer();
        } else if (book.fileUrl) {
          // Baixa automaticamente do Supabase Storage (enviado por outro dispositivo) e salva no cache local
          const res = await fetch(assetUrl(book.fileUrl));
          if (!res.ok) throw new Error('Falha ao baixar PDF do armazenamento online.');
          const blob = await res.blob();
          if (cancelled) return;
          await saveBlob(blob, book.blobId).catch(() => {});
          buffer = await blob.arrayBuffer();
        } else {
          setError('Arquivo PDF não encontrado no armazenamento local.');
          setLoading(false);
          return;
        }
        if (cancelled) return;
        // AppSec (SEC-14): pdf.js v6 removeu a execução de JS embutido em PDF
        // (sem eval/new Function no worker) — worker local via import ?url.
        loadingTask = pdfjsLib.getDocument({ data: buffer });
        const loadedDoc = await loadingTask.promise;
        if (cancelled) {
          void loadingTask.destroy();
          return;
        }
        setPdfDoc(loadedDoc);
        if (loadedDoc.numPages !== book.pageCount) {
          void db.pdfBooks.update(book.id, { pageCount: loadedDoc.numPages });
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

  function handlePageChange(nextPage: number) {
    onPageChange(nextPage);
    void db.pdfBooks.update(book.id, { lastPage: nextPage });
  }

  if (loading) {
    return (
      <div className="flex-1 h-full flex items-center justify-center gap-2 text-sm text-ink-secondary bg-canvas">
        <Loader2 className="w-5 h-5 animate-spin text-brass" />
        <span>Carregando livro...</span>
      </div>
    );
  }

  if (error || !pdfDoc) {
    return (
      <div className="flex-1 h-full flex items-center justify-center text-sm text-[#E88A87] bg-canvas p-6 text-center">
        {error || 'Livro indisponível.'}
      </div>
    );
  }

  return (
    <PdfReaderCore
      pdfDoc={pdfDoc}
      storageKey="mesaviva:pdf-prefs:dm"
      page={page}
      onPageChange={handlePageChange}
      rightSidebar={rightSidebar}
    />
  );
}
