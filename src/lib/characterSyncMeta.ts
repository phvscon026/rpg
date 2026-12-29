import type { CharacterSyncMeta } from '../types';

const SYNC_META_STORAGE_KEY = 'mesaviva:characterSyncMeta:v1';

const DEFAULT_SYNC_META: CharacterSyncMeta = {
  linkedCampaignIds: [],
  lastSyncedAt: null,
  pendingSync: false,
  pendingAvatarSync: false,
  pendingPdfSync: false,
};

export function toIsoTimestamp(value?: number | string | null): string {
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  }
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return new Date(value).toISOString();
  }
  return new Date().toISOString();
}

export function toEpochMs(value?: number | string | null): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

export function getAllCharacterSyncMeta(): Record<string, CharacterSyncMeta> {
  try {
    const raw = localStorage.getItem(SYNC_META_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as Record<string, CharacterSyncMeta>;
  } catch {
    return {};
  }
}

function writeAllCharacterSyncMeta(map: Record<string, CharacterSyncMeta>): void {
  try {
    localStorage.setItem(SYNC_META_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Quota localStorage ignorada
  }
}

export function getCharacterSyncMeta(characterId: string): CharacterSyncMeta {
  const all = getAllCharacterSyncMeta();
  const existing = all[characterId];
  if (!existing) return { ...DEFAULT_SYNC_META, linkedCampaignIds: [] };
  return {
    linkedCampaignIds: Array.isArray(existing.linkedCampaignIds)
      ? existing.linkedCampaignIds
      : [],
    lastSyncedAt: typeof existing.lastSyncedAt === 'string' ? existing.lastSyncedAt : null,
    pendingSync: Boolean(existing.pendingSync),
    pendingAvatarSync: Boolean(existing.pendingAvatarSync),
    pendingPdfSync: Boolean(existing.pendingPdfSync),
  };
}

export function updateCharacterSyncMeta(
  characterId: string,
  patch: Partial<CharacterSyncMeta>,
): CharacterSyncMeta {
  const all = getAllCharacterSyncMeta();
  const current = getCharacterSyncMeta(characterId);
  const next: CharacterSyncMeta = {
    ...current,
    ...patch,
    linkedCampaignIds: patch.linkedCampaignIds ?? current.linkedCampaignIds,
  };
  all[characterId] = next;
  writeAllCharacterSyncMeta(all);
  return next;
}

export function markCharacterPendingSync(
  characterId: string,
  flags?: { avatar?: boolean; pdf?: boolean },
): CharacterSyncMeta {
  const current = getCharacterSyncMeta(characterId);
  return updateCharacterSyncMeta(characterId, {
    pendingSync: true,
    pendingAvatarSync: current.pendingAvatarSync || Boolean(flags?.avatar),
    pendingPdfSync: current.pendingPdfSync || Boolean(flags?.pdf),
  });
}

export function markCharacterSynced(
  characterId: string,
  campaignId: string,
  syncedAtIso?: string,
): CharacterSyncMeta {
  const current = getCharacterSyncMeta(characterId);
  const linked = new Set(current.linkedCampaignIds);
  if (campaignId) linked.add(campaignId);
  return updateCharacterSyncMeta(characterId, {
    linkedCampaignIds: Array.from(linked),
    lastSyncedAt: syncedAtIso ?? new Date().toISOString(),
    pendingSync: false,
    pendingAvatarSync: false,
    pendingPdfSync: false,
  });
}

export function removeCharacterSyncMeta(characterId: string): void {
  const all = getAllCharacterSyncMeta();
  if (characterId in all) {
    delete all[characterId];
    writeAllCharacterSyncMeta(all);
  }
}
