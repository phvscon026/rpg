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
          setSuccessMessage('Enviamos um link de redefinição de senha para o seu e-mail.');
        }
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-dvh bg-canvas text-ink flex flex-col">
      {/* Barra superior limpa */}
      <header className="min-h-16 safe-pt border-b border-subtle bg-surface px-4 sm:px-6 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="w-8 h-8 rounded-md bg-accent text-accent-contrast flex items-center justify-center relative">
            <Hexagon className="w-5 h-5 stroke-[2]" />
            <span className="absolute text-[9px] font-extrabold tabular-stat">20</span>
          </span>
          <span className="text-lg font-extrabold tracking-tight text-ink">
            Projeto<span className="text-accent">RPG</span>
          </span>
        </div>

        {!isConfigured && (
          <button
            type="button"
            onClick={() => navigate('/', { replace: true })}
            className="h-9 px-3.5 rounded-md border border-strong bg-surface hover:border-accent text-xs font-bold text-ink cursor-pointer"
          >
            Continuar em Modo Offline
          </button>
        )}
      </header>

      {/* Card de Autenticação */}
      <main className="flex-1 flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-lg bg-surface border border-subtle p-6 sm:p-7 space-y-5">
          <div className="space-y-1">
            <h1 className="text-2xl font-extrabold tracking-tight text-ink">
              {mode === 'login'
                ? 'Entrar no ProjetoRPG'
                : mode === 'signup'
                  ? 'Criar sua conta'
                  : 'Recuperar senha'}
            </h1>
            <p className="text-sm text-ink-secondary">
              {mode === 'login'
                ? 'Acesse suas campanhas, fichas D&D 5e e mesas em tempo real.'
                : mode === 'signup'
                  ? 'Sincronize personagens, tokens e mapas entre PC e celular.'
                  : 'Informe seu e-mail para receber o link de redefinição.'}
            </p>
          </div>

          {!isConfigured && (
            <div className="p-3 rounded-md bg-accent-soft border border-accent-border text-xs text-accent-text space-y-2">
              <div className="font-bold flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>Supabase Auth não configurado neste ambiente</span>
              </div>
              <p className="text-ink-secondary leading-relaxed">
                Defina <code className="font-mono font-bold">VITE_SUPABASE_URL</code> e{' '}
                <code className="font-mono font-bold">VITE_SUPABASE_ANON_KEY</code> no arquivo{' '}
                <code className="font-mono">.env</code> (ou na Vercel) para habilitar login online.
              </p>
            </div>
          )}

          {/* Seletor Entrar / Criar conta */}
          {mode !== 'reset' && (
            <div className="grid grid-cols-2 gap-1 p-1 rounded-md bg-inset border border-subtle">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                  setSuccessMessage(null);
                }}
                className={`h-9 rounded text-xs font-bold cursor-pointer transition-colors ${
                  mode === 'login'
                    ? 'bg-surface text-ink border border-strong'
                    : 'text-ink-secondary hover:text-ink'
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
                    ? 'bg-surface text-ink border border-strong'
                    : 'text-ink-secondary hover:text-ink'
                }`}
              >
                Criar Conta
              </button>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'signup' && (
              <label className="block space-y-1">
                <span className="text-xs font-bold text-ink-secondary">
                  Nome ou Apelido na Mesa
                </span>
                <div className="relative">
                  <User className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Ex: Mestre Pedro"
                    className="w-full h-10 pl-9 pr-3 rounded-md bg-inset border border-strong text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent"
                  />
                </div>
              </label>
            )}

            <label className="block space-y-1">
              <span className="text-xs font-bold text-ink-secondary">E-mail</span>
              <div className="relative">
                <Mail className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="voce@exemplo.com"
                  className="w-full h-10 pl-9 pr-3 rounded-md bg-inset border border-strong text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent"
                />
              </div>
            </label>

            {mode !== 'reset' && (
              <label className="block space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-ink-secondary">Senha</span>
                  {mode === 'login' && (
                    <button
                      type="button"
                      onClick={() => {
                        setMode('reset');
                        setError(null);
                        setSuccessMessage(null);
                      }}
                      className="text-xs font-semibold text-accent hover:text-accent-hover cursor-pointer"
                    >
                      Esqueci minha senha
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    required
                    minLength={6}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Mínimo 6 caracteres"
                    className="w-full h-10 pl-9 pr-3 rounded-md bg-inset border border-strong text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent"
                  />
                </div>
              </label>
            )}

            {error && (
              <div className="p-2.5 rounded-md bg-crimson-soft border border-crimson text-xs text-[var(--danger-text)] flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {successMessage && (
              <div className="p-2.5 rounded-md bg-verdigris-soft border border-verdigris text-xs text-[var(--success-text)] flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{successMessage}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || !isConfigured}
              className="w-full h-10 rounded-md bg-accent hover:bg-accent-hover text-accent-contrast text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 transition-colors"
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
                className="w-full text-xs font-semibold text-ink-secondary hover:text-ink cursor-pointer"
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
