import { generateUUID } from '../utils/uuid';
import { create } from 'zustand';
import { db } from '../db/database';
import { postTableMessage } from '../lib/broadcast';
import { getAbilityModifier } from '../lib/dnd5e';
import { upsertCampaignInitiativeRemote } from '../services/supabase/sync';
import { enqueueSyncMutation } from '../services/supabase/syncManager';
import type { Character, Combatant, CombatSession, ConditionName, Monster } from '../types';

interface CombatStoreState {
  session: CombatSession | null;
  loadCombat: (campaignId: string) => Promise<void>;
  pullPlayers: (campaignId: string) => Promise<void>;
  addMonsterInstances: (monster: Monster, count: number) => Promise<void>;
  updateCombatant: (id: string, patch: Partial<Combatant>) => Promise<void>;
  applyHpDelta: (id: string, delta: number) => Promise<void>;
  toggleCondition: (id: string, cond: ConditionName) => Promise<void>;
  removeCombatant: (id: string) => Promise<void>;
  removeCombatantsBySourceId: (sourceId: string) => Promise<void>;
  sortByInitiative: () => Promise<void>;
  nextTurn: () => Promise<void>;
  prevTurn: () => Promise<void>;
  resetCombat: () => Promise<void>;
  syncCharacterIntoCombat: (character: Character) => Promise<void>;
}

let combatSyncTimer: number | null = null;

async function persistSession(session: CombatSession): Promise<CombatSession> {
  const updated = { ...session, updatedAt: Date.now() };
  await db.combats.put(updated);
  postTableMessage({ type: 'COMBAT_STATE', combat: updated });

  if (combatSyncTimer) window.clearTimeout(combatSyncTimer);
  combatSyncTimer = window.setTimeout(() => {
    combatSyncTimer = null;
    void upsertCampaignInitiativeRemote(updated.campaignId, updated)
      .then((res) => {
        if (!res.ok) {
          enqueueSyncMutation({
            entity: 'initiative',
            op: 'upsert',
            entityId: updated.campaignId,
            payload: { campaignId: updated.campaignId, combat: updated },
          });
        }
      })
      .catch(() => {
        enqueueSyncMutation({
          entity: 'initiative',
          op: 'upsert',
          entityId: updated.campaignId,
          payload: { campaignId: updated.campaignId, combat: updated },
        });
      });
  }, 350);

  return updated;
}

export const useCombatStore = create<CombatStoreState>((set, get) => ({
  session: null,

  loadCombat: async (campaignId) => {
    const existing = await db.combats.where('campaignId').equals(campaignId).first();
    if (existing) {
      set({ session: existing });
      return;
    }
    const created: CombatSession = {
      id: `combat-${campaignId}`,
      campaignId,
      active: false,
      round: 1,
      turnIndex: 0,
      combatants: [],
      updatedAt: Date.now(),
    };
    await db.combats.put(created);
    set({ session: created });
  },

  pullPlayers: async (campaignId) => {
    const { session } = get();
    if (!session) return;
    const chars = await db.characters.where('campaignId').equals(campaignId).toArray();
    const nextCombatants = [...session.combatants];

    for (const ch of chars) {
      const idx = nextCombatants.findIndex((c) => c.kind === 'player' && c.sourceId === ch.id);
      if (idx >= 0) {
        nextCombatants[idx] = {
          ...nextCombatants[idx],
          name: ch.name,
          hpCurrent: ch.hpCurrent,
          hpMax: ch.hpMax,
          hpTemp: ch.hpTemp,
          armorClass: ch.armorClass,
          conditions: ch.conditions,
          avatarBlobId: ch.avatarBlobId,
          color: ch.avatarColor,
        };
      } else {
        const initMod = getAbilityModifier(ch.abilities.dex) + (ch.initiativeBonus ?? 0);
        const rolled = Math.floor(Math.random() * 20) + 1 + initMod;
        nextCombatants.push({
          id: `cmb-${generateUUID().slice(0, 8)}`,
          kind: 'player',
          sourceId: ch.id,
          name: ch.name,
          initiative: rolled,
          hpCurrent: ch.hpCurrent,
          hpMax: ch.hpMax,
          hpTemp: ch.hpTemp,
          armorClass: ch.armorClass,
          conditions: ch.conditions,
          hidden: false,
          avatarBlobId: ch.avatarBlobId,
          color: ch.avatarColor,
        });
      }
    }

    const updated = await persistSession({
      ...session,
      combatants: nextCombatants,
    });
    set({ session: updated });
  },

  addMonsterInstances: async (monster, count) => {
    const { session } = get();
    if (!session) return;
    const safeCount = Math.max(1, Math.min(20, Math.floor(count)));
    const existingCount = session.combatants.filter(
      (c) => c.kind === 'monster' && c.sourceId === monster.id,
    ).length;

    const dexMod = getAbilityModifier(monster.abilities.dex);
    const additions: Combatant[] = [];
    for (let i = 1; i <= safeCount; i++) {
      const num = existingCount + i;
      const rolled = Math.floor(Math.random() * 20) + 1 + dexMod;
      additions.push({
        id: `cmb-${generateUUID().slice(0, 8)}`,
        kind: 'monster',
        sourceId: monster.id,
        name: safeCount === 1 && existingCount === 0 ? monster.name : `${monster.name} #${num}`,
        initiative: rolled,
        hpCurrent: monster.hpMax,
        hpMax: monster.hpMax,
        hpTemp: 0,
        armorClass: monster.armorClass,
        conditions: [],
        hidden: false,
        avatarBlobId: monster.avatarBlobId,
        color: monster.tokenColor,
      });
    }

    const updated = await persistSession({
      ...session,
      combatants: [...session.combatants, ...additions],
    });
    set({ session: updated });
  },

  updateCombatant: async (id, patch) => {
    const { session } = get();
    if (!session) return;
    const updated = await persistSession({
      ...session,
      combatants: session.combatants.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    });
    set({ session: updated });
  },

  applyHpDelta: async (id, delta) => {
    const { session } = get();
    if (!session) return;
    const updated = await persistSession({
      ...session,
      combatants: session.combatants.map((c) => {
        if (c.id !== id) return c;
        if (delta < 0) {
          let dmg = Math.abs(delta);
          let nextTemp = c.hpTemp;
          if (nextTemp > 0) {
            const absorbed = Math.min(nextTemp, dmg);
            nextTemp -= absorbed;
            dmg -= absorbed;
          }
          return { ...c, hpCurrent: Math.max(0, c.hpCurrent - dmg), hpTemp: nextTemp };
        }
        return { ...c, hpCurrent: Math.min(c.hpMax, c.hpCurrent + delta) };
      }),
    });
    set({ session: updated });
  },

  toggleCondition: async (id, cond) => {
    const { session } = get();
    if (!session) return;
    const updated = await persistSession({
      ...session,
      combatants: session.combatants.map((c) => {
        if (c.id !== id) return c;
        const has = c.conditions.includes(cond);
        return {
          ...c,
          conditions: has ? c.conditions.filter((x) => x !== cond) : [...c.conditions, cond],
        };
      }),
    });
    set({ session: updated });
  },

  removeCombatant: async (id) => {
    const { session } = get();
    if (!session) return;
    const next = session.combatants.filter((c) => c.id !== id);
    const nextIndex = next.length === 0 ? 0 : Math.min(session.turnIndex, next.length - 1);
    const updated = await persistSession({
      ...session,
      combatants: next,
      turnIndex: nextIndex,
    });
    set({ session: updated });
  },

  removeCombatantsBySourceId: async (sourceId) => {
    const { session } = get();
    if (!session) return;
    const next = session.combatants.filter((c) => c.sourceId !== sourceId);
    if (next.length === session.combatants.length) return;
    const nextIndex = next.length === 0 ? 0 : Math.min(session.turnIndex, next.length - 1);
    const updated = await persistSession({
      ...session,
      combatants: next,
      turnIndex: nextIndex,
    });
    set({ session: updated });
  },

  sortByInitiative: async () => {
    const { session } = get();
    if (!session) return;
    const sorted = [...session.combatants].sort((a, b) => b.initiative - a.initiative);
    const updated = await persistSession({
      ...session,
      active: true,
      turnIndex: 0,
      combatants: sorted,
    });
    set({ session: updated });
  },

  nextTurn: async () => {
    const { session } = get();
    if (!session || session.combatants.length === 0) return;
    const nextIdx = (session.turnIndex + 1) % session.combatants.length;
    const nextRound = nextIdx === 0 ? session.round + 1 : session.round;
    const updated = await persistSession({
      ...session,
      active: true,
      turnIndex: nextIdx,
      round: nextRound,
    });
    set({ session: updated });
  },

  prevTurn: async () => {
    const { session } = get();
    if (!session || session.combatants.length === 0) return;
    const len = session.combatants.length;
    const prevIdx = (session.turnIndex - 1 + len) % len;
    const prevRound = session.turnIndex === 0 ? Math.max(1, session.round - 1) : session.round;
    const updated = await persistSession({
      ...session,
      turnIndex: prevIdx,
      round: prevRound,
    });
    set({ session: updated });
  },

  resetCombat: async () => {
    const { session } = get();
    if (!session) return;
    const updated = await persistSession({
      ...session,
      active: false,
      round: 1,
      turnIndex: 0,
      combatants: [],
    });
    set({ session: updated });
  },

  syncCharacterIntoCombat: async (character) => {
    const { session } = get();
    if (!session) return;
    const exists = session.combatants.some(
      (c) => c.kind === 'player' && c.sourceId === character.id,
    );
    if (!exists) return;
    const updated = await persistSession({
      ...session,
      combatants: session.combatants.map((c) =>
        c.kind === 'player' && c.sourceId === character.id
          ? {
              ...c,
              name: character.name,
              hpCurrent: character.hpCurrent,
              hpMax: character.hpMax,
              hpTemp: character.hpTemp,
              armorClass: character.armorClass,
              conditions: character.conditions,
              avatarBlobId: character.avatarBlobId,
              color: character.avatarColor,
            }
          : c,
      ),
    });
    set({ session: updated });
  },
}));
