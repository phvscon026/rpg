-- =============================================================================
-- ProjetoRPG — Patch de Remoção Segura de Livros PDF (Idempotente)
-- =============================================================================
-- Cole e execute diretamente no SQL Editor do Supabase.
-- 100% não-destrutivo: não apaga tabelas nem dados já salvos.
-- Mantém public.sessions protegida contra leitura direta por anon/authenticated.
-- =============================================================================

-- 1. Remove sobrecargas antigas de delete_session_rulebook (via pg_proc)
DO $$
DECLARE
  fn record;
BEGIN
  FOR fn IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'delete_session_rulebook'
  LOOP
    EXECUTE format('DROP FUNCTION IF EXISTS %s', fn.sig);
  END LOOP;
END;
$$;

-- 2. RPC SECURITY DEFINER: remover livro PDF da sessão (Mestre ou Jogador na sessão ativa)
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

  -- Validação segura sem expor public.sessions:
  -- (1) Mestre autorizado via gm_token ativo ou posse da campanha (auth.uid())
  -- (2) Jogador com código de sessão ativo pertencente à mesma campaign_id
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

  -- Verifica se algum outro livro ainda referencia o mesmo arquivo no Storage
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

GRANT EXECUTE ON FUNCTION public.delete_session_rulebook(text, text, text, text) TO anon, authenticated;

-- 3. Garante que public.rulebooks entrega payload antigo em eventos DELETE do Realtime
ALTER TABLE public.rulebooks REPLICA IDENTITY FULL;

-- 4. Garante policies de Storage (mesaviva-files) compatíveis com anon + authenticated (pdfs/ e sheets/)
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

-- 5. Recarrega imediatamente o schema cache do PostgREST
NOTIFY pgrst, 'reload schema';
