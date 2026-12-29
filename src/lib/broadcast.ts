import type { CombatSession, TacticalMapData } from '../types';

export const TABLE_CHANNEL_NAME = 'mesaviva-table-sync';

export type TableSyncMessage =
  | {
      type: 'MAP_STATE';
      map: TacticalMapData;
      fogDataUrl?: string | null;
      showInitiativeBar?: boolean;
    }
  | {
      type: 'COMBAT_STATE';
      combat: CombatSession;
    }
  | {
      type: 'CAMPAIGN_DELETED';
      campaignId: string;
    }
  | {
      type: 'REQUEST_SYNC';
    };

export function createTableChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  return new BroadcastChannel(TABLE_CHANNEL_NAME);
}

export function postTableMessage(message: TableSyncMessage): void {
  const ch = createTableChannel();
  if (!ch) return;
  ch.postMessage(message);
  ch.close();
}
