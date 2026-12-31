-- =============================================================================
-- ProjetoRPG — Patch Completo de Permissões RLS, Storage e RPCs (Sem Perda de Dados)
-- =============================================================================
-- Corrige: `permission denied for table sessions` em rulebooks, maps, characters,
-- campaigns, Realtime (postgres_changes) e Projeção (/mesa e /sala/:id/projecao),
-- mantendo `public.sessions` e `gm_token` 100% protegidos contra leitura direta.
-- =============================================================================

-- 1. Mantém public.sessions revogada para acesso direto (nunca expõe gm_token)
REVOKE ALL ON TABLE public.sessions FROM anon, authenticated;

-- 2. Garante GRANTs básicos de tabela (controle real feito por RLS abaixo)
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, UPDATE ON public.profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.campaigns TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.characters TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.monsters TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.maps TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.rulebooks TO authenticated;

-- Projeção (/mesa e /sala/:id/projecao): leitura estrita via RLS apenas do mapa ao vivo
GRANT SELECT ON public.campaigns TO anon;
GRANT SELECT ON public.maps TO anon;

-- 3. Funções auxiliares SECURITY DEFINER de escopo mínimo (substituem subconsultas em sessions)
DROP FUNCTION IF EXISTS public.has_active_session(uuid);
DROP FUNCTION IF EXISTS public.has_active_session(text);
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
GRANT EXECUTE ON FUNCTION public.has_active_session(text) TO anon, authenticated;

DROP FUNCTION IF EXISTS public.is_session_code_active(uuid, text);
DROP FUNCTION IF EXISTS public.is_session_code_active(text, text);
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
GRANT EXECUTE ON FUNCTION public.is_session_code_active(text, text) TO anon, authenticated;

DROP FUNCTION IF EXISTS public.get_session_public_status(uuid, text);
DROP FUNCTION IF EXISTS public.get_session_public_status(text, text);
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
GRANT EXECUTE ON FUNCTION public.get_session_public_status(text, text) TO anon, authenticated;

-- 4. Recria todas as policies RLS sem nenhuma subconsulta direta a public.sessions
DROP POLICY IF EXISTS "campaigns_select" ON public.campaigns;
CREATE POLICY "campaigns_select" ON public.campaigns FOR SELECT TO authenticated
  USING (
    owner_id IS NULL
    OR (select auth.uid()) = owner_id
    OR public.has_active_session(public.campaigns.id)
  );

DROP POLICY IF EXISTS "campaigns_select_projection" ON public.campaigns;
CREATE POLICY "campaigns_select_projection" ON public.campaigns FOR SELECT TO anon
  USING (
    is_map_live = true
    AND public.has_active_session(public.campaigns.id)
  );

DROP POLICY IF EXISTS "characters_select" ON public.characters;
CREATE POLICY "characters_select" ON public.characters FOR SELECT TO authenticated
  USING (
    owner_id IS NULL
    OR (select auth.uid()) = owner_id
    OR public.has_active_session(public.characters.campaign_id)
  );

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
        AND c.is_map_live = true
        AND c.active_map_id = public.maps.id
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

-- 5. RPC segura para adicionar livro PDF na sessão (valida código ativo ou posse)
DROP FUNCTION IF EXISTS public.add_session_rulebook(text, text, text, text, text, text, text, text);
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
  v_id text := COALESCE(NULLIF(trim(p_id), ''), gen_random_uuid()::text);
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
    v_id,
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
    'id', v_id,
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

GRANT EXECUTE ON FUNCTION public.add_session_rulebook(text, text, text, text, text, text, text, text) TO anon, authenticated;

-- 6. Garante políticas de Storage no bucket mesaviva-files (SELECT, INSERT, UPDATE p/ upsert, DELETE)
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

DROP POLICY IF EXISTS "mesaviva_files_update" ON storage.objects;
CREATE POLICY "mesaviva_files_update"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (bucket_id = 'mesaviva-files')
  WITH CHECK (bucket_id = 'mesaviva-files');

DROP POLICY IF EXISTS "mesaviva_files_delete" ON storage.objects;
CREATE POLICY "mesaviva_files_delete"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (bucket_id = 'mesaviva-files');

-- 7. Recarrega o schema cache do PostgREST imediatamente
NOTIFY pgrst, 'reload schema';
