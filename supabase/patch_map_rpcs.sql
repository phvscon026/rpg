-- =============================================================================
-- ProjetoRPG — Patch Rápido e Seguro de RPCs do Mapa Tático
-- =============================================================================
-- Cole e execute diretamente no SQL Editor do Supabase.
-- 100% não-destrutivo: NÃO apaga tabelas nem dados já salvos.
-- =============================================================================

-- 1. Garante colunas necessárias em public.campaigns (idempotente)
ALTER TABLE public.campaigns
  ADD COLUMN IF NOT EXISTS active_map_id text;
ALTER TABLE public.campaigns
  ADD COLUMN IF NOT EXISTS is_map_live boolean NOT NULL DEFAULT false;

-- 2. Helper interno de autorização do Mestre (gm_token ativo OU posse via auth.uid())
DROP FUNCTION IF EXISTS public.mesaviva_is_gm_authorized(uuid, text);
DROP FUNCTION IF EXISTS public.mesaviva_is_gm_authorized(text, text);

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

  IF p_gm_token IS NOT NULL AND length(trim(p_gm_token)) > 0 THEN
    IF EXISTS (
      SELECT 1
      FROM public.sessions
      WHERE campaign_id = p_campaign_id
        AND gm_token = p_gm_token
        AND is_active = true
    ) THEN
      RETURN true;
    END IF;
  END IF;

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

-- 3. Salvar/Atualizar mapa como Mestre
DROP FUNCTION IF EXISTS public.save_map_as_gm(uuid, uuid, text, text, text, jsonb, text);
DROP FUNCTION IF EXISTS public.save_map_as_gm(text, text, text, text, text, jsonb, text);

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

GRANT EXECUTE ON FUNCTION public.save_map_as_gm(text, text, text, text, text, jsonb, text) TO anon, authenticated;

-- 4. Apagar mapa da campanha (exclusivo do Mestre)
DROP FUNCTION IF EXISTS public.delete_campaign_map(uuid, uuid, text);
DROP FUNCTION IF EXISTS public.delete_campaign_map(text, text, text);

CREATE OR REPLACE FUNCTION public.delete_campaign_map(
  p_campaign_id text,
  p_map_id text,
  p_gm_token text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_map record;
  v_was_live boolean := false;
  v_paths text[] := ARRAY[]::text[];
BEGIN
  IF NOT public.mesaviva_is_gm_authorized(p_campaign_id, p_gm_token) THEN
    RAISE EXCEPTION 'Acesso negado: apenas o Mestre pode apagar mapas.';
  END IF;

  SELECT image_path, fog_path
  INTO v_map
  FROM public.maps
  WHERE id = p_map_id
    AND campaign_id = p_campaign_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'deleted_map_id', p_map_id,
      'was_live', false,
      'storage_paths', '[]'::jsonb
    );
  END IF;

  SELECT (active_map_id = p_map_id AND is_map_live = true)
  INTO v_was_live
  FROM public.campaigns
  WHERE id = p_campaign_id;

  IF NULLIF(v_map.image_path, '') IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.maps
      WHERE id <> p_map_id AND image_path = v_map.image_path
    ) THEN
      v_paths := array_append(v_paths, v_map.image_path);
    END IF;
  END IF;

  IF NULLIF(v_map.fog_path, '') IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.maps
      WHERE id <> p_map_id AND fog_path = v_map.fog_path
    ) THEN
      v_paths := array_append(v_paths, v_map.fog_path);
    END IF;
  END IF;

  UPDATE public.campaigns
  SET active_map_id = CASE WHEN active_map_id = p_map_id THEN NULL ELSE active_map_id END,
      is_map_live = CASE WHEN active_map_id = p_map_id THEN false ELSE is_map_live END,
      updated_at = now()
  WHERE id = p_campaign_id;

  DELETE FROM public.maps
  WHERE id = p_map_id
    AND campaign_id = p_campaign_id;

  RETURN jsonb_build_object(
    'deleted_map_id', p_map_id,
    'was_live', COALESCE(v_was_live, false),
    'storage_paths', to_jsonb(v_paths)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.delete_campaign_map(text, text, text) TO anon, authenticated;

-- 5. Transmitir / Encerrar transmissão de mapa ao vivo (exclusivo do Mestre)
DROP FUNCTION IF EXISTS public.set_live_campaign_map(uuid, uuid, boolean, text);
DROP FUNCTION IF EXISTS public.set_live_campaign_map(text, text, boolean, text);

CREATE OR REPLACE FUNCTION public.set_live_campaign_map(
  p_campaign_id text,
  p_map_id text DEFAULT NULL,
  p_is_live boolean DEFAULT true,
  p_gm_token text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT public.mesaviva_is_gm_authorized(p_campaign_id, p_gm_token) THEN
    RAISE EXCEPTION 'Acesso negado: apenas o Mestre pode transmitir ou encerrar o mapa da mesa.';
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
  SET active_map_id = CASE WHEN COALESCE(p_is_live, false) THEN p_map_id ELSE COALESCE(p_map_id, active_map_id) END,
      is_map_live = COALESCE(p_is_live, false),
      updated_at = now()
  WHERE id = p_campaign_id;

  RETURN jsonb_build_object(
    'campaign_id', p_campaign_id,
    'active_map_id', p_map_id,
    'is_map_live', COALESCE(p_is_live, false)
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.set_live_campaign_map(text, text, boolean, text) TO anon, authenticated;

-- 6. Movimentação segura de token pelo Jogador (apenas x e y do próprio token visível)
DROP FUNCTION IF EXISTS public.move_own_token(text, uuid, text, text, text, numeric, numeric);
DROP FUNCTION IF EXISTS public.move_own_token(text, text, text, text, text, numeric, numeric);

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
        (NULLIF(p_character_id, '') IS NOT NULL AND (tok->>'ownerCharacterId' = p_character_id OR tok->>'sourceId' = p_character_id))
        OR (NULLIF(p_player_id, '') IS NOT NULL AND tok->>'ownerPlayerId' = p_player_id)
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

GRANT EXECUTE ON FUNCTION public.move_own_token(text, text, text, text, text, numeric, numeric) TO anon, authenticated;

-- 7. Recarrega imediatamente o schema cache do PostgREST
NOTIFY pgrst, 'reload schema';
