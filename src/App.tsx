import { useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ensureSeedData } from './db/seed';
import { useSessionStore } from './stores/useSessionStore';
import { HomePage } from './features/home/HomePage';
import { PlayerLayout } from './features/player/PlayerLayout';
import { DmLayout } from './features/dm/DmLayout';
import { TableScreenPage } from './features/vtt/TableScreenPage';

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
      <div className="min-h-screen bg-canvas text-ink-secondary flex items-center justify-center">
        <div className="text-sm tracking-wide font-editorial">Preparando a mesa...</div>
      </div>
    );
  }

  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/jogador" element={<PlayerLayout />} />
        <Route path="/mestre" element={<DmLayout />} />
        <Route path="/mesa" element={<TableScreenPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
