/**
 * Resolve URLs de assets (Supabase Storage, blob:, data: ou caminhos relativos).
 */
export function assetUrl(path?: string | null): string {
  if (!path) return '';
  const trimmed = path.trim();
  if (!trimmed) return '';
  if (/^(https?:\/\/|blob:|data:)/i.test(trimmed)) return trimmed;
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}
