export type PdfLayoutMode = 'continuous' | 'single' | 'double' | 'grid';
export type PdfReadingTheme = 'original' | 'sepia' | 'night' | 'high-contrast';
export type PdfFitMode = 'manual' | 'width' | 'page';
export type PdfRotation = 0 | 90 | 180 | 270;

export interface PdfViewerPreferences {
  layoutMode: PdfLayoutMode;
  doublePageCover: boolean;
  readingTheme: PdfReadingTheme;
  fitMode: PdfFitMode;
  zoom: number;
  rotation: PdfRotation;
  showThumbnails: boolean;
}

export const DEFAULT_PDF_PREFERENCES: PdfViewerPreferences = {
  layoutMode: 'continuous',
  doublePageCover: true,
  readingTheme: 'original',
  fitMode: 'width',
  zoom: 1.1,
  rotation: 0,
  showThumbnails: false,
};

export const READING_THEME_FILTERS: Record<PdfReadingTheme, string> = {
  original: 'none',
  sepia: 'sepia(0.28) brightness(0.94) contrast(0.96)',
  night: 'invert(0.88) hue-rotate(180deg) contrast(0.94)',
  'high-contrast': 'contrast(1.22) brightness(0.98)',
};

export const READING_THEME_LABELS: Record<PdfReadingTheme, string> = {
  original: 'Original',
  sepia: 'Pergaminho / Sépia',
  night: 'Modo Noturno',
  'high-contrast': 'Alto Contraste',
};

export const ZOOM_PRESETS = [0.75, 1, 1.25, 1.5, 2];

export function loadPdfPreferences(storageKey: string): PdfViewerPreferences {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return { ...DEFAULT_PDF_PREFERENCES };
    const parsed = JSON.parse(raw) as Partial<PdfViewerPreferences>;
    return {
      layoutMode:
        parsed.layoutMode === 'continuous' ||
        parsed.layoutMode === 'single' ||
        parsed.layoutMode === 'double' ||
        parsed.layoutMode === 'grid'
          ? parsed.layoutMode
          : DEFAULT_PDF_PREFERENCES.layoutMode,
      doublePageCover:
        typeof parsed.doublePageCover === 'boolean'
          ? parsed.doublePageCover
          : DEFAULT_PDF_PREFERENCES.doublePageCover,
      readingTheme:
        parsed.readingTheme === 'original' ||
        parsed.readingTheme === 'sepia' ||
        parsed.readingTheme === 'night' ||
        parsed.readingTheme === 'high-contrast'
          ? parsed.readingTheme
          : DEFAULT_PDF_PREFERENCES.readingTheme,
      fitMode:
        parsed.fitMode === 'manual' || parsed.fitMode === 'width' || parsed.fitMode === 'page'
          ? parsed.fitMode
          : DEFAULT_PDF_PREFERENCES.fitMode,
      zoom:
        typeof parsed.zoom === 'number' && parsed.zoom >= 0.4 && parsed.zoom <= 3
          ? parsed.zoom
          : DEFAULT_PDF_PREFERENCES.zoom,
      rotation:
        parsed.rotation === 0 ||
        parsed.rotation === 90 ||
        parsed.rotation === 180 ||
        parsed.rotation === 270
          ? parsed.rotation
          : 0,
      showThumbnails: Boolean(parsed.showThumbnails),
    };
  } catch {
    return { ...DEFAULT_PDF_PREFERENCES };
  }
}

export function savePdfPreferences(storageKey: string, prefs: PdfViewerPreferences): void {
  try {
    localStorage.setItem(storageKey, JSON.stringify(prefs));
  } catch {
    // Ignora quota/private mode
  }
}
