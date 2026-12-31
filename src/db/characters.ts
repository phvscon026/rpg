import { db, saveBlob } from './database';
import { postTableMessage } from '../lib/broadcast';
import {
  markCharacterPendingSync,
  removeCharacterSyncMeta,
  updateCharacterSyncMeta,
} from '../lib/characterSyncMeta';
import { broadcastToTable } from '../services/supabase/realtime';
import { removeCharacterAsGm } from '../services/supabase/sessions';
import { deleteAssets, uploadAsset } from '../services/supabase/storage';
import {
  deleteCharactersRemote,
  removeCharacterPdfRemote,
  upsertCharacterRemote,
} from '../services/supabase/sync';
import { useCombatStore } from '../stores/useCombatStore';
import { useSessionStore } from '../stores/useSessionStore';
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
        (c.avatarBlobId === blobId ||
          c.tokenBlobId === blobId ||
          c.portraitBlobId === blobId ||
          c.organizationSymbolBlobId === blobId ||
          c.pdfSheetBlobId === blobId),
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

  // 2. Quando online, envia o PDF para Supabase Storage (`sheets/`) e apaga o antigo se houver
  let pdfSheetUrl = character.pdfSheetUrl;
  let pdfSheetPath: string | undefined;
  let syncedOnline = false;
  try {
    const uploaded = await uploadAsset('sheets', pdfBlob, fileName);
    if (uploaded) {
      if (character.pdfSheetUrl && character.pdfSheetUrl !== uploaded.url) {
        await deleteAssets([character.pdfSheetUrl]);
      }
      pdfSheetUrl = uploaded.url;
      pdfSheetPath = uploaded.path;
      syncedOnline = true;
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
    await upsertCharacterRemote({
      campaignId: updated.campaignId,
      character: updated,
      storagePaths: pdfSheetPath ? { pdfSheetPath } : undefined,
    }).catch(() => {});
    updateCharacterSyncMeta(updated.id, { pendingPdfSync: false });
  } else {
    markCharacterPendingSync(updated.id, { pdf: true });
  }
  return updated;
}

export async function removeCharacterPdfSheet(character: Character): Promise<Character> {
  try {
    await removeCharacterPdfRemote(character.id);
  } catch (err) {
    console.warn('[ProjetoRPG] Aviso ao desvincular PDF no servidor:', err);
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
  updateCharacterSyncMeta(updated.id, { pendingPdfSync: false });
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
  const { roomCode } = useSessionStore.getState();

  // 1. Remove no Postgres + Storage
  try {
    await deleteCharactersRemote([character.id]);
    await deleteAssets([
      character.avatarUrl,
      character.tokenUrl,
      character.portraitUrl,
      character.organizationSymbolUrl,
      character.pdfSheetUrl,
    ]);
  } catch {
    // Offline — prossegue localmente
  }

  if (roomCode) {
    await broadcastToTable(roomCode, 'campaign:character-removed', {
      campaignId: character.campaignId,
      characterId: character.id,
    });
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
 * Chama RPC `remove_character_as_gm` (que valida gm_token e apaga Storage),
 * dispara `session:kicked` + `campaign:character-removed` via Realtime e purga o IndexedDB local.
 */
export async function removePlayerFromCampaignComplete(
  campaignId: string,
  characterId: string,
): Promise<{
  deletedFiles: string[];
  kickedSockets: number;
}> {
  const { roomCode, gmToken } = useSessionStore.getState();
  let deletedFiles: string[] = [];

  if (gmToken) {
    try {
      const res = await removeCharacterAsGm({ campaignId, characterId, gmToken });
      deletedFiles = res.deletedFiles;
    } catch {
      // Fallback caso o personagem não esteja salvo no Postgres ainda
    }
  }

  if (roomCode) {
    await broadcastToTable(roomCode, 'session:kicked', {
      campaignId,
      characterId,
      reason: 'Você e seu personagem foram removidos desta campanha pelo Mestre.',
    });
    await broadcastToTable(roomCode, 'campaign:character-removed', {
      campaignId,
      characterId,
    });
  }

  await purgeCharacterLocally(campaignId, characterId);
  return { deletedFiles, kickedSockets: roomCode ? 1 : 0 };
}

/**
 * Exclui 1 ou várias fichas (Online via Postgres + Storage + Offline IndexedDB).
 */
export async function deleteCharactersBatchComplete(targets: Character[]): Promise<{
  deletedIds: string[];
}> {
  if (targets.length === 0) return { deletedIds: [] };
  const ids = targets.map((c) => c.id);
  const { roomCode } = useSessionStore.getState();

  try {
    await deleteCharactersRemote(ids);
    const urls = targets.flatMap((c) => [
      c.avatarUrl,
      c.tokenUrl,
      c.portraitUrl,
      c.organizationSymbolUrl,
      c.pdfSheetUrl,
    ]);
    await deleteAssets(urls);
  } catch {
    // Offline — prossegue localmente
  }

  for (const ch of targets) {
    if (roomCode) {
      await broadcastToTable(roomCode, 'campaign:character-removed', {
        campaignId: ch.campaignId,
        characterId: ch.id,
      });
    }
    await purgeCharacterLocally(ch.campaignId, ch.id);
  }

  return { deletedIds: ids };
}
