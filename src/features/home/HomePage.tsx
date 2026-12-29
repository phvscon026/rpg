import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Shield,
  Sword,
  HardDriveDownload,
  Plus,
  Wifi,
  WifiOff,
  Monitor,
  BookOpen,
  Users,
  Sparkles,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  FolderPlus,
  UserMinus,
  X,
} from 'lucide-react';
import { db } from '../../db/database';
import { deleteCampaignComplete, syncCampaignToServer } from '../../db/campaigns';
import { useSessionStore } from '../../stores/useSessionStore';
import { Badge, Button, Card, Input, Modal, MODAL_PANEL_VARIANTS } from '../../components/ui';
import { BackupModal } from './BackupModal';
import { DeleteCampaignModal } from './DeleteCampaignModal';
import type { Campaign } from '../../types';

export function HomePage() {
  const navigate = useNavigate();
  const {
    activeCampaignId,
    setActiveCampaignId,
    setActiveCharacterId,
    setRole,
    setRoom,
    kickedNotice,
    setKickedNotice,
  } = useSessionStore();

  const campaigns = useLiveQuery(() => db.campaigns.orderBy('updatedAt').reverse().toArray(), []);
  const activeCampaign =
    campaigns?.find((c) => c.id === activeCampaignId) ?? campaigns?.[0] ?? null;

  const stats = useLiveQuery(async () => {
    if (!activeCampaign) return null;
    const [characters, monsters, maps, books] = await Promise.all([
      db.characters.where('campaignId').equals(activeCampaign.id).count(),
      db.monsters.where('campaignId').equals(activeCampaign.id).count(),
      db.maps.where('campaignId').equals(activeCampaign.id).count(),
      db.pdfBooks.where('campaignId').equals(activeCampaign.id).count(),
    ]);
    return { characters, monsters, maps, books };
  }, [activeCampaign?.id]);

  const [backupOpen, setBackupOpen] = useState(false);
  const [newCampaignOpen, setNewCampaignOpen] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [joinRoomOpen, setJoinRoomOpen] = useState(false);
  const [campaignName, setCampaignName] = useState('');
  const [campaignSystem, setCampaignSystem] = useState('D&D 5e');
  const [roomCodeInput, setRoomCodeInput] = useState('');
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  useEffect(() => {
    if (activeCampaign) {
      void syncCampaignToServer(activeCampaign);
    }
  }, [activeCampaign?.id, activeCampaign?.updatedAt]);

  useEffect(() => {
    if (campaigns === undefined) return;
    if (campaigns.length === 0) {
      if (activeCampaignId !== null) setActiveCampaignId(null);
      return;
    }
    if (!activeCampaignId || !campaigns.some((c) => c.id === activeCampaignId)) {
      setActiveCampaignId(campaigns[0].id);
    }
  }, [campaigns, activeCampaignId, setActiveCampaignId]);

  function showToast(type: 'success' | 'error', message: string) {
    setToast({ type, message });
    window.setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 3500);
  }

  async function handleCreateCampaign(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = campaignName.trim();
    if (!trimmed) return;
    const now = Date.now();
    const id = `camp-${crypto.randomUUID().slice(0, 8)}`;
    const created: Campaign = {
      id,
      name: trimmed,
      system: campaignSystem.trim() || 'D&D 5e',
      createdAt: now,
      updatedAt: now,
    };
    await db.campaigns.add(created);
    localStorage.setItem('mesaviva:initialized', '1');
    await syncCampaignToServer(created);
    setActiveCampaignId(id);
    setCampaignName('');
    setNewCampaignOpen(false);
    showToast('success', `Campanha "${created.name}" criada.`);
  }

  async function handleConfirmDeleteCampaign(target: Campaign) {
    const { remainingCampaigns } = await deleteCampaignComplete(target.id);
    setActiveCharacterId(null);
    if (remainingCampaigns.length > 0) {
      setActiveCampaignId(remainingCampaigns[0].id);
    } else {
      setActiveCampaignId(null);
    }
    showToast('success', `Campanha "${target.name}" excluída permanentemente.`);
  }

  function enterAsDm() {
    if (!activeCampaign) return;
    setActiveCampaignId(activeCampaign.id);
    setRole('dm');
    navigate('/mestre');
  }

  function enterAsPlayerOffline() {
    if (!activeCampaign) return;
    setActiveCampaignId(activeCampaign.id);
    setRole('player');
    setRoom(null, false);
    navigate('/jogador');
  }

  function handleJoinRoom(e: React.FormEvent) {
    e.preventDefault();
    const code = roomCodeInput.trim().toUpperCase();
    if (!code) return;
    if (activeCampaign) setActiveCampaignId(activeCampaign.id);
    setRole('player');
    setRoom(code, false);
    setJoinRoomOpen(false);
    navigate(`/jogador?sala=${encodeURIComponent(code)}`);
  }

  const hasCampaigns = (campaigns?.length ?? 0) > 0;
  const isLoadingCampaigns = campaigns === undefined;

  return (
    <div className="min-h-screen flex flex-col bg-canvas text-ink">
      {/* Header */}
      <header className="border-b border-subtle bg-surface sticky top-0 z-20">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-md bg-brass-soft border border-brass flex items-center justify-center text-brass">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-ink leading-none font-editorial">
                MesaViva
              </h1>
              <p className="text-[11px] text-ink-secondary mt-0.5">
                Grimório Tático para RPG Presencial
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              icon={<Monitor className="w-4 h-4" />}
              onClick={() => navigate('/mesa')}
              title="Abrir modo Tela da Mesa (TV / Monitor)"
            >
              <span className="hidden sm:inline">Tela da Mesa</span>
            </Button>
            <Button
              variant="secondary"
              size="sm"
              icon={<HardDriveDownload className="w-4 h-4" />}
              onClick={() => setBackupOpen(true)}
            >
              Backup
            </Button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-12 space-y-8">
        {/* Aviso quando removido da campanha pelo Mestre */}
        <AnimatePresence>
          {kickedNotice && (
            <motion.div
              key="kicked-notice"
              variants={MODAL_PANEL_VARIANTS}
              initial="initial"
              animate="animate"
              exit="exit"
              className="p-4 rounded-lg bg-crimson-soft border border-crimson flex items-start justify-between gap-3"
            >
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-md bg-surface border border-crimson text-[#E88A87] flex items-center justify-center shrink-0">
                  <UserMinus className="w-4 h-4" />
                </div>
                <div className="space-y-0.5">
                  <h3 className="text-sm font-bold text-ink">Removido da Campanha</h3>
                  <p className="text-xs text-[#E88A87] leading-relaxed">{kickedNotice}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setKickedNotice(null)}
                aria-label="Fechar aviso"
                className="p-1.5 rounded-md text-[#E88A87] hover:bg-surface/60 cursor-pointer transition-colors shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Hero */}
        <section className="text-center max-w-2xl mx-auto space-y-3">
          <Badge variant="gold">Dados físicos na mesa • Zero papéis espalhados</Badge>
          <h2 className="text-3xl sm:text-4xl font-bold text-ink font-editorial">
            Como você vai jogar hoje?
          </h2>
          <p className="text-sm sm:text-base text-ink-secondary leading-relaxed">
            Abra o Escudo do Mestre no notebook ou sua Ficha Interativa no celular. Tudo salvo
            localmente no seu dispositivo com sincronização pela rede Wi-Fi.
          </p>
        </section>

        {/* Barra CAMPANHA ATIVA */}
        <Card className="p-4 sm:p-5 border-l-[3px] border-l-brass">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1.5 min-w-0">
              <span className="text-[11px] font-bold uppercase tracking-widest text-brass">
                Campanha Ativa
              </span>

              {isLoadingCampaigns ? (
                <h3 className="text-lg font-semibold text-ink-secondary">Carregando...</h3>
              ) : !activeCampaign ? (
                <div className="space-y-1">
                  <h3 className="text-lg font-bold text-ink font-editorial">
                    Nenhuma campanha ativa
                  </h3>
                  <p className="text-xs text-ink-secondary">
                    Crie uma nova campanha ou importe um backup .json para começar.
                  </p>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2.5">
                    {campaigns && campaigns.length > 1 ? (
                      <select
                        value={activeCampaign.id}
                        onChange={(e) => setActiveCampaignId(e.target.value)}
                        className="h-9 rounded-md bg-inset border border-strong px-3 text-sm font-bold text-ink focus:outline-none focus:border-brass"
                      >
                        {campaigns.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name} ({c.system})
                          </option>
                        ))}
                      </select>
                    ) : (
                      <h3 className="text-xl font-bold text-ink font-editorial">
                        {activeCampaign.name}
                      </h3>
                    )}
                    <Badge variant="neutral">{activeCampaign.system}</Badge>
                  </div>

                  {stats && (
                    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-ink-secondary pt-1 tabular-stat">
                      <span className="inline-flex items-center gap-1.5">
                        <Users className="w-3.5 h-3.5 text-brass" />
                        {stats.characters} {stats.characters === 1 ? 'ficha' : 'fichas'}
                      </span>
                      <span>
                        {stats.monsters} {stats.monsters === 1 ? 'monstro' : 'monstros'}
                      </span>
                      <span>
                        {stats.maps} {stats.maps === 1 ? 'mapa' : 'mapas'}
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <BookOpen className="w-3.5 h-3.5 text-brass" />
                        {stats.books} {stats.books === 1 ? 'livro PDF' : 'livros PDF'}
                      </span>
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={!activeCampaign}
                onClick={() => setDeleteModalOpen(true)}
                title="Excluir campanha ativa"
                aria-label="Excluir campanha ativa"
                className="h-8 w-8 rounded-md border border-strong bg-inset text-ink-secondary hover:text-[#E88A87] hover:bg-crimson-soft hover:border-crimson disabled:opacity-40 disabled:pointer-events-none flex items-center justify-center transition-colors cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>

              <Button
                variant={hasCampaigns ? 'secondary' : 'primary'}
                size="sm"
                icon={<Plus className="w-4 h-4" />}
                onClick={() => setNewCampaignOpen(true)}
              >
                Nova Campanha
              </Button>
            </div>
          </div>
        </Card>

        {/* Estado Vazio quando 0 campanhas existem */}
        {!isLoadingCampaigns && !hasCampaigns ? (
          <Card className="p-8 sm:p-12 text-center border-dashed border-strong space-y-4">
            <div className="w-12 h-12 rounded-lg bg-brass-soft border border-brass text-brass flex items-center justify-center mx-auto">
              <FolderPlus className="w-6 h-6" />
            </div>
            <div className="max-w-md mx-auto space-y-1.5">
              <h3 className="text-xl font-bold text-ink font-editorial">
                Sua mesa está pronta para uma nova aventura
              </h3>
              <p className="text-sm text-ink-secondary">
                Você ainda não possui campanhas cadastradas. Crie sua primeira campanha para abrir o
                Escudo do Mestre ou a Ficha de Jogador, ou restaure um backup.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <Button
                variant="primary"
                size="lg"
                icon={<Plus className="w-4 h-4" />}
                onClick={() => setNewCampaignOpen(true)}
              >
                Nova Campanha
              </Button>
              <Button
                variant="secondary"
                size="lg"
                icon={<HardDriveDownload className="w-4 h-4" />}
                onClick={() => setBackupOpen(true)}
              >
                Importar Backup
              </Button>
            </div>
          </Card>
        ) : (
          /* Cards de Escolha de Perfil */
          <section className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {/* Sou Mestre */}
            <Card className="p-6 flex flex-col justify-between gap-6 border-strong hover:border-brass transition-colors">
              <div className="space-y-4">
                <div className="w-11 h-11 rounded-md bg-brass-soft border border-brass flex items-center justify-center text-brass">
                  <Shield className="w-5 h-5" />
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <h3 className="text-xl font-bold text-ink font-editorial">Sou Mestre</h3>
                    <Badge variant="gold">PC / Tablet</Badge>
                  </div>
                  <p className="text-sm text-ink-secondary leading-relaxed">
                    Abra o Escudo do Mestre Digital com biblioteca de PDFs em abas, bestiário
                    simultâneo, rastreador de iniciativa, mapa tático e projeção para TV.
                  </p>
                </div>
                <ul className="text-xs text-ink-secondary space-y-1.5 pt-2 border-t border-subtle">
                  <li>• Leitor de PDF offline com marcadores rápidos</li>
                  <li>• Bestiário + iniciativa com instâncias automáticas</li>
                  <li>• Mapa tático compartilhável em tela cheia (/mesa)</li>
                </ul>
              </div>

              <Button
                variant="primary"
                size="lg"
                fullWidth
                disabled={!activeCampaign}
                icon={<Shield className="w-4 h-4" />}
                onClick={enterAsDm}
              >
                Abrir Escudo do Mestre
              </Button>
            </Card>

            {/* Sou Jogador */}
            <Card className="p-6 flex flex-col justify-between gap-6 border-strong hover:border-mineral transition-colors">
              <div className="space-y-4">
                <div className="w-11 h-11 rounded-md bg-mineral-soft border border-mineral flex items-center justify-center text-[#8FB7D4]">
                  <Sword className="w-5 h-5" />
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <h3 className="text-xl font-bold text-ink font-editorial">Sou Jogador</h3>
                    <Badge variant="info">Mobile-First</Badge>
                  </div>
                  <p className="text-sm text-ink-secondary leading-relaxed">
                    Acesse sua ficha D&D 5e interativa com botões táteis para PV, magias, perícias,
                    inventário, condições e caderno de anotações organizado por categoria.
                  </p>
                </div>
                <ul className="text-xs text-ink-secondary space-y-1.5 pt-2 border-t border-subtle">
                  <li>• Controle rápido de dano, cura, descanso e slots</li>
                  <li>• Caderno de sessão, NPCs e missões com busca</li>
                  <li>• Sincroniza PV e condições com o Mestre via Wi-Fi</li>
                </ul>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <Button
                  variant="secondary"
                  size="lg"
                  icon={<Wifi className="w-4 h-4 text-brass" />}
                  onClick={() => setJoinRoomOpen(true)}
                >
                  Entrar na Mesa
                </Button>
                <Button
                  variant="primary"
                  size="lg"
                  disabled={!activeCampaign}
                  icon={<WifiOff className="w-4 h-4" />}
                  onClick={enterAsPlayerOffline}
                >
                  Modo Offline
                </Button>
              </div>
            </Card>
          </section>
        )}
      </main>

      {/* Toast animado */}
      <AnimatePresence>
        {toast && (
          <motion.div
            key="home-toast"
            variants={MODAL_PANEL_VARIANTS}
            initial="initial"
            animate="animate"
            exit="exit"
            className={`fixed bottom-5 right-5 z-50 flex items-center gap-2.5 px-4 py-3 rounded-lg border text-sm font-medium ${
              toast.type === 'success'
                ? 'bg-verdigris-soft border-verdigris text-[#82C9A0]'
                : 'bg-crimson-soft border-crimson text-[#E88A87]'
            }`}
          >
            {toast.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{toast.message}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modais */}
      <BackupModal
        open={backupOpen}
        onClose={() => setBackupOpen(false)}
        activeCampaign={activeCampaign}
        onImported={(imported) => {
          localStorage.setItem('mesaviva:initialized', '1');
          setActiveCampaignId(imported.id);
          void syncCampaignToServer(imported);
        }}
      />

      <DeleteCampaignModal
        open={deleteModalOpen}
        onClose={() => setDeleteModalOpen(false)}
        campaign={activeCampaign}
        stats={stats ?? null}
        onConfirmDelete={handleConfirmDeleteCampaign}
      />

      <Modal
        open={newCampaignOpen}
        onClose={() => setNewCampaignOpen(false)}
        title="Nova Campanha"
        subtitle="Crie uma campanha separada no seu IndexedDB local."
        size="sm"
      >
        <form onSubmit={handleCreateCampaign} className="space-y-4">
          <Input
            label="Nome da Campanha"
            placeholder="Ex: A Maldição de Strahd"
            value={campaignName}
            onChange={(e) => setCampaignName(e.target.value)}
            required
            autoFocus
          />
          <Input
            label="Sistema"
            placeholder="Ex: D&D 5e"
            value={campaignSystem}
            onChange={(e) => setCampaignSystem(e.target.value)}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setNewCampaignOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary">
              Criar Campanha
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={joinRoomOpen}
        onClose={() => setJoinRoomOpen(false)}
        title="Entrar na Mesa (Wi-Fi Local)"
        subtitle="Digite o código da sala exibido na tela do Mestre ou escaneie o QR Code."
        size="sm"
      >
        <form onSubmit={handleJoinRoom} className="space-y-4">
          <Input
            label="Código da Sala"
            placeholder="Ex: VALEN-42"
            value={roomCodeInput}
            onChange={(e) => setRoomCodeInput(e.target.value.toUpperCase())}
            required
            autoFocus
          />
          <p className="text-xs text-ink-secondary">
            Suas alterações de PV, nome, avatar e condições serão sincronizadas automaticamente com
            o painel do Mestre na mesma rede Wi-Fi.
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setJoinRoomOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary">
              Continuar
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
