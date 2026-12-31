import { useEffect, useRef, useState, type ReactNode } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import type { PageViewport, PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import { getSafeCanvasDpr } from '../../utils/platform';
import type { PdfRotation } from './pdfViewerTypes';

export interface RenderedPageContext {
  pageNumber: number;
  pdfPage: PDFPageProxy;
  viewport: PageViewport;
  width: number;
  height: number;
}

interface PdfPageCanvasProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  rotation: PdfRotation;
  isVisible: boolean;
  disableAnnotations?: boolean;
  estimatedBaseWidth: number;
  estimatedBaseHeight: number;
  filterCss: string;
  renderOverlay?: (ctx: RenderedPageContext) => ReactNode;
  onClickPage?: () => void;
  showPageBadge?: boolean;
}

export function PdfPageCanvas({
  pdfDoc,
  pageNumber,
  scale,
  rotation,
  isVisible,
  disableAnnotations = false,
  estimatedBaseWidth,
  estimatedBaseHeight,
  filterCss,
  renderOverlay,
  onClickPage,
  showPageBadge = false,
}: PdfPageCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const isLandscape = rotation === 90 || rotation === 270;
  const fallbackWidth = Math.round((isLandscape ? estimatedBaseHeight : estimatedBaseWidth) * scale);
  const fallbackHeight = Math.round((isLandscape ? estimatedBaseWidth : estimatedBaseHeight) * scale);

  const [renderedCtx, setRenderedCtx] = useState<RenderedPageContext | null>(null);

  useEffect(() => {
    if (!isVisible) {
      // Libera memória de GPU do canvas fora da tela (crítico para Safari iOS em PDFs grandes)
      if (canvasRef.current) {
        canvasRef.current.width = 0;
        canvasRef.current.height = 0;
      }
      return;
    }
    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;

    pdfDoc
      .getPage(pageNumber)
      .then((pdfPage) => {
        if (cancelled || !canvasRef.current) return;
        const canvas = canvasRef.current;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const viewport = pdfPage.getViewport({ scale, rotation });
        const width = Math.floor(viewport.width);
        const height = Math.floor(viewport.height);
        const dpr = getSafeCanvasDpr(width, height);

        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${width}px`;
        canvas.style.height = `${height}px`;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        const renderParams: Parameters<PDFPageProxy['render']>[0] = {
          canvas,
          canvasContext: ctx,
          viewport,
          annotationMode: disableAnnotations
            ? pdfjsLib.AnnotationMode.DISABLE
            : pdfjsLib.AnnotationMode.ENABLE,
        };

        renderTask = pdfPage.render(renderParams);
        renderTask.promise
          .then(() => {
            if (!cancelled) {
              setRenderedCtx({ pageNumber, pdfPage, viewport, width, height });
            }
          })
          .catch(() => {
            // Cancelamento normal ao mudar zoom/página rapidamente
          });
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      if (renderTask) {
        try {
          renderTask.cancel();
        } catch {}
      }
    };
  }, [pdfDoc, pageNumber, scale, rotation, isVisible, disableAnnotations]);

  const width = renderedCtx?.width ?? fallbackWidth;
  const height = renderedCtx?.height ?? fallbackHeight;

  return (
    <div
      onClick={onClickPage}
      style={{ width, height }}
      className="relative shrink-0 bg-white border border-strong select-none"
    >
      {isVisible ? (
        <canvas
          ref={canvasRef}
          style={{ filter: filterCss }}
          className="block w-full h-full"
        />
      ) : (
        <div className="w-full h-full bg-surface flex items-center justify-center text-xs text-ink-muted tabular-stat">
          p. {pageNumber}
        </div>
      )}

      {isVisible && renderedCtx && renderOverlay && (
        <div className="absolute inset-0 z-10">{renderOverlay(renderedCtx)}</div>
      )}

      {showPageBadge && (
        <div className="absolute bottom-2 right-2 z-20 px-2 py-0.5 rounded bg-canvas border border-strong text-[10px] font-bold text-ink tabular-stat pointer-events-none">
          p. {pageNumber}
        </div>
      )}
    </div>
  );
}
