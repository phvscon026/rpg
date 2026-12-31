import { generateUUID } from '../../utils/uuid';
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, CheckCircle2, UserMinus, X } from 'lucide-react';
import { db } from '../../db/database';
import { deleteCampaignComplete, syncCampaignToServer } from '../../db/campaigns';
import { deleteCharactersBatchComplete, saveCharacterPdfSheet } from '../../db/characters';
import { pushCharacterToServer } from '../../lib/bidirectionalSync';
import { useSessionStore } from '../../stores/useSessionStore';
import { Button, Input, Modal, MODAL_PANEL_VARIANTS } from '../../components/ui';
import { BackupModal } from './BackupModal';
import { DeleteCampaignModal } from './DeleteCampaignModal';
import { HubNavbar, type HubView } from '../hub/HubNavbar';
import { WelcomeView } from '../hub/WelcomeView';
import { MyGamesView } from '../hub/MyGamesView';
import { CharactersHubView } from '../hub/CharactersHubView';
import {
  ImportPdfCharacterModal,
  type PdfCharacterCreationPayload,
} from '../hub/ImportPdfCharacterModal';
import { DeleteCharactersBatchModal } from '../hub/DeleteCharactersBatchModal';
import { TokenCreatorModal } from '../characters/TokenCreatorModal';
import { SessionRoleModal } from '../session/SessionRoleModal';
import { InteractiveTacticalMap } from '../vtt/InteractiveTacticalMap';
import { createBlankCharacter } from '../player/useCharacterSync';
import type { Campaign, Character } from '../../types';

export function HomePage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    role,
    gmToken,
    activeCampaignId,
    setActiveCampaignId,
    setActiveCharacterId,
    setRole,
    setRoom,
    kickedNotice,
    setKickedNotice,
    guardNotice,
    setGuardNotice,
  } = useSessionStore();

  const isGm = role === 'gm' && Boolean(gmToken);

  const rawView = searchParams.get('view');
  const activeView: HubView =
    rawView === 'jogos' || rawView === 'personagens' || rawView === 'ferramentas'
      ? rawView
      : 'inicio';

  const campaigns = useLiveQuery(() => db.campaigns.orderBy('updatedAt').reverse().toArray(), []);
  const allCharacters = useLiveQuery(() => db.characters.orderBy('updatedAt').reverse().toArray(), []);

  const activeCampaign =
    campaigns?.find((c) => c.id === activeCampaignId) ?? campaigns?.[0] ?? null;

  const [deleteTarget, setDeleteTarget] = useState<Campaign | null>(null);
  const [tokenTarget, setTokenTarget] = useState<Character | null>(null);
  const [pdfImportOpen, setPdfImportOpen] = useState(false);
  const [deleteCharactersTarget, setDeleteCharactersTarget] = useState<Character[]>([]);
  const [sessionModalOpen, setSessionModalOpen] = useState(false);
  const [sessionModalMode, setSessionModalMode] = useState<'choose' | 'gm' | 'player'>('choose');

  const deleteStats = useLiveQuery(async () => {
    const target = deleteTarget ?? activeCampaign;
    if (!target) return null;
    const [characters, monsters, maps, books] = await Promise.all([
      db.characters.where('campaignId').equals(target.id).count(),
      db.monsters.where('campaignId').equals(target.id).count(),
      db.maps.where('campaignId').equals(target.id).count(),
      db.pdfBooks.where('campaignId').equals(target.id).count(),
    ]);
    return { characters, monsters, maps, books };
  }, [deleteTarget?.id, activeCampaign?.id]);

  const [backupOpen, setBackupOpen] = useState(false);
  const [newCampaignOpen, setNewCampaignOpen] = useState(false);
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

  function setView(view: HubView) {
    if (view === 'inicio') setSearchParams({});
    else setSearchParams({ view });
  }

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
    const id = `camp-${generateUUID().slice(0, 8)}`;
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
    setView('jogos');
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
    setDeleteTarget(null);
    showToast('success', `Campanha "${target.name}" excluída permanentemente.`);
  }

  // Exibe toast de aviso quando bloqueado pela guarda de rota /mestre
  useEffect(() => {
    if (!guardNotice) return;
    showToast('error', guardNotice);
    setGuardNotice(null);
  }, [guardNotice, setGuardNotice]);

  function openSessionModal(mode: 'choose' | 'gm' | 'player' = 'choose') {
    setSessionModalMode(mode);
    setSessionModalOpen(true);
  }

  function enterAsDm(camp?: Campaign | null) {
    if (isGm && camp && camp.id === activeCampaignId) {
      navigate(`/sala/${encodeURIComponent(camp.id)}`);
      return;
    }
    if (camp) setActiveCampaignId(camp.id);
    openSessionModal('gm');
  }

  function enterTableRoom(camp?: Campaign | null) {
    const targetId = camp?.id ?? activeCampaign?.id;
    if (!targetId) {
      openSessionModal('choose');
      return;
    }
    setActiveCampaignId(targetId);
    navigate(`/sala/${encodeURIComponent(targetId)}`);
  }

  function enterAsPlayerOffline(camp?: Campaign | null, char?: Character | null) {
    const targetCampId = char?.campaignId ?? camp?.id ?? activeCampaign?.id;
    if (!targetCampId) {
      setNewCampaignOpen(true);
      return;
    }
    setActiveCampaignId(targetCampId);
    if (char) setActiveCharacterId(char.id);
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

  function openBuilder(system?: string) {
    const qs = system ? `?sistema=${encodeURIComponent(system)}` : '';
    navigate(`/construtor${qs}`);
  }

  async function ensureActiveCampaignId(): Promise<string> {
    if (activeCampaign) return activeCampaign.id;
    const now = Date.now();
    const id = `camp-${generateUUID().slice(0, 8)}`;
    const created: Campaign = {
      id,
      name: 'Campanha Principal',
      system: 'D&D 5e',
      createdAt: now,
      updatedAt: now,
    };
    await db.campaigns.add(created);
    setActiveCampaignId(id);
    return id;
  }

  async function handleCreateDigitalDnd5e() {
    const campId = await ensureActiveCampaignId();
    const created = createBlankCharacter(campId, 'Novo Aventureiro');
    await db.characters.add(created);
    setActiveCharacterId(created.id);
    navigate(`/personagens/${created.id}`);
  }

  async function handleCreateFromPdfImport(payload: PdfCharacterCreationPayload) {
    const campId = await ensureActiveCampaignId();
    const base = createBlankCharacter(campId, payload.patch.name || 'Personagem PDF');
    let created: Character = {
      ...base,
      ...payload.patch,
      id: base.id,
      campaignId: campId,
      updatedAt: Date.now(),
    };
    await db.characters.add(created);

    if (payload.keepPdfAttached) {
      created = await saveCharacterPdfSheet(created, payload.file, payload.file.name);
    }

    // Sincroniza silenciosamente com o servidor local quando online (sem bloquear modo offline)
    await pushCharacterToServer(campId, created).catch(() => {});

    setActiveCharacterId(created.id);
    showToast('success', `Ficha editável "${created.name}" criada com sucesso.`);
    navigate(`/personagens/${created.id}`);
  }

  async function handleConfirmDeleteCharacters(targets: Character[]) {
    const { deletedIds } = await deleteCharactersBatchComplete(targets);
    if (deletedIds.includes(useSessionStore.getState().activeCharacterId ?? '')) {
      setActiveCharacterId(null);
    }
    setDeleteCharactersTarget([]);
    showToast(
      'success',
      deletedIds.length === 1
        ? `Ficha "${targets[0].name}" apagada.`
        : `${deletedIds.length} fichas apagadas permanentemente.`,
    );
  }

  return (
    <div className="min-h-dvh flex flex-col bg-surface text-ink">
      <HubNavbar
        activeView={activeView}
        isGm={isGm}
        onSelectView={setView}
        onOpenDm={() => enterAsDm(activeCampaign)}
        onOpenSessionRole={() => openSessionModal('choose')}
        onOpenNewCharacter={() => openBuilder()}
        onOpenBackup={() => setBackupOpen(true)}
        onOpenTableScreen={() =>
          navigate(
            activeCampaign ? `/sala/${encodeURIComponent(activeCampaign.id)}/projecao` : '/mesa',
          )
        }
        campaignCount={campaigns?.length ?? 0}
      />

      <main className="flex-1">
        {/* Aviso quando removido da campanha pelo Mestre */}
        <AnimatePresence>
          {kickedNotice && (
            <motion.div
              key="kicked-notice"
              variants={MODAL_PANEL_VARIANTS}
              initial="initial"
              animate="animate"
              exit="exit"
              className="max-w-[1120px] mx-auto px-4 sm:px-8 pt-6"
            >
              <div className="p-4 rounded-lg bg-crimson-soft border border-crimson flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-md bg-surface border border-crimson/40 text-[var(--danger-text)] flex items-center justify-center shrink-0">
                    <UserMinus className="w-4 h-4" />
                  </div>
                  <div className="space-y-0.5">
                    <h3 className="text-sm font-bold text-ink">Removido da Campanha</h3>
                    <p className="text-xs text-[var(--danger-text)] leading-relaxed">{kickedNotice}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setKickedNotice(null)}
                  aria-label="Fechar aviso"
                  className="p-1.5 rounded-md text-[var(--danger-text)] hover:bg-surface cursor-pointer transition-colors shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {activeView === 'inicio' ? (
          <WelcomeView
            onGoToGames={() => setView('jogos')}
            onGoToBuilder={() => setView('personagens')}
          />
        ) : activeView === 'jogos' ? (
          <MyGamesView
            campaigns={campaigns ?? []}
            activeCampaignId={activeCampaign?.id ?? null}
            onSelectCampaign={(id) => setActiveCampaignId(id)}
            onEnterRoom={(camp) => enterTableRoom(camp)}
            onCreateCampaign={() => openSessionModal('choose')}
            onJoinRoom={() => openSessionModal('player')}
            onOpenBackup={() => setBackupOpen(true)}
            onOpenDm={(camp) => enterAsDm(camp)}
            onOpenPlayerOffline={(camp) => enterAsPlayerOffline(camp)}
            onOpenTableScreen={(camp) =>
              navigate(`/sala/${encodeURIComponent(camp.id)}/projecao`)
            }
            onDeleteCampaign={(camp) => setDeleteTarget(camp)}
          />
        ) : activeView === 'ferramentas' ? (
          <section className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-[24px] sm:text-[28px] font-extrabold tracking-[-0.02em] text-ink">
                  Ferramentas — Mapa Tático Interativo
                </h1>
                <p className="text-xs text-ink-muted">
                  Edite tokens, grade, régua, névoa de guerra e marcações aqui ou clique em{' '}
                  <strong className="text-ink">Expandir</strong> para tela cheia.
                </p>
              </div>
              {activeCampaign && (
                <span className="px-3 py-1 rounded-md bg-accent-soft border border-accent-border text-xs font-bold text-accent-text">
                  Campanha: {activeCampaign.name}
                </span>
              )}
            </div>

            {activeCampaign ? (
              <div className="rounded-lg bg-[#11100E] p-3">
                <InteractiveTacticalMap campaignId={activeCampaign.id} />
              </div>
            ) : (
              <div className="p-10 rounded-lg border border-dashed border-strong text-center space-y-3">
                <p className="text-sm font-bold text-ink">Nenhuma campanha ativa</p>
                <p className="text-xs text-ink-muted">
                  Crie uma campanha primeiro para usar o Mapa Tático Interativo.
                </p>
                <Button variant="primary" onClick={() => setNewCampaignOpen(true)}>
                  Criar Novo Jogo
                </Button>
              </div>
            )}
          </section>
        ) : (
          <CharactersHubView
            characters={allCharacters ?? []}
            onCreateDigitalDnd5e={() => void handleCreateDigitalDnd5e()}
            onOpenPdfImportModal={() => setPdfImportOpen(true)}
            onOpenCharacterEditor={(ch) => {
              setActiveCampaignId(ch.campaignId);
              setActiveCharacterId(ch.id);
              navigate(`/personagens/${ch.id}`);
            }}
            onOpenCharacterTableMode={(ch) => {
              setActiveCampaignId(ch.campaignId);
              setActiveCharacterId(ch.id);
              navigate(`/sala/${encodeURIComponent(ch.campaignId)}`);
            }}
            onOpenTokenCreator={(ch) => setTokenTarget(ch)}
            onRequestDeleteCharacters={(targets) => setDeleteCharactersTarget(targets)}
            onCreateGame={() => openSessionModal('choose')}
          />
        )}
      </main>

      {/* Toast */}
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
                ? 'bg-[#16251D] border-[#2E9E5B] text-[#82C9A0]'
                : 'bg-[#2B1716] border-[#B83E3A] text-[#E88A87]'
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
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        campaign={deleteTarget}
        stats={deleteStats ?? null}
        onConfirmDelete={handleConfirmDeleteCampaign}
      />

      <TokenCreatorModal
        open={Boolean(tokenTarget)}
        onClose={() => setTokenTarget(null)}
        character={tokenTarget}
        onSaved={(updated) =>
          showToast('success', `Token de "${updated.name}" salvo e integrado ao mapa.`)
        }
      />

      <ImportPdfCharacterModal
        open={pdfImportOpen}
        onClose={() => setPdfImportOpen(false)}
        onConfirmCreate={handleCreateFromPdfImport}
      />

      <DeleteCharactersBatchModal
        open={deleteCharactersTarget.length > 0}
        onClose={() => setDeleteCharactersTarget([])}
        targets={deleteCharactersTarget}
        onConfirmDelete={handleConfirmDeleteCharacters}
      />

      <SessionRoleModal
        open={sessionModalOpen}
        onClose={() => setSessionModalOpen(false)}
        campaigns={campaigns ?? []}
        defaultCampaignId={activeCampaign?.id ?? null}
        initialMode={sessionModalMode}
        onEnteredGm={() => {
          const cid = useSessionStore.getState().activeCampaignId;
          navigate(cid ? `/sala/${encodeURIComponent(cid)}` : '/mestre');
        }}
        onEnteredPlayer={() => {
          const cid = useSessionStore.getState().activeCampaignId;
          navigate(cid ? `/sala/${encodeURIComponent(cid)}` : '/sessao');
        }}
      />

      <Modal
        open={newCampaignOpen}
        onClose={() => setNewCampaignOpen(false)}
        title="Criar Novo Jogo"
        subtitle="Crie uma nova campanha local pronta para o Escudo do Mestre e celulares no Wi-Fi."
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
        title="Encontrar um Jogo (Wi-Fi Local)"
        subtitle="Digite o código da sala exibido no QR Code do Mestre para entrar na mesa."
        size="sm"
      >
        <form onSubmit={handleJoinRoom} className="space-y-4">
          <Input
            label="Código da Sala"
            placeholder="Ex: K7M2P9"
            value={roomCodeInput}
            onChange={(e) => setRoomCodeInput(e.target.value.toUpperCase())}
            required
            autoFocus
          />
          <p className="text-xs text-ink-secondary">
            Suas alterações de PV, nome, avatar, inspiração e perícias serão sincronizadas
            automaticamente com o painel do Mestre na mesma rede Wi-Fi.
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setJoinRoomOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary">
              Entrar na Sessão
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
