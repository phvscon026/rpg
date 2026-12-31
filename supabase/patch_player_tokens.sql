-- ============================================================================
-- patch_player_tokens.sql — ProjetoRPG / MesaViva
-- Gerenciamento de tokens do jogador no Mapa Tático.
--
-- Cria (de forma idempotente) as funções SECURITY DEFINER:
--   * public.upsert_player_token(p_campaign_id, p_session_code, p_map_id,
--                                p_player_id, p_character_id, p_token)
--   * public.delete_player_token(p_campaign_id, p_session_code, p_map_id,
--                                p_token_id, p_player_id, p_character_id)
--
-- Regras aplicadas DENTRO do banco (AppSec):
--   1. A sessão (p_session_code) precisa existir, estar ativa (is_active) e
--      pertencer à campanha p_campaign_id.
--   2. O mapa (p_map_id) precisa pertencer à mesma campanha.
--   3. Allowlist estrita de campos do token: id, label, x, y, size,
--      borderColor (aceita também 'color'), imageUrl, imagePath, conditions.
--      Campos privilegiados (hidden, kind, hp/hpCurrent/hpMax, monsterStats,
--      gmNotes, ownerPlayerId, ownerCharacterId, sourceId...) são SEMPRE
--      descartados — o jogador não consegue injetá-los.
--   4. ZERO Base64: 'data:' é proibido em imageUrl/imagePath (imagens vivem
--      no bucket mesaviva-files do Supabase Storage; SVG é bloqueado no
--      upload por magic bytes no frontend).
--   5. Atualização só é permitida em token PRÓPRIO: kind='player',
--      hidden=false e (ownerPlayerId = p_player_id OR ownerCharacterId/sourceId
--      = p_character_id). Tokens de mestre/monstros/outros jogadores são
--      recusados com erro de permissão (42501).
--   6. Criação força kind='player', hidden=false e os owners reais da sessão,
--      com limite de 10 tokens por jogador neste mapa.
--   7. Os tokens vivem em maps.data->'tokens' (jsonb) — as colunas de id são
--      text (campaigns.id, maps.id, sessions.code).
--   8. delete_player_token retorna { deleted_token_id, image_path,
--      can_delete_storage } para o frontend limpar a imagem órfã do Storage.
--
-- public.move_own_token já aplica a MESMA regra de propriedade
-- (ownerPlayerId/ownerCharacterId) e permanece inalterado.
--
-- Pronto para rodar no SQL Editor do Supabase (isolado e reexecutável).
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- ----------------------------------------------------------------------------
-- 1) Limpa TODOS os overload antigos (text/uuid/qualquer assinatura) para
--    evitar conflito e cache obsoleto do PostgREST.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_fn record;
BEGIN
  FOR v_fn IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN ('upsert_player_token', 'delete_player_token')
  LOOP
    EXECUTE 'DROP FUNCTION ' || v_fn.sig;
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 2) upsert_player_token — cria ou atualiza UM token do próprio jogador.
-- ----------------------------------------------------------------------------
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
  v_clean_code   text := btrim(coalesce(p_session_code, ''));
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

-- ----------------------------------------------------------------------------
-- 7) delete_player_token — remove UM token PRÓPRIO do jogador do mapa.
-- ----------------------------------------------------------------------------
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
  v_clean_code  text := btrim(coalesce(p_session_code, ''));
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

-- ----------------------------------------------------------------------------
-- 8) Permissões (mesma política das demais RPCs de sessão desta aplicação).
-- ----------------------------------------------------------------------------
GRANT EXECUTE ON FUNCTION public.upsert_player_token(text, text, text, text, text, jsonb) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_player_token(text, text, text, text, text, text) TO anon, authenticated;

-- public.move_own_token já valida a mesma regra de propriedade
-- (kind='player', hidden=false, ownerPlayerId/ownerCharacterId/sourceId).

-- ----------------------------------------------------------------------------
-- 9) Recarrega o cache do PostgREST.
-- ----------------------------------------------------------------------------
NOTIFY pgrst, 'reload schema';