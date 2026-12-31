import { useMemo, useState } from 'react';
import {
  DoorOpen,
  Monitor,
  Plus,
  Search,
  Shield,
  Sword,
  Trash2,
  User,
} from 'lucide-react';
import type { Campaign } from '../../types';

interface MyGamesViewProps {
  campaigns: Campaign[];
  activeCampaignId: string | null;
  onSelectCampaign: (campaignId: string) => void;
  onEnterRoom: (campaign: Campaign) => void;
  onCreateCampaign: () => void;
  onJoinRoom: () => void;
  onOpenBackup: () => void;
  onOpenDm: (campaign: Campaign) => void;
  onOpenPlayerOffline: (campaign: Campaign) => void;
  onOpenTableScreen: (campaign: Campaign) => void;
  onDeleteCampaign: (campaign: Campaign) => void;
}

export function MyGamesView({
  campaigns,
  activeCampaignId,
  onSelectCampaign,
  onEnterRoom,
  onCreateCampaign,
  onJoinRoom,
  onOpenBackup,
  onOpenDm,
  onOpenPlayerOffline,
  onOpenTableScreen,
  onDeleteCampaign,
}: MyGamesViewProps) {
  const [search, setSearch] = useState('');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);

  const systemTags = useMemo(() => {
    const unique = new Set<string>();
    for (const c of campaigns) {
      if (c.system?.trim()) unique.add(c.system.trim());
    }
    return Array.from(unique);
  }, [campaigns]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return campaigns.filter((c) => {
      if (selectedTag && c.system.trim() !== selectedTag) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.system.toLowerCase().includes(q)
      );
    });
  }, [campaigns, search, selectedTag]);

  return (
    <section className="max-w-[1200px] mx-auto px-4 sm:px-8 py-8 sm:py-10">
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_290px] gap-8 items-start">
        {/* Coluna Esquerda (~72%): Título + Busca + Lista de Campanhas */}
        <div className="space-y-5 min-w-0">
          <h1 className="text-[28px] sm:text-[32px] font-extrabold tracking-[-0.02em] text-ink leading-tight">
            Meus Jogos
          </h1>

          {/* Barra de busca com lupa preta à esquerda e borda #C4C4C4 */}
          <div className="flex items-center gap-2.5">
            <Search className="w-5 h-5 text-ink shrink-0" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Pesquisar: digite uma palavra ou tag e pressione Enter..."
              className="flex-1 h-10 px-3.5 rounded-md bg-surface border border-strong text-[14px] text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent"
            />
          </div>

          {/* Lista de campanhas */}
          {filtered.length === 0 ? (
            <div className="py-12 px-6 rounded-lg border border-dashed border-strong text-center space-y-2">
              <p className="text-[15px] font-semibold text-ink">
                {campaigns.length === 0
                  ? 'Nenhuma campanha criada ainda.'
                  : 'Nenhuma campanha encontrada para este filtro.'}
              </p>
              <p className="text-[13px] text-ink-muted">
                Clique em "+ Criar Novo Jogo" ao lado para iniciar sua mesa presencial.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filtered.map((camp) => {
                const isActive = camp.id === activeCampaignId;
                return (
                  <div
                    key={camp.id}
                    onClick={() => onSelectCampaign(camp.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') onSelectCampaign(camp.id);
                    }}
                    className={`p-4 sm:p-5 rounded-lg border transition-colors cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                      isActive
                        ? 'bg-accent-soft border-accent'
                        : 'bg-surface border-subtle hover:border-strong'
                    }`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-[18px] font-bold text-ink truncate">
                          {camp.name}
                        </h2>
                        <span className="px-2 py-0.5 rounded bg-elevated text-ink-secondary text-[11px] font-semibold">
                          {camp.system}
                        </span>
                      </div>
                      <p className="text-[12px] text-ink-muted tabular-stat">
                        Atualizada em{' '}
                        {new Date(camp.updatedAt).toLocaleDateString('pt-BR', {
                          day: '2-digit',
                          month: '2-digit',
                          year: 'numeric',
                        })}
                      </p>
                    </div>

                    <div
                      className="flex flex-wrap items-center gap-2 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => onEnterRoom(camp)}
                        className="h-9 px-3.5 rounded-md bg-accent hover:bg-accent-hover text-accent-contrast text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <DoorOpen className="w-3.5 h-3.5" />
                        Entrar na Mesa
                      </button>

                      <button
                        type="button"
                        onClick={() => onOpenDm(camp)}
                        className="h-9 px-3 rounded-md bg-surface hover:bg-inset border border-strong text-ink text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <Shield className="w-3.5 h-3.5 text-accent-text" />
                        Mestre
                      </button>

                      <button
                        type="button"
                        onClick={() => onOpenPlayerOffline(camp)}
                        className="h-9 px-3 rounded-md bg-surface hover:bg-inset border border-strong text-ink text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <Sword className="w-3.5 h-3.5 text-accent-text" />
                        Ficha Offline
                      </button>

                      <button
                        type="button"
                        onClick={() => onOpenTableScreen(camp)}
                        title="Abrir Projeção da Mesa (/sala/:id/projecao)"
                        className="h-9 w-9 rounded-md bg-surface hover:bg-inset border border-strong text-ink-secondary flex items-center justify-center cursor-pointer transition-colors"
                      >
                        <Monitor className="w-4 h-4" />
                      </button>

                      <button
                        type="button"
                        onClick={() => onDeleteCampaign(camp)}
                        title={`Excluir campanha ${camp.name}`}
                        aria-label={`Excluir campanha ${camp.name}`}
                        className="h-9 w-9 rounded-md bg-surface hover:bg-crimson-soft border border-subtle hover:border-crimson text-ink-muted hover:text-[var(--danger-text)] flex items-center justify-center cursor-pointer transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Coluna Direita (~28%): Sidebar fiel à referência */}
        <aside className="space-y-0">
          <div className="pb-4">
            <button
              type="button"
              onClick={onCreateCampaign}
              className="w-full h-11 rounded-md bg-accent hover:bg-accent-hover text-accent-contrast text-[14px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            >
              <Plus className="w-4 h-4 stroke-[2.5]" />
              <span>Criar Novo Jogo</span>
            </button>
          </div>

          <div className="border-t border-strong py-4 text-center">
            <button
              type="button"
              onClick={onJoinRoom}
              className="inline-flex items-center justify-center gap-1.5 text-[14px] font-semibold text-accent hover:text-accent-hover cursor-pointer transition-colors"
            >
              <User className="w-4 h-4" />
              <span>Encontrar um Jogo</span>
            </button>
          </div>

          <div className="border-t border-strong py-4 text-center">
            <button
              type="button"
              onClick={onOpenBackup}
              className="text-[14px] font-semibold text-accent hover:text-accent-hover cursor-pointer transition-colors"
            >
              Centro de Ajuda &amp; Backup
            </button>
          </div>

          {/* Card cinza sólido "Minhas Tags" (#E9E9E9) */}
          <div className="mt-4 p-5 bg-elevated text-ink space-y-2.5">
            <h2 className="text-[20px] font-bold leading-tight">Minhas Tags</h2>
            {systemTags.length === 0 ? (
              <>
                <p className="text-[14px] italic text-ink">
                  Você ainda não marcou nenhum jogo!
                </p>
                <p className="text-[13px] text-ink-secondary leading-relaxed">
                  Criar tags é um ótimo meio de organizar suas campanhas, deixando-as mais fáceis de
                  encontrar mais tarde.
                </p>
              </>
            ) : (
              <div className="space-y-2">
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSelectedTag(null)}
                    className={`px-2.5 py-1 rounded text-xs font-semibold cursor-pointer transition-colors ${
                      selectedTag === null
                        ? 'bg-accent text-accent-contrast'
                        : 'bg-surface text-ink-secondary hover:bg-inset'
                    }`}
                  >
                    Todos
                  </button>
                  {systemTags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => setSelectedTag((prev) => (prev === tag ? null : tag))}
                      className={`px-2.5 py-1 rounded text-xs font-semibold cursor-pointer transition-colors ${
                        selectedTag === tag
                          ? 'bg-accent text-accent-contrast'
                          : 'bg-surface text-ink-secondary hover:bg-inset'
                      }`}
                    >
                      {tag}
                    </button>
                  ))}
                </div>
                <p className="text-[12px] text-ink-secondary">
                  Filtre rapidamente suas campanhas por sistema de RPG.
                </p>
              </div>
            )}
          </div>
        </aside>
      </div>
    </section>
  );
}
