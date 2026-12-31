import { create } from 'zustand';
import { safeStorageGet, safeStorageRemove, safeStorageSet } from '../utils/platform';

export type UserRole = 'gm' | 'dm' | 'player' | null;

const SESSION_STORAGE_KEY = 'mesaviva:tabSession:v1';

interface PersistedTabSession {
  role: 'gm' | 'player' | null;
  sessionId: string | null;
  code: string | null; // 6 chars sem hífen (ex: K7P4M9)
  formattedCode: string | null; // ex: K7P-4M9
  campaignId: string | null;
  campaignName: string | null;
  gmToken: string | null;
  playerId: string | null;
  playerName: string | null;
}

function readTabSession(): PersistedTabSession {
  try {
    const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) {
      return {
        role: null,
        sessionId: null,
        code: null,
        formattedCode: null,
        campaignId: null,
        campaignName: null,
        gmToken: null,
        playerId: null,
        playerName: null,
      };
    }
    const parsed = JSON.parse(raw) as Partial<PersistedTabSession>;
    return {
      role: parsed.role === 'gm' || parsed.role === 'player' ? parsed.role : null,
      sessionId: parsed.sessionId ?? null,
      code: parsed.code ?? null,
      formattedCode: parsed.formattedCode ?? null,
      campaignId: parsed.campaignId ?? null,
      campaignName: parsed.campaignName ?? null,
      gmToken: parsed.gmToken ?? null,
      playerId: parsed.playerId ?? null,
      playerName: parsed.playerName ?? null,
    };
  } catch {
    return {
      role: null,
      sessionId: null,
      code: null,
      formattedCode: null,
      campaignId: null,
      campaignName: null,
      gmToken: null,
      playerId: null,
      playerName: null,
    };
  }
}

function writeTabSession(data: PersistedTabSession): void {
  try {
    if (!data.role && !data.code) {
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
    } else {
      sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(data));
    }
  } catch {
    // sessionStorage indisponível
  }
}

const initialTab = readTabSession();

interface SessionState {
  role: 'gm' | 'player' | null;
  sessionId: string | null;
  roomCode: string | null; // código normalizado sem hífen
  formattedCode: string | null; // ex: K7P-4M9
  gmToken: string | null;
  playerId: string | null;
  playerName: string | null;
  sessionCampaignName: string | null;
  activeCampaignId: string | null;
  activeCharacterId: string | null;
  connected: boolean;
  kickedNotice: string | null;
  guardNotice: string | null;

  setRole: (role: UserRole) => void;
  setActiveCampaignId: (id: string | null) => void;
  setActiveCharacterId: (id: string | null) => void;
  setRoom: (code: string | null, connected?: boolean) => void;
  setGmSession: (params: {
    sessionId: string;
    code: string;
    formattedCode: string;
    campaignId: string;
    campaignName: string;
    gmToken: string;
  }) => void;
  setPlayerSession: (params: {
    sessionId: string;
    code: string;
    formattedCode: string;
    campaignId: string;
    campaignName: string;
    playerId: string;
    playerName: string;
  }) => void;
  clearActiveSession: () => void;
  setKickedNotice: (notice: string | null) => void;
  setGuardNotice: (notice: string | null) => void;
}

export const useSessionStore = create<SessionState>((set, get) => ({
  role: initialTab.role,
  sessionId: initialTab.sessionId,
  roomCode: initialTab.code,
  formattedCode: initialTab.formattedCode,
  gmToken: initialTab.gmToken,
  playerId: initialTab.playerId,
  playerName: initialTab.playerName,
  sessionCampaignName: initialTab.campaignName,
  activeCampaignId: initialTab.campaignId ?? safeStorageGet('local', 'mesaviva:campaignId'),
  activeCharacterId: safeStorageGet('local', 'mesaviva:characterId'),
  connected: false,
  kickedNotice: null,
  guardNotice: null,

  setRole: (role) => {
    const normalized = role === 'dm' ? 'gm' : role;
    const cur = get();
    writeTabSession({
      role: normalized,
      sessionId: cur.sessionId,
      code: cur.roomCode,
      formattedCode: cur.formattedCode,
      campaignId: cur.activeCampaignId,
      campaignName: cur.sessionCampaignName,
      gmToken: normalized === 'gm' ? cur.gmToken : null,
      playerId: normalized === 'player' ? cur.playerId : null,
      playerName: normalized === 'player' ? cur.playerName : null,
    });
    set({ role: normalized });
  },

  setActiveCampaignId: (id) => {
    if (id) safeStorageSet('local', 'mesaviva:campaignId', id);
    else safeStorageRemove('local', 'mesaviva:campaignId');
    set({ activeCampaignId: id });
  },

  setActiveCharacterId: (id) => {
    if (id) safeStorageSet('local', 'mesaviva:characterId', id);
    else safeStorageRemove('local', 'mesaviva:characterId');
    set({ activeCharacterId: id });
  },

  setRoom: (roomCode, connected = false) => set({ roomCode, connected }),

  setGmSession: (params) => {
    if (params.campaignId) safeStorageSet('local', 'mesaviva:campaignId', params.campaignId);
    writeTabSession({
      role: 'gm',
      sessionId: params.sessionId,
      code: params.code,
      formattedCode: params.formattedCode,
      campaignId: params.campaignId,
      campaignName: params.campaignName,
      gmToken: params.gmToken,
      playerId: null,
      playerName: null,
    });
    set({
      role: 'gm',
      sessionId: params.sessionId,
      roomCode: params.code,
      formattedCode: params.formattedCode,
      gmToken: params.gmToken,
      playerId: null,
      playerName: null,
      sessionCampaignName: params.campaignName,
      activeCampaignId: params.campaignId,
      connected: true,
    });
  },

  setPlayerSession: (params) => {
    writeTabSession({
      role: 'player',
      sessionId: params.sessionId,
      code: params.code,
      formattedCode: params.formattedCode,
      campaignId: params.campaignId,
      campaignName: params.campaignName,
      gmToken: null,
      playerId: params.playerId,
      playerName: params.playerName,
    });
    set({
      role: 'player',
      sessionId: params.sessionId,
      roomCode: params.code,
      formattedCode: params.formattedCode,
      gmToken: null,
      playerId: params.playerId,
      playerName: params.playerName,
      sessionCampaignName: params.campaignName,
      activeCampaignId: params.campaignId,
      connected: true,
    });
  },

  clearActiveSession: () => {
    writeTabSession({
      role: null,
      sessionId: null,
      code: null,
      formattedCode: null,
      campaignId: null,
      campaignName: null,
      gmToken: null,
      playerId: null,
      playerName: null,
    });
    set({
      role: null,
      sessionId: null,
      roomCode: null,
      formattedCode: null,
      gmToken: null,
      playerId: null,
      playerName: null,
      sessionCampaignName: null,
      connected: false,
    });
  },

  setKickedNotice: (kickedNotice) => set({ kickedNotice }),
  setGuardNotice: (guardNotice) => set({ guardNotice }),
}));

export function getSessionAuthHeaders(): Record<string, string> {
  const { role, gmToken } = useSessionStore.getState();
  const headers: Record<string, string> = {};
  if (role) headers['x-session-role'] = role;
  if (gmToken) headers['x-gm-token'] = gmToken;
  return headers;
}
