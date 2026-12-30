import { db, saveBlob } from './database';
import { postTableMessage } from '../lib/broadcast';
import {
  markCharacterPendingSync,
  removeCharacterSyncMeta,
  updateCharacterSyncMeta,
} from '../lib/characterSyncMeta';
import { getSessionAuthHeaders } from '../stores/useSessionStore';
import { useCombatStore } from '../stores/useCombatStore';
import type { Character } from '../types';

async function isBlobReferencedByOthers(blobId: string, ignoreCharacterId: string): Promise<boolean> {
  const [chars, monsters, maps, books] = await Promise.all([
    db.characters.toArray(),
    db.monsters.toArray(),
    db.maps.toArray(),
    db.pdfBooks.toArray(),
  ]);

  if (
    chars.some(
      (c) =>
        c.id !== ignoreCharacterId &&
        (c.avatarBlobId === blobId || c.pdfSheetBlobId === blobId),
    )
  ) {
    return true;
  }
  if (monsters.some((m) => m.avatarBlobId === blobId)) return true;
  if (
    maps.some(
      (m) =>
        m.imageBlobId === blobId ||
        m.fogMaskBlobId === blobId ||
        m.tokens.some((t) => t.sourceId !== ignoreCharacterId && t.avatarBlobId === blobId),
    )
  ) {
    return true;
  }
  if (books.some((b) => b.blobId === blobId)) return true;
  return false;
}

export async function saveCharacterPdfSheet(
  character: Character,
  pdfBlob: Blob,
  fileName: string,
): Promise<Character> {
  // 1. Sempre salva o Blob no IndexedDB (funciona 100% offline, nunca Base64)
  const blobId = character.pdfSheetBlobId ?? `char-pdf-${character.id}`;
  await saveBlob(pdfBlob, blobId);

  // 2. Quando online, envia via multipart/form-data (multer) para ./data/uploads/sheets/
  let pdfSheetUrl = character.pdfSheetUrl;
  let syncedOnline = false;
  try {
    const formData = new FormData();
    formData.append('file', pdfBlob, fileName);
    formData.append('campaignId', character.campaignId);
    formData.append('name', character.name);

    const res = await fetch(`/api/characters/${encodeURIComponent(character.id)}/pdf`, {
      method: 'POST',
      body: formData,
    });
    if (res.ok) {
      const data = (await res.json()) as { ok: boolean; pdfSheetUrl?: string };
      if (data.ok && data.pdfSheetUrl) {
        pdfSheetUrl = data.pdfSheetUrl;
        syncedOnline = true;
      }
    }
  } catch {
    // Modo offline — segue normalmente com IndexedDB
  }

  const updated: Character = {
    ...character,
    pdfSheetBlobId: blobId,
    pdfSheetUrl,
    pdfSheetFileName: fileName,
    updatedAt: Date.now(),
  };
  await db.characters.put(updated);

  if (syncedOnline) {
    updateCharacterSyncMeta(updated.id, { pendingPdfSync: false });
  } else {
    markCharacterPendingSync(updated.id, { pdf: true });
  }
  return updated;
}

export async function removeCharacterPdfSheet(character: Character): Promise<Character> {
  try {
    await fetch(`/api/characters/${encodeURIComponent(character.id)}/pdf`, {
      method: 'DELETE',
    });
  } catch {
    // Offline — ignora
  }

  if (character.pdfSheetBlobId) {
    const shared = await isBlobReferencedByOthers(character.pdfSheetBlobId, character.id);
    if (!shared) {
      await db.blobs.delete(character.pdfSheetBlobId);
    }
  }

  const updated: Character = {
    ...character,
    pdfSheetBlobId: undefined,
    pdfSheetUrl: undefined,
    pdfSheetFileName: undefined,
    updatedAt: Date.now(),
  };
  await db.characters.put(updated);
  return updated;
}

/**
 * Limpa do IndexedDB local: personagem, anotações do personagem, blobs exclusivos (avatar/PDF),
 * tokens vinculados nos mapas da campanha (notificando /mesa) e entrada no rastreador de combate.
 */
export async function purgeCharacterLocally(
  campaignId: string,
  characterId: string,
): Promise<void> {
  const existing = await db.characters.get(characterId);

  const blobsToDelete: string[] = [];
  const candidateBlobIds = [
    existing?.avatarBlobId,
    existing?.tokenBlobId,
    existing?.portraitBlobId,
    existing?.organizationSymbolBlobId,
    existing?.pdfSheetBlobId,
  ].filter((id): id is string => Boolean(id));

  for (const blobId of new Set(candidateBlobIds)) {
    if (!(await isBlobReferencedByOthers(blobId, characterId))) {
      blobsToDelete.push(blobId);
    }
  }

  await db.transaction('rw', [db.characters, db.notes, db.blobs, db.maps], async () => {
    await db.characters.delete(characterId);
    await db.notes.where('characterId').equals(characterId).delete();
    if (blobsToDelete.length > 0) {
      await db.blobs.bulkDelete(blobsToDelete);
    }
    const campMaps = campaignId
      ? await db.maps.where('campaignId').equals(campaignId).toArray()
      : await db.maps.toArray();
    for (const m of campMaps) {
      if (!m.tokens.some((t) => t.sourceId === characterId)) continue;
      const updatedMap = {
        ...m,
        tokens: m.tokens.filter((t) => t.sourceId !== characterId),
        updatedAt: Date.now(),
      };
      await db.maps.put(updatedMap);
      postTableMessage({ type: 'MAP_STATE', map: updatedMap });
    }
  });

  await useCombatStore.getState().removeCombatantsBySourceId(characterId);
  removeCharacterSyncMeta(characterId);
}

export async function deleteCharacterComplete(character: Character): Promise<{
  deletedId: string;
  remainingCharacters: Character[];
}> {
  // 1. Notifica backend (limpa disco + emite character:deleted via Socket.io)
  try {
    const res = await fetch(
      `/api/characters/${encodeURIComponent(character.id)}?campaignId=${encodeURIComponent(character.campaignId)}`,
      { method: 'DELETE' },
    );
    if (!res.ok && res.status !== 404) {
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      throw new Error(body?.error || `Erro ao excluir ficha no servidor (HTTP ${res.status}).`);
    }
  } catch (err) {
    // Se rede offline (TypeError), prossegue localmente
    if (!(err instanceof TypeError)) {
      throw err;
    }
  }

  // 2. Limpa IndexedDB local (ficha, notas, blobs exclusivos, tokens e iniciativa)
  await purgeCharacterLocally(character.campaignId, character.id);

  const remainingCharacters = await db.characters
    .where('campaignId')
    .equals(character.campaignId)
    .toArray();

  return {
    deletedId: character.id,
    remainingCharacters,
  };
}

/**
 * Ação do Mestre: remove um jogador e seu personagem da campanha.
 * Chama DELETE /api/campaigns/:campaignId/characters/:characterId (que limpa disco,
 * desconecta o jogador com `session:kicked` e notifica /mesa) e purga o IndexedDB local.
 */
export async function removePlayerFromCampaignComplete(
  campaignId: string,
  characterId: string,
): Promise<{
  deletedFiles: string[];
  kickedSockets: number;
}> {
  let deletedFiles: string[] = [];
  let kickedSockets = 0;

  try {
    const res = await fetch(
      `/api/campaigns/${encodeURIComponent(campaignId)}/characters/${encodeURIComponent(characterId)}`,
      { method: 'DELETE', headers: getSessionAuthHeaders() },
    );
    if (!res.ok && res.status !== 404) {
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      throw new Error(body?.error || `Erro ao remover jogador da campanha (HTTP ${res.status}).`);
    }
    if (res.ok) {
      const data = (await res.json().catch(() => null)) as {
        deletedFiles?: string[];
        kickedSockets?: number;
      } | null;
      deletedFiles = data?.deletedFiles ?? [];
      kickedSockets = data?.kickedSockets ?? 0;
    }
  } catch (err) {
    if (!(err instanceof TypeError)) {
      throw err;
    }
  }

  await purgeCharacterLocally(campaignId, characterId);
  return { deletedFiles, kickedSockets };
}

/**
 * Exclui 1 ou várias fichas (Online via /api/characters/batch-delete + Offline IndexedDB/localStorage).
 */
export async function deleteCharactersBatchComplete(targets: Character[]): Promise<{
  deletedIds: string[];
}> {
  if (targets.length === 0) return { deletedIds: [] };
  const ids = targets.map((c) => c.id);

  try {
    const res = await fetch('/api/characters/batch-delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    });
    if (!res.ok && res.status !== 404) {
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      throw new Error(body?.error || `Erro ao excluir fichas no servidor (HTTP ${res.status}).`);
    }
  } catch (err) {
    if (!(err instanceof TypeError)) {
      throw err;
    }
  }

  for (const ch of targets) {
    await purgeCharacterLocally(ch.campaignId, ch.id);
  }

  return { deletedIds: ids };
}
