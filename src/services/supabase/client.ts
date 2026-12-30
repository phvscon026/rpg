import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const rawUrl =
  typeof import.meta !== 'undefined' && import.meta.env?.VITE_SUPABASE_URL
    ? String(import.meta.env.VITE_SUPABASE_URL).trim()
    : '';

const rawAnonKey =
  typeof import.meta !== 'undefined' && import.meta.env?.VITE_SUPABASE_ANON_KEY
    ? String(import.meta.env.VITE_SUPABASE_ANON_KEY).trim()
    : '';

export const SUPABASE_URL = rawUrl.replace(/\/+$/, '');
export const SUPABASE_ANON_KEY = rawAnonKey;
export const isSupabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

let clientInstance: SupabaseClient | null = null;

if (isSupabaseConfigured) {
  clientInstance = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    realtime: {
      params: {
        eventsPerSecond: 15,
      },
    },
  });
}

export const supabase: SupabaseClient | null = clientInstance;

export function getSupabase(): SupabaseClient {
  if (!clientInstance) {
    throw new Error(
      'Supabase não configurado. Defina VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY no arquivo .env ou nas variáveis de ambiente da Vercel.',
    );
  }
  return clientInstance;
}

export function formatSupabaseError(err: unknown, fallback: string): string {
  if (!isSupabaseConfigured) {
    return 'Supabase não configurado. Cadastre VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY no .env (ou na Vercel) para usar sessões online.';
  }
  if (err && typeof err === 'object' && 'message' in err) {
    const msg = String((err as { message?: unknown }).message || '').trim();
    if (msg) return msg;
  }
  return err instanceof Error ? err.message : fallback;
}
