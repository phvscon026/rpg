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
    <header className="sticky top-0 z-30 bg-[#FFFFFF] border-b border-[#EAEAEA] text-[#111111] safe-pt">
      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
        {/* Esquerda: Logo + Navegação principal em magenta/vinho (#9B0059) */}
        <div className="flex items-center gap-6 min-w-0">
          <button
            type="button"
            onClick={() => onSelectView('inicio')}
            className="flex items-center gap-2 shrink-0 cursor-pointer group"
          >
            <span className="w-8 h-8 rounded-md bg-[#9B0059] text-[#FFFFFF] flex items-center justify-center relative">
              <Hexagon className="w-5 h-5 stroke-[2]" />
              <span className="absolute text-[9px] font-extrabold tabular-stat">20</span>
            </span>
            <span className="text-lg font-extrabold tracking-tight text-[#111111]">
              Mesa<span className="text-[#E0007A]">Viva</span>
            </span>
          </button>

          <nav className="hidden lg:flex items-center gap-5 text-sm font-semibold text-[#9B0059]">
            <button
              type="button"
              onClick={() => onSelectView('inicio')}
              className={`cursor-pointer transition-colors hover:text-[#E0007A] ${
                activeView === 'inicio' ? 'text-[#E0007A] underline underline-offset-8 decoration-2' : ''
              }`}
            >
              Início
            </button>

            <button
              type="button"
              onClick={() => onSelectView('jogos')}
              className={`inline-flex items-center gap-1 cursor-pointer transition-colors hover:text-[#E0007A] ${
                activeView === 'jogos' ? 'text-[#E0007A] underline underline-offset-8 decoration-2' : ''
              }`}
            >
              <span>Jogar</span>
              <ChevronDown className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => onSelectView('personagens')}
              className={`inline-flex items-center gap-1 cursor-pointer transition-colors hover:text-[#E0007A] ${
                activeView === 'personagens'
                  ? 'text-[#E0007A] underline underline-offset-8 decoration-2'
                  : ''
              }`}
            >
              <span>Personagens</span>
              <ChevronDown className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => onSelectView('ferramentas')}
              className={`inline-flex items-center gap-1 cursor-pointer transition-colors hover:text-[#E0007A] ${
                activeView === 'ferramentas'
                  ? 'text-[#E0007A] underline underline-offset-8 decoration-2'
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
                className="inline-flex items-center gap-1 cursor-pointer transition-colors hover:text-[#E0007A]"
              >
                <span>Compêndio</span>
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
            )}

            <button
              type="button"
              onClick={onOpenBackup}
              className="inline-flex items-center gap-1 cursor-pointer transition-colors hover:text-[#E0007A]"
            >
              <span>Backup</span>
              <ChevronDown className="w-3.5 h-3.5" />
            </button>
          </nav>
        </div>

        {/* Direita: Escudo do Mestre (APENAS quando role === 'gm') + Sessão + ícones */}
        <div className="flex items-center gap-3 shrink-0">
          {isGm ? (
            <button
              type="button"
              onClick={onOpenDm}
              className="hidden sm:inline-flex items-center justify-center px-3.5 py-2 rounded-md bg-[#B58900] hover:bg-[#9E7700] text-[#FFFFFF] text-xs font-bold leading-tight cursor-pointer transition-colors"
            >
              Escudo do Mestre
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenSessionRole}
              className="hidden sm:inline-flex items-center justify-center px-3.5 py-2 rounded-md bg-[#E0007A] hover:bg-[#C4006B] text-[#FFFFFF] text-xs font-bold leading-tight cursor-pointer transition-colors"
            >
              Iniciar / Entrar na Mesa
            </button>
          )}

          <button
            type="button"
            onClick={() => onSelectView('jogos')}
            title="Campanhas ativas"
            className="relative p-1.5 text-[#555555] hover:text-[#111111] cursor-pointer transition-colors"
          >
            <Bell className="w-4 h-4" />
            {campaignCount > 0 && (
              <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-[#00A8E8] text-[#FFFFFF] text-[10px] font-bold flex items-center justify-center tabular-stat">
                {campaignCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={onOpenBackup}
            title="Exportar / Importar Backup JSON"
            className="hidden sm:inline-flex p-1.5 text-[#555555] hover:text-[#111111] cursor-pointer transition-colors"
          >
            <Mail className="w-4 h-4" />
          </button>

          <div ref={accountMenuRef} className="relative hidden md:block">
            <button
              type="button"
              onClick={() => setAccountMenuOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#333333] hover:text-[#111111] cursor-pointer py-1 px-2 rounded-md hover:bg-[#F5F5F5] transition-colors"
            >
              <User className="w-4 h-4 text-[#555555]" />
              <span className="max-w-[130px] truncate">
                {user ? displayName : 'Mesa Local'}
              </span>
              <ChevronDown className="w-3.5 h-3.5 text-[#767676]" />
            </button>

            {accountMenuOpen && (
              <div className="absolute right-0 mt-2 w-56 rounded-lg bg-[#FFFFFF] border border-[#EAEAEA] shadow-lg py-1.5 z-40">
                {user ? (
                  <>
                    <div className="px-3 py-2 border-b border-[#EAEAEA]">
                      <div className="text-xs font-bold text-[#111111] truncate">{displayName}</div>
                      <div className="text-[11px] text-[#767676] truncate">{user.email}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setAccountMenuOpen(false);
                        onOpenNewCharacter();
                      }}
                      className="w-full text-left px-3 py-2 text-xs font-semibold text-[#333333] hover:bg-[#F5F5F5] cursor-pointer"
                    >
                      Novo Personagem 5e
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSignOut()}
                      className="w-full text-left px-3 py-2 text-xs font-semibold text-[#D93025] hover:bg-[#FDF2F2] inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>Sair da conta</span>
                    </button>
                  </>
                ) : (
                  <>
                    <div className="px-3 py-2 border-b border-[#EAEAEA]">
                      <div className="text-xs font-bold text-[#111111]">Modo Offline</div>
                      <div className="text-[11px] text-[#767676]">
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
                      className="w-full text-left px-3 py-2 text-xs font-semibold text-[#9B0059] hover:bg-[#FDF5F9] inline-flex items-center gap-1.5 cursor-pointer"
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
            className="lg:hidden p-2 rounded-md text-[#333333] hover:bg-[#F5F5F5] cursor-pointer"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Menu Mobile */}
      {mobileMenuOpen && (
        <div className="lg:hidden border-t border-[#EAEAEA] bg-[#FFFFFF] px-4 py-3 space-y-1">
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
                  ? 'bg-[#FDF5F9] text-[#E0007A]'
                  : 'text-[#333333] hover:bg-[#F5F5F5]'
              }`}
            >
              {item.label}
            </button>
          ))}
          <div className="pt-2 border-t border-[#EAEAEA] flex flex-wrap gap-2">
            {isGm ? (
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenDm();
                }}
                className="flex-1 px-3 py-2 rounded-md bg-[#B58900] text-[#FFFFFF] text-xs font-bold cursor-pointer"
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
                className="flex-1 px-3 py-2 rounded-md bg-[#E0007A] text-[#FFFFFF] text-xs font-bold cursor-pointer"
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
              className="flex-1 px-3 py-2 rounded-md bg-[#E9E9E9] text-[#111111] text-xs font-bold cursor-pointer"
            >
              Tela da Mesa (/mesa)
            </button>
          </div>
          <div className="pt-2 border-t border-[#EAEAEA]">
            {user ? (
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="w-full px-3 py-2 rounded-md border border-[#EAEAEA] text-[#D93025] hover:bg-[#FDF2F2] text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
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
                className="w-full px-3 py-2 rounded-md border border-[#EAEAEA] text-[#9B0059] hover:bg-[#FDF5F9] text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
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
