import { useEffect, useState, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ProtectedRoute } from './components/ProtectedRoute';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ensureSeedData } from './db/seed';
import { validateGmToken } from './services/supabase/sessions';
import { startGlobalSyncManager } from './services/supabase/syncManager';
import { useSessionStore } from './stores/useSessionStore';
import { AuthPage } from './features/auth/AuthPage';
import { HomePage } from './features/home/HomePage';
import { PlayerLayout } from './features/player/PlayerLayout';
import { DmLayout } from './features/dm/DmLayout';
import { TableScreenPage } from './features/vtt/TableScreenPage';
import { CharacterBuilderPage } from './features/builder/CharacterBuilderPage';
import { Dnd5eSheetEditorPage } from './features/characters/Dnd5eSheetEditorPage';
import { PlayerSessionPage } from './features/session/PlayerSessionPage';
import { TableRoomPage } from './features/room/TableRoomPage';

function RequireGmRoute({ children }: { children: ReactNode }) {
  const { role, sessionId, gmToken, clearActiveSession, setGuardNotice } = useSessionStore();
  const isAuthorizedGm = role === 'gm' && Boolean(gmToken);

  useEffect(() => {
    if (!isAuthorizedGm) {
      setGuardNotice('Acesso restrito ao Mestre da sessão');
      return;
    }
    if (!sessionId || !gmToken) return;

    let cancelled = false;
    void validateGmToken(sessionId, gmToken).then((valid) => {
      if (cancelled || valid) return;
      clearActiveSession();
      setGuardNotice('Sessão do Mestre expirada ou encerrada.');
    });

    return () => {
      cancelled = true;
    };
  }, [isAuthorizedGm, sessionId, gmToken, clearActiveSession, setGuardNotice]);

  if (!isAuthorizedGm) {
    return <Navigate to={role === 'player' ? '/sessao' : '/'} replace />;
  }

  return <>{children}</>;
}

function GlobalSyncBridge() {
  const { user } = useAuth();

  useEffect(() => {
    if (!user) return;
    return startGlobalSyncManager(() => {
      const st = useSessionStore.getState();
      return {
        campaignId: st.activeCampaignId,
        isPlayerRole: st.role === 'player',
      };
    });
  }, [user]);

  return null;
}

export function App() {
  const [ready, setReady] = useState(false);
  const { activeCampaignId, setActiveCampaignId } = useSessionStore();

  useEffect(() => {
    let mounted = true;
    ensureSeedData()
      .then((campaign) => {
        if (!mounted) return;
        if (!activeCampaignId && campaign) {
          setActiveCampaignId(campaign.id);
        }
        setReady(true);
      })
      .catch((err) => {
        console.error('Erro ao inicializar banco local:', err);
        if (mounted) setReady(true);
      });
    return () => {
      mounted = false;
    };
  }, [activeCampaignId, setActiveCampaignId]);

  if (!ready) {
    return (
      <div className="min-h-dvh bg-canvas text-ink-secondary flex items-center justify-center">
        <div className="text-sm tracking-wide font-editorial">Preparando a mesa...</div>
      </div>
    );
  }

  return (
    <AuthProvider>
      <GlobalSyncBridge />
      <BrowserRouter>
        <Routes>
          {/* Rotas públicas */}
          <Route path="/login" element={<AuthPage />} />
          <Route path="/mesa" element={<TableScreenPage />} />
          <Route path="/sala/:campaignId/projecao" element={<TableScreenPage />} />

          {/* Rotas protegidas por Supabase Auth */}
          <Route
            path="/"
            element={
              <ProtectedRoute>
                <HomePage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/sala/:campaignId"
            element={
              <ProtectedRoute>
                <TableRoomPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/construtor"
            element={
              <ProtectedRoute>
                <CharacterBuilderPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/personagens/:id"
            element={
              <ProtectedRoute>
                <Dnd5eSheetEditorPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/jogador"
            element={
              <ProtectedRoute>
                <PlayerLayout />
              </ProtectedRoute>
            }
          />
          <Route
            path="/sessao"
            element={
              <ProtectedRoute>
                <PlayerSessionPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/mestre"
            element={
              <ProtectedRoute>
                <RequireGmRoute>
                  <DmLayout />
                </RequireGmRoute>
              </ProtectedRoute>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
