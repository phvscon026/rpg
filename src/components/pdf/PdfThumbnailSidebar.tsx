import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { PdfRotation } from './pdfViewerTypes';

interface ThumbnailItemProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  rotation: PdfRotation;
  isCurrent: boolean;
  onSelect: (page: number) => void;
}

function ThumbnailItem({
  pdfDoc,
  pageNumber,
  rotation,
  isCurrent,
  onSelect,
}: ThumbnailItemProps) {
  const wrapperRef = useRef<HTMLButtonElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisible(true);
          obs.disconnect();
        }
      },
      { rootMargin: '200px' },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    if (!visible || !canvasRef.current) return;
    let cancelled = false;
    let renderTask: { cancel: () => void; promise: Promise<void> } | null = null;

    pdfDoc.getPage(pageNumber).then((pdfPage) => {
      if (cancelled || !canvasRef.current) return;
      const canvas = canvasRef.current;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const baseVp = pdfPage.getViewport({ scale: 1, rotation });
      const thumbScale = Math.min(0.26, 110 / Math.max(1, baseVp.width));
      const viewport = pdfPage.getViewport({ scale: thumbScale, rotation });

      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      renderTask = pdfPage.render({ canvas, canvasContext: ctx, viewport });
      renderTask.promise.catch(() => {});
    });

    return () => {
      cancelled = true;
      if (renderTask) {
        try {
          renderTask.cancel();
        } catch {}
      }
    };
  }, [visible, pdfDoc, pageNumber, rotation]);

  return (
    <button
      ref={wrapperRef}
      type="button"
      onClick={() => onSelect(pageNumber)}
      className={`w-full p-2 rounded-md border flex flex-col items-center gap-1.5 transition-colors cursor-pointer ${
        isCurrent
          ? 'bg-brass-soft border-brass border-l-[3px]'
          : 'bg-inset border-subtle hover:border-strong'
      }`}
    >
      <div className="w-[106px] min-h-[136px] bg-white border border-strong flex items-center justify-center overflow-hidden">
        {visible ? (
          <canvas ref={canvasRef} className="block max-w-full h-auto" />
        ) : (
          <span className="text-[10px] text-ink-muted tabular-stat">{pageNumber}</span>
        )}
      </div>
      <span
        className={`text-[11px] font-bold tabular-stat ${
          isCurrent ? 'text-brass' : 'text-ink-secondary'
        }`}
      >
        p. {pageNumber}
      </span>
    </button>
  );
}

interface PdfThumbnailSidebarProps {
  pdfDoc: PDFDocumentProxy;
  numPages: number;
  currentPage: number;
  rotation: PdfRotation;
  onSelectPage: (page: number) => void;
}

export function PdfThumbnailSidebar({
  pdfDoc,
  numPages,
  currentPage,
  rotation,
  onSelectPage,
}: PdfThumbnailSidebarProps) {
  return (
    <aside className="w-36 shrink-0 bg-surface border-r border-subtle overflow-y-auto p-2 space-y-2 hidden sm:block">
      {Array.from({ length: numPages }, (_, i) => i + 1).map((pageNum) => (
        <ThumbnailItem
          key={pageNum}
          pdfDoc={pdfDoc}
          pageNumber={pageNum}
          rotation={rotation}
          isCurrent={pageNum === currentPage}
          onSelect={onSelectPage}
        />
      ))}
    </aside>
  );
}
