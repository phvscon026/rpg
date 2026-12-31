-- =============================================================================
-- ProjetoRPG — SQL Consolidado de Mapas, Tokens, RLS e Realtime (Idempotente)
-- =============================================================================
-- Cole e execute diretamente no SQL Editor do Supabase.
-- 100% não-destrutivo: não apaga tabelas nem dados já salvos.
-- Mantém public.sessions protegida contra SELECT direto por anon/authenticated.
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

-- 2. Helpers SECURITY DEFINER para checar sessão ativa sem expor public.sessions
CREATE OR REPLACE FUNCTION public.has_active_session(p_campaign_id text)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.sessions
    WHERE campaign_id = p_campaign_id
      AND is_active = true
  );
$$;

GRANT EXECUTE ON FUNCTION public.has_active_session(text) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.is_session_code_active(
  p_campaign_id text,
  p_code text
)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.sessions
    WHERE campaign_id = p_campaign_id
      AND code = upper(regexp_replace(COALESCE(p_code, ''), '[^A-Za-z0-9]', '', 'g'))
      AND is_active = true
  );
$$;

GRANT EXECUTE ON FUNCTION public.is_session_code_active(text, text) TO anon, authenticated;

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
        AND is_active = true
        AND (
          gm_token = extensions.crypt(p_gm_token, gm_token)
          OR gm_token = p_gm_token
        )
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

-- 3. Políticas RLS de SELECT em public.campaigns e public.maps (anon + authenticated, zero subconsulta em sessions)
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT ON public.campaigns TO anon, authenticated;
GRANT SELECT ON public.maps TO anon, authenticated;
REVOKE ALL ON public.sessions FROM anon, authenticated;

DROP POLICY IF EXISTS "campaigns_select" ON public.campaigns;
CREATE POLICY "campaigns_select" ON public.campaigns FOR SELECT TO authenticated
  USING (
    owner_id IS NULL
    OR owner_id = (select auth.uid())
    OR public.has_active_session(public.campaigns.id)
  );

DROP POLICY IF EXISTS "campaigns_select_projection" ON public.campaigns;
CREATE POLICY "campaigns_select_projection" ON public.campaigns FOR SELECT TO anon
  USING (public.has_active_session(public.campaigns.id));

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
  USING (public.has_active_session(public.maps.campaign_id));

-- 4. Remove sobrecargas antigas de todas as RPCs de mapa e token antes de recriar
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
        'save_map_as_gm',
        'set_live_campaign_map',
        'set_active_campaign_map',
        'delete_campaign_map',
        'move_own_token',
        'upsert_player_token',
        'delete_player_token'
      )
  LOOP
    EXECUTE format('DROP FUNCTION IF EXISTS %s', fn.sig);
  END LOOP;
END;
$$;

-- 5. RPC: Salvar/Atualizar mapa como Mestre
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

-- 6. RPC: Definir mapa ativo da campanha automaticamente (somente Mestre)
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

-- 7. RPC: Apagar mapa da campanha (somente Mestre, atualiza active_map_id antes do DELETE)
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

GRANT EXECUTE ON FUNCTION public.delete_campaign_map(text, text, text) TO anon, authenticated;

-- 8. RPC: Movimentação segura de token pelo Jogador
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

GRANT EXECUTE ON FUNCTION public.move_own_token(text, text, text, text, text, numeric, numeric) TO anon, authenticated;

-- 9. RPC: Criar/Editar token próprio do Jogador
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
  IF length(v_clean_code) < 4 THEN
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

  IF pg_column_size(p_token) > 8192 THEN
    RAISE EXCEPTION 'Payload de token excessivo.' USING ERRCODE = '22023';
  END IF;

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

  IF position('data:' in lower(v_image_url)) > 0
     OR position('data:' in lower(v_image_path)) > 0 THEN
    RAISE EXCEPTION 'Base64 não é permitido em imagens de token; faça upload no Supabase Storage.'
      USING ERRCODE = '22023';
  END IF;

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

  SELECT tok INTO v_tok
  FROM jsonb_array_elements(v_tokens) AS tok
  WHERE tok->>'id' = v_id
  LIMIT 1;

  IF v_tok IS NOT NULL THEN
    IF coalesce(v_tok->>'kind', '') <> 'player'
       OR coalesce((v_tok->>'hidden')::boolean, false) THEN
      RAISE EXCEPTION 'Este token não pertence a um jogador.' USING ERRCODE = '42501';
    END IF;

    IF NOT (
      (
        NULLIF(btrim(COALESCE(v_tok->>'ownerCharacterId', '')), '') IS NULL
        AND NULLIF(btrim(COALESCE(v_tok->>'ownerPlayerId', '')), '') IS NULL
        AND NULLIF(btrim(COALESCE(v_tok->>'sourceId', '')), '') IS NULL
      )
      OR (v_player    <> '' AND (v_tok->>'ownerPlayerId'    = v_player    OR v_tok->>'sourceId'        = v_player))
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

GRANT EXECUTE ON FUNCTION public.upsert_player_token(text, text, text, text, text, jsonb) TO anon, authenticated;

-- 10. RPC: Remover token próprio do Jogador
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
  IF length(v_clean_code) < 4 THEN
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

  IF coalesce(v_tok->>'kind', '') <> 'player'
     OR coalesce((v_tok->>'hidden')::boolean, false) THEN
    RAISE EXCEPTION 'Este token não pertence a um jogador.' USING ERRCODE = '42501';
  END IF;

  IF NOT (
    (
      NULLIF(btrim(COALESCE(v_tok->>'ownerCharacterId', '')), '') IS NULL
      AND NULLIF(btrim(COALESCE(v_tok->>'ownerPlayerId', '')), '') IS NULL
      AND NULLIF(btrim(COALESCE(v_tok->>'sourceId', '')), '') IS NULL
    )
    OR (v_player    <> '' AND (v_tok->>'ownerPlayerId'    = v_player    OR v_tok->>'sourceId'        = v_player))
    OR (v_character <> '' AND (v_tok->>'ownerCharacterId' = v_character OR v_tok->>'sourceId'        = v_character))
  ) THEN
    RAISE EXCEPTION 'Permissão negada: este token não pertence a você.' USING ERRCODE = '42501';
  END IF;

  v_image_path := nullif(btrim(coalesce(v_tok->>'imagePath', '')), '');
  IF v_image_path IS NOT NULL
     AND (position('data:' in lower(v_image_path)) > 0 OR v_image_path LIKE '%..%') THEN
    v_image_path := NULL;
  END IF;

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

GRANT EXECUTE ON FUNCTION public.delete_player_token(text, text, text, text, text, text) TO anon, authenticated;

-- 11. Publicação Realtime idempotente para campaigns, maps, rulebooks, characters e monsters
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['campaigns', 'maps', 'rulebooks', 'characters', 'monsters'] LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
    END IF;
    EXECUTE format('ALTER TABLE public.%I REPLICA IDENTITY FULL', tbl);
  END LOOP;
END;
$$;

-- 12. Recarrega o schema cache do PostgREST imediatamente
NOTIFY pgrst, 'reload schema';
