-- =============================================================================
-- MesaViva RPG — sync_all.sql — SINCRONIZAÇÃO TOTAL (frontend ↔ banco)
-- =============================================================================
-- Script 100% IDEMPOTENTE: pode ser colado e executado do início ao fim no
-- SQL Editor do Supabase (https://supabase.com/dashboard) em um banco já
-- populado, sem erro e sem perda de dados. NÃO executa DROP TABLE e não apaga
-- dados existentes.
--
-- Origem: consolidação completa de supabase/schema.sql + todos os patches
-- históricos (patch_map_rpcs, fix_live_map_rpc, fix_delete_map_rpc,
-- patch_auto_maps, patch_fix_permissions, patch_remove_pdfs,
-- patch_player_tokens), que agora vivem em supabase/archive/ e são
-- SUBSTITUÍDOS por este arquivo.
--
-- Ordem de execução (rígida):
--   1) Extensão pgcrypto
--   2) Tabelas (CREATE TABLE IF NOT EXISTS) + triggers + migração bcrypt
--   3) Colunas adicionadas ao longo do projeto (ALTER TABLE ADD COLUMN IF NOT EXISTS)
--   4) Varredura mestra de TODOS os overloads antigos via pg_proc
--      (incluindo a deprecada set_live_campaign_map — removida sem recriação)
--   5) Funções: helpers + TODAS as RPCs chamadas pelo frontend
--      (SECURITY DEFINER + SET search_path = public[, extensions], pg_temp)
--   6) Sessões: REVOKE total + RLS + políticas limpas (zero SELECT direto)
--   7) GRANTs: schema, tabelas, colunas e EXECUTE explícito por RPC
--   8) Storage: bucket mesaviva-files + políticas SELECT/INSERT/UPDATE/DELETE
--   9) Realtime: publicação idempotente + REPLICA IDENTITY FULL
--  10) NOTIFY pgrst, 'reload schema' (sempre por último)
-- =============================================================================


-- =============================================================================
-- PASSO 1 — EXTENSÃO
-- =============================================================================
-- pgcrypto: gen_random_bytes (gm_token/código de mesa), crypt/gen_salt (bcrypt
-- do gm_token) e gen_random_uuid.
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;


-- =============================================================================
-- PASSO 2 — TABELAS (nunca DROP TABLE; apenas CREATE IF NOT EXISTS)
-- =============================================================================

-- 2.0 Função de trigger para updated_at automático (criada antes das tabelas
--     porque os triggers abaixo a referenciam).
CREATE OR REPLACE FUNCTION public.mesaviva_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- 2.1 Perfis de Usuário (sincronizados com auth.users via trigger)
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name text NOT NULL DEFAULT '',
  avatar_url text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.mesaviva_set_updated_at();

-- Trigger de criação de perfil em novos usuários (SECURITY DEFINER).
CREATE OR REPLACE FUNCTION public.mesaviva_handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO public.profiles (id, display_name)
  VALUES (
    NEW.id,
    COALESCE(NULLIF(trim(NEW.raw_user_meta_data->>'display_name'), ''), split_part(COALESCE(NEW.email, ''), '@', 1), 'Aventureiro')
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.mesaviva_handle_new_user();

-- 2.2 Campanhas
CREATE TABLE IF NOT EXISTS public.campaigns (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  owner_id uuid REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  name text NOT NULL,
  system text NOT NULL DEFAULT 'D&D 5e',
  description text NOT NULL DEFAULT '',
  active_map_id text,
  is_map_live boolean NOT NULL DEFAULT false,
  initiative_state jsonb NOT NULL DEFAULT '{}'::jsonb,
  meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_campaigns_owner_id ON public.campaigns(owner_id);

DROP TRIGGER IF EXISTS trg_campaigns_updated_at ON public.campaigns;
CREATE TRIGGER trg_campaigns_updated_at
  BEFORE UPDATE ON public.campaigns
  FOR EACH ROW EXECUTE FUNCTION public.mesaviva_set_updated_at();

-- 2.3 Sessões Ativas (Mestre <-> Jogadores via Código de Sala)
-- ATENÇÃO: gm_token NUNCA é exposto via SELECT direto; apenas via RPCs SECURITY DEFINER.
CREATE TABLE IF NOT EXISTS public.sessions (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  campaign_id text NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
  code text NOT NULL UNIQUE,
  gm_token text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_sessions_campaign_id ON public.sessions(campaign_id);
CREATE INDEX IF NOT EXISTS idx_sessions_active_code ON public.sessions(code) WHERE is_active = true;

-- 2.3.1 Registro de tentativas de entrada em mesa (AppSec SEC-08/SEC-10: rate limiting)
-- Nunca é exposto a anon/authenticated; lido/escrito apenas pelas RPCs SECURITY DEFINER.
CREATE TABLE IF NOT EXISTS public.session_join_attempts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid,
  code text NOT NULL DEFAULT '',
  success boolean NOT NULL DEFAULT false,
  attempted_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_session_join_attempts_user
  ON public.session_join_attempts(user_id, attempted_at DESC);

-- 2.4 Personagens (preserva o mesmo id do Modo Offline para upsert bidirecional)
CREATE TABLE IF NOT EXISTS public.characters (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  owner_id uuid REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid(),
  campaign_id text REFERENCES public.campaigns(id) ON DELETE SET NULL,
  name text NOT NULL DEFAULT 'Personagem',
  race text NOT NULL DEFAULT 'Humano',
  class_name text NOT NULL DEFAULT 'Guerreiro',
  level integer NOT NULL DEFAULT 1,
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  notes jsonb NOT NULL DEFAULT '[]'::jsonb,
  avatar_url text NOT NULL DEFAULT '',
  avatar_path text NOT NULL DEFAULT '',
  token_url text NOT NULL DEFAULT '',
  token_path text NOT NULL DEFAULT '',
  portrait_url text NOT NULL DEFAULT '',
  portrait_path text NOT NULL DEFAULT '',
  symbol_url text NOT NULL DEFAULT '',
  symbol_path text NOT NULL DEFAULT '',
  pdf_sheet_url text NOT NULL DEFAULT '',
  pdf_sheet_path text NOT NULL DEFAULT '',
  pdf_sheet_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_characters_owner_id ON public.characters(owner_id);
CREATE INDEX IF NOT EXISTS idx_characters_campaign_id ON public.characters(campaign_id);
CREATE INDEX IF NOT EXISTS idx_characters_updated_at ON public.characters(updated_at DESC);

DROP TRIGGER IF EXISTS trg_characters_updated_at ON public.characters;
CREATE TRIGGER trg_characters_updated_at
  BEFORE UPDATE ON public.characters
  FOR EACH ROW EXECUTE FUNCTION public.mesaviva_set_updated_at();

-- 2.5 Monstros do Bestiário
CREATE TABLE IF NOT EXISTS public.monsters (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  campaign_id text NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
  name text NOT NULL,
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  token_url text NOT NULL DEFAULT '',
  token_path text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_monsters_campaign_id ON public.monsters(campaign_id);

DROP TRIGGER IF EXISTS trg_monsters_updated_at ON public.monsters;
CREATE TRIGGER trg_monsters_updated_at
  BEFORE UPDATE ON public.monsters
  FOR EACH ROW EXECUTE FUNCTION public.mesaviva_set_updated_at();

-- 2.6 Mapas Táticos (tokens, grid, desenhos, névoa — zero Base64, apenas URLs/paths do Storage)
CREATE TABLE IF NOT EXISTS public.maps (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  campaign_id text NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
  name text NOT NULL DEFAULT 'Mapa Tático',
  image_url text NOT NULL DEFAULT '',
  image_path text NOT NULL DEFAULT '',
  fog_url text NOT NULL DEFAULT '',
  fog_path text NOT NULL DEFAULT '',
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_maps_campaign_id ON public.maps(campaign_id);

DROP TRIGGER IF EXISTS trg_maps_updated_at ON public.maps;
CREATE TRIGGER trg_maps_updated_at
  BEFORE UPDATE ON public.maps
  FOR EACH ROW EXECUTE FUNCTION public.mesaviva_set_updated_at();

-- 2.7 Livros e PDFs Compartilhados da Sessão / Campanha
CREATE TABLE IF NOT EXISTS public.rulebooks (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  campaign_id text NOT NULL REFERENCES public.campaigns(id) ON DELETE CASCADE,
  session_code text NOT NULL DEFAULT '',
  title text NOT NULL,
  file_name text NOT NULL,
  file_url text NOT NULL,
  file_path text NOT NULL,
  uploaded_by text NOT NULL DEFAULT 'Mesa',
  bookmarks jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.rulebooks
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DROP TRIGGER IF EXISTS trg_rulebooks_updated_at ON public.rulebooks;
CREATE TRIGGER trg_rulebooks_updated_at
  BEFORE UPDATE ON public.rulebooks
  FOR EACH ROW EXECUTE FUNCTION public.mesaviva_set_updated_at();

CREATE INDEX IF NOT EXISTS idx_rulebooks_campaign_id ON public.rulebooks(campaign_id);
CREATE INDEX IF NOT EXISTS idx_rulebooks_session_code ON public.rulebooks(session_code);

-- 2.8 Migração idempotente (AppSec SEC-07): converte gm_token legados em texto
-- puro (48 chars hex) para hash bcrypt. Tokens já hasheados NÃO são tocados
-- (a regex reconhece o formato bcrypt $2a$/$2b$/$2y$). Pode ser reexecutado
-- quantas vezes quiser sem efeito colateral.
UPDATE public.sessions
SET gm_token = extensions.crypt(gm_token, extensions.gen_salt('bf'))
WHERE gm_token !~ '^\$2[aby]\$\d{2}\$';


-- =============================================================================
-- PASSO 3 — COLUNAS ADICIONADAS AO LONGO DO PROJETO
-- =============================================================================
-- Bancos criados por versões antigas do schema não recebem colunas novas via
-- CREATE TABLE IF NOT EXISTS (a tabela já existe). Estes ALTERs garantem que
-- TODAS as colunas usadas pelo frontend existam, em qualquer banco.

-- 3.1 campaigns
ALTER TABLE public.campaigns
  ADD COLUMN IF NOT EXISTS owner_id uuid REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid();
ALTER TABLE public.campaigns
  ADD COLUMN IF NOT EXISTS active_map_id text;
ALTER TABLE public.campaigns
  ADD COLUMN IF NOT EXISTS is_map_live boolean NOT NULL DEFAULT false;
ALTER TABLE public.campaigns
  ADD COLUMN IF NOT EXISTS initiative_state jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.campaigns
  ADD COLUMN IF NOT EXISTS meta jsonb NOT NULL DEFAULT '{}'::jsonb;

-- 3.2 sessions
ALTER TABLE public.sessions
  ADD COLUMN IF NOT EXISTS ended_at timestamptz;

-- 3.3 characters (fichas, tokens, retratos, símbolos e PDFs da ficha)
ALTER TABLE public.characters
  ADD COLUMN IF NOT EXISTS owner_id uuid REFERENCES auth.users(id) ON DELETE SET NULL DEFAULT auth.uid();
ALTER TABLE public.characters
  ADD COLUMN IF NOT EXISTS race text NOT NULL DEFAULT 'Humano';
ALTER TABLE public.characters
  ADD COLUMN IF NOT EXISTS class_name text NOT NULL DEFAULT 'Guerreiro';
ALTER TABLE public.characters
  ADD COLUMN IF NOT EXISTS level integer NOT NULL DEFAULT 1;
ALTER TABLE public.characters
  ADD COLUMN IF NOT EXISTS data jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.characters
  ADD COLUMN IF NOT EXISTS notes jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.characters
  ADD COLUMN IF NOT EXISTS avatar_url text NOT NULL DEFAULT '';
ALTER TABLE public.characters
  ADD COLUMN IF NOT EXISTS avatar_path text NOT NULL DEFAULT '';
ALTER TABLE public.characters
  ADD COLUMN IF NOT EXISTS token_url text NOT NULL DEFAULT '';
ALTER TABLE public.characters
  ADD COLUMN IF NOT EXISTS token_path text NOT NULL DEFAULT '';
ALTER TABLE public.characters
  ADD COLUMN IF NOT EXISTS portrait_url text NOT NULL DEFAULT '';
ALTER TABLE public.characters
  ADD COLUMN IF NOT EXISTS portrait_path text NOT NULL DEFAULT '';
ALTER TABLE public.characters
  ADD COLUMN IF NOT EXISTS symbol_url text NOT NULL DEFAULT '';
ALTER TABLE public.characters
  ADD COLUMN IF NOT EXISTS symbol_path text NOT NULL DEFAULT '';
ALTER TABLE public.characters
  ADD COLUMN IF NOT EXISTS pdf_sheet_url text NOT NULL DEFAULT '';
ALTER TABLE public.characters
  ADD COLUMN IF NOT EXISTS pdf_sheet_path text NOT NULL DEFAULT '';
ALTER TABLE public.characters
  ADD COLUMN IF NOT EXISTS pdf_sheet_name text NOT NULL DEFAULT '';

-- 3.4 monsters
ALTER TABLE public.monsters
  ADD COLUMN IF NOT EXISTS data jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.monsters
  ADD COLUMN IF NOT EXISTS token_url text NOT NULL DEFAULT '';
ALTER TABLE public.monsters
  ADD COLUMN IF NOT EXISTS token_path text NOT NULL DEFAULT '';

-- 3.5 maps (caminhos do Storage — zero Base64 no banco)
ALTER TABLE public.maps
  ADD COLUMN IF NOT EXISTS name text NOT NULL DEFAULT 'Mapa Tático';
ALTER TABLE public.maps
  ADD COLUMN IF NOT EXISTS image_url text NOT NULL DEFAULT '';
ALTER TABLE public.maps
  ADD COLUMN IF NOT EXISTS image_path text NOT NULL DEFAULT '';
ALTER TABLE public.maps
  ADD COLUMN IF NOT EXISTS fog_url text NOT NULL DEFAULT '';
ALTER TABLE public.maps
  ADD COLUMN IF NOT EXISTS fog_path text NOT NULL DEFAULT '';
ALTER TABLE public.maps
  ADD COLUMN IF NOT EXISTS data jsonb NOT NULL DEFAULT '{}'::jsonb;

-- 3.6 rulebooks
ALTER TABLE public.rulebooks
  ADD COLUMN IF NOT EXISTS session_code text NOT NULL DEFAULT '';
ALTER TABLE public.rulebooks
  ADD COLUMN IF NOT EXISTS uploaded_by text NOT NULL DEFAULT 'Mesa';
ALTER TABLE public.rulebooks
  ADD COLUMN IF NOT EXISTS bookmarks jsonb NOT NULL DEFAULT '[]'::jsonb;


-- =============================================================================
-- PASSO 4 — VARREDURA MESTRA DE OVERLOADS ANTIGOS (pg_proc)
-- =============================================================================
-- Remove TODAS as sobrecargas antigas (uuid/text/mistas) de TODAS as funções
-- do projeto — incluindo a deprecada set_live_campaign_map (o frontend usa
-- set_active_campaign_map; esta NÃO é recriada) — eliminando o erro
-- "Could not find the function ... in the schema cache" e conflitos de
-- overload no PostgREST.
--
-- Regras de segurança da varredura:
--   * Funções de trigger (mesaviva_set_updated_at, mesaviva_handle_new_user)
--     são EXCLUÍDAS: DROP em função de trigger derruba o trigger por cascata.
--     Elas são atualizadas apenas via CREATE OR REPLACE no Passo 5.
--   * Se alguma função ainda for referenciada (ex.: políticas RLS antigas que
--     chamam has_active_session), o DROP falha com 2BP01 e o EXCEPTION abaixo
--     engole o erro — o CREATE OR REPLACE do Passo 5 atualiza o corpo em
--     loco, preservando a referência. O script NUNCA aborta no meio.
--   * Chamadores são derrubados antes dos helpers (ORDER BY) para liberar
--     dependências dentro da mesma varredura.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
        -- RPCs de sessão (chamadas pelo frontend em src/services/supabase/sessions.ts)
        'create_table_session',
        'join_table_session',
        'validate_gm_token',
        'end_table_session',
        'remove_character_as_gm',
        'delete_campaign_complete',
        -- RPCs de mapa/tokens (chamadas pelo frontend em src/services/supabase/sync.ts)
        'save_map_as_gm',
        'delete_campaign_map',
        'set_active_campaign_map',
        'move_own_token',
        'upsert_player_token',
        'delete_player_token',
        -- RPCs de rulebooks
        'add_session_rulebook',
        'delete_session_rulebook',
        -- Deprecada: removida e NUNCA recriada (frontend usa set_active_campaign_map)
        'set_live_campaign_map',
        -- Helpers internos (derrubados por último)
        'mesaviva_generate_room_code',
        'mesaviva_is_gm_authorized',
        'has_active_session',
        'is_session_code_active',
        'get_session_public_status'
      )
    ORDER BY
      CASE WHEN p.proname IN (
        'mesaviva_generate_room_code',
        'mesaviva_is_gm_authorized',
        'has_active_session',
        'is_session_code_active',
        'get_session_public_status'
      ) THEN 1 ELSE 0 END
  LOOP
    BEGIN
      EXECUTE 'DROP FUNCTION IF EXISTS ' || r.sig;
    EXCEPTION WHEN dependent_objects_still_exist THEN
      -- Ainda referenciada (política/trigger antigo): será atualizada em loco
      -- pelo CREATE OR REPLACE do Passo 5. Nunca aborta o script.
      NULL;
    END;
  END LOOP;
END;
$$;


-- =============================================================================
-- PASSO 5 — FUNÇÕES: HELPERS + TODAS AS RPCs DO FRONTEND
-- =============================================================================
-- Todas as funções SECURITY DEFINER usam SET search_path = public[, extensions], pg_temp.

-- ---------------------------------------------------------------------------
-- 5.1 Helpers usados DENTRO das políticas RLS (evitam SELECT direto em sessions)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.has_active_session(p_campaign_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.sessions s
    WHERE s.campaign_id = p_campaign_id
      AND s.is_active = true
  );
$$;

CREATE OR REPLACE FUNCTION public.is_session_code_active(p_campaign_id text, p_code text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.sessions s
    WHERE s.campaign_id = p_campaign_id
      AND s.code = upper(regexp_replace(COALESCE(p_code, ''), '[^A-Za-z0-9]', '', 'g'))
      AND s.is_active = true
  );
$$;

-- AppSec (SEC-21): NUNCA é chamada pelo frontend (verificado em src/). O GRANT
-- para anon foi REMOVIDO para eliminar o oráculo de validação de código de mesa
-- sem rate limiting; mantida apenas para authenticated (uso interno futuro).
CREATE OR REPLACE FUNCTION public.get_session_public_status(p_campaign_id text, p_code text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_clean text := upper(regexp_replace(COALESCE(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_row record;
BEGIN
  SELECT s.id AS session_id, s.is_active, s.code
  INTO v_row
  FROM public.sessions s
  WHERE s.campaign_id = p_campaign_id
    AND s.code = v_clean
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('session_id', NULL, 'is_active', false, 'code', v_clean);
  END IF;

  RETURN jsonb_build_object(
    'session_id', v_row.session_id,
    'is_active', v_row.is_active,
    'code', v_row.code
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 5.2 Helper interno de autorização de Mestre (gm_token OU posse da campanha)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mesaviva_is_gm_authorized(
  p_campaign_id text,
  p_gm_token text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_campaign_id IS NULL OR length(trim(p_campaign_id)) = 0 THEN
    RETURN false;
  END IF;

  -- AppSec (SEC-07): comparação contra o hash bcrypt armazenado
  IF p_gm_token IS NOT NULL AND length(trim(p_gm_token)) > 0 THEN
    IF EXISTS (
      SELECT 1
      FROM public.sessions
      WHERE campaign_id = p_campaign_id
        AND gm_token = extensions.crypt(p_gm_token, gm_token)
        AND is_active = true
    ) THEN
      RETURN true;
    END IF;
  END IF;

  -- Permite ao dono autenticado preparar mapas em Ferramentas antes de abrir sessão
  IF auth.uid() IS NOT NULL THEN
    IF EXISTS (
      SELECT 1
      FROM public.campaigns
      WHERE id = p_campaign_id
        AND (owner_id = auth.uid() OR owner_id IS NULL)
    ) THEN
      RETURN true;
    END IF;
  END IF;

  RETURN false;
END;
$$;

-- ---------------------------------------------------------------------------
-- 5.3 Helper interno: gera código de 6 caracteres sem ambíguos (sem 0/O/1/I)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mesaviva_generate_room_code()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  alphabet CONSTANT text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  candidate text;
  bytes bytea;
  i integer;
  tries integer := 0;
BEGIN
  LOOP
    tries := tries + 1;
    IF tries > 30 THEN
      RAISE EXCEPTION 'Não foi possível gerar código de mesa único.';
    END IF;
    bytes := extensions.gen_random_bytes(6);
    candidate := '';
    FOR i IN 0..5 LOOP
      candidate := candidate || substr(alphabet, (get_byte(bytes, i) % length(alphabet)) + 1, 1);
    END LOOP;
    IF NOT EXISTS (SELECT 1 FROM public.sessions WHERE code = candidate) THEN
      RETURN candidate;
    END IF;
  END LOOP;
END;
$$;

-- ---------------------------------------------------------------------------
-- 5.4 RPCs de sessão (src/services/supabase/sessions.ts)
-- ---------------------------------------------------------------------------

-- 5.4.1 Criar sessão de mesa como Mestre
CREATE OR REPLACE FUNCTION public.create_table_session(
  p_campaign_id text,
  p_campaign_name text DEFAULT 'Nova Campanha',
  p_campaign_system text DEFAULT 'D&D 5e'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_campaign_name text;
  v_code text;
  v_gm_token text;
  v_session_id text;
BEGIN
  IF p_campaign_id IS NULL OR length(trim(p_campaign_id)) = 0 THEN
    RAISE EXCEPTION 'campaign_id é obrigatório.';
  END IF;

  -- AppSec (SEC-01): apenas o dono da campanha (ou campanha órfã sem dono)
  -- pode iniciar uma sessão. Bloqueia tomada de mesa alheia (IDOR/BOLA).
  IF EXISTS (
    SELECT 1 FROM public.campaigns c
    WHERE c.id = p_campaign_id
      AND c.owner_id IS NOT NULL
      AND c.owner_id <> auth.uid()
  ) THEN
    RAISE EXCEPTION 'Acesso negado: apenas o dono da campanha pode iniciar a sessão.';
  END IF;

  INSERT INTO public.campaigns (id, owner_id, name, system)
  VALUES (
    p_campaign_id,
    auth.uid(),
    COALESCE(NULLIF(trim(p_campaign_name), ''), 'Nova Campanha'),
    COALESCE(NULLIF(trim(p_campaign_system), ''), 'D&D 5e')
  )
  ON CONFLICT (id) DO UPDATE
    SET name = COALESCE(NULLIF(trim(EXCLUDED.name), ''), public.campaigns.name),
        owner_id = COALESCE(public.campaigns.owner_id, auth.uid()),
        updated_at = now()
  RETURNING name INTO v_campaign_name;

  v_code := public.mesaviva_generate_room_code();
  -- AppSec (SEC-07): token gerado com entropia criptográfica (24 bytes) e
  -- ARMAZENADO COMO HASH (bcrypt via pgcrypto). O token em texto puro é
  -- retornado UMA única vez, apenas para o criador da sessão.
  v_gm_token := encode(extensions.gen_random_bytes(24), 'hex');
  v_session_id := gen_random_uuid()::text;

  INSERT INTO public.sessions (id, campaign_id, code, gm_token, is_active)
  VALUES (
    v_session_id,
    p_campaign_id,
    v_code,
    extensions.crypt(v_gm_token, extensions.gen_salt('bf')),
    true
  );

  RETURN jsonb_build_object(
    'session_id', v_session_id,
    'code', v_code,
    'formatted_code', substr(v_code, 1, 3) || '-' || substr(v_code, 4, 3),
    'campaign_id', p_campaign_id,
    'campaign_name', v_campaign_name,
    'gm_token', v_gm_token
  );
END;
$$;

-- 5.4.2 Entrar na sessão como Jogador (NUNCA retorna gm_token)
CREATE OR REPLACE FUNCTION public.join_table_session(p_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_clean text;
  v_row record;
  v_recent_failures integer;
BEGIN
  v_clean := upper(regexp_replace(COALESCE(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  IF length(v_clean) < 4 THEN
    RETURN NULL;
  END IF;

  -- AppSec (SEC-08/SEC-10): rate limiting — máx. 15 tentativas falhas/hora/usuário
  -- contra enumeração/força bruta de códigos de mesa.
  SELECT count(*) INTO v_recent_failures
  FROM public.session_join_attempts
  WHERE user_id = auth.uid()
    AND success = false
    AND attempted_at > now() - interval '1 hour';

  IF v_recent_failures >= 15 THEN
    RAISE EXCEPTION 'Muitas tentativas de entrada. Aguarde antes de tentar novamente.';
  END IF;

  -- Limpeza oportunista de registros antigos (> 1 dia)
  DELETE FROM public.session_join_attempts
  WHERE attempted_at < now() - interval '1 day';

  SELECT
    s.id AS session_id,
    s.code,
    s.campaign_id,
    c.name AS campaign_name
  INTO v_row
  FROM public.sessions s
  JOIN public.campaigns c ON c.id = s.campaign_id
  WHERE s.code = v_clean
    AND s.is_active = true
  LIMIT 1;

  IF NOT FOUND THEN
    INSERT INTO public.session_join_attempts (user_id, code, success)
    VALUES (auth.uid(), v_clean, false);
    RETURN NULL;
  END IF;

  INSERT INTO public.session_join_attempts (user_id, code, success)
  VALUES (auth.uid(), v_clean, true);

  RETURN jsonb_build_object(
    'session_id', v_row.session_id,
    'code', v_row.code,
    'formatted_code', substr(v_row.code, 1, 3) || '-' || substr(v_row.code, 4, 3),
    'campaign_id', v_row.campaign_id,
    'campaign_name', v_row.campaign_name
  );
END;
$$;

-- 5.4.3 Validar gm_token (guarda de rota do Escudo do Mestre)
CREATE OR REPLACE FUNCTION public.validate_gm_token(
  p_session_id text,
  p_gm_token text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_session_id IS NULL OR p_gm_token IS NULL THEN
    RETURN false;
  END IF;

  -- AppSec (SEC-07): comparação contra o hash bcrypt armazenado
  RETURN EXISTS (
    SELECT 1
    FROM public.sessions
    WHERE id = p_session_id
      AND gm_token = extensions.crypt(p_gm_token, gm_token)
      AND is_active = true
  );
END;
$$;

-- 5.4.4 Encerrar sessão como Mestre
CREATE OR REPLACE FUNCTION public.end_table_session(
  p_code text,
  p_gm_token text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_clean text;
  v_updated integer;
BEGIN
  v_clean := upper(regexp_replace(COALESCE(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  -- AppSec (SEC-07): comparação contra o hash bcrypt armazenado
  UPDATE public.sessions
  SET is_active = false,
      ended_at = now()
  WHERE code = v_clean
    AND gm_token = extensions.crypt(p_gm_token, gm_token)
    AND is_active = true;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated > 0;
END;
$$;

-- 5.4.5 Remover personagem da campanha como Mestre (retorna storage_paths para limpeza física)
CREATE OR REPLACE FUNCTION public.remove_character_as_gm(
  p_campaign_id text,
  p_character_id text,
  p_gm_token text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_authorized boolean;
  v_char record;
  v_paths text[] := ARRAY[]::text[];
BEGIN
  -- AppSec (SEC-07): comparação contra o hash bcrypt armazenado
  SELECT EXISTS (
    SELECT 1
    FROM public.sessions
    WHERE campaign_id = p_campaign_id
      AND gm_token = extensions.crypt(p_gm_token, gm_token)
      AND is_active = true
  ) INTO v_authorized;

  IF NOT v_authorized THEN
    RAISE EXCEPTION 'Acesso negado: apenas o Mestre da sessão pode remover personagens.';
  END IF;

  SELECT avatar_path, token_path, portrait_path, symbol_path, pdf_sheet_path
  INTO v_char
  FROM public.characters
  WHERE id = p_character_id
    AND campaign_id = p_campaign_id;

  IF FOUND THEN
    IF NULLIF(v_char.avatar_path, '') IS NOT NULL THEN v_paths := array_append(v_paths, v_char.avatar_path); END IF;
    IF NULLIF(v_char.token_path, '') IS NOT NULL THEN v_paths := array_append(v_paths, v_char.token_path); END IF;
    IF NULLIF(v_char.portrait_path, '') IS NOT NULL THEN v_paths := array_append(v_paths, v_char.portrait_path); END IF;
    IF NULLIF(v_char.symbol_path, '') IS NOT NULL THEN v_paths := array_append(v_paths, v_char.symbol_path); END IF;
    IF NULLIF(v_char.pdf_sheet_path, '') IS NOT NULL THEN v_paths := array_append(v_paths, v_char.pdf_sheet_path); END IF;
  END IF;

  DELETE FROM public.characters
  WHERE id = p_character_id
    AND campaign_id = p_campaign_id;

  -- Remove tokens vinculados a esse personagem nos mapas da campanha
  UPDATE public.maps
  SET data = jsonb_set(
        data,
        '{tokens}',
        COALESCE(
          (
            SELECT jsonb_agg(tok)
            FROM jsonb_array_elements(COALESCE(data->'tokens', '[]'::jsonb)) AS tok
            WHERE COALESCE(tok->>'sourceId', '') <> p_character_id
          ),
          '[]'::jsonb
        ),
        true
      ),
      updated_at = now()
  WHERE campaign_id = p_campaign_id
    AND data ? 'tokens';

  -- AppSec (SEC-05): o próprio RPC remove os arquivos do Storage (contexto
  -- SECURITY DEFINER), permitindo que a política de DELETE de storage.objects
  -- exija dono. Falha aqui NÃO derruba a remoção do personagem (o client ainda
  -- tenta deleteAssets como fallback best-effort).
  IF array_length(v_paths, 1) > 0 THEN
    BEGIN
      DELETE FROM storage.objects
      WHERE bucket_id = 'mesaviva-files'
        AND name = ANY(v_paths);
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  RETURN jsonb_build_object(
    'deleted_character_id', p_character_id,
    'storage_paths', to_jsonb(v_paths)
  );
END;
$$;

-- 5.4.6 Excluir campanha completa e retornar storage_paths exclusivos para limpeza no Storage
CREATE OR REPLACE FUNCTION public.delete_campaign_complete(
  p_campaign_id text,
  p_gm_token text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_has_active_session boolean;
  v_authorized boolean := false;
  v_paths text[] := ARRAY[]::text[];
BEGIN
  -- AppSec (SEC-02): autorização OBRIGATÓRIA e sem bypass.
  --  - Com sessão ativa: exige gm_token válido (NULL não pula mais a checagem).
  --  - Sem sessão ativa: exige que o chamador seja o dono da campanha.
  SELECT EXISTS (
    SELECT 1 FROM public.sessions
    WHERE campaign_id = p_campaign_id AND is_active = true
  ) INTO v_has_active_session;

  IF v_has_active_session THEN
    IF p_gm_token IS NULL OR length(trim(p_gm_token)) = 0 THEN
      RAISE EXCEPTION 'Acesso negado: campanha com sessão ativa exige o token de Mestre.';
    END IF;

    -- AppSec (SEC-07): comparação contra o hash bcrypt armazenado
    SELECT EXISTS (
      SELECT 1 FROM public.sessions
      WHERE campaign_id = p_campaign_id
        AND gm_token = extensions.crypt(p_gm_token, gm_token)
        AND is_active = true
    ) INTO v_authorized;

    IF NOT v_authorized THEN
      RAISE EXCEPTION 'Acesso negado: token de Mestre inválido para encerrar esta campanha.';
    END IF;
  ELSE
    SELECT EXISTS (
      SELECT 1 FROM public.campaigns c
      WHERE c.id = p_campaign_id
        AND c.owner_id = auth.uid()
    ) INTO v_authorized;

    IF NOT v_authorized THEN
      RAISE EXCEPTION 'Acesso negado: apenas o dono da campanha pode excluí-la.';
    END IF;
  END IF;

  -- Coleta todos os caminhos no Storage pertencentes a esta campanha
  SELECT ARRAY(
    SELECT DISTINCT p FROM (
      SELECT unnest(ARRAY[avatar_path, token_path, portrait_path, symbol_path, pdf_sheet_path]) AS p
      FROM public.characters WHERE campaign_id = p_campaign_id
      UNION ALL
      SELECT token_path AS p FROM public.monsters WHERE campaign_id = p_campaign_id
      UNION ALL
      SELECT unnest(ARRAY[image_path, fog_path]) AS p FROM public.maps WHERE campaign_id = p_campaign_id
      UNION ALL
      SELECT file_path AS p FROM public.rulebooks WHERE campaign_id = p_campaign_id
    ) sub
    WHERE NULLIF(p, '') IS NOT NULL
  ) INTO v_paths;

  -- Remove personagens vinculados à campanha e depois a campanha (cascata para sessões, monstros, mapas e livros)
  DELETE FROM public.characters WHERE campaign_id = p_campaign_id;
  DELETE FROM public.campaigns WHERE id = p_campaign_id;

  -- AppSec (SEC-05): remove os arquivos do Storage no contexto SECURITY DEFINER
  -- (falha não derruba a exclusão; o client tenta deleteAssets como fallback).
  IF array_length(v_paths, 1) > 0 THEN
    BEGIN
      DELETE FROM storage.objects
      WHERE bucket_id = 'mesaviva-files'
        AND name = ANY(v_paths);
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  RETURN jsonb_build_object(
    'deleted_campaign_id', p_campaign_id,
    'storage_paths', to_jsonb(COALESCE(v_paths, ARRAY[]::text[]))
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 5.5 RPCs de mapa tático (src/services/supabase/sync.ts)
-- ---------------------------------------------------------------------------

-- 5.5.1 Salvar/Atualizar mapa como Mestre (validando gm_token ou posse da campanha)
CREATE OR REPLACE FUNCTION public.save_map_as_gm(
  p_campaign_id text,
  p_map_id text,
  p_name text,
  p_image_url text,
  p_image_path text,
  p_data jsonb,
  p_gm_token text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT public.mesaviva_is_gm_authorized(p_campaign_id, p_gm_token) THEN
    RAISE EXCEPTION 'Acesso negado: apenas o Mestre pode editar este mapa.';
  END IF;

  INSERT INTO public.maps (id, campaign_id, name, image_url, image_path, data)
  VALUES (
    p_map_id,
    p_campaign_id,
    COALESCE(NULLIF(trim(p_name), ''), 'Mapa Tático'),
    COALESCE(p_image_url, ''),
    COALESCE(p_image_path, ''),
    COALESCE(p_data, '{}'::jsonb)
  )
  ON CONFLICT (id) DO UPDATE
    SET name = EXCLUDED.name,
        image_url = EXCLUDED.image_url,
        image_path = EXCLUDED.image_path,
        data = EXCLUDED.data,
        updated_at = now();

  RETURN jsonb_build_object('ok', true, 'map_id', p_map_id);
END;
$$;

-- 5.5.2 Apagar mapa da campanha (exclusivo do Mestre; seleciona próximo mapa ativo ou NULL)
CREATE OR REPLACE FUNCTION public.delete_campaign_map(
  p_campaign_id text,
  p_gm_token text,
  p_map_id text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_image_path text := '';
  v_can_delete_storage boolean := false;
  v_next_active_map_id text := NULL;
BEGIN
  IF NOT public.mesaviva_is_gm_authorized(p_campaign_id, p_gm_token) THEN
    RAISE EXCEPTION 'Acesso negado: apenas o Mestre pode apagar mapas.';
  END IF;

  SELECT COALESCE(image_path, '')
  INTO v_image_path
  FROM public.maps
  WHERE id = p_map_id
    AND campaign_id = p_campaign_id;

  IF NOT FOUND THEN
    SELECT id INTO v_next_active_map_id
    FROM public.maps
    WHERE campaign_id = p_campaign_id
    ORDER BY updated_at DESC
    LIMIT 1;

    RETURN jsonb_build_object(
      'deleted_map_id', p_map_id,
      'next_active_map_id', v_next_active_map_id,
      'image_path', '',
      'can_delete_storage', false
    );
  END IF;

  IF length(trim(v_image_path)) > 0 THEN
    v_can_delete_storage := NOT EXISTS (
      SELECT 1 FROM public.maps
      WHERE id <> p_map_id AND image_path = v_image_path
    );
  END IF;

  SELECT id
  INTO v_next_active_map_id
  FROM public.maps
  WHERE campaign_id = p_campaign_id
    AND id <> p_map_id
  ORDER BY updated_at DESC
  LIMIT 1;

  UPDATE public.campaigns
  SET active_map_id = CASE
        WHEN active_map_id = p_map_id THEN v_next_active_map_id
        ELSE active_map_id
      END,
      updated_at = now()
  WHERE id = p_campaign_id;

  DELETE FROM public.maps
  WHERE id = p_map_id
    AND campaign_id = p_campaign_id;

  RETURN jsonb_build_object(
    'deleted_map_id', p_map_id,
    'next_active_map_id', v_next_active_map_id,
    'image_path', v_image_path,
    'can_delete_storage', v_can_delete_storage
  );
END;
$$;

-- 5.5.3 Definir mapa ativo da campanha (exclusivo do Mestre)
CREATE OR REPLACE FUNCTION public.set_active_campaign_map(
  p_campaign_id text,
  p_map_id text DEFAULT NULL,
  p_gm_token text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT public.mesaviva_is_gm_authorized(p_campaign_id, p_gm_token) THEN
    RAISE EXCEPTION 'Acesso negado: apenas o Mestre pode alterar o mapa ativo da mesa.';
  END IF;

  IF p_map_id IS NOT NULL AND length(trim(p_map_id)) > 0 THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.maps
      WHERE id = p_map_id AND campaign_id = p_campaign_id
    ) THEN
      RAISE EXCEPTION 'Mapa não encontrado nesta campanha.';
    END IF;
  END IF;

  UPDATE public.campaigns
  SET active_map_id = NULLIF(trim(COALESCE(p_map_id, '')), ''),
      updated_at = now()
  WHERE id = p_campaign_id;

  RETURN jsonb_build_object(
    'campaign_id', p_campaign_id,
    'active_map_id', NULLIF(trim(COALESCE(p_map_id, '')), '')
  );
END;
$$;

-- 5.5.4 Movimentação segura de token pelo Jogador (atualiza APENAS x e y do próprio token visível)
CREATE OR REPLACE FUNCTION public.move_own_token(
  p_session_code text,
  p_map_id text,
  p_token_id text,
  p_character_id text,
  p_player_id text,
  p_x numeric,
  p_y numeric
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_clean_code text;
  v_campaign_id text;
  v_tokens jsonb;
  v_found boolean := false;
  v_updated_tokens jsonb;
BEGIN
  v_clean_code := upper(regexp_replace(COALESCE(p_session_code, ''), '[^A-Za-z0-9]', '', 'g'));
  IF length(v_clean_code) < 4 THEN
    RAISE EXCEPTION 'Código de sessão inválido.';
  END IF;

  SELECT s.campaign_id
  INTO v_campaign_id
  FROM public.sessions s
  WHERE s.code = v_clean_code
    AND s.is_active = true
  LIMIT 1;

  IF v_campaign_id IS NULL THEN
    RAISE EXCEPTION 'Sessão inativa ou inexistente.';
  END IF;

  SELECT COALESCE(data->'tokens', '[]'::jsonb)
  INTO v_tokens
  FROM public.maps
  WHERE id = p_map_id
    AND campaign_id = v_campaign_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Mapa não pertence a esta sessão.';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM jsonb_array_elements(v_tokens) AS tok
    WHERE tok->>'id' = p_token_id
      AND COALESCE(tok->>'kind', '') = 'player'
      AND COALESCE((tok->>'hidden')::boolean, false) = false
      AND (
        (
          NULLIF(btrim(COALESCE(tok->>'ownerCharacterId', '')), '') IS NULL
          AND NULLIF(btrim(COALESCE(tok->>'ownerPlayerId', '')), '') IS NULL
          AND NULLIF(btrim(COALESCE(tok->>'sourceId', '')), '') IS NULL
        )
        OR (NULLIF(p_character_id, '') IS NOT NULL AND (tok->>'ownerCharacterId' = p_character_id OR tok->>'sourceId' = p_character_id))
        OR (NULLIF(p_player_id, '') IS NOT NULL AND (tok->>'ownerPlayerId' = p_player_id OR tok->>'ownerCharacterId' = p_player_id OR tok->>'sourceId' = p_player_id))
      )
  ) INTO v_found;

  IF NOT v_found THEN
    RAISE EXCEPTION 'Permissão negada: você só pode mover o seu próprio token.';
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      CASE
        WHEN tok->>'id' = p_token_id THEN
          jsonb_set(
            jsonb_set(tok, '{x}', to_jsonb(round(p_x)::integer), true),
            '{y}', to_jsonb(round(p_y)::integer), true
          )
        ELSE tok
      END
    ),
    '[]'::jsonb
  )
  INTO v_updated_tokens
  FROM jsonb_array_elements(v_tokens) AS tok;

  UPDATE public.maps
  SET data = jsonb_set(data, '{tokens}', v_updated_tokens, true),
      updated_at = now()
  WHERE id = p_map_id
    AND campaign_id = v_campaign_id;

  RETURN jsonb_build_object(
    'ok', true,
    'token_id', p_token_id,
    'x', round(p_x)::integer,
    'y', round(p_y)::integer
  );
END;
$$;

-- 5.5.5 Registrar livro PDF na sessão (valida código ativo ou posse da campanha — evita RLS em sessions)
CREATE OR REPLACE FUNCTION public.add_session_rulebook(
  p_id text,
  p_campaign_id text,
  p_session_code text,
  p_title text,
  p_file_name text,
  p_file_url text,
  p_file_path text,
  p_uploaded_by text DEFAULT 'Jogador'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_clean_code text := upper(regexp_replace(COALESCE(p_session_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_allowed boolean := false;
  v_created_at timestamptz;
BEGIN
  IF public.is_session_code_active(p_campaign_id, v_clean_code) THEN
    v_allowed := true;
  ELSIF auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.campaigns c
    WHERE c.id = p_campaign_id AND (c.owner_id = auth.uid() OR c.owner_id IS NULL)
  ) THEN
    v_allowed := true;
  END IF;

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'Sessão inválida ou sem permissão para adicionar livros nesta mesa.';
  END IF;

  -- AppSec (SEC-22): valida o esquema da URL do arquivo — apenas http(s).
  -- Bloqueia javascript:, data:, blob: e outros esquemas em p_file_url.
  IF p_file_url !~* '^https?://' THEN
    RAISE EXCEPTION 'URL do arquivo inválida: apenas endereços http(s) são permitidos.';
  END IF;

  INSERT INTO public.rulebooks (
    id,
    campaign_id,
    session_code,
    title,
    file_name,
    file_url,
    file_path,
    uploaded_by
  )
  VALUES (
    COALESCE(NULLIF(trim(p_id), ''), gen_random_uuid()::text),
    p_campaign_id,
    v_clean_code,
    COALESCE(NULLIF(trim(p_title), ''), 'Livro PDF'),
    COALESCE(NULLIF(trim(p_file_name), ''), 'livro.pdf'),
    p_file_url,
    p_file_path,
    COALESCE(NULLIF(trim(p_uploaded_by), ''), 'Jogador')
  )
  RETURNING created_at INTO v_created_at;

  RETURN jsonb_build_object(
    'id', COALESCE(NULLIF(trim(p_id), ''), gen_random_uuid()::text),
    'campaign_id', p_campaign_id,
    'session_code', v_clean_code,
    'title', COALESCE(NULLIF(trim(p_title), ''), 'Livro PDF'),
    'file_name', COALESCE(NULLIF(trim(p_file_name), ''), 'livro.pdf'),
    'file_url', p_file_url,
    'file_path', p_file_path,
    'uploaded_by', COALESCE(NULLIF(trim(p_uploaded_by), ''), 'Jogador'),
    'created_at', v_created_at
  );
END;
$$;

-- 5.5.6 Remover livro PDF da sessão (Mestre ou Jogador na sessão ativa — evita RLS em sessions)
CREATE OR REPLACE FUNCTION public.delete_session_rulebook(
  p_campaign_id text,
  p_rulebook_id text,
  p_gm_token text DEFAULT NULL,
  p_session_code text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_clean_code text := upper(regexp_replace(COALESCE(p_session_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_allowed boolean := false;
  v_file_path text := '';
  v_can_delete_storage boolean := false;
BEGIN
  IF p_campaign_id IS NULL OR length(trim(p_campaign_id)) = 0 THEN
    RAISE EXCEPTION 'campaign_id é obrigatório.';
  END IF;

  IF p_rulebook_id IS NULL OR length(trim(p_rulebook_id)) = 0 THEN
    RAISE EXCEPTION 'rulebook_id é obrigatório.';
  END IF;

  IF public.mesaviva_is_gm_authorized(p_campaign_id, p_gm_token) THEN
    v_allowed := true;
  ELSIF length(v_clean_code) >= 4 AND public.is_session_code_active(p_campaign_id, v_clean_code) THEN
    v_allowed := true;
  END IF;

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'Acesso negado: sessão inválida ou sem permissão para remover livros desta mesa.';
  END IF;

  SELECT COALESCE(file_path, '')
  INTO v_file_path
  FROM public.rulebooks
  WHERE id = p_rulebook_id
    AND campaign_id = p_campaign_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'deleted_rulebook_id', p_rulebook_id,
      'file_path', '',
      'can_delete_storage', false
    );
  END IF;

  IF length(trim(v_file_path)) > 0 THEN
    v_can_delete_storage := NOT EXISTS (
      SELECT 1
      FROM public.rulebooks
      WHERE id <> p_rulebook_id
        AND file_path = v_file_path
    );
  END IF;

  DELETE FROM public.rulebooks
  WHERE id = p_rulebook_id
    AND campaign_id = p_campaign_id;

  RETURN jsonb_build_object(
    'deleted_rulebook_id', p_rulebook_id,
    'file_path', v_file_path,
    'can_delete_storage', v_can_delete_storage
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 5.6 RPCs de tokens do Jogador (src/services/supabase/sync.ts)
--     Regras: sessão ativa da campanha; mapa da campanha; allowlist estrita
--     (id, label, x, y, size, borderColor/color, imageUrl, imagePath,
--     conditions); ZERO Base64 ('data:' proibido); campos privilegiados
--     (hidden, kind, hp, monsterStats, gmNotes, owners) sempre descartados ou
--     impostos pelo banco; atualização/exclusão exigem token PRÓPRIO
--     (kind='player', hidden=false, ownerPlayerId/ownerCharacterId/sourceId);
--     criação limitada a 10 tokens por jogador por mapa. Tokens vivem em
--     maps.data->'tokens'.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.upsert_player_token(
  p_campaign_id  text,
  p_session_code text,
  p_map_id       text,
  p_player_id    text,
  p_character_id text,
  p_token        jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_map          public.maps%ROWTYPE;
  v_clean_code   text := upper(regexp_replace(COALESCE(p_session_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_player       text := btrim(coalesce(p_player_id, ''));
  v_character    text := btrim(coalesce(p_character_id, ''));
  v_tokens       jsonb;
  v_tok          jsonb;
  v_next         jsonb;
  v_patch        jsonb;
  v_id           text;
  v_label        text;
  v_x            numeric;
  v_y            numeric;
  v_size         text;
  v_color        text;
  v_image_url    text := '';
  v_image_path   text := '';
  v_conditions   jsonb := '[]'::jsonb;
  v_owned_count  integer;
BEGIN
  -- 1. Sessão ativa vinculada à campanha.
  IF v_clean_code = '' THEN
    RAISE EXCEPTION 'Sessão inválida: código ausente.' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.sessions
    WHERE code = v_clean_code
      AND is_active = true
      AND campaign_id = p_campaign_id
  ) THEN
    RAISE EXCEPTION 'Sessão inativa ou não pertence a esta campanha.' USING ERRCODE = '42501';
  END IF;

  -- 2. O mapa pertence à campanha.
  SELECT * INTO v_map
  FROM public.maps
  WHERE id = p_map_id
    AND campaign_id = p_campaign_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Mapa não encontrado nesta campanha.' USING ERRCODE = 'P0002';
  END IF;

  IF v_player = '' AND v_character = '' THEN
    RAISE EXCEPTION 'Identidade de jogador ausente.' USING ERRCODE = '22023';
  END IF;

  -- 3. Payload excessivo é recusado.
  IF pg_column_size(p_token) > 8192 THEN
    RAISE EXCEPTION 'Payload de token excessivo.' USING ERRCODE = '22023';
  END IF;

  -- 4. Allowlist estrita — apenas os campos abaixo são extraídos.
  v_id := left(btrim(coalesce(p_token->>'id', '')), 64);
  IF v_id !~ '^[A-Za-z0-9_-]+$' THEN
    RAISE EXCEPTION 'Identificador de token inválido.' USING ERRCODE = '22023';
  END IF;

  v_label := left(btrim(coalesce(p_token->>'label', '')), 60);
  IF v_label = '' THEN
    v_label := 'Token';
  END IF;

  v_x := round(coalesce((p_token->>'x')::numeric, 0));
  v_y := round(coalesce((p_token->>'y')::numeric, 0));
  IF v_x < -1000000 OR v_x > 1000000 OR v_y < -1000000 OR v_y > 1000000 THEN
    RAISE EXCEPTION 'Coordenadas fora do limite permitido.' USING ERRCODE = '22023';
  END IF;

  v_size := coalesce(p_token->>'size', 'medium');
  IF v_size NOT IN ('tiny', 'small', 'medium', 'large', 'huge', 'gargantuan') THEN
    v_size := 'medium';
  END IF;

  v_color := coalesce(
    nullif(btrim(coalesce(p_token->>'borderColor', p_token->>'color')), ''),
    '#C99A3E'
  );
  IF v_color !~ '^#[0-9A-Fa-f]{6}$' THEN
    v_color := '#C99A3E';
  END IF;

  v_image_url  := left(btrim(coalesce(p_token->>'imageUrl', '')), 600);
  v_image_path := left(btrim(coalesce(p_token->>'imagePath', '')), 300);

  -- ZERO Base64 no banco.
  IF position('data:' in lower(v_image_url)) > 0
     OR position('data:' in lower(v_image_path)) > 0 THEN
    RAISE EXCEPTION 'Base64 não é permitido em imagens de token; faça upload no Supabase Storage.'
      USING ERRCODE = '22023';
  END IF;

  -- imagePath precisa ser um caminho relativo do bucket (tokens/...).
  IF v_image_path <> ''
     AND (v_image_path LIKE '%..%' OR v_image_path LIKE '%\%' OR left(v_image_path, 7) <> 'tokens/') THEN
    RAISE EXCEPTION 'Caminho de imagem inválido.' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_token->'conditions') = 'array' THEN
    SELECT COALESCE(
             jsonb_agg(left(btrim(c.value #>> '{}'), 30)),
             '[]'::jsonb
           )
    INTO v_conditions
    FROM (
      SELECT value
      FROM jsonb_array_elements(p_token->'conditions') AS c
      WHERE jsonb_typeof(c.value) = 'string'
      LIMIT 24
    ) c;
  END IF;

  v_tokens := COALESCE(v_map.data->'tokens', '[]'::jsonb);
  IF jsonb_typeof(v_tokens) <> 'array' THEN
    v_tokens := '[]'::jsonb;
  END IF;

  -- 5. Token já existe neste mapa?
  SELECT tok INTO v_tok
  FROM jsonb_array_elements(v_tokens) AS tok
  WHERE tok->>'id' = v_id
  LIMIT 1;

  IF v_tok IS NOT NULL THEN
    -- UPDATE: precisa ser token PRÓPRIO do jogador.
    IF coalesce(v_tok->>'kind', '') <> 'player'
       OR coalesce((v_tok->>'hidden')::boolean, false) THEN
      RAISE EXCEPTION 'Este token não pertence a um jogador.' USING ERRCODE = '42501';
    END IF;

    IF NOT (
         (v_player    <> '' AND (v_tok->>'ownerPlayerId'    = v_player    OR v_tok->>'sourceId'        = v_player))
      OR (v_character <> '' AND (v_tok->>'ownerCharacterId' = v_character OR v_tok->>'sourceId'        = v_character))
    ) THEN
      RAISE EXCEPTION 'Permissão negada: este token não pertence a você.' USING ERRCODE = '42501';
    END IF;

    v_patch := jsonb_build_object(
      'label',       v_label,
      'x',           v_x,
      'y',           v_y,
      'size',        v_size,
      'borderColor', v_color,
      'conditions',  v_conditions
    );
    -- Só sobrescreve imagem quando a chave vier explícita no payload.
    IF p_token ? 'imageUrl' THEN
      v_patch := v_patch || jsonb_build_object('imageUrl', nullif(v_image_url, ''));
    END IF;
    IF p_token ? 'imagePath' THEN
      v_patch := v_patch || jsonb_build_object('imagePath', nullif(v_image_path, ''));
    END IF;

    v_next := (
      SELECT jsonb_agg(
               CASE WHEN tok->>'id' = v_id THEN tok || v_patch ELSE tok END
             )
      FROM jsonb_array_elements(v_tokens) AS tok
    );

    UPDATE public.maps
    SET data       = jsonb_set(COALESCE(data, '{}'::jsonb), '{tokens}', v_next),
        updated_at = now()
    WHERE id = p_map_id
      AND campaign_id = p_campaign_id;

    RETURN jsonb_build_object('ok', true, 'token_id', v_id, 'created', false);
  END IF;

  -- 6. CREATE: limite de 10 tokens por jogador neste mapa.
  SELECT count(*) INTO v_owned_count
  FROM jsonb_array_elements(v_tokens) AS tok
  WHERE coalesce(tok->>'kind', '') = 'player'
    AND (
         (v_player    <> '' AND (tok->>'ownerPlayerId'    = v_player    OR tok->>'sourceId'        = v_player))
      OR (v_character <> '' AND (tok->>'ownerCharacterId' = v_character OR tok->>'sourceId'        = v_character))
    );

  IF v_owned_count >= 10 THEN
    RAISE EXCEPTION 'Limite de 10 tokens por jogador atingido neste mapa.' USING ERRCODE = '53100';
  END IF;

  -- Dono e visibilidade são SEMPRE impostos pelo banco.
  v_next := v_tokens || jsonb_build_object(
    'id',               v_id,
    'label',            v_label,
    'kind',             'player',
    'hidden',           false,
    'ownerPlayerId',    nullif(v_player, ''),
    'ownerCharacterId', nullif(v_character, ''),
    'sourceId',         nullif(v_character, ''),
    'x',                v_x,
    'y',                v_y,
    'size',             v_size,
    'borderColor',      v_color,
    'imageUrl',         nullif(v_image_url, ''),
    'imagePath',        nullif(v_image_path, ''),
    'conditions',       v_conditions
  );

  UPDATE public.maps
  SET data       = jsonb_set(COALESCE(data, '{}'::jsonb), '{tokens}', v_next),
      updated_at = now()
  WHERE id = p_map_id
    AND campaign_id = p_campaign_id;

  RETURN jsonb_build_object('ok', true, 'token_id', v_id, 'created', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_player_token(
  p_campaign_id  text,
  p_session_code text,
  p_map_id       text,
  p_token_id     text,
  p_player_id    text,
  p_character_id text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_map         public.maps%ROWTYPE;
  v_clean_code  text := upper(regexp_replace(COALESCE(p_session_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_player      text := btrim(coalesce(p_player_id, ''));
  v_character   text := btrim(coalesce(p_character_id, ''));
  v_tid         text := btrim(coalesce(p_token_id, ''));
  v_tokens      jsonb;
  v_tok         jsonb;
  v_image_path  text;
  v_next        jsonb;
  v_shared      boolean;
BEGIN
  -- 1. Sessão ativa vinculada à campanha.
  IF v_clean_code = '' THEN
    RAISE EXCEPTION 'Sessão inválida: código ausente.' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.sessions
    WHERE code = v_clean_code
      AND is_active = true
      AND campaign_id = p_campaign_id
  ) THEN
    RAISE EXCEPTION 'Sessão inativa ou não pertence a esta campanha.' USING ERRCODE = '42501';
  END IF;

  -- 2. O mapa pertence à campanha.
  SELECT * INTO v_map
  FROM public.maps
  WHERE id = p_map_id
    AND campaign_id = p_campaign_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Mapa não encontrado nesta campanha.' USING ERRCODE = 'P0002';
  END IF;

  IF v_tid = '' THEN
    RAISE EXCEPTION 'Identificador de token ausente.' USING ERRCODE = '22023';
  END IF;

  v_tokens := COALESCE(v_map.data->'tokens', '[]'::jsonb);
  IF jsonb_typeof(v_tokens) <> 'array' THEN
    v_tokens := '[]'::jsonb;
  END IF;

  SELECT tok INTO v_tok
  FROM jsonb_array_elements(v_tokens) AS tok
  WHERE tok->>'id' = v_tid
  LIMIT 1;

  IF v_tok IS NULL THEN
    RAISE EXCEPTION 'Token não encontrado neste mapa.' USING ERRCODE = 'P0002';
  END IF;

  -- 3. Precisa ser token PRÓPRIO do jogador.
  IF coalesce(v_tok->>'kind', '') <> 'player'
     OR coalesce((v_tok->>'hidden')::boolean, false) THEN
    RAISE EXCEPTION 'Este token não pertence a um jogador.' USING ERRCODE = '42501';
  END IF;

  IF NOT (
       (v_player    <> '' AND (v_tok->>'ownerPlayerId'    = v_player    OR v_tok->>'sourceId'        = v_player))
    OR (v_character <> '' AND (v_tok->>'ownerCharacterId' = v_character OR v_tok->>'sourceId'        = v_character))
  ) THEN
    RAISE EXCEPTION 'Permissão negada: este token não pertence a você.' USING ERRCODE = '42501';
  END IF;

  -- 4. Imagem do token (somente caminho do Storage, nunca Base64).
  v_image_path := nullif(btrim(coalesce(v_tok->>'imagePath', '')), '');
  IF v_image_path IS NOT NULL
     AND (position('data:' in lower(v_image_path)) > 0 OR v_image_path LIKE '%..%') THEN
    v_image_path := NULL;
  END IF;

  -- A imagem só pode ser apagada do Storage se nenhum outro token da campanha
  -- (incluindo os demais tokens deste mapa) a referencie.
  v_shared := EXISTS (
    SELECT 1
    FROM public.maps m
    CROSS JOIN LATERAL jsonb_array_elements(COALESCE(m.data->'tokens', '[]'::jsonb)) AS ref
    WHERE m.campaign_id = p_campaign_id
      AND NOT (m.id = p_map_id AND ref->>'id' = v_tid)
      AND ref->>'imagePath' = v_image_path
  );

  v_next := (
    SELECT COALESCE(jsonb_agg(tok), '[]'::jsonb)
    FROM jsonb_array_elements(v_tokens) AS tok
    WHERE tok->>'id' <> v_tid
  );

  UPDATE public.maps
  SET data       = jsonb_set(COALESCE(data, '{}'::jsonb), '{tokens}', v_next),
      updated_at = now()
  WHERE id = p_map_id
    AND campaign_id = p_campaign_id;

  RETURN jsonb_build_object(
    'ok',                 true,
    'deleted_token_id',   v_tid,
    'image_path',         v_image_path,
    'can_delete_storage', (v_image_path IS NOT NULL AND NOT v_shared)
  );
END;
$$;


-- =============================================================================
-- PASSO 6 — SESSÕES: REVOKE TOTAL + RLS + POLÍTICAS LIMPAS
-- =============================================================================
-- A tabela sessions NUNCA é acessível diretamente por anon/authenticated
-- (impede leitura direta do gm_token). Todo acesso passa pelas funções
-- SECURITY DEFINER acima. Nenhuma política consulta public.sessions
-- diretamente — as políticas usam has_active_session; as RPCs usam
-- is_session_code_active/mesaviva_is_gm_authorized.

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.characters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monsters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.maps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rulebooks ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.sessions FROM anon, authenticated;

-- Políticas de perfis (cada usuário lê e edita apenas o próprio perfil)
DROP POLICY IF EXISTS "profiles_select_own" ON public.profiles;
CREATE POLICY "profiles_select_own"
  ON public.profiles FOR SELECT
  TO authenticated
  USING ((select auth.uid()) = id);

DROP POLICY IF EXISTS "profiles_update_own" ON public.profiles;
CREATE POLICY "profiles_update_own"
  ON public.profiles FOR UPDATE
  TO authenticated
  USING ((select auth.uid()) = id)
  WITH CHECK ((select auth.uid()) = id);

-- Campanhas
--
-- AppSec (SEC-03) — RISCO RESIDUAL CONHECIDO: a cláusula "sessão ativa"
-- (has_active_session) permite que jogadores não-donos leiam dados da mesa
-- durante o jogo (mecanismo necessário para o fluxo de entrada por código).
-- A leitura ANON (projeção) é restrita a campanhas com sessão ativa e apenas
-- às colunas liberadas por GRANT (ver PASSO 7 / SEC-20).
DROP POLICY IF EXISTS "campaigns_select" ON public.campaigns;
CREATE POLICY "campaigns_select" ON public.campaigns FOR SELECT TO authenticated
  USING (
    owner_id IS NULL
    OR (select auth.uid()) = owner_id
    OR public.has_active_session(public.campaigns.id)
  );
DROP POLICY IF EXISTS "campaigns_select_projection" ON public.campaigns;
CREATE POLICY "campaigns_select_projection" ON public.campaigns FOR SELECT TO anon
  USING (public.has_active_session(public.campaigns.id));
DROP POLICY IF EXISTS "campaigns_insert" ON public.campaigns;
CREATE POLICY "campaigns_insert" ON public.campaigns FOR INSERT TO authenticated
  WITH CHECK (owner_id IS NULL OR (select auth.uid()) = owner_id);
DROP POLICY IF EXISTS "campaigns_update" ON public.campaigns;
CREATE POLICY "campaigns_update" ON public.campaigns FOR UPDATE TO authenticated
  USING (owner_id IS NULL OR (select auth.uid()) = owner_id)
  WITH CHECK (owner_id IS NULL OR (select auth.uid()) = owner_id);
DROP POLICY IF EXISTS "campaigns_delete" ON public.campaigns;
CREATE POLICY "campaigns_delete" ON public.campaigns FOR DELETE TO authenticated
  USING (owner_id IS NULL OR (select auth.uid()) = owner_id);

-- Personagens
DROP POLICY IF EXISTS "characters_select" ON public.characters;
CREATE POLICY "characters_select" ON public.characters FOR SELECT TO authenticated
  USING (
    owner_id IS NULL
    OR (select auth.uid()) = owner_id
    OR public.has_active_session(public.characters.campaign_id)
  );
DROP POLICY IF EXISTS "characters_insert" ON public.characters;
CREATE POLICY "characters_insert" ON public.characters FOR INSERT TO authenticated
  WITH CHECK (owner_id IS NULL OR (select auth.uid()) = owner_id);
DROP POLICY IF EXISTS "characters_update" ON public.characters;
CREATE POLICY "characters_update" ON public.characters FOR UPDATE TO authenticated
  USING (
    owner_id IS NULL
    OR (select auth.uid()) = owner_id
    OR EXISTS (
      SELECT 1 FROM public.campaigns c
      WHERE c.id = public.characters.campaign_id AND c.owner_id = (select auth.uid())
    )
  )
  WITH CHECK (
    owner_id IS NULL
    OR (select auth.uid()) = owner_id
    OR EXISTS (
      SELECT 1 FROM public.campaigns c
      WHERE c.id = public.characters.campaign_id AND c.owner_id = (select auth.uid())
    )
  );
DROP POLICY IF EXISTS "characters_delete" ON public.characters;
CREATE POLICY "characters_delete" ON public.characters FOR DELETE TO authenticated
  USING (
    owner_id IS NULL
    OR (select auth.uid()) = owner_id
    OR EXISTS (
      SELECT 1 FROM public.campaigns c
      WHERE c.id = public.characters.campaign_id AND c.owner_id = (select auth.uid())
    )
  );

-- Monstros (exclusivo do dono da campanha)
DROP POLICY IF EXISTS "monsters_select" ON public.monsters;
CREATE POLICY "monsters_select" ON public.monsters FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.campaigns c
      WHERE c.id = public.monsters.campaign_id
        AND (c.owner_id IS NULL OR c.owner_id = (select auth.uid()))
    )
  );
DROP POLICY IF EXISTS "monsters_insert" ON public.monsters;
CREATE POLICY "monsters_insert" ON public.monsters FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.campaigns c
      WHERE c.id = public.monsters.campaign_id
        AND (c.owner_id IS NULL OR c.owner_id = (select auth.uid()))
    )
  );
DROP POLICY IF EXISTS "monsters_update" ON public.monsters;
CREATE POLICY "monsters_update" ON public.monsters FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.campaigns c
      WHERE c.id = public.monsters.campaign_id
        AND (c.owner_id IS NULL OR c.owner_id = (select auth.uid()))
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.campaigns c
      WHERE c.id = public.monsters.campaign_id
        AND (c.owner_id IS NULL OR c.owner_id = (select auth.uid()))
    )
  );
DROP POLICY IF EXISTS "monsters_delete" ON public.monsters;
CREATE POLICY "monsters_delete" ON public.monsters FOR DELETE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.campaigns c
      WHERE c.id = public.monsters.campaign_id
        AND (c.owner_id IS NULL OR c.owner_id = (select auth.uid()))
    )
  );

-- Mapas
DROP POLICY IF EXISTS "maps_select" ON public.maps;
CREATE POLICY "maps_select" ON public.maps FOR SELECT TO authenticated
  USING (
    public.has_active_session(public.maps.campaign_id)
    OR EXISTS (
      SELECT 1 FROM public.campaigns c
      WHERE c.id = public.maps.campaign_id
        AND (c.owner_id IS NULL OR c.owner_id = (select auth.uid()))
    )
  );
DROP POLICY IF EXISTS "maps_select_projection" ON public.maps;
CREATE POLICY "maps_select_projection" ON public.maps FOR SELECT TO anon
  USING (
    EXISTS (
      SELECT 1 FROM public.campaigns c
      WHERE c.id = public.maps.campaign_id
        AND (c.active_map_id = public.maps.id OR c.active_map_id IS NULL)
        AND public.has_active_session(c.id)
    )
  );
DROP POLICY IF EXISTS "maps_insert" ON public.maps;
CREATE POLICY "maps_insert" ON public.maps FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.campaigns c
      WHERE c.id = public.maps.campaign_id
        AND (c.owner_id IS NULL OR c.owner_id = (select auth.uid()))
    )
  );
DROP POLICY IF EXISTS "maps_update" ON public.maps;
CREATE POLICY "maps_update" ON public.maps FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.campaigns c
      WHERE c.id = public.maps.campaign_id
        AND (c.owner_id IS NULL OR c.owner_id = (select auth.uid()))
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.campaigns c
      WHERE c.id = public.maps.campaign_id
        AND (c.owner_id IS NULL OR c.owner_id = (select auth.uid()))
    )
  );
DROP POLICY IF EXISTS "maps_delete" ON public.maps;
CREATE POLICY "maps_delete" ON public.maps FOR DELETE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.campaigns c
      WHERE c.id = public.maps.campaign_id
        AND (c.owner_id IS NULL OR c.owner_id = (select auth.uid()))
    )
  );

-- Rulebooks / PDFs
DROP POLICY IF EXISTS "rulebooks_select" ON public.rulebooks;
CREATE POLICY "rulebooks_select" ON public.rulebooks FOR SELECT TO authenticated
  USING (
    public.has_active_session(public.rulebooks.campaign_id)
    OR EXISTS (
      SELECT 1 FROM public.campaigns c
      WHERE c.id = public.rulebooks.campaign_id
        AND (c.owner_id IS NULL OR c.owner_id = (select auth.uid()))
    )
  );
DROP POLICY IF EXISTS "rulebooks_insert" ON public.rulebooks;
CREATE POLICY "rulebooks_insert" ON public.rulebooks FOR INSERT TO authenticated
  WITH CHECK (
    public.has_active_session(public.rulebooks.campaign_id)
    OR EXISTS (
      SELECT 1 FROM public.campaigns c
      WHERE c.id = public.rulebooks.campaign_id
        AND (c.owner_id IS NULL OR c.owner_id = (select auth.uid()))
    )
  );
DROP POLICY IF EXISTS "rulebooks_update" ON public.rulebooks;
CREATE POLICY "rulebooks_update" ON public.rulebooks FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.campaigns c
      WHERE c.id = public.rulebooks.campaign_id
        AND (c.owner_id IS NULL OR c.owner_id = (select auth.uid()))
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.campaigns c
      WHERE c.id = public.rulebooks.campaign_id
        AND (c.owner_id IS NULL OR c.owner_id = (select auth.uid()))
    )
  );
DROP POLICY IF EXISTS "rulebooks_delete" ON public.rulebooks;
CREATE POLICY "rulebooks_delete" ON public.rulebooks FOR DELETE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.campaigns c
      WHERE c.id = public.rulebooks.campaign_id
        AND (c.owner_id IS NULL OR c.owner_id = (select auth.uid()))
    )
  );


-- =============================================================================
-- PASSO 7 — GRANTs (schema, tabelas, colunas, EXECUTE por RPC)
-- =============================================================================
GRANT USAGE ON SCHEMA public TO anon, authenticated;

-- Permissões de tabela para Data API
GRANT SELECT, UPDATE ON public.profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.campaigns TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.characters TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.monsters TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.maps TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.rulebooks TO authenticated;

-- Projeção /mesa e /sala/:id/projecao: SELECT restrito por RLS apenas para o
-- mapa ao vivo. REVOKE total para anon nas demais tabelas.
REVOKE ALL ON public.profiles FROM anon;
REVOKE ALL ON public.campaigns FROM anon;
REVOKE ALL ON public.characters FROM anon;
REVOKE ALL ON public.monsters FROM anon;
REVOKE ALL ON public.maps FROM anon;
REVOKE ALL ON public.rulebooks FROM anon;

-- AppSec (SEC-20): GRANT de colunas para anon — a projeção só precisa dos
-- campos de exibição. initiative_state (iniciativa/PV = dados do GM Shield) e
-- meta PERMANECEM inacessíveis a anon (colunas sem GRANT = permission denied).
GRANT SELECT (id, name, system, description, active_map_id, is_map_live, created_at, updated_at)
  ON public.campaigns TO anon;
GRANT SELECT ON public.maps TO anon;

-- Registro de tentativas: nunca exposto.
REVOKE ALL ON public.session_join_attempts FROM anon, authenticated;

-- ---------------------------------------------------------------------------
-- GRANTs de EXECUTE — explícitos, função por função.
-- has_active_session: MANTÉM anon+authenticated porque as expressões das
-- políticas RLS são avaliadas como o papel que consulta (anon na projeção)
-- e precisam de EXECUTE mesmo em função SECURITY DEFINER.
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.has_active_session(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.has_active_session(text) TO anon, authenticated;

-- AppSec (SEC-21): nenhuma política RLS usa is_session_code_active (as
-- políticas usam has_active_session) e o frontend NUNCA a chama diretamente
-- (verificado em src/). Quem a consome (add_session_rulebook /
-- delete_session_rulebook) é SECURITY DEFINER e a chama internamente — o
-- GRANT de anon é desnecessário. REMOVIDO para eliminar o oráculo de
-- enumeração de códigos de mesa sem rate limiting.
REVOKE ALL ON FUNCTION public.is_session_code_active(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_session_code_active(text, text) TO authenticated;

-- AppSec (SEC-21): sem GRANT para anon (oráculo de código eliminado).
REVOKE ALL ON FUNCTION public.get_session_public_status(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_session_public_status(text, text) TO authenticated;

-- Helpers internos: nenhum acesso externo.
REVOKE ALL ON FUNCTION public.mesaviva_is_gm_authorized(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.mesaviva_generate_room_code() FROM PUBLIC;

-- RPCs de sessão: apenas authenticated (jogadores/mestres sempre autenticados).
REVOKE ALL ON FUNCTION public.create_table_session(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_table_session(text, text, text) TO authenticated;

REVOKE ALL ON FUNCTION public.join_table_session(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_table_session(text) TO authenticated;

REVOKE ALL ON FUNCTION public.validate_gm_token(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.validate_gm_token(text, text) TO authenticated;

REVOKE ALL ON FUNCTION public.end_table_session(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.end_table_session(text, text) TO authenticated;

REVOKE ALL ON FUNCTION public.remove_character_as_gm(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_character_as_gm(text, text, text) TO authenticated;

REVOKE ALL ON FUNCTION public.delete_campaign_complete(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_campaign_complete(text, text) TO authenticated;

-- AppSec (SEC-22): movimento de token restrito a authenticated — os jogadores
-- do fluxo Supabase sempre passam pelo ProtectedRoute; a sessão ativa e a
-- propriedade do token são validadas DENTRO da função. Risco residual (SEC-23):
-- a identidade (character_id/player_id) é auto-declarada pelo cliente.
REVOKE ALL ON FUNCTION public.move_own_token(text, text, text, text, text, numeric, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.move_own_token(text, text, text, text, text, numeric, numeric) TO authenticated;

-- RPCs de mapa/rulebooks/tokens de jogador: anon+authenticated (mesma política
-- histórica do schema.sql — cada função valida sessão ativa/propriedade em
-- seu próprio corpo SECURITY DEFINER).
REVOKE ALL ON FUNCTION public.save_map_as_gm(text, text, text, text, text, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.save_map_as_gm(text, text, text, text, text, jsonb, text) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.delete_campaign_map(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_campaign_map(text, text, text) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.set_active_campaign_map(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_active_campaign_map(text, text, text) TO anon, authenticated;

-- AppSec (SEC-22): registro de livros restrito a authenticated (o upload no
-- frontend ocorre em contexto autenticado; quem possui o código da mesa não
-- deve conseguir injetar linhas/URLs arbitrárias na biblioteca alheia).
REVOKE ALL ON FUNCTION public.add_session_rulebook(text, text, text, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_session_rulebook(text, text, text, text, text, text, text, text) TO authenticated;

REVOKE ALL ON FUNCTION public.delete_session_rulebook(text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_session_rulebook(text, text, text, text) TO anon, authenticated;

-- Tokens do jogador: anon+authenticated (a identidade é auto-declarada, mas
-- toda mutation exige sessão ativa + propriedade do token — SEC-23).
REVOKE ALL ON FUNCTION public.upsert_player_token(text, text, text, text, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.upsert_player_token(text, text, text, text, text, jsonb) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.delete_player_token(text, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_player_token(text, text, text, text, text, text) TO anon, authenticated;


-- =============================================================================
-- PASSO 8 — STORAGE (bucket mesaviva-files) — ZERO BASE64 NO BANCO
-- Pastas: avatars/, tokens/, maps/, sheets/, pdfs/
-- =============================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'mesaviva-files',
  'mesaviva-files',
  true,
  52428800, -- 50 MB por arquivo (livros PDF e mapas em alta resolução)
  ARRAY[
    'image/png',
    'image/jpeg',
    'image/webp',
    'image/gif',
    'application/pdf'
    -- AppSec (SEC-04): 'image/svg+xml' REMOVIDO — SVG pode conter <script>
    -- e executar no domínio do Storage. O client também bloqueia SVG/HTML/JS.
  ]
)
ON CONFLICT (id) DO UPDATE
  SET public = EXCLUDED.public,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Políticas de Storage: leitura pública para projeção /mesa; escrita/remoção
-- apenas para usuários autenticados.
DROP POLICY IF EXISTS "mesaviva_files_select" ON storage.objects;
CREATE POLICY "mesaviva_files_select"
  ON storage.objects FOR SELECT
  TO anon, authenticated
  USING (bucket_id = 'mesaviva-files');

DROP POLICY IF EXISTS "mesaviva_files_insert" ON storage.objects;
CREATE POLICY "mesaviva_files_insert"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'mesaviva-files');

-- AppSec (SEC-05): UPDATE/DELETE exigem que o chamador seja o dono do objeto
-- (coluna owner preenchida pelo Supabase no upload autenticado). A remoção de
-- arquivos de terceiros (ação do Mestre) passa a ser feita pelos RPCs
-- SECURITY DEFINER (remove_character_as_gm / delete_campaign_complete).
DROP POLICY IF EXISTS "mesaviva_files_update" ON storage.objects;
CREATE POLICY "mesaviva_files_update"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (bucket_id = 'mesaviva-files' AND owner = (select auth.uid()))
  WITH CHECK (bucket_id = 'mesaviva-files' AND owner = (select auth.uid()));

DROP POLICY IF EXISTS "mesaviva_files_delete" ON storage.objects;
CREATE POLICY "mesaviva_files_delete"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (bucket_id = 'mesaviva-files' AND owner = (select auth.uid()));


-- =============================================================================
-- PASSO 9 — REALTIME (publicação idempotente + REPLICA IDENTITY)
-- =============================================================================
-- Não incluímos public.sessions para manter gm_token 100% privado.
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['campaigns', 'characters', 'monsters', 'maps', 'rulebooks'] LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
    END IF;
  END LOOP;
END;
$$;

-- REPLICA IDENTITY FULL: garante que os eventos postgres_changes dos canais
-- Realtime (campaigns, maps, characters, monsters, rulebooks) entreguem
-- a linha COMPLETA (id e campaign_id) em INSERT/UPDATE/DELETE para PC e Mobile. Idempotente.
ALTER TABLE public.campaigns REPLICA IDENTITY FULL;
ALTER TABLE public.maps REPLICA IDENTITY FULL;
ALTER TABLE public.characters REPLICA IDENTITY FULL;
ALTER TABLE public.monsters REPLICA IDENTITY FULL;
ALTER TABLE public.rulebooks REPLICA IDENTITY FULL;


-- =============================================================================
-- PASSO 10 — RECARREGA O CACHE DO POSTGREST (sempre por último)
-- =============================================================================
NOTIFY pgrst, 'reload schema';

-- FIM DO sync_all.sql — banco 100% sincronizado com o frontend.