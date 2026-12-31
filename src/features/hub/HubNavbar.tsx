import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, ChevronDown, Hexagon, LogIn, LogOut, Mail, Menu, User, X } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useSessionStore } from '../../stores/useSessionStore';

export type HubView = 'inicio' | 'jogos' | 'personagens' | 'ferramentas';

interface HubNavbarProps {
  activeView: HubView;
  isGm: boolean;
  onSelectView: (view: HubView) => void;
  onOpenDm: () => void;
  onOpenSessionRole: () => void;
  onOpenNewCharacter: () => void;
  onOpenBackup: () => void;
  onOpenTableScreen: () => void;
  campaignCount: number;
}

export function HubNavbar({
  activeView,
  isGm,
  onSelectView,
  onOpenDm,
  onOpenSessionRole,
  onOpenNewCharacter,
  onOpenBackup,
  onOpenTableScreen,
  campaignCount,
}: HubNavbarProps) {
  const navigate = useNavigate();
  const { user, displayName, isConfigured, signOut } = useAuth();
  const clearActiveSession = useSessionStore((s) => s.clearActiveSession);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!accountMenuOpen) return;
    function handleOutsideClick(e: MouseEvent) {
      if (accountMenuRef.current && !accountMenuRef.current.contains(e.target as Node)) {
        setAccountMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [accountMenuOpen]);

  async function handleSignOut() {
    setAccountMenuOpen(false);
    setMobileMenuOpen(false);
    clearActiveSession();
    await signOut();
    navigate('/login', { replace: true });
  }

  return (
    <header className="sticky top-0 z-30 bg-surface border-b border-subtle text-ink safe-pt">
      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
        {/* Esquerda: Wordmark ProjetoRPG + Navegação principal */}
        <div className="flex items-center gap-6 min-w-0">
          <button
            type="button"
            onClick={() => onSelectView('inicio')}
            className="flex items-center gap-2 shrink-0 cursor-pointer group"
          >
            <span className="w-8 h-8 rounded-md bg-accent text-accent-contrast flex items-center justify-center relative">
              <Hexagon className="w-5 h-5 stroke-[2]" />
              <span className="absolute text-[9px] font-extrabold tabular-stat">20</span>
            </span>
            <span className="text-lg font-extrabold tracking-tight text-ink">
              Projeto<span className="text-accent">RPG</span>
            </span>
          </button>

          <nav className="hidden lg:flex items-center gap-5 text-sm font-semibold text-ink-secondary">
            <button
              type="button"
              onClick={() => onSelectView('inicio')}
              className={`cursor-pointer transition-colors hover:text-accent ${
                activeView === 'inicio'
                  ? 'text-accent underline underline-offset-8 decoration-2'
                  : ''
              }`}
            >
              Início
            </button>

            <button
              type="button"
              onClick={() => onSelectView('jogos')}
              className={`inline-flex items-center gap-1 cursor-pointer transition-colors hover:text-accent ${
                activeView === 'jogos'
                  ? 'text-accent underline underline-offset-8 decoration-2'
                  : ''
              }`}
            >
              <span>Jogar</span>
              <ChevronDown className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => onSelectView('personagens')}
              className={`inline-flex items-center gap-1 cursor-pointer transition-colors hover:text-accent ${
                activeView === 'personagens'
                  ? 'text-accent underline underline-offset-8 decoration-2'
                  : ''
              }`}
            >
              <span>Personagens</span>
              <ChevronDown className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => onSelectView('ferramentas')}
              className={`inline-flex items-center gap-1 cursor-pointer transition-colors hover:text-accent ${
                activeView === 'ferramentas'
                  ? 'text-accent underline underline-offset-8 decoration-2'
                  : ''
              }`}
            >
              <span>Ferramentas</span>
              <ChevronDown className="w-3.5 h-3.5" />
            </button>

            {isGm && (
              <button
                type="button"
                onClick={onOpenDm}
                className="inline-flex items-center gap-1 cursor-pointer transition-colors hover:text-accent"
              >
                <span>Compêndio</span>
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
            )}

            <button
              type="button"
              onClick={onOpenBackup}
              className="inline-flex items-center gap-1 cursor-pointer transition-colors hover:text-accent"
            >
              <span>Backup</span>
              <ChevronDown className="w-3.5 h-3.5" />
            </button>
          </nav>
        </div>

        {/* Direita: Escudo do Mestre (APENAS quando role === 'gm') + Sessão + Conta */}
        <div className="flex items-center gap-3 shrink-0">
          {isGm ? (
            <button
              type="button"
              onClick={onOpenDm}
              className="hidden sm:inline-flex items-center justify-center px-3.5 py-2 rounded-md bg-accent hover:bg-accent-hover text-accent-contrast text-xs font-bold leading-tight cursor-pointer transition-colors"
            >
              Escudo do Mestre
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenSessionRole}
              className="hidden sm:inline-flex items-center justify-center px-3.5 py-2 rounded-md bg-accent hover:bg-accent-hover text-accent-contrast text-xs font-bold leading-tight cursor-pointer transition-colors"
            >
              Iniciar / Entrar na Mesa
            </button>
          )}

          <button
            type="button"
            onClick={() => onSelectView('jogos')}
            title="Campanhas ativas"
            className="relative p-1.5 text-ink-secondary hover:text-ink cursor-pointer transition-colors"
          >
            <Bell className="w-4 h-4" />
            {campaignCount > 0 && (
              <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-accent text-accent-contrast text-[10px] font-bold flex items-center justify-center tabular-stat">
                {campaignCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={onOpenBackup}
            title="Exportar / Importar Backup JSON"
            className="hidden sm:inline-flex p-1.5 text-ink-secondary hover:text-ink cursor-pointer transition-colors"
          >
            <Mail className="w-4 h-4" />
          </button>

          <div ref={accountMenuRef} className="relative hidden md:block">
            <button
              type="button"
              onClick={() => setAccountMenuOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-secondary hover:text-ink cursor-pointer py-1 px-2 rounded-md hover:bg-elevated transition-colors"
            >
              <User className="w-4 h-4 text-ink-muted" />
              <span className="max-w-[130px] truncate">
                {user ? displayName : 'Modo Offline'}
              </span>
              <ChevronDown className="w-3.5 h-3.5 text-ink-muted" />
            </button>

            {accountMenuOpen && (
              <div className="absolute right-0 mt-2 w-56 rounded-lg bg-surface border border-strong shadow-lg py-1.5 z-40">
                {user ? (
                  <>
                    <div className="px-3 py-2 border-b border-subtle">
                      <div className="text-xs font-bold text-ink truncate">{displayName}</div>
                      <div className="text-[11px] text-ink-muted truncate">{user.email}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setAccountMenuOpen(false);
                        onOpenNewCharacter();
                      }}
                      className="w-full text-left px-3 py-2 text-xs font-semibold text-ink-secondary hover:bg-elevated hover:text-ink cursor-pointer"
                    >
                      Novo Personagem 5e
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSignOut()}
                      className="w-full text-left px-3 py-2 text-xs font-semibold text-[var(--danger-text)] hover:bg-crimson-soft inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>Sair da conta</span>
                    </button>
                  </>
                ) : (
                  <>
                    <div className="px-3 py-2 border-b border-subtle">
                      <div className="text-xs font-bold text-ink">Modo Offline</div>
                      <div className="text-[11px] text-ink-muted">
                        {isConfigured
                          ? 'Entre para sincronizar na nuvem.'
                          : 'Supabase não configurado.'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setAccountMenuOpen(false);
                        navigate('/login');
                      }}
                      className="w-full text-left px-3 py-2 text-xs font-semibold text-accent hover:bg-accent-soft inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <LogIn className="w-3.5 h-3.5" />
                      <span>Entrar / Criar Conta</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label="Abrir menu"
            className="lg:hidden p-2 rounded-md text-ink-secondary hover:bg-elevated cursor-pointer"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Menu Mobile */}
      {mobileMenuOpen && (
        <div className="lg:hidden border-t border-subtle bg-surface px-4 py-3 space-y-1">
          {(
            [
              { id: 'inicio', label: 'Início' },
              { id: 'jogos', label: 'Meus Jogos' },
              { id: 'personagens', label: 'Personagens' },
              { id: 'ferramentas', label: 'Ferramentas (Mapa Tático)' },
            ] as { id: HubView; label: string }[]
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectView(item.id);
                setMobileMenuOpen(false);
              }}
              className={`w-full text-left px-3 py-2 rounded-md text-sm font-semibold cursor-pointer ${
                activeView === item.id
                  ? 'bg-accent-soft text-accent-text'
                  : 'text-ink-secondary hover:bg-elevated hover:text-ink'
              }`}
            >
              {item.label}
            </button>
          ))}
          <div className="pt-2 border-t border-subtle flex flex-wrap gap-2">
            {isGm ? (
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenDm();
                }}
                className="flex-1 px-3 py-2 rounded-md bg-accent text-accent-contrast text-xs font-bold cursor-pointer"
              >
                Escudo do Mestre
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenSessionRole();
                }}
                className="flex-1 px-3 py-2 rounded-md bg-accent text-accent-contrast text-xs font-bold cursor-pointer"
              >
                Iniciar / Entrar na Mesa
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onOpenTableScreen();
              }}
              className="flex-1 px-3 py-2 rounded-md bg-elevated border border-strong text-ink text-xs font-bold cursor-pointer"
            >
              Projeção (/mesa)
            </button>
          </div>
          <div className="pt-2 border-t border-subtle">
            {user ? (
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="w-full px-3 py-2 rounded-md border border-subtle text-[var(--danger-text)] hover:bg-crimson-soft text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sair ({user.email})</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  navigate('/login');
                }}
                className="w-full px-3 py-2 rounded-md border border-subtle text-accent hover:bg-accent-soft text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Entrar / Criar Conta</span>
              </button>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
