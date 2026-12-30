import { generateUUID } from '../../utils/uuid';
import { isSupabaseConfigured, supabase } from './client';

export const MESAVIVA_BUCKET = 'mesaviva-files';

export type StorageFolder = 'avatars' | 'tokens' | 'maps' | 'sheets' | 'pdfs';

export interface UploadedAsset {
  url: string;
  path: string;
}

function sanitizeFileName(name: string, fallbackExt: string): string {
  const cleaned = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase();

  if (!cleaned) return `file.${fallbackExt}`;
  return cleaned.includes('.') ? cleaned : `${cleaned}.${fallbackExt}`;
}

function guessExtension(mimeType: string, folder: StorageFolder): string {
  if (mimeType.includes('pdf') || folder === 'sheets' || folder === 'pdfs') return 'pdf';
  if (mimeType.includes('webp')) return 'webp';
  if (mimeType.includes('jpeg') || mimeType.includes('jpg')) return 'jpg';
  if (mimeType.includes('gif')) return 'gif';
  if (mimeType.includes('svg')) return 'svg';
  return 'png';
}

/**
 * Extrai o caminho interno do bucket `mesaviva-files` a partir de uma URL pública do Supabase Storage.
 */
export function extractStoragePathFromUrl(url?: string | null): string | null {
  if (!url) return null;
  const marker = `/storage/v1/object/public/${MESAVIVA_BUCKET}/`;
  const idx = url.indexOf(marker);
  if (idx === -1) return null;
  const raw = url.slice(idx + marker.length).split('?')[0];
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/**
 * Faz upload de um arquivo/Blob para o bucket `mesaviva-files` no Supabase Storage.
 * Nunca salva Base64 no banco — retorna `{ url, path }`.
 */
export async function uploadAsset(
  folder: StorageFolder,
  fileOrBlob: Blob | File,
  customFileName?: string,
): Promise<UploadedAsset | null> {
  if (!isSupabaseConfigured || !supabase) return null;

  const mimeType =
    fileOrBlob.type || (folder === 'sheets' || folder === 'pdfs' ? 'application/pdf' : 'image/png');
  const ext = guessExtension(mimeType, folder);
  const rawName =
    customFileName || (fileOrBlob instanceof File ? fileOrBlob.name : `${folder}.${ext}`);
  const safeName = sanitizeFileName(rawName, ext);
  const path = `${folder}/${generateUUID()}-${safeName}`;

  const { error } = await supabase.storage.from(MESAVIVA_BUCKET).upload(path, fileOrBlob, {
    contentType: mimeType,
    upsert: true,
    cacheControl: '3600',
  });

  if (error) {
    throw new Error(`Falha ao enviar arquivo para o Storage: ${error.message}`);
  }

  const { data } = supabase.storage.from(MESAVIVA_BUCKET).getPublicUrl(path);
  return {
    url: data.publicUrl,
    path,
  };
}

/**
 * Remove fisicamente 1 ou mais arquivos do bucket `mesaviva-files` no Supabase Storage.
 * Aceita tanto paths internos (`avatars/...`) quanto URLs públicas completas.
 */
export async function deleteAssets(pathsOrUrls: Array<string | null | undefined>): Promise<string[]> {
  if (!isSupabaseConfigured || !supabase) return [];

  const normalized = Array.from(
    new Set(
      pathsOrUrls
        .map((item) => {
          if (!item) return null;
          const trimmed = item.trim();
          if (!trimmed) return null;
          if (/^https?:\/\//i.test(trimmed)) {
            return extractStoragePathFromUrl(trimmed);
          }
          return trimmed.replace(/^\/+/, '');
        })
        .filter((p): p is string => Boolean(p)),
    ),
  );

  if (normalized.length === 0) return [];

  const { error } = await supabase.storage.from(MESAVIVA_BUCKET).remove(normalized);
  if (error) {
    // Não derruba o fluxo principal caso um arquivo já tenha sido removido
    console.warn('[MesaViva Storage] Falha ao remover arquivos:', error.message);
    return [];
  }
  return normalized;
}
