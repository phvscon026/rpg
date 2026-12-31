import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Contrast,
  Eye,
  FileText,
  Hand,
  LayoutGrid,
  Maximize2,
  Minimize2,
  PanelLeft,
  RotateCw,
  ScrollText,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { PdfPageCanvas, type RenderedPageContext } from './PdfPageCanvas';
import { PdfThumbnailSidebar } from './PdfThumbnailSidebar';
import { computeNormalizedWheelZoomFactor } from '../../utils/platform';
import {
  loadPdfPreferences,
  READING_THEME_FILTERS,
  READING_THEME_LABELS,
  savePdfPreferences,
  ZOOM_PRESETS,
  type PdfLayoutMode,
  type PdfReadingTheme,
  type PdfRotation,
  type PdfViewerPreferences,
} from './pdfViewerTypes';

interface PdfReaderCoreProps {
  pdfDoc: PDFDocumentProxy;
  storageKey: string;
  page?: number;
  onPageChange?: (page: number) => void;
  disableAnnotations?: boolean;
  renderPageOverlay?: (ctx: RenderedPageContext) => ReactNode;
  extraToolbar?: ReactNode;
  rightSidebar?: ReactNode;
  className?: string;
}

function isEditableElement(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if ((el as HTMLElement).isContentEditable) return true;
  return false;
}

export function PdfReaderCore({
  pdfDoc,
  storageKey,
  page: controlledPage,
  onPageChange,
  disableAnnotations = false,
  renderPageOverlay,
  extraToolbar,
  rightSidebar,
  className = '',
}: PdfReaderCoreProps) {
  const numPages = pdfDoc.numPages;
  const [prefs, setPrefs] = useState<PdfViewerPreferences>(() => {
    const loaded = loadPdfPreferences(storageKey);
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      return {
        ...loaded,
        fitMode: 'width',
        layoutMode: loaded.layoutMode === 'double' ? 'continuous' : loaded.layoutMode,
      };
    }
    return loaded;
  });
  const [internalPage, setInternalPage] = useState(controlledPage ?? 1);
  const currentPage = Math.max(1, Math.min(numPages, controlledPage ?? internalPage));

  const [baseSize, setBaseSize] = useState<{ width: number; height: number }>({
    width: 612,
    height: 792,
  });
  const [editingPageNumber, setEditingPageNumber] = useState(false);
  const [pageInput, setPageInput] = useState(String(currentPage));
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [panToolActive, setPanToolActive] = useState(false);
  const [spacePressed, setSpacePressed] = useState(false);
  const [lastNonGridLayout, setLastNonGridLayout] = useState<Exclude<PdfLayoutMode, 'grid'>>(
    prefs.layoutMode === 'grid' ? 'continuous' : prefs.layoutMode,
  );

  // Lazy rendering: conjunto de páginas visíveis no modo contínuo/grade
  const [visiblePages, setVisiblePages] = useState<Set<number>>(() => new Set([1, 2, 3]));

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const pageRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const programmaticScrollRef = useRef(false);
  const wheelCooldownRef = useRef(0);
  const panDragRef = useRef<{
    startX: number;
    startY: number;
    scrollLeft: number;
    scrollTop: number;
  } | null>(null);
  const touchPointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStateRef = useRef<{ initialDist: number; initialZoom: number } | null>(null);
  const zoomRef = useRef(prefs.zoom);
  zoomRef.current = prefs.zoom;

  // Persiste preferências por contexto (Mestre vs Jogador)
  useEffect(() => {
    savePdfPreferences(storageKey, prefs);
  }, [storageKey, prefs]);

  // Lê dimensões base da primeira página para placeholders e Fit Width/Page
  useEffect(() => {
    let cancelled = false;
    pdfDoc
      .getPage(1)
      .then((p) => {
        if (cancelled) return;
        const vp = p.getViewport({ scale: 1 });
        setBaseSize({ width: vp.width || 612, height: vp.height || 792 });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [pdfDoc]);

  const updatePrefs = useCallback((patch: Partial<PdfViewerPreferences>) => {
    setPrefs((prev) => ({ ...prev, ...patch }));
  }, []);

  const computeAutoScale = useCallback(
    (mode: 'width' | 'page', layout: PdfLayoutMode, rotation: PdfRotation): number | null => {
      const container = scrollContainerRef.current;
      if (!container) return null;
      const isLandscape = rotation === 90 || rotation === 270;
      const pageW = isLandscape ? baseSize.height : baseSize.width;
      const pageH = isLandscape ? baseSize.width : baseSize.height;
      const isCompact = container.clientWidth < 768;
      const availW = Math.max(220, container.clientWidth - (isCompact ? 16 : 40));
      const availH = Math.max(280, container.clientHeight - (isCompact ? 20 : 40));

      if (mode === 'width') {
        const divisor = layout === 'double' ? pageW * 2 + 16 : pageW;
        return Math.max(0.4, Math.min(2.5, Number((availW / divisor).toFixed(2))));
      }
      const divisorW = layout === 'double' ? pageW * 2 + 16 : pageW;
      const scaleW = availW / divisorW;
      const scaleH = availH / pageH;
      return Math.max(0.4, Math.min(2.5, Number(Math.min(scaleW, scaleH).toFixed(2))));
    },
    [baseSize.height, baseSize.width],
  );

  // Recalcula zoom automático quando fitMode é 'width' ou 'page'
  useEffect(() => {
    if (prefs.fitMode === 'manual' || prefs.layoutMode === 'grid') return;
    const recalc = () => {
      const next = computeAutoScale(
        prefs.fitMode as 'width' | 'page',
        prefs.layoutMode,
        prefs.rotation,
      );
      if (next !== null) {
        setPrefs((prev) => (Math.abs(prev.zoom - next) > 0.02 ? { ...prev, zoom: next } : prev));
      }
    };
    recalc();
    const container = scrollContainerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => recalc());
    ro.observe(container);
    return () => ro.disconnect();
  }, [prefs.fitMode, prefs.layoutMode, prefs.rotation, computeAutoScale, focusMode]);

  const commitPage = useCallback(
    (target: number, scrollToTarget = false) => {
      const clamped = Math.max(1, Math.min(numPages, target));
      setInternalPage(clamped);
      setPageInput(String(clamped));
      onPageChange?.(clamped);

      if (scrollToTarget && prefs.layoutMode === 'continuous') {
        const el = pageRefs.current.get(clamped);
        if (el) {
          programmaticScrollRef.current = true;
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
          window.setTimeout(() => {
            programmaticScrollRef.current = false;
          }, 420);
        }
      }
    },
    [numPages, onPageChange, prefs.layoutMode],
  );

  // Quando o pai (ex: BookmarkPanel do Mestre) altera `controlledPage`, rola até a página em modo contínuo
  const lastControlledRef = useRef(currentPage);
  useEffect(() => {
    setPageInput(String(currentPage));
    if (controlledPage !== undefined && controlledPage !== lastControlledRef.current) {
      lastControlledRef.current = controlledPage;
      if (prefs.layoutMode === 'continuous') {
        const el = pageRefs.current.get(controlledPage);
        if (el) {
          programmaticScrollRef.current = true;
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
          window.setTimeout(() => {
            programmaticScrollRef.current = false;
          }, 420);
        }
      }
    }
  }, [controlledPage, currentPage, prefs.layoutMode]);

  // IntersectionObserver para lazy rendering e detecção da página predominante no modo Contínuo e Grade
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    if (prefs.layoutMode !== 'continuous' && prefs.layoutMode !== 'grid') return;

    const ratios = new Map<number, number>();

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const num = Number((entry.target as HTMLElement).dataset.pageNumber);
          if (!num) continue;
          if (entry.isIntersecting) {
            ratios.set(num, entry.intersectionRatio);
          } else {
            ratios.delete(num);
          }
        }

        // Atualiza conjunto lazy (páginas visíveis + 2 vizinhas)
        const nextVisible = new Set<number>();
        for (const p of ratios.keys()) {
          for (let d = -2; d <= 2; d++) {
            const candidate = p + d;
            if (candidate >= 1 && candidate <= numPages) nextVisible.add(candidate);
          }
        }
        if (nextVisible.size === 0) {
          nextVisible.add(currentPage);
        }
        setVisiblePages(nextVisible);

        // Atualiza contador para a página predominante no modo Contínuo
        if (prefs.layoutMode === 'continuous' && !programmaticScrollRef.current && ratios.size > 0) {
          let bestPage = currentPage;
          let bestRatio = -1;
          for (const [p, r] of ratios.entries()) {
            if (r > bestRatio) {
              bestRatio = r;
              bestPage = p;
            }
          }
          if (bestPage !== lastControlledRef.current) {
            lastControlledRef.current = bestPage;
            setInternalPage(bestPage);
            setPageInput(String(bestPage));
            onPageChange?.(bestPage);
          }
        }
      },
      {
        root: container,
        rootMargin: '250px 0px',
        threshold: [0, 0.25, 0.5, 0.75, 1],
      },
    );

    for (const el of pageRefs.current.values()) {
      observer.observe(el);
    }

    return () => observer.disconnect();
  }, [prefs.layoutMode, numPages, onPageChange]);

  // Calcula páginas exibidas no modo Página Dupla
  const doublePageSpread = useMemo(() => {
    if (prefs.layoutMode !== 'double') return [currentPage];
    if (prefs.doublePageCover) {
      if (currentPage === 1) return [1];
      const left = currentPage % 2 === 0 ? currentPage : currentPage - 1;
      const right = left + 1;
      return right <= numPages ? [left, right] : [left];
    }
    const left = currentPage % 2 === 1 ? currentPage : currentPage - 1;
    const right = left + 1;
    return right <= numPages ? [left, right] : [left];
  }, [prefs.layoutMode, prefs.doublePageCover, currentPage, numPages]);

  const stepPage = useCallback(
    (direction: -1 | 1) => {
      if (prefs.layoutMode === 'double') {
        const delta =
          prefs.doublePageCover && currentPage === 1 && direction === 1
            ? 1
            : prefs.doublePageCover && currentPage === 2 && direction === -1
              ? -1
              : direction * 2;
        commitPage(currentPage + delta, true);
      } else {
        commitPage(currentPage + direction, true);
      }
    },
    [prefs.layoutMode, prefs.doublePageCover, currentPage, commitPage],
  );

  // Wheel: Ctrl+Scroll = Zoom suave; em single/double, rolar no fim/topo troca página com cooldown
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    function handleWheel(e: WheelEvent) {
      if (!container) return;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const factor = computeNormalizedWheelZoomFactor(e);
        setPrefs((prev) => ({
          ...prev,
          fitMode: 'manual',
          zoom: Math.max(0.4, Math.min(2.6, Number((prev.zoom * factor).toFixed(2)))),
        }));
        return;
      }

      if (prefs.layoutMode === 'single' || prefs.layoutMode === 'double') {
        const now = performance.now();
        const atBottom =
          container.scrollTop + container.clientHeight >= container.scrollHeight - 4;
        const atTop = container.scrollTop <= 4;

        if (e.deltaY > 18 && atBottom) {
          e.preventDefault();
          if (now - wheelCooldownRef.current > 260) {
            wheelCooldownRef.current = now;
            stepPage(1);
            container.scrollTop = 0;
          }
        } else if (e.deltaY < -18 && atTop) {
          e.preventDefault();
          if (now - wheelCooldownRef.current > 260) {
            wheelCooldownRef.current = now;
            stepPage(-1);
          }
        }
      }
    }

    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => container.removeEventListener('wheel', handleWheel);
  }, [prefs.layoutMode, stepPage]);

  // Atalhos de teclado seguros (ignora quando foco está em inputs/textareas da ficha)
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && focusMode) {
        setFocusMode(false);
        return;
      }
      if (isEditableElement(document.activeElement)) return;

      if (e.code === 'Space') {
        setSpacePressed(true);
        return;
      }
      if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        e.preventDefault();
        stepPage(1);
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        stepPage(-1);
      }
    }
    function onKeyUp(e: KeyboardEvent) {
      if (e.code === 'Space') setSpacePressed(false);
    }

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [focusMode, stepPage]);

  const canPan = panToolActive || spacePressed;
  const filterCss = READING_THEME_FILTERS[prefs.readingTheme];

  function handleContainerPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    const container = scrollContainerRef.current;
    if (!container) return;

    if (e.pointerType === 'touch') {
      touchPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touchPointersRef.current.size === 2) {
        const pts = Array.from(touchPointersRef.current.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        pinchStateRef.current = {
          initialDist: Math.max(10, dist),
          initialZoom: zoomRef.current,
        };
        panDragRef.current = null;
        return;
      }
    }

    if (e.button === 1 || (e.button === 0 && canPan)) {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      panDragRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        scrollLeft: container.scrollLeft,
        scrollTop: container.scrollTop,
      };
    }
  }

  function handleContainerPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const container = scrollContainerRef.current;
    if (!container) return;

    if (e.pointerType === 'touch' && touchPointersRef.current.has(e.pointerId)) {
      touchPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touchPointersRef.current.size === 2 && pinchStateRef.current) {
        const pts = Array.from(touchPointersRef.current.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const ratio = dist / pinchStateRef.current.initialDist;
        const nextZoom = Math.max(
          0.4,
          Math.min(2.6, Number((pinchStateRef.current.initialZoom * ratio).toFixed(2))),
        );
        setPrefs((prev) =>
          Math.abs(prev.zoom - nextZoom) >= 0.02
            ? { ...prev, fitMode: 'manual', zoom: nextZoom }
            : prev,
        );
        return;
      }
    }

    if (!panDragRef.current) return;
    container.scrollLeft = panDragRef.current.scrollLeft - (e.clientX - panDragRef.current.startX);
    container.scrollTop = panDragRef.current.scrollTop - (e.clientY - panDragRef.current.startY);
  }

  function handleContainerPointerUp(e?: React.PointerEvent<HTMLDivElement>) {
    if (e) {
      touchPointersRef.current.delete(e.pointerId);
    }
    if (touchPointersRef.current.size < 2) {
      pinchStateRef.current = null;
    }
    panDragRef.current = null;
  }

  function switchLayout(next: PdfLayoutMode) {
    if (next !== 'grid') setLastNonGridLayout(next);
    updatePrefs({ layoutMode: next });
    setViewMenuOpen(false);
  }

  function rotateClockwise() {
    const next = ((prefs.rotation + 90) % 360) as PdfRotation;
    updatePrefs({ rotation: next });
  }

  function applyZoomPreset(value: number) {
    updatePrefs({ fitMode: 'manual', zoom: value });
    setZoomMenuOpen(false);
  }

  function applyFitMode(mode: 'width' | 'page') {
    const computed = computeAutoScale(mode, prefs.layoutMode, prefs.rotation);
    updatePrefs({ fitMode: mode, zoom: computed ?? prefs.zoom });
    setZoomMenuOpen(false);
  }

  const allPages = useMemo(() => Array.from({ length: numPages }, (_, i) => i + 1), [numPages]);

  return (
    <div
      className={`flex flex-col min-h-0 ${
        focusMode ? 'fixed inset-0 z-50 h-dvh w-screen bg-canvas safe-inset-padding overscroll-none' : 'h-full'
      } ${className}`}
    >
      {/* Toolbar Enxuta (rolagem horizontal limpa no mobile sem cortar botões) */}
      <div className="flex flex-nowrap md:flex-wrap items-center justify-between gap-2 px-2.5 sm:px-3 py-2 bg-surface border-b border-subtle relative z-30 overflow-x-auto no-scrollbar shrink-0">
        {/* Esquerda: Miniaturas + Navegação de página */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => updatePrefs({ showThumbnails: !prefs.showThumbnails })}
            title="Miniaturas das páginas"
            className={`w-8 h-8 rounded-md border hidden sm:flex items-center justify-center cursor-pointer transition-colors ${
              prefs.showThumbnails
                ? 'bg-brass-soft border-brass text-brass'
                : 'bg-elevated border-strong text-ink-secondary hover:text-ink'
            }`}
          >
            <PanelLeft className="w-4 h-4" />
          </button>

          <button
            type="button"
            disabled={currentPage <= 1}
            onClick={() => stepPage(-1)}
            aria-label="Página anterior"
            className="w-8 h-8 rounded-md bg-elevated hover:bg-[#2C2823] border border-strong disabled:opacity-40 flex items-center justify-center text-ink cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          {editingPageNumber ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const parsed = parseInt(pageInput, 10);
                if (!Number.isNaN(parsed)) commitPage(parsed, true);
                setEditingPageNumber(false);
              }}
              className="flex items-center gap-1 text-xs tabular-stat"
            >
              <input
                type="text"
                inputMode="numeric"
                value={pageInput}
                onChange={(e) => setPageInput(e.target.value)}
                onBlur={() => {
                  const parsed = parseInt(pageInput, 10);
                  if (!Number.isNaN(parsed)) commitPage(parsed, true);
                  setEditingPageNumber(false);
                }}
                autoFocus
                className="w-12 h-8 rounded-md bg-inset border border-brass text-center font-bold text-ink focus:outline-none"
              />
              <span className="text-ink-secondary">/ {numPages}</span>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => {
                setPageInput(String(currentPage));
                setEditingPageNumber(true);
              }}
              title="Clique para ir direto a uma página"
              className="h-8 px-2.5 rounded-md bg-inset hover:border-brass border border-strong text-xs font-bold text-ink tabular-stat cursor-pointer"
            >
              {currentPage} <span className="text-ink-secondary font-normal">/ {numPages}</span>
            </button>
          )}

          <button
            type="button"
            disabled={currentPage >= numPages}
            onClick={() => stepPage(1)}
            aria-label="Próxima página"
            className="w-8 h-8 rounded-md bg-elevated hover:bg-[#2C2823] border border-strong disabled:opacity-40 flex items-center justify-center text-ink cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        {/* Slot extra (ferramentas do editor do Jogador, etc.) */}
        {extraToolbar && <div className="flex flex-wrap items-center gap-1.5">{extraToolbar}</div>}

        {/* Direita: Zoom + Layout/Tema + Pan + Rotação + Tela Cheia */}
        <div className="flex items-center gap-1.5">
          {/* Zoom */}
          <div className="relative flex items-center gap-1">
            <button
              type="button"
              onClick={() =>
                updatePrefs({
                  fitMode: 'manual',
                  zoom: Math.max(0.4, Number((prefs.zoom - 0.15).toFixed(2))),
                })
              }
              aria-label="Diminuir zoom"
              className="w-8 h-8 rounded-md bg-elevated hover:bg-[#2C2823] border border-strong flex items-center justify-center text-ink cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => {
                setZoomMenuOpen((o) => !o);
                setViewMenuOpen(false);
              }}
              title="Opções de zoom"
              className="h-8 px-2 rounded-md bg-inset hover:border-brass border border-strong text-xs font-bold text-ink tabular-stat cursor-pointer min-w-[54px]"
            >
              {Math.round(prefs.zoom * 100)}%
            </button>

            <button
              type="button"
              onClick={() =>
                updatePrefs({
                  fitMode: 'manual',
                  zoom: Math.min(2.6, Number((prefs.zoom + 0.15).toFixed(2))),
                })
              }
              aria-label="Aumentar zoom"
              className="w-8 h-8 rounded-md bg-elevated hover:bg-[#2C2823] border border-strong flex items-center justify-center text-ink cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>

            {zoomMenuOpen && (
              <div className="absolute right-0 top-10 z-50 w-48 rounded-md bg-surface border border-strong p-1.5 space-y-1">
                <button
                  type="button"
                  onClick={() => applyFitMode('width')}
                  className={`w-full text-left px-2.5 py-1.5 rounded text-xs font-semibold cursor-pointer ${
                    prefs.fitMode === 'width'
                      ? 'bg-brass-soft text-brass'
                      : 'text-ink hover:bg-elevated'
                  }`}
                >
                  Ajustar à Largura
                </button>
                <button
                  type="button"
                  onClick={() => applyFitMode('page')}
                  className={`w-full text-left px-2.5 py-1.5 rounded text-xs font-semibold cursor-pointer ${
                    prefs.fitMode === 'page'
                      ? 'bg-brass-soft text-brass'
                      : 'text-ink hover:bg-elevated'
                  }`}
                >
                  Ajustar à Página Inteira
                </button>
                <div className="border-t border-subtle my-1" />
                <div className="grid grid-cols-3 gap-1">
                  {ZOOM_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => applyZoomPreset(preset)}
                      className={`py-1 rounded text-xs font-bold tabular-stat cursor-pointer ${
                        prefs.fitMode === 'manual' && Math.abs(prefs.zoom - preset) < 0.03
                          ? 'bg-brass text-canvas'
                          : 'bg-inset text-ink-secondary hover:text-ink'
                      }`}
                    >
                      {Math.round(preset * 100)}%
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Popover de Visualização (Layouts + Temas) */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setViewMenuOpen((o) => !o);
                setZoomMenuOpen(false);
              }}
              title="Modo de visualização e tema de leitura"
              className={`h-8 px-2.5 rounded-md border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                viewMenuOpen
                  ? 'bg-brass-soft border-brass text-brass'
                  : 'bg-elevated border-strong text-ink hover:border-brass'
              }`}
            >
              <Eye className="w-3.5 h-3.5 text-brass" />
              <span className="hidden md:inline">Visualização</span>
            </button>

            {viewMenuOpen && (
              <div className="absolute right-0 top-10 z-50 w-64 rounded-md bg-surface border border-strong p-3 space-y-3">
                <div className="space-y-1.5">
                  <span className="text-[10px] font-bold uppercase tracking-widest text-ink-secondary">
                    Layout de Página
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { id: 'continuous', label: 'Contínua', icon: <ScrollText className="w-3.5 h-3.5" /> },
                        { id: 'single', label: 'Página Única', icon: <FileText className="w-3.5 h-3.5" /> },
                        { id: 'double', label: 'Página Dupla', icon: <Columns2 className="w-3.5 h-3.5" /> },
                        { id: 'grid', label: 'Grade', icon: <LayoutGrid className="w-3.5 h-3.5" /> },
                      ] as { id: PdfLayoutMode; label: string; icon: ReactNode }[]
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => switchLayout(opt.id)}
                        className={`px-2.5 py-2 rounded border text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                          prefs.layoutMode === opt.id
                            ? 'bg-brass-soft border-brass text-brass'
                            : 'bg-inset border-subtle text-ink-secondary hover:text-ink'
                        }`}
                      >
                        {opt.icon}
                        <span>{opt.label}</span>
                      </button>
                    ))}
                  </div>

                  {prefs.layoutMode === 'double' && (
                    <label className="flex items-center justify-between pt-1 text-xs text-ink-secondary cursor-pointer">
                      <span className="inline-flex items-center gap-1.5">
                        <BookOpen className="w-3.5 h-3.5 text-brass" /> Capa isolada (p. 1)
                      </span>
                      <input
                        type="checkbox"
                        checked={prefs.doublePageCover}
                        onChange={(e) => updatePrefs({ doublePageCover: e.target.checked })}
                        className="accent-brass"
                      />
                    </label>
                  )}
                </div>

                <div className="border-t border-subtle pt-2.5 space-y-1.5">
                  <span className="text-[10px] font-bold uppercase tracking-widest text-ink-secondary inline-flex items-center gap-1">
                    <Contrast className="w-3 h-3 text-brass" /> Tema de Leitura
                  </span>
                  <div className="space-y-1">
                    {(Object.keys(READING_THEME_LABELS) as PdfReadingTheme[]).map((themeKey) => (
                      <button
                        key={themeKey}
                        type="button"
                        onClick={() => updatePrefs({ readingTheme: themeKey })}
                        className={`w-full text-left px-2.5 py-1.5 rounded text-xs font-semibold cursor-pointer ${
                          prefs.readingTheme === themeKey
                            ? 'bg-brass-soft text-brass border border-brass'
                            : 'bg-inset text-ink-secondary hover:text-ink border border-transparent'
                        }`}
                      >
                        {READING_THEME_LABELS[themeKey]}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setPanToolActive((p) => !p)}
            title="Ferramenta Mão (arrastar PDF ampliado; ou segure Espaço)"
            className={`w-8 h-8 rounded-md border flex items-center justify-center cursor-pointer transition-colors ${
              panToolActive
                ? 'bg-brass text-canvas border-brass'
                : 'bg-elevated border-strong text-ink-secondary hover:text-ink'
            }`}
          >
            <Hand className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={rotateClockwise}
            title={`Girar 90° (atual: ${prefs.rotation}°)`}
            className="w-8 h-8 rounded-md bg-elevated hover:bg-[#2C2823] border border-strong flex items-center justify-center text-ink-secondary hover:text-ink cursor-pointer"
          >
            <RotateCw className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setFocusMode((f) => !f)}
            title={focusMode ? 'Sair da tela cheia (ESC)' : 'Modo Leitura Foco / Tela Cheia'}
            className={`w-8 h-8 rounded-md border flex items-center justify-center cursor-pointer transition-colors ${
              focusMode
                ? 'bg-brass text-canvas border-brass'
                : 'bg-elevated border-strong text-ink-secondary hover:text-brass'
            }`}
          >
            {focusMode ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Corpo: Miniaturas + Área de Páginas + Sidebar Direita opcional (Bookmarks) */}
      <div
        className="flex-1 flex min-h-0 overflow-hidden"
        onMouseDown={() => {
          if (zoomMenuOpen) setZoomMenuOpen(false);
          if (viewMenuOpen) setViewMenuOpen(false);
        }}
      >
        {prefs.showThumbnails && (
          <PdfThumbnailSidebar
            pdfDoc={pdfDoc}
            numPages={numPages}
            currentPage={currentPage}
            rotation={prefs.rotation}
            onSelectPage={(p) => commitPage(p, true)}
          />
        )}

        <div
          ref={scrollContainerRef}
          onPointerDown={handleContainerPointerDown}
          onPointerMove={handleContainerPointerMove}
          onPointerUp={handleContainerPointerUp}
          onPointerCancel={handleContainerPointerUp}
          className={`flex-1 overflow-auto overscroll-contain bg-canvas p-4 ${
            canPan ? 'cursor-grab active:cursor-grabbing tactical-surface' : ''
          }`}
        >
          {prefs.layoutMode === 'continuous' && (
            <div className="flex flex-col items-center gap-4">
              {allPages.map((pageNum) => (
                <div
                  key={pageNum}
                  data-page-number={pageNum}
                  ref={(el) => {
                    if (el) pageRefs.current.set(pageNum, el);
                    else pageRefs.current.delete(pageNum);
                  }}
                >
                  <PdfPageCanvas
                    pdfDoc={pdfDoc}
                    pageNumber={pageNum}
                    scale={prefs.zoom}
                    rotation={prefs.rotation}
                    isVisible={visiblePages.has(pageNum)}
                    disableAnnotations={disableAnnotations}
                    estimatedBaseWidth={baseSize.width}
                    estimatedBaseHeight={baseSize.height}
                    filterCss={filterCss}
                    renderOverlay={renderPageOverlay}
                    showPageBadge={numPages > 1}
                  />
                </div>
              ))}
            </div>
          )}

          {prefs.layoutMode === 'single' && (
            <div className="flex justify-center">
              <PdfPageCanvas
                pdfDoc={pdfDoc}
                pageNumber={currentPage}
                scale={prefs.zoom}
                rotation={prefs.rotation}
                isVisible
                disableAnnotations={disableAnnotations}
                estimatedBaseWidth={baseSize.width}
                estimatedBaseHeight={baseSize.height}
                filterCss={filterCss}
                renderOverlay={renderPageOverlay}
              />
            </div>
          )}

          {prefs.layoutMode === 'double' && (
            <div className="flex justify-center items-start gap-4 flex-nowrap min-w-fit mx-auto">
              {doublePageSpread.map((pageNum) => (
                <PdfPageCanvas
                  key={pageNum}
                  pdfDoc={pdfDoc}
                  pageNumber={pageNum}
                  scale={prefs.zoom}
                  rotation={prefs.rotation}
                  isVisible
                  disableAnnotations={disableAnnotations}
                  estimatedBaseWidth={baseSize.width}
                  estimatedBaseHeight={baseSize.height}
                  filterCss={filterCss}
                  renderOverlay={renderPageOverlay}
                  showPageBadge
                />
              ))}
            </div>
          )}

          {prefs.layoutMode === 'grid' && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4 justify-items-center">
              {allPages.map((pageNum) => (
                <div
                  key={pageNum}
                  data-page-number={pageNum}
                  ref={(el) => {
                    if (el) pageRefs.current.set(pageNum, el);
                    else pageRefs.current.delete(pageNum);
                  }}
                  className={`p-1.5 rounded-md border transition-colors cursor-pointer ${
                    pageNum === currentPage
                      ? 'bg-brass-soft border-brass'
                      : 'bg-surface border-subtle hover:border-brass'
                  }`}
                >
                  <PdfPageCanvas
                    pdfDoc={pdfDoc}
                    pageNumber={pageNum}
                    scale={0.34}
                    rotation={prefs.rotation}
                    isVisible={visiblePages.has(pageNum)}
                    estimatedBaseWidth={baseSize.width}
                    estimatedBaseHeight={baseSize.height}
                    filterCss={filterCss}
                    onClickPage={() => {
                      updatePrefs({ layoutMode: lastNonGridLayout });
                      window.setTimeout(() => commitPage(pageNum, true), 40);
                    }}
                    showPageBadge
                  />
                </div>
              ))}
            </div>
          )}
        </div>

        {!focusMode && rightSidebar}
      </div>
    </div>
  );
}
