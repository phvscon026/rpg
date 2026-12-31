import { db } from './database';
import { normalizeInspiration } from '../lib/dnd5e';
import type { CampaignBackupPayload } from '../types';

export async function exportCampaignToJson(campaignId: string): Promise<string> {
  const campaign = await db.campaigns.get(campaignId);
  if (!campaign) {
    throw new Error('Campanha não encontrada para exportação.');
  }

  const [characters, monsters, notes, maps, pdfBookmarks, combats] = await Promise.all([
    db.characters.where('campaignId').equals(campaignId).toArray(),
    db.monsters.where('campaignId').equals(campaignId).toArray(),
    db.notes.where('campaignId').equals(campaignId).toArray(),
    db.maps.where('campaignId').equals(campaignId).toArray(),
    db.pdfBookmarks.where('campaignId').equals(campaignId).toArray(),
    db.combats.where('campaignId').equals(campaignId).toArray(),
  ]);

  const payload: CampaignBackupPayload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    campaign,
    characters,
    monsters,
    notes,
    maps,
    pdfBookmarks,
    combats,
  };

  return JSON.stringify(payload, null, 2);
}

export function triggerJsonDownload(filename: string, jsonContent: string): void {
  const blob = new Blob([jsonContent], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export async function importCampaignFromJson(rawJson: string): Promise<CampaignBackupPayload['campaign']> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('Arquivo JSON inválido ou corrompido.');
  }

  const data = parsed as Partial<CampaignBackupPayload>;
  if (data.version !== 1 || !data.campaign?.id || !data.campaign?.name) {
    throw new Error('Formato de backup não reconhecido (esperado backup ProjetoRPG v1).');
  }

  const campaign = {
    ...data.campaign,
    updatedAt: Date.now(),
  };

  await db.transaction(
    'rw',
    [db.campaigns, db.characters, db.monsters, db.notes, db.maps, db.pdfBookmarks, db.combats],
    async () => {
      await db.campaigns.put(campaign);
      if (Array.isArray(data.characters) && data.characters.length > 0) {
        await db.characters.bulkPut(
          data.characters.map((c) => ({
            ...c,
            inspiration: normalizeInspiration(c.inspiration),
          })),
        );
      }
      if (Array.isArray(data.monsters) && data.monsters.length > 0) {
        await db.monsters.bulkPut(data.monsters);
      }
      if (Array.isArray(data.notes) && data.notes.length > 0) {
        await db.notes.bulkPut(data.notes);
      }
      if (Array.isArray(data.maps) && data.maps.length > 0) {
        await db.maps.bulkPut(data.maps);
      }
      if (Array.isArray(data.pdfBookmarks) && data.pdfBookmarks.length > 0) {
        await db.pdfBookmarks.bulkPut(data.pdfBookmarks);
      }
      if (Array.isArray(data.combats) && data.combats.length > 0) {
        await db.combats.bulkPut(data.combats);
      }
    },
  );

  return campaign;
}
