-- =============================================================================
-- MesaViva RPG — Schema Completo para Supabase (Postgres + Storage + Realtime)
-- =============================================================================
-- Script 100% idempotente: pode ser colado e executado com segurança no
-- SQL Editor do painel do Supabase (https://supabase.com/dashboard).
-- =============================================================================

-- Extensão para geração de bytes aleatórios (gm_token e código de mesa)
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- -----------------------------------------------------------------------------
-- 1. FUNÇÃO DE TRIGGER PARA updated_at AUTOMÁTICO
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mesaviva_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- -----------------------------------------------------------------------------
-- 2. TABELAS PRINCIPAIS
-- -----------------------------------------------------------------------------

-- 2.1 Campanhas
CREATE TABLE IF NOT EXISTS public.campaigns (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  name text NOT NULL,
  system text NOT NULL DEFAULT 'D&D 5e',
  description text NOT NULL DEFAULT '',
  active_map_id text,
  initiative_state jsonb NOT NULL DEFAULT '{}'::jsonb,
  meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_campaigns_updated_at ON public.campaigns;
CREATE TRIGGER trg_campaigns_updated_at
  BEFORE UPDATE ON public.campaigns
  FOR EACH ROW EXECUTE FUNCTION public.mesaviva_set_updated_at();

-- 2.2 Sessões Ativas (Mestre <-> Jogadores via Código de Sala)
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

-- 2.3 Personagens (preserva o mesmo id do Modo Offline para upsert bidirecional)
CREATE TABLE IF NOT EXISTS public.characters (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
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

CREATE INDEX IF NOT EXISTS idx_characters_campaign_id ON public.characters(campaign_id);
CREATE INDEX IF NOT EXISTS idx_characters_updated_at ON public.characters(updated_at DESC);

DROP TRIGGER IF EXISTS trg_characters_updated_at ON public.characters;
CREATE TRIGGER trg_characters_updated_at
  BEFORE UPDATE ON public.characters
  FOR EACH ROW EXECUTE FUNCTION public.mesaviva_set_updated_at();

-- 2.4 Monstros do Bestiário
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

-- 2.5 Mapas Táticos (tokens, grid, desenhos, névoa — zero Base64, apenas URLs/paths do Storage)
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

-- 2.6 Livros e PDFs Compartilhados da Sessão / Campanha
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
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rulebooks_campaign_id ON public.rulebooks(campaign_id);
CREATE INDEX IF NOT EXISTS idx_rulebooks_session_code ON public.rulebooks(session_code);

-- -----------------------------------------------------------------------------
-- 3. ROW LEVEL SECURITY (RLS) E PERMISSÕES
-- -----------------------------------------------------------------------------

ALTER TABLE public.campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.characters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monsters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.maps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rulebooks ENABLE ROW LEVEL SECURITY;

-- Permissões de tabela para Data API (anon + authenticated)
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.campaigns TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.characters TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.monsters TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.maps TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.rulebooks TO anon, authenticated;

-- IMPORTANTE: Tabela sessions NUNCA é acessível diretamente por anon/authenticated
-- para impedir leitura direta do gm_token. Todo acesso passa pelas RPCs abaixo.
REVOKE ALL ON public.sessions FROM anon, authenticated;

-- Políticas explícitas (TO anon, authenticated) com USING e WITH CHECK
-- Nota: MesaViva opera por código de sala efêmero sem exigir login obrigatório.
DROP POLICY IF EXISTS "campaigns_select" ON public.campaigns;
CREATE POLICY "campaigns_select" ON public.campaigns FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "campaigns_insert" ON public.campaigns;
CREATE POLICY "campaigns_insert" ON public.campaigns FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "campaigns_update" ON public.campaigns;
CREATE POLICY "campaigns_update" ON public.campaigns FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "campaigns_delete" ON public.campaigns;
CREATE POLICY "campaigns_delete" ON public.campaigns FOR DELETE TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "characters_select" ON public.characters;
CREATE POLICY "characters_select" ON public.characters FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "characters_insert" ON public.characters;
CREATE POLICY "characters_insert" ON public.characters FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "characters_update" ON public.characters;
CREATE POLICY "characters_update" ON public.characters FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "characters_delete" ON public.characters;
CREATE POLICY "characters_delete" ON public.characters FOR DELETE TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "monsters_select" ON public.monsters;
CREATE POLICY "monsters_select" ON public.monsters FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "monsters_insert" ON public.monsters;
CREATE POLICY "monsters_insert" ON public.monsters FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "monsters_update" ON public.monsters;
CREATE POLICY "monsters_update" ON public.monsters FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "monsters_delete" ON public.monsters;
CREATE POLICY "monsters_delete" ON public.monsters FOR DELETE TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "maps_select" ON public.maps;
CREATE POLICY "maps_select" ON public.maps FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "maps_insert" ON public.maps;
CREATE POLICY "maps_insert" ON public.maps FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "maps_update" ON public.maps;
CREATE POLICY "maps_update" ON public.maps FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "maps_delete" ON public.maps;
CREATE POLICY "maps_delete" ON public.maps FOR DELETE TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "rulebooks_select" ON public.rulebooks;
CREATE POLICY "rulebooks_select" ON public.rulebooks FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "rulebooks_insert" ON public.rulebooks;
CREATE POLICY "rulebooks_insert" ON public.rulebooks FOR INSERT TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "rulebooks_update" ON public.rulebooks;
CREATE POLICY "rulebooks_update" ON public.rulebooks FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "rulebooks_delete" ON public.rulebooks;
CREATE POLICY "rulebooks_delete" ON public.rulebooks FOR DELETE TO anon, authenticated USING (true);

-- -----------------------------------------------------------------------------
-- 4. FUNÇÕES RPC SEGURAS (SECURITY DEFINER) PARA SESSÕES E AÇÕES DO MESTRE
-- -----------------------------------------------------------------------------

-- Helper interno: gera código de 6 caracteres sem caracteres ambíguos (sem 0/O/1/I)
CREATE OR REPLACE FUNCTION public.mesaviva_generate_room_code()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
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

REVOKE ALL ON FUNCTION public.mesaviva_generate_room_code() FROM PUBLIC;

-- 4.1 Criar sessão de mesa como Mestre
CREATE OR REPLACE FUNCTION public.create_table_session(
  p_campaign_id text,
  p_campaign_name text DEFAULT 'Nova Campanha',
  p_campaign_system text DEFAULT 'D&D 5e'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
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

  INSERT INTO public.campaigns (id, name, system)
  VALUES (
    p_campaign_id,
    COALESCE(NULLIF(trim(p_campaign_name), ''), 'Nova Campanha'),
    COALESCE(NULLIF(trim(p_campaign_system), ''), 'D&D 5e')
  )
  ON CONFLICT (id) DO UPDATE
    SET name = COALESCE(NULLIF(trim(EXCLUDED.name), ''), public.campaigns.name),
        updated_at = now()
  RETURNING name INTO v_campaign_name;

  v_code := public.mesaviva_generate_room_code();
  v_gm_token := encode(extensions.gen_random_bytes(24), 'hex');
  v_session_id := gen_random_uuid()::text;

  INSERT INTO public.sessions (id, campaign_id, code, gm_token, is_active)
  VALUES (v_session_id, p_campaign_id, v_code, v_gm_token, true);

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

GRANT EXECUTE ON FUNCTION public.create_table_session(text, text, text) TO anon, authenticated;

-- 4.2 Entrar na sessão como Jogador (NUNCA retorna gm_token)
CREATE OR REPLACE FUNCTION public.join_table_session(p_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean text;
  v_row record;
BEGIN
  v_clean := upper(regexp_replace(COALESCE(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  IF length(v_clean) < 4 THEN
    RETURN NULL;
  END IF;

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
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'session_id', v_row.session_id,
    'code', v_row.code,
    'formatted_code', substr(v_row.code, 1, 3) || '-' || substr(v_row.code, 4, 3),
    'campaign_id', v_row.campaign_id,
    'campaign_name', v_row.campaign_name
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.join_table_session(text) TO anon, authenticated;

-- 4.3 Validar gm_token (guarda de rota do Escudo do Mestre)
CREATE OR REPLACE FUNCTION public.validate_gm_token(
  p_session_id text,
  p_gm_token text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_session_id IS NULL OR p_gm_token IS NULL THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.sessions
    WHERE id = p_session_id
      AND gm_token = p_gm_token
      AND is_active = true
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.validate_gm_token(text, text) TO anon, authenticated;

-- 4.4 Encerrar sessão como Mestre
CREATE OR REPLACE FUNCTION public.end_table_session(
  p_code text,
  p_gm_token text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean text;
  v_updated integer;
BEGIN
  v_clean := upper(regexp_replace(COALESCE(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  UPDATE public.sessions
  SET is_active = false,
      ended_at = now()
  WHERE code = v_clean
    AND gm_token = p_gm_token
    AND is_active = true;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated > 0;
END;
$$;

GRANT EXECUTE ON FUNCTION public.end_table_session(text, text) TO anon, authenticated;

-- 4.5 Remover personagem da campanha como Mestre (retorna storage_paths para limpeza física)
CREATE OR REPLACE FUNCTION public.remove_character_as_gm(
  p_campaign_id text,
  p_character_id text,
  p_gm_token text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_authorized boolean;
  v_char record;
  v_paths text[] := ARRAY[]::text[];
BEGIN
  SELECT EXISTS (
    SELECT 1
    FROM public.sessions
    WHERE campaign_id = p_campaign_id
      AND gm_token = p_gm_token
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

  RETURN jsonb_build_object(
    'deleted_character_id', p_character_id,
    'storage_paths', to_jsonb(v_paths)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.remove_character_as_gm(text, text, text) TO anon, authenticated;

-- 4.6 Excluir campanha completa e retornar storage_paths exclusivos para limpeza no Storage
CREATE OR REPLACE FUNCTION public.delete_campaign_complete(
  p_campaign_id text,
  p_gm_token text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_has_active_session boolean;
  v_authorized boolean := true;
  v_paths text[] := ARRAY[]::text[];
BEGIN
  -- Se houver sessão ativa para a campanha, valida gm_token quando fornecido
  SELECT EXISTS (
    SELECT 1 FROM public.sessions
    WHERE campaign_id = p_campaign_id AND is_active = true
  ) INTO v_has_active_session;

  IF v_has_active_session AND p_gm_token IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.sessions
      WHERE campaign_id = p_campaign_id
        AND gm_token = p_gm_token
        AND is_active = true
    ) INTO v_authorized;

    IF NOT v_authorized THEN
      RAISE EXCEPTION 'Acesso negado: token de Mestre inválido para encerrar esta campanha.';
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

  RETURN jsonb_build_object(
    'deleted_campaign_id', p_campaign_id,
    'storage_paths', to_jsonb(COALESCE(v_paths, ARRAY[]::text[]))
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.delete_campaign_complete(text, text) TO anon, authenticated;

-- -----------------------------------------------------------------------------
-- 5. SUPABASE REALTIME PUBLICATION
-- (Não incluímos public.sessions para manter gm_token 100% privado)
-- -----------------------------------------------------------------------------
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

-- -----------------------------------------------------------------------------
-- 6. SUPABASE STORAGE BUCKET (mesaviva-files) — ZERO BASE64 NO BANCO
-- Pastas: avatars/, tokens/, maps/, sheets/, pdfs/
-- -----------------------------------------------------------------------------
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
    'image/svg+xml',
    'application/pdf'
  ]
)
ON CONFLICT (id) DO UPDATE
  SET public = EXCLUDED.public,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Políticas de Storage (upsert requer SELECT + INSERT + UPDATE; limpeza requer DELETE)
DROP POLICY IF EXISTS "mesaviva_files_select" ON storage.objects;
CREATE POLICY "mesaviva_files_select"
  ON storage.objects FOR SELECT
  TO anon, authenticated
  USING (bucket_id = 'mesaviva-files');

DROP POLICY IF EXISTS "mesaviva_files_insert" ON storage.objects;
CREATE POLICY "mesaviva_files_insert"
  ON storage.objects FOR INSERT
  TO anon, authenticated
  WITH CHECK (bucket_id = 'mesaviva-files');

DROP POLICY IF EXISTS "mesaviva_files_update" ON storage.objects;
CREATE POLICY "mesaviva_files_update"
  ON storage.objects FOR UPDATE
  TO anon, authenticated
  USING (bucket_id = 'mesaviva-files')
  WITH CHECK (bucket_id = 'mesaviva-files');

DROP POLICY IF EXISTS "mesaviva_files_delete" ON storage.objects;
CREATE POLICY "mesaviva_files_delete"
  ON storage.objects FOR DELETE
  TO anon, authenticated
  USING (bucket_id = 'mesaviva-files');
