import { create } from 'zustand';

export type UserRole = 'dm' | 'player' | null;

interface SessionState {
  role: UserRole;
  activeCampaignId: string | null;
  activeCharacterId: string | null;
  roomCode: string | null;
  connected: boolean;
  kickedNotice: string | null;
  setRole: (role: UserRole) => void;
  setActiveCampaignId: (id: string | null) => void;
  setActiveCharacterId: (id: string | null) => void;
  setRoom: (code: string | null, connected?: boolean) => void;
  setKickedNotice: (notice: string | null) => void;
}

export const useSessionStore = create<SessionState>((set) => ({
  role: null,
  activeCampaignId: localStorage.getItem('mesaviva:campaignId'),
  activeCharacterId: localStorage.getItem('mesaviva:characterId'),
  roomCode: null,
  connected: false,
  kickedNotice: null,
  setRole: (role) => set({ role }),
  setActiveCampaignId: (id) => {
    if (id) localStorage.setItem('mesaviva:campaignId', id);
    else localStorage.removeItem('mesaviva:campaignId');
    set({ activeCampaignId: id });
  },
  setActiveCharacterId: (id) => {
    if (id) localStorage.setItem('mesaviva:characterId', id);
    else localStorage.removeItem('mesaviva:characterId');
    set({ activeCharacterId: id });
  },
  setRoom: (roomCode, connected = false) => set({ roomCode, connected }),
  setKickedNotice: (kickedNotice) => set({ kickedNotice }),
}));
