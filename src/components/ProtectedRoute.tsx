import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';

interface ProtectedRouteProps {
  children: ReactNode;
}

/**
 * Protege rotas privadas exigindo autenticação via Supabase Auth quando
 * `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` estão configuradas.
 * Em modo offline local (sem Supabase configurado), permite acesso normalmente.
 */
export function ProtectedRoute({ children }: ProtectedRouteProps) {
  const { user, loading, isConfigured } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="min-h-screen bg-[#FFFFFF] text-[#555555] flex items-center justify-center gap-2 text-sm font-semibold">
        <Loader2 className="w-4 h-4 animate-spin text-[#E0007A]" />
        <span>Verificando sessão...</span>
      </div>
    );
  }

  if (isConfigured && !user) {
    const redirectTo = `${location.pathname}${location.search}`;
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: redirectTo }}
      />
    );
  }

  return <>{children}</>;
}
