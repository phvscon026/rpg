import fs from 'node:fs/promises';
import path from 'node:path';
import type { MonsterReviewItem } from '../../../shared/monsterExtractionTypes.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const QUEUE_PATH = path.join(DATA_DIR, 'review-queue.json');
const BESTIARY_APPROVED_PATH = path.join(DATA_DIR, 'bestiary-approved.json');

async function readJsonArray<T>(filePath: string): Promise<T[]> {
  try {
    const raw = await fs.readFile(filePath, 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

async function writeJsonAtomic<T>(filePath: string, data: T): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tempPath = `${filePath}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
  await fs.writeFile(tempPath, JSON.stringify(data, null, 2), 'utf-8');
  await fs.rename(tempPath, filePath);
}

function sanitizeTokenUrl(tokenUrl?: string): string {
  if (!tokenUrl) return '';
  // Nunca permitir imagens Base64 na fila de revisão
  if (tokenUrl.trim().toLowerCase().startsWith('data:')) {
    return '';
  }
  return tokenUrl.trim();
}

export type StoredReviewItem = MonsterReviewItem & {
  campaignId?: string;
};

export async function listReviewQueue(campaignId?: string): Promise<StoredReviewItem[]> {
  const all = await readJsonArray<StoredReviewItem>(QUEUE_PATH);
  if (!campaignId) return all;
  return all.filter((item) => !item.campaignId || item.campaignId === campaignId);
}

export async function appendReviewItems(
  items: StoredReviewItem[],
  campaignId?: string,
): Promise<StoredReviewItem[]> {
  if (items.length === 0) return listReviewQueue();
  const current = await listReviewQueue();
  const sanitized = items.map((item) => ({
    ...item,
    campaignId: item.campaignId ?? campaignId,
    tokenUrl: sanitizeTokenUrl(item.tokenUrl),
    status: 'pending' as const,
  }));
  const next = [...current, ...sanitized];
  await writeJsonAtomic(QUEUE_PATH, next);
  return next;
}

export async function updateReviewItem(
  id: string,
  patch: Partial<StoredReviewItem>,
): Promise<StoredReviewItem | null> {
  const current = await listReviewQueue();
  const idx = current.findIndex((item) => item.id === id);
  if (idx < 0) return null;
  const updated: StoredReviewItem = {
    ...current[idx],
    ...patch,
    id: current[idx].id,
    tokenUrl: sanitizeTokenUrl(patch.tokenUrl ?? current[idx].tokenUrl),
  };
  current[idx] = updated;
  await writeJsonAtomic(QUEUE_PATH, current);
  return updated;
}

export async function approveReviewItems(
  ids: string[],
): Promise<{ approved: MonsterReviewItem[]; remaining: MonsterReviewItem[] }> {
  const idSet = new Set(ids);
  const current = await listReviewQueue();

  const approved: MonsterReviewItem[] = [];
  const remaining: MonsterReviewItem[] = [];

  for (const item of current) {
    if (idSet.has(item.id)) {
      approved.push({
        ...item,
        tokenUrl: sanitizeTokenUrl(item.tokenUrl),
        status: 'approved',
      });
    } else {
      remaining.push(item);
    }
  }

  if (approved.length > 0) {
    const existingBestiary = await readJsonArray<MonsterReviewItem>(BESTIARY_APPROVED_PATH);
    await writeJsonAtomic(BESTIARY_APPROVED_PATH, [...existingBestiary, ...approved]);
    await writeJsonAtomic(QUEUE_PATH, remaining);
  }

  return { approved, remaining };
}

export async function discardReviewItem(
  id: string,
): Promise<{ discarded: boolean; remaining: MonsterReviewItem[] }> {
  const current = await listReviewQueue();
  const remaining = current.filter((item) => item.id !== id);
  const discarded = remaining.length !== current.length;
  if (discarded) {
    await writeJsonAtomic(QUEUE_PATH, remaining);
  }
  return { discarded, remaining };
}

export async function removeReviewItemsForCampaign(
  campaignId: string,
  pdfIds: string[] = [],
): Promise<number> {
  const current = await listReviewQueue();
  if (current.length === 0) return 0;
  const pdfSet = new Set(pdfIds.filter(Boolean));
  const remaining = current.filter((item) => {
    const itemCampaignId = (item as MonsterReviewItem & { campaignId?: string }).campaignId;
    if (itemCampaignId && itemCampaignId === campaignId) return false;
    if (item.sourcePdfId && pdfSet.has(item.sourcePdfId)) return false;
    return true;
  });
  const removedCount = current.length - remaining.length;
  if (removedCount > 0) {
    await writeJsonAtomic(QUEUE_PATH, remaining);
  }
  return removedCount;
}
