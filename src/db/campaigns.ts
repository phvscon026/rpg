import { db } from './database';
import { postTableMessage } from '../lib/broadcast';
import { getSessionAuthHeaders } from '../stores/useSessionStore';
import type { Campaign } from '../types';

export async function syncCampaignToServer(campaign: Campaign): Promise<void> {
  try {
    const pdfs = await db.pdfBooks.where('campaignId').equals(campaign.id).toArray();
    await fetch(`/api/campaigns/${encodeURIComponent(campaign.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: campaign.id,
        name: campaign.name,
        system: campaign.system,
        description: campaign.description,
        pdfIds: pdfs.map((p) => p.fileName || p.id),
        createdAt: campaign.createdAt,
        updatedAt: campaign.updatedAt,
      }),
    });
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
  // 1. Garante registro prévio e aciona exclusão no backend (disco + fila IA + Socket.io)
  const localCampaign = await db.campaigns.get(campaignId);
  if (localCampaign) {
    await syncCampaignToServer(localCampaign);
    try {
      const res = await fetch(`/api/campaigns/${encodeURIComponent(campaignId)}`, {
        method: 'DELETE',
        headers: getSessionAuthHeaders(),
      });
      if (!res.ok && res.status !== 404) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error || `Falha ao excluir campanha no servidor (HTTP ${res.status}).`);
      }
    } catch (err) {
      // Se o servidor estiver completamente offline (TypeError de rede), prossegue com exclusão local;
      // se o servidor respondeu erro real (500 etc.), propaga.
      if (!(err instanceof TypeError)) {
        throw err;
      }
    }
  }

  // 2. Descobre blobs exclusivos desta campanha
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

  // 4. Notifica abas /mesa via BroadcastChannel
  postTableMessage({ type: 'CAMPAIGN_DELETED', campaignId });

  const remainingCampaigns = await db.campaigns.orderBy('updatedAt').reverse().toArray();
  return { deletedId: campaignId, remainingCampaigns };
}
