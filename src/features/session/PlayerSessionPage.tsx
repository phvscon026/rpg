import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BookOpen, Dices, LogOut, Map as MapIcon } from 'lucide-react';
import { db } from '../../db/database';
import {
  registerActiveTableController,
  subscribeTableChannel,
  unregisterActiveTableController,
  type TableChannelController,
} from '../../services/supabase/realtime';
import { fetchCampaignMapsRemote } from '../../services/supabase/sync';
import { useSessionStore } from '../../stores/useSessionStore';
import { DiceRollerDrawer } from '../player/DiceRollerDrawer';
import { InteractiveTacticalMap } from '../vtt/InteractiveTacticalMap';
import { SessionPdfLibrary } from './SessionPdfLibrary';

type SessionTab = 'map' | 'books';

export function PlayerSessionPage() {
  const navigate = useNavigate();
  const {
    role,
    roomCode,
    formattedCode,
    activeCampaignId,
    sessionCampaignName,
    playerId,
    playerName,
    clearActiveSession,
    setKickedNotice,
  } = useSessionStore();

  const [activeTab, setActiveTab] = useState<SessionTab>('map');
  const [diceOpen, setDiceOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const controllerRef = useRef<TableChannelController | null>(null);

  function showToast(msg: string) {
    setToast(msg);
    window.setTimeout(() => setToast((prev) => (prev === msg ? null : prev)), 3200);
  }

  // Se não houver sessão válida de jogador, redireciona para a tela inicial
  useEffect(() => {
    if (role !== 'player' || !roomCode || !activeCampaignId) {
      navigate('/', { replace: true });
    }
  }, [role, roomCode, activeCampaignId, navigate]);

  // Baixa os mapas mais recentes da campanha ao entrar na sessão
  useEffect(() => {
    if (role !== 'player' || !activeCampaignId) return;
    void fetchCampaignMapsRemote(activeCampaignId).then(async (remoteMaps) => {
      if (remoteMaps.length === 0) return;
      await db.maps.bulkPut(remoteMaps);
    });
  }, [role, activeCampaignId]);

  // Conexão Supabase Realtime (Presence + Broadcast + Postgres Changes)
  useEffect(() => {
    if (role !== 'player' || !roomCode || !activeCampaignId) return;
    const charId = playerId || `plr-${roomCode}`;

    const controller = subscribeTableChannel({
      roomCode,
      campaignId: activeCampaignId,
      presenceKey: charId,
      initialPresence: {
        presenceKey: charId,
        role: 'player',
        characterId: charId,
        connectedAt: Date.now(),
        character: {
          id: charId,
          name: playerName || 'Jogador',
          race: 'Jogador',
          className: 'Sessão',
          level: 1,
          hpCurrent: 10,
          hpMax: 10,
          hpTemp: 0,
          armorClass: 10,
          conditions: [],
          avatarColor: '#E0007A',
        },
      },
      handlers: {
        onSessionEnded: (payload) => {
          clearActiveSession();
          setKickedNotice(payload?.reason || 'A sessão foi encerrada pelo Mestre.');
          navigate('/', { replace: true });
        },
        onSessionKicked: (payload) => {
          if (payload?.characterId && payload.characterId !== charId) return;
          clearActiveSession();
          setKickedNotice(payload?.reason || 'Você foi removido desta sessão pelo Mestre.');
          navigate('/', { replace: true });
        },
        onCampaignDeleted: (payload) => {
          if (payload?.campaignId && payload.campaignId !== activeCampaignId) return;
          clearActiveSession();
          setKickedNotice('A campanha desta sessão foi removida pelo Mestre.');
          navigate('/', { replace: true });
        },
        onDiceRolled: (payload) => {
          if (!payload) return;
          showToast(`${payload.playerName || 'Mesa'} rolou ${payload.formula}: ${payload.total}`);
        },
        onMapUpdated: async (payload) => {
          if (!payload?.map || payload.campaignId !== activeCampaignId) return;
          const existing = await db.maps.get(payload.map.id);
          await db.maps.put({
            ...payload.map,
            imageBlobId: existing?.imageBlobId,
            fogMaskBlobId: existing?.fogMaskBlobId,
          });
        },
      },
    });

    controllerRef.current = controller;
    registerActiveTableController(roomCode, controller);

    function handlePageExit() {
      void controller.untrackPresence();
    }

    window.addEventListener('pagehide', handlePageExit);
    window.addEventListener('beforeunload', handlePageExit);

    return () => {
      window.removeEventListener('pagehide', handlePageExit);
      window.removeEventListener('beforeunload', handlePageExit);
      unregisterActiveTableController(roomCode, controller);
      controllerRef.current = null;
      void controller.unsubscribe();
    };
  }, [
    role,
    roomCode,
    activeCampaignId,
    playerId,
    playerName,
    clearActiveSession,
    setKickedNotice,
    navigate,
  ]);

  async function handleLeaveSession() {
    if (controllerRef.current) {
      await controllerRef.current.unsubscribe();
      controllerRef.current = null;
    }
    clearActiveSession();
    navigate('/', { replace: true });
  }

  if (role !== 'player' || !roomCode || !activeCampaignId) {
    return null;
  }

  return (
    <div className="min-h-dvh bg-[#FAFAFA] text-[#111111] flex flex-col">
      {/* Barra Superior Exclusiva do Jogador na Sessão (zero controles do Mestre) */}
      <header className="sticky top-0 z-30 bg-[#FFFFFF] border-b border-[#EAEAEA] safe-pt">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          {/* Esquerda: Nome da Campanha + Código da Mesa */}
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="px-2.5 py-1 rounded-md bg-[#FDF5F9] border border-[#EEDCE6] text-xs font-mono font-extrabold tracking-widest text-[#9B0059] shrink-0">
              {formattedCode || roomCode}
            </span>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-extrabold text-[#111111] truncate leading-tight">
                {sessionCampaignName || 'Mesa de RPG'}
              </h1>
              <p className="text-[11px] text-[#767676] truncate hidden sm:block">
                Jogador: {playerName || 'Conectado'}
              </p>
            </div>
          </div>

          {/* Centro: Abas exclusivas permitidas (Mapa | Livros PDF) */}
          <nav className="flex items-center gap-1 bg-[#F5F5F5] p-1 rounded-md border border-[#EAEAEA]">
            <button
              type="button"
              onClick={() => setActiveTab('map')}
              className={`h-8 px-3 rounded text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                activeTab === 'map'
                  ? 'bg-[#E0007A] text-[#FFFFFF]'
                  : 'text-[#555555] hover:text-[#111111]'
              }`}
            >
              <MapIcon className="w-3.5 h-3.5" />
              <span>Mapa</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('books')}
              className={`h-8 px-3 rounded text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                activeTab === 'books'
                  ? 'bg-[#E0007A] text-[#FFFFFF]'
                  : 'text-[#555555] hover:text-[#111111]'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>Livros (PDF)</span>
            </button>
          </nav>

          {/* Direita: Dados + Sair da Mesa */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setDiceOpen(true)}
              className="h-9 px-3 rounded-md border border-[#C4C4C4] bg-[#FFFFFF] hover:border-[#E0007A] text-xs font-bold text-[#111111] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Dices className="w-4 h-4 text-[#E0007A]" />
              <span className="hidden sm:inline">Dados</span>
            </button>

            <button
              type="button"
              onClick={() => void handleLeaveSession()}
              className="h-9 px-3 rounded-md border border-[#EAEAEA] hover:border-[#D93025] bg-[#FFFFFF] hover:bg-[#FDF2F2] text-xs font-bold text-[#555555] hover:text-[#D93025] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sair da Mesa</span>
            </button>
          </div>
        </div>
      </header>

      {/* Conteúdo */}
      <main className="flex-1 max-w-[1600px] w-full mx-auto p-3 sm:p-4">
        {activeTab === 'map' ? (
          <div className="rounded-lg bg-[#11100E] p-2.5">
            <InteractiveTacticalMap campaignId={activeCampaignId} />
          </div>
        ) : (
          <SessionPdfLibrary
            roomCode={roomCode}
            campaignId={activeCampaignId}
            uploaderName={playerName || 'Jogador'}
            onNotify={showToast}
          />
        )}
      </main>

      {toast && (
        <div className="fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-lg bg-[#111111] text-[#FFFFFF] text-xs font-semibold shadow-lg">
          {toast}
        </div>
      )}

      <DiceRollerDrawer open={diceOpen} onClose={() => setDiceOpen(false)} />
    </div>
  );
}
