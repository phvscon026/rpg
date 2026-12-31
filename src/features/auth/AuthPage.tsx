import { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Hexagon,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  User,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';

type AuthMode = 'login' | 'signup' | 'reset';

export function AuthPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, loading, isConfigured, signIn, signUp, resetPassword } = useAuth();

  const [mode, setMode] = useState<AuthMode>('login');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const from =
    (location.state as { from?: string } | null)?.from &&
    (location.state as { from?: string }).from !== '/login'
      ? (location.state as { from: string }).from
      : '/';

  if (!loading && user) {
    return <Navigate to={from} replace />;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setSuccessMessage(null);
    setSubmitting(true);

    try {
      if (mode === 'login') {
        const res = await signIn(email, password);
        if (res.error) {
          setError(res.error);
        } else {
          navigate(from, { replace: true });
        }
      } else if (mode === 'signup') {
        if (password.length < 6) {
          setError('A senha deve ter pelo menos 6 caracteres.');
          setSubmitting(false);
          return;
        }
        const res = await signUp(email, password, displayName);
        if (res.error) {
          setError(res.error);
        } else if (res.needsEmailConfirmation) {
          setSuccessMessage(
            'Conta criada! Verifique seu e-mail para confirmar o cadastro e depois faça login.',
          );
          setMode('login');
        } else {
          navigate(from, { replace: true });
        }
      } else {
        const res = await resetPassword(email);
        if (res.error) {
          setError(res.error);
        } else {
          setSuccessMessage(
            'Enviamos um link de redefinição de senha para o seu e-mail.',
          );
        }
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-dvh bg-[#FFFFFF] text-[#111111] flex flex-col">
      {/* Barra superior limpa */}
      <header className="min-h-16 safe-pt border-b border-[#EAEAEA] px-4 sm:px-6 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="w-8 h-8 rounded-md bg-[#9B0059] text-[#FFFFFF] flex items-center justify-center relative">
            <Hexagon className="w-5 h-5 stroke-[2]" />
            <span className="absolute text-[9px] font-extrabold tabular-stat">20</span>
          </span>
          <span className="text-lg font-extrabold tracking-tight text-[#111111]">
            Mesa<span className="text-[#E0007A]">Viva</span>
          </span>
        </div>

        {!isConfigured && (
          <button
            type="button"
            onClick={() => navigate('/', { replace: true })}
            className="h-9 px-3.5 rounded-md border border-[#C4C4C4] bg-[#FFFFFF] hover:border-[#E0007A] text-xs font-bold text-[#333333] cursor-pointer"
          >
            Continuar em Modo Offline
          </button>
        )}
      </header>

      {/* Card de Autenticação */}
      <main className="flex-1 flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-lg bg-[#FFFFFF] border border-[#EAEAEA] p-6 sm:p-7 space-y-5">
          <div className="space-y-1">
            <h1 className="text-2xl font-extrabold tracking-tight text-[#111111]">
              {mode === 'login'
                ? 'Entrar no MesaViva'
                : mode === 'signup'
                  ? 'Criar sua conta'
                  : 'Recuperar senha'}
            </h1>
            <p className="text-sm text-[#767676]">
              {mode === 'login'
                ? 'Acesse suas campanhas, fichas D&D 5e e mesas em tempo real.'
                : mode === 'signup'
                  ? 'Sincronize personagens, tokens e mapas entre PC e celular.'
                  : 'Informe seu e-mail para receber o link de redefinição.'}
            </p>
          </div>

          {!isConfigured && (
            <div className="p-3 rounded-md bg-[#FDF5F9] border border-[#EEDCE6] text-xs text-[#9B0059] space-y-2">
              <div className="font-bold flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>Supabase Auth não configurado neste ambiente</span>
              </div>
              <p className="text-[#555555] leading-relaxed">
                Defina <code className="font-mono font-bold">VITE_SUPABASE_URL</code> e{' '}
                <code className="font-mono font-bold">VITE_SUPABASE_ANON_KEY</code> no arquivo{' '}
                <code className="font-mono">.env</code> (ou na Vercel) para habilitar login online.
              </p>
            </div>
          )}

          {/* Seletor Entrar / Criar conta */}
          {mode !== 'reset' && (
            <div className="grid grid-cols-2 gap-1 p-1 rounded-md bg-[#F5F5F5] border border-[#EAEAEA]">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                  setSuccessMessage(null);
                }}
                className={`h-9 rounded text-xs font-bold cursor-pointer transition-colors ${
                  mode === 'login'
                    ? 'bg-[#FFFFFF] text-[#111111] border border-[#EAEAEA]'
                    : 'text-[#555555] hover:text-[#111111]'
                }`}
              >
                Entrar
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('signup');
                  setError(null);
                  setSuccessMessage(null);
                }}
                className={`h-9 rounded text-xs font-bold cursor-pointer transition-colors ${
                  mode === 'signup'
                    ? 'bg-[#FFFFFF] text-[#111111] border border-[#EAEAEA]'
                    : 'text-[#555555] hover:text-[#111111]'
                }`}
              >
                Criar Conta
              </button>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'signup' && (
              <label className="block space-y-1">
                <span className="text-xs font-bold text-[#333333]">Nome ou Apelido na Mesa</span>
                <div className="relative">
                  <User className="w-4 h-4 text-[#767676] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Ex: Mestre Pedro"
                    className="w-full h-10 pl-9 pr-3 rounded-md border border-[#C4C4C4] text-sm text-[#111111] focus:outline-none focus:border-[#E0007A]"
                  />
                </div>
              </label>
            )}

            <label className="block space-y-1">
              <span className="text-xs font-bold text-[#333333]">E-mail</span>
              <div className="relative">
                <Mail className="w-4 h-4 text-[#767676] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="voce@exemplo.com"
                  className="w-full h-10 pl-9 pr-3 rounded-md border border-[#C4C4C4] text-sm text-[#111111] focus:outline-none focus:border-[#E0007A]"
                />
              </div>
            </label>

            {mode !== 'reset' && (
              <label className="block space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#333333]">Senha</span>
                  {mode === 'login' && (
                    <button
                      type="button"
                      onClick={() => {
                        setMode('reset');
                        setError(null);
                        setSuccessMessage(null);
                      }}
                      className="text-xs font-semibold text-[#9B0059] hover:text-[#E0007A] cursor-pointer"
                    >
                      Esqueci minha senha
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#767676] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    required
                    minLength={6}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Mínimo 6 caracteres"
                    className="w-full h-10 pl-9 pr-3 rounded-md border border-[#C4C4C4] text-sm text-[#111111] focus:outline-none focus:border-[#E0007A]"
                  />
                </div>
              </label>
            )}

            {error && (
              <div className="p-2.5 rounded-md bg-[#FDF2F2] border border-[#D93025] text-xs text-[#9B1C1C] flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {successMessage && (
              <div className="p-2.5 rounded-md bg-[#EDF7F0] border border-[#2E9E5B] text-xs text-[#1E6B3D] flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{successMessage}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || !isConfigured}
              className="w-full h-10 rounded-md bg-[#E0007A] hover:bg-[#C4006B] text-[#FFFFFF] text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 transition-colors"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <KeyRound className="w-4 h-4" />
              )}
              <span>
                {submitting
                  ? 'Aguarde...'
                  : mode === 'login'
                    ? 'Entrar'
                    : mode === 'signup'
                      ? 'Criar Conta'
                      : 'Enviar Link de Recuperação'}
              </span>
            </button>

            {mode === 'reset' && (
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                  setSuccessMessage(null);
                }}
                className="w-full text-xs font-semibold text-[#555555] hover:text-[#111111] cursor-pointer"
              >
                Voltar para o login
              </button>
            )}
          </form>
        </div>
      </main>
    </div>
  );
}
