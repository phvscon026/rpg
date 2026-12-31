/**
 * Resolve URLs de assets (Supabase Storage, blob: ou caminhos relativos).
 *
 * AppSec (SEC-13): esquemas perigosos são bloqueados de propósito.
 * - `data:` não é aceito (risco de `data:text/html` / SVG com script);
 *   nenhum fluxo do app grava data URL no banco (uploads retornam URL pública).
 * - `javascript:` e demais esquemas nunca passam.
 */
const SAFE_URL_PATTERN = /^(https?:\/\/|blob:)/i;

export function assetUrl(path?: string | null): string {
  if (!path) return '';
  const trimmed = path.trim();
  if (!trimmed) return '';
  if (SAFE_URL_PATTERN.test(trimmed)) return trimmed;
  // Caminhos relativos: reaproveita apenas se não contiver esquema perigoso
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return '';
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}