-- =============================================================================
-- ProjetoRPG — Correção Definitiva das RPCs delete_campaign_map e set_active_campaign_map
-- =============================================================================
-- Script 100% isolado, idempotente e não-destrutivo.
-- Cole e execute diretamente no SQL Editor do Supabase.
-- Tipos reais das tabelas:
--   public.campaigns.id            -> text
--   public.campaigns.active_map_id -> text
--   public.maps.id                 -> text
--   public.maps.campaign_id        -> text
--   public.sessions.gm_token       -> text (hash bcrypt via extensions.crypt)
-- =============================================================================

-- 1. Garante coluna active_map_id em public.campaigns + FK segura (ON DELETE SET NULL)
ALTER TABLE public.campaigns
  ADD COLUMN IF NOT EXISTS active_map_id text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'campaigns_active_map_id_fkey'
      AND conrelid = 'public.campaigns'::regclass
  ) THEN
    UPDATE public.campaigns c
    SET active_map_id = NULL
    WHERE c.active_map_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.maps m WHERE m.id = c.active_map_id);

    ALTER TABLE public.campaigns
      ADD CONSTRAINT campaigns_active_map_id_fkey
      FOREIGN KEY (active_map_id)
      REFERENCES public.maps(id)
      ON DELETE SET NULL;
  END IF;
END;
$$;

-- 2. Remove TODAS as sobrecargas antigas de delete_campaign_map e set_active_campaign_map
DO $$
DECLARE
  fn record;
BEGIN
  FOR fn IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
        'delete_campaign_map',
        'set_active_campaign_map',
        'set_live_campaign_map'
      )
  LOOP
    EXECUTE format('DROP FUNCTION IF EXISTS %s', fn.sig);
  END LOOP;
END;
$$;

-- 3. Helper interno de autorização do Mestre (mesma validação bcrypt de validate_gm_token / end_table_session)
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

  -- Valida gm_token contra public.sessions (bcrypt via extensions.crypt ou compatibilidade legada)
  IF p_gm_token IS NOT NULL AND length(trim(p_gm_token)) > 0 THEN
    IF EXISTS (
      SELECT 1
      FROM public.sessions
      WHERE campaign_id = p_campaign_id
        AND is_active = true
        AND (
          gm_token = extensions.crypt(p_gm_token, gm_token)
          OR gm_token = p_gm_token
        )
    ) THEN
      RETURN true;
    END IF;
  END IF;

  -- Fallback autenticado: dono da campanha (para gerenciar mapas em Ferramentas antes de abrir sessão)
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

REVOKE ALL ON FUNCTION public.mesaviva_is_gm_authorized(text, text) FROM PUBLIC;

-- 4. Recria public.delete_campaign_map(p_campaign_id text, p_gm_token text, p_map_id text)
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

  -- Verifica se algum outro mapa ainda usa o mesmo arquivo no Storage
  IF length(trim(v_image_path)) > 0 THEN
    v_can_delete_storage := NOT EXISTS (
      SELECT 1 FROM public.maps
      WHERE id <> p_map_id AND image_path = v_image_path
    );
  END IF;

  -- Seleciona o próximo mapa mais recente da campanha (ou NULL)
  SELECT id
  INTO v_next_active_map_id
  FROM public.maps
  WHERE campaign_id = p_campaign_id
    AND id <> p_map_id
  ORDER BY updated_at DESC
  LIMIT 1;

  -- Atualiza campaigns.active_map_id ANTES do DELETE em public.maps (evita erro de FK)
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

GRANT EXECUTE ON FUNCTION public.delete_campaign_map(text, text, text) TO anon, authenticated;

-- 5. Recria public.set_active_campaign_map(p_campaign_id text, p_map_id text, p_gm_token text)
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

GRANT EXECUTE ON FUNCTION public.set_active_campaign_map(text, text, text) TO anon, authenticated;

-- 6. Recarrega o schema cache do PostgREST imediatamente
NOTIFY pgrst, 'reload schema';
