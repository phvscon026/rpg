/**
 * Helpers leves de compatibilidade multiplataforma (iOS, Android, macOS, Windows).
 */

function getNavigatorPlatform(): string {
  if (typeof navigator === 'undefined') return '';
  const uaData = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData;
  return (uaData?.platform || navigator.platform || navigator.userAgent || '').toLowerCase();
}

export const isMac = (() => {
  if (typeof navigator === 'undefined') return false;
  const p = getNavigatorPlatform();
  return p.includes('mac') && !p.includes('iphone') && !p.includes('ipad');
})();

export const isIOS = (() => {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isClassicIOS = /iPad|iPhone|iPod/.test(ua);
  const isIpadOS =
    navigator.platform === 'MacIntel' && typeof navigator.maxTouchPoints === 'number' && navigator.maxTouchPoints > 1;
  return isClassicIOS || isIpadOS;
})();

export const isTouchDevice = (() => {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(pointer: coarse)')?.matches ||
    (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0)
  );
})();

/** Rótulo de atalho de teclado ("⌘S" no macOS, "Ctrl+S" no Windows/Linux, "" em touch puro) */
export function formatShortcutHint(key: string): string {
  if (isTouchDevice && !isMac) return '';
  const upper = key.toUpperCase();
  return isMac ? `⌘${upper}` : `Ctrl+${upper}`;
}

/**
 * Normaliza `WheelEvent.deltaY` entre mouse Windows (passos grandes / deltaMode === 1)
 * e trackpad macOS (muitos eventos pequenos + pinça com ctrlKey === true), retornando
 * um fator multiplicativo exponencial suave e limitado por evento.
 */
export function computeNormalizedWheelZoomFactor(e: WheelEvent, sensitivity = 0.0022): number {
  let delta = e.deltaY;
  if (e.deltaMode === 1) {
    // DOM_DELTA_LINE (comum no Firefox/Windows)
    delta *= 32;
  } else if (e.deltaMode === 2) {
    // DOM_DELTA_PAGE
    delta *= 400;
  }
  // Pinça no trackpad macOS envia ctrlKey === true com deltas menores; ligeiramente mais sensível
  const effectiveSensitivity = e.ctrlKey && Math.abs(delta) < 40 ? sensitivity * 2.4 : sensitivity;
  // Limita o salto máximo por evento para evitar zoom brusco em mouses de alta taxa
  const clamped = Math.max(-160, Math.min(160, delta));
  return Math.exp(-clamped * effectiveSensitivity);
}

/**
 * Calcula um `devicePixelRatio` seguro para `<canvas>` protegendo contra o limite
 * estrito de memória de canvas do Safari iOS (~16.7M pixels por canvas).
 */
export function getSafeCanvasDpr(cssWidth: number, cssHeight: number): number {
  const rawDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  let dpr = Math.min(rawDpr, 2);

  // Limite seguro de área total (pixels físicos) — mais conservador no iOS Safari
  const maxArea = isIOS ? 8_000_000 : 16_000_000;
  const areaAtDpr = Math.max(1, cssWidth) * Math.max(1, cssHeight) * dpr * dpr;

  if (areaAtDpr > maxArea) {
    dpr = Math.min(1.5, Math.sqrt(maxArea / (Math.max(1, cssWidth) * Math.max(1, cssHeight))));
  }
  return Math.max(1, Number(dpr.toFixed(2)));
}

/**
 * Faz download de um Blob de forma compatível com Safari iOS/macOS, Chrome, Edge e Firefox:
 * anexa o `<a>` ao DOM temporariamente e só revoga o Object URL após 1500ms.
 */
export function downloadBlobSafely(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1500);
}

/**
 * Alterna Fullscreen API com fallback seguro para Safari iOS (onde requestFullscreen
 * não é suportado em elementos arbitrários). Retorna true se usou a Fullscreen API nativa.
 */
export async function toggleNativeFullscreenSafely(target?: HTMLElement | null): Promise<boolean> {
  if (typeof document === 'undefined') return false;
  const doc = document as Document & {
    webkitFullscreenEnabled?: boolean;
    webkitFullscreenElement?: Element | null;
    webkitExitFullscreen?: () => Promise<void> | void;
  };
  const el = (target ?? document.documentElement) as HTMLElement & {
    webkitRequestFullscreen?: () => Promise<void> | void;
  };

  const supported = Boolean(doc.fullscreenEnabled || doc.webkitFullscreenEnabled);
  if (!supported) return false;

  try {
    const active = doc.fullscreenElement || doc.webkitFullscreenElement;
    if (!active) {
      if (typeof el.requestFullscreen === 'function') {
        await el.requestFullscreen();
        return true;
      }
      if (typeof el.webkitRequestFullscreen === 'function') {
        await el.webkitRequestFullscreen();
        return true;
      }
      return false;
    } else {
      if (typeof doc.exitFullscreen === 'function') {
        await doc.exitFullscreen();
        return true;
      }
      if (typeof doc.webkitExitFullscreen === 'function') {
        await doc.webkitExitFullscreen();
        return true;
      }
      return false;
    }
  } catch {
    return false;
  }
}

/** Wrappers defensivos de Web Storage para Safari em modo privado/restrito */
export function safeStorageGet(storage: 'local' | 'session', key: string): string | null {
  try {
    const target = storage === 'local' ? window.localStorage : window.sessionStorage;
    return target.getItem(key);
  } catch {
    return null;
  }
}

export function safeStorageSet(storage: 'local' | 'session', key: string, value: string): void {
  try {
    const target = storage === 'local' ? window.localStorage : window.sessionStorage;
    target.setItem(key, value);
  } catch {
    // Modo privado / quota excedida — falha silenciosa
  }
}

export function safeStorageRemove(storage: 'local' | 'session', key: string): void {
  try {
    const target = storage === 'local' ? window.localStorage : window.sessionStorage;
    target.removeItem(key);
  } catch {
    // Modo privado — falha silenciosa
  }
}
