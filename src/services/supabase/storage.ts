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
  return 'png';
}

// ---------------------------------------------------------------------------
// Validação de upload (AppSec SEC-04/SEC-06):
// - Limite de tamanho por pasta (defesa em profundidade além do Storage).
// - Verificação de assinatura binária (magic bytes): apenas PDF real para
//   sheets/pdfs e apenas PNG/JPEG/WEBP/GIF real para imagens.
// - SVG, HTML e JS são SEMPRE bloqueados no client (o bucket também deixa de
//   aceitar image/svg+xml após a hardening do schema).
// ---------------------------------------------------------------------------

const FOLDER_MAX_BYTES: Record<StorageFolder, number> = {
  avatars: 2 * 1024 * 1024,
  tokens: 2 * 1024 * 1024,
  maps: 15 * 1024 * 1024,
  sheets: 50 * 1024 * 1024,
  pdfs: 50 * 1024 * 1024,
};

type SniffedKind = 'pdf' | 'png' | 'jpeg' | 'webp' | 'gif' | 'svg' | 'html' | 'js' | 'unknown';

async function sniffKind(blob: Blob): Promise<SniffedKind> {
  const head = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
  const startsWith = (...bytes: number[]) =>
    bytes.every((b, i) => head[i] === b);

  if (startsWith(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'png';
  if (startsWith(0xff, 0xd8, 0xff)) return 'jpeg';
  if (startsWith(0x47, 0x49, 0x46, 0x38)) return 'gif'; // "GIF8"
  if (startsWith(0x25, 0x50, 0x44, 0x46)) return 'pdf'; // "%PDF"
  if (startsWith(0x52, 0x49, 0x46, 0x46) && head.length >= 12) {
    // "RIFF"...."WEBP"
    const webp = String.fromCharCode(head[8], head[9], head[10], head[11]);
    if (webp === 'WEBP') return 'webp';
  }

  // Detecção de texto perigoso (SVG/HTML/JS) nos primeiros bytes
  const text = new TextDecoder('utf-8', { fatal: false })
    .decode(head)
    .toLowerCase()
    .trimStart();
  if (text.startsWith('<?xml') || text.startsWith('<svg') || text.includes('<svg')) return 'svg';
  if (text.startsWith('<!doctype html') || text.startsWith('<html') || text.includes('<script')) {
    return 'html';
  }
  if (text.startsWith('<?php') || text.startsWith('<%')) return 'js';
  return 'unknown';
}

async function validateAssetForUpload(folder: StorageFolder, blob: Blob): Promise<void> {
  const maxBytes = FOLDER_MAX_BYTES[folder];
  if (blob.size > maxBytes) {
    const maxMb = Math.round(maxBytes / (1024 * 1024));
    throw new Error(`Arquivo muito grande. O limite para esta pasta é ${maxMb} MB.`);
  }
  if (blob.size === 0) {
    throw new Error('Arquivo vazio não pode ser enviado.');
  }

  const kind = await sniffKind(blob);
  const isPdfFolder = folder === 'sheets' || folder === 'pdfs';

  if (isPdfFolder) {
    if (kind !== 'pdf') {
      throw new Error('Apenas arquivos PDF válidos são permitidos nesta pasta.');
    }
    return;
  }

  // Pastas de imagem: aceita apenas assinaturas de imagem seguras
  if (kind === 'svg' || kind === 'html' || kind === 'js') {
    throw new Error('Formato de arquivo não permitido por segurança (SVG/HTML/JS bloqueados).');
  }
  if (kind !== 'png' && kind !== 'jpeg' && kind !== 'webp' && kind !== 'gif') {
    throw new Error('Apenas imagens PNG, JPEG, WEBP ou GIF válidas são permitidas nesta pasta.');
  }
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
  await validateAssetForUpload(folder, fileOrBlob);

  // Validação de segurança antes de qualquer envio (magic bytes + tamanho)
  await validateAssetForUpload(folder, fileOrBlob);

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
