import { db } from './database';
import { postTableMessage } from '../lib/broadcast';
import { broadcastToTable } from '../services/supabase/realtime';
import { deleteCampaignRemote } from '../services/supabase/sessions';
import { upsertCampaignRemote } from '../services/supabase/sync';
import { useSessionStore } from '../stores/useSessionStore';
import type { Campaign } from '../types';

export async function syncCampaignToServer(campaign: Campaign): Promise<void> {
  try {
    await upsertCampaignRemote(campaign);
  } catch {
    // Modo offline — ignora erro de rede silenciosamente
  }
}

async function collectCampaignBlobIds(campaignId: string): Promise<Set<string>> {
  const [chars, monsters, maps, books] = await Promise.all([
    db.characters.where('campaignId').equals(campaignId).toArray(),
    db.monsters.where('campaignId').equals(campaignId).toArray(),
    db.maps.where('campaignId').equals(campaignId).toArray(),
    db.pdfBooks.where('campaignId').equals(campaignId).toArray(),
  ]);

  const ids = new Set<string>();
  for (const c of chars) {
    if (c.avatarBlobId) ids.add(c.avatarBlobId);
    if (c.tokenBlobId) ids.add(c.tokenBlobId);
    if (c.portraitBlobId) ids.add(c.portraitBlobId);
    if (c.organizationSymbolBlobId) ids.add(c.organizationSymbolBlobId);
    if (c.pdfSheetBlobId) ids.add(c.pdfSheetBlobId);
  }
  for (const m of monsters) {
    if (m.avatarBlobId) ids.add(m.avatarBlobId);
  }
  for (const map of maps) {
    if (map.imageBlobId) ids.add(map.imageBlobId);
    if (map.fogMaskBlobId) ids.add(map.fogMaskBlobId);
    for (const tok of map.tokens) {
      if (tok.avatarBlobId) ids.add(tok.avatarBlobId);
    }
  }
  for (const b of books) {
    if (b.blobId) ids.add(b.blobId);
  }
  return ids;
}

export async function deleteCampaignComplete(campaignId: string): Promise<{
  deletedId: string;
  remainingCampaigns: Campaign[];
}> {
  const { roomCode, gmToken, activeCampaignId } = useSessionStore.getState();

  // 1. Notifica dispositivos conectados via Supabase Realtime e exclui no Postgres + Storage
  if (roomCode && activeCampaignId === campaignId) {
    await broadcastToTable(roomCode, 'campaign:deleted', { campaignId });
  }

  try {
    await deleteCampaignRemote(campaignId, gmToken);
  } catch (err) {
    // Se rede offline, prossegue com exclusão local; erros de autorização são propagados
    if (err instanceof Error && !err.message.toLowerCase().includes('fetch')) {
      throw err;
    }
  }

  // 2. Descobre blobs exclusivos desta campanha no IndexedDB
  const targetBlobs = await collectCampaignBlobIds(campaignId);
  const otherCampaigns = (await db.campaigns.toArray()).filter((c) => c.id !== campaignId);
  const sharedBlobs = new Set<string>();
  for (const other of otherCampaigns) {
    const otherBlobs = await collectCampaignBlobIds(other.id);
    for (const blobId of otherBlobs) sharedBlobs.add(blobId);
  }

  const exclusiveBlobIds = Array.from(targetBlobs).filter((id) => !sharedBlobs.has(id));

  // 3. Remove campanha e todos os registros vinculados em transação no IndexedDB
  await db.transaction(
    'rw',
    [
      db.campaigns,
      db.characters,
      db.monsters,
      db.notes,
      db.pdfBooks,
      db.pdfBookmarks,
      db.maps,
      db.combats,
      db.blobs,
    ],
    async () => {
      await db.characters.where('campaignId').equals(campaignId).delete();
      await db.monsters.where('campaignId').equals(campaignId).delete();
      await db.notes.where('campaignId').equals(campaignId).delete();
      await db.pdfBooks.where('campaignId').equals(campaignId).delete();
      await db.pdfBookmarks.where('campaignId').equals(campaignId).delete();
      await db.maps.where('campaignId').equals(campaignId).delete();
      await db.combats.where('campaignId').equals(campaignId).delete();
      if (exclusiveBlobIds.length > 0) {
        await db.blobs.bulkDelete(exclusiveBlobIds);
      }
      await db.campaigns.delete(campaignId);
    },
  );

  // Marca explicitamente inicialização para nunca recriar seed após apagar a última campanha
  localStorage.setItem('mesaviva:initialized', '1');

  // 4. Notifica abas /mesa via BroadcastChannel
  postTableMessage({ type: 'CAMPAIGN_DELETED', campaignId });

  const remainingCampaigns = await db.campaigns.orderBy('updatedAt').reverse().toArray();
  return { deletedId: campaignId, remainingCampaigns };
}
