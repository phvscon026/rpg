import type { Campaign, Character, CombatSession, Monster, Note, TacticalMapData } from '../../types';
import { isSupabaseConfigured, supabase } from './client';
import { deleteAssets, extractStoragePathFromUrl } from './storage';

/** Garante que URLs temporárias `blob:` ou `data:` NUNCA sejam persistidas no Supabase. */
export function sanitizeRemoteAssetUrl(url?: string | null): string {
  if (!url) return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (/^(blob:|data:)/i.test(trimmed)) return '';
  return trimmed;
}

export interface CharacterStoragePaths {
  avatarPath?: string;
  tokenPath?: string;
  portraitPath?: string;
  symbolPath?: string;
  pdfSheetPath?: string;
}

/**
 * Sincroniza (upsert) uma campanha no Postgres.
 */
export async function upsertCampaignRemote(campaign: Campaign): Promise<void> {
  if (!isSupabaseConfigured || !supabase) return;
  const { error } = await supabase.from('campaigns').upsert(
    {
      id: campaign.id,
      name: campaign.name,
      system: campaign.system || 'D&D 5e',
      description: campaign.description ?? '',
      active_map_id: campaign.activeMapId ?? null,
    },
    { onConflict: 'id' },
  );
  if (error) {
    console.warn('[MesaViva Sync] Erro ao salvar campanha no Supabase:', error.message);
  }
}

/**
 * Busca um personagem no Postgres pelo ID.
 */
export async function fetchCharacterRemote(characterId: string): Promise<{
  character: Record<string, unknown>;
  notes: Note[];
  updatedAtIso: string;
} | null> {
  if (!isSupabaseConfigured || !supabase) return null;

  const { data, error } = await supabase
    .from('characters')
    .select('*')
    .eq('id', characterId)
    .maybeSingle();

  if (error || !data) return null;

  const structured = (data.data ?? {}) as Record<string, unknown>;
  return {
    character: {
      ...structured,
      id: data.id,
      campaignId: data.campaign_id ?? structured.campaignId ?? '',
      name: data.name ?? structured.name ?? 'Personagem',
      race: data.race ?? structured.race ?? 'Humano',
      className: data.class_name ?? structured.className ?? 'Guerreiro',
      level: data.level ?? structured.level ?? 1,
      avatarUrl: data.avatar_url || structured.avatarUrl || '',
      tokenUrl: data.token_url || structured.tokenUrl || '',
      portraitUrl: data.portrait_url || structured.portraitUrl || '',
      organizationSymbolUrl: data.symbol_url || structured.organizationSymbolUrl || '',
      pdfSheetUrl: data.pdf_sheet_url || structured.pdfSheetUrl || '',
      pdfSheetFileName: data.pdf_sheet_name || structured.pdfSheetFileName || '',
      notes: Array.isArray(data.notes) ? data.notes : [],
      updatedAtIso: data.updated_at,
    },
    notes: Array.isArray(data.notes) ? (data.notes as Note[]) : [],
    updatedAtIso: data.updated_at,
  };
}

/**
 * Salva (upsert) um personagem no Postgres, sem Base64 (apenas URLs e paths do Storage).
 */
export async function upsertCharacterRemote(params: {
  campaignId?: string | null;
  character: Character;
  notes?: Note[];
  storagePaths?: CharacterStoragePaths;
}): Promise<{ updatedAtIso: string } | null> {
  if (!isSupabaseConfigured || !supabase) return null;

  const { character, notes, storagePaths } = params;
  const campaignId = params.campaignId || character.campaignId || null;

  // Garante que a campanha pai exista caso campaignId seja uma campanha válida
  if (campaignId && campaignId !== 'offline') {
    await supabase
      .from('campaigns')
      .upsert({ id: campaignId, name: 'Campanha', system: 'D&D 5e' }, { onConflict: 'id', ignoreDuplicates: true });
  }

  // Strip local-only IndexedDB blob IDs before storing JSONB in Postgres
  const cleanData: Record<string, unknown> = {
    ...character,
    avatarBlobId: undefined,
    tokenBlobId: undefined,
    portraitBlobId: undefined,
    organizationSymbolBlobId: undefined,
    pdfSheetBlobId: undefined,
  };

  const payload: Record<string, unknown> = {
    id: character.id,
    campaign_id: campaignId && campaignId !== 'offline' ? campaignId : null,
    name: character.name || 'Personagem',
    race: character.race || 'Humano',
    class_name: character.className || 'Guerreiro',
    level: character.level || 1,
    data: {
      ...cleanData,
      avatarUrl: sanitizeRemoteAssetUrl(character.avatarUrl) || undefined,
      tokenUrl: sanitizeRemoteAssetUrl(character.tokenUrl) || undefined,
      portraitUrl: sanitizeRemoteAssetUrl(character.portraitUrl) || undefined,
      organizationSymbolUrl: sanitizeRemoteAssetUrl(character.organizationSymbolUrl) || undefined,
      pdfSheetUrl: sanitizeRemoteAssetUrl(character.pdfSheetUrl) || undefined,
    },
    avatar_url: sanitizeRemoteAssetUrl(character.avatarUrl),
    avatar_path: storagePaths?.avatarPath ?? extractStoragePathFromUrl(character.avatarUrl) ?? '',
    token_url: sanitizeRemoteAssetUrl(character.tokenUrl),
    token_path: storagePaths?.tokenPath ?? extractStoragePathFromUrl(character.tokenUrl) ?? '',
    portrait_url: sanitizeRemoteAssetUrl(character.portraitUrl),
    portrait_path:
      storagePaths?.portraitPath ?? extractStoragePathFromUrl(character.portraitUrl) ?? '',
    symbol_url: sanitizeRemoteAssetUrl(character.organizationSymbolUrl),
    symbol_path:
      storagePaths?.symbolPath ??
      extractStoragePathFromUrl(character.organizationSymbolUrl) ??
      '',
    pdf_sheet_url: sanitizeRemoteAssetUrl(character.pdfSheetUrl),
    pdf_sheet_path:
      storagePaths?.pdfSheetPath ?? extractStoragePathFromUrl(character.pdfSheetUrl) ?? '',
    pdf_sheet_name: character.pdfSheetFileName || '',
  };

  if (notes !== undefined) {
    payload.notes = notes;
  }

  const { data, error } = await supabase
    .from('characters')
    .upsert(payload, { onConflict: 'id' })
    .select('updated_at')
    .single();

  if (error) {
    throw new Error(`Erro ao salvar personagem no Supabase: ${error.message}`);
  }

  return { updatedAtIso: data?.updated_at ?? new Date().toISOString() };
}

/**
 * Remove 1 ou vários personagens do Postgres e apaga fisicamente seus arquivos no Storage.
 */
export async function deleteCharactersRemote(characterIds: string[]): Promise<void> {
  if (!isSupabaseConfigured || !supabase || characterIds.length === 0) return;

  const { data: rows } = await supabase
    .from('characters')
    .select('id, avatar_path, token_path, portrait_path, symbol_path, pdf_sheet_path')
    .in('id', characterIds);

  const pathsToDelete: string[] = [];
  for (const r of rows ?? []) {
    if (r.avatar_path) pathsToDelete.push(r.avatar_path);
    if (r.token_path) pathsToDelete.push(r.token_path);
    if (r.portrait_path) pathsToDelete.push(r.portrait_path);
    if (r.symbol_path) pathsToDelete.push(r.symbol_path);
    if (r.pdf_sheet_path) pathsToDelete.push(r.pdf_sheet_path);
  }

  const { error } = await supabase.from('characters').delete().in('id', characterIds);
  if (error) {
    throw new Error(`Erro ao excluir fichas no Supabase: ${error.message}`);
  }

  if (pathsToDelete.length > 0) {
    await deleteAssets(pathsToDelete);
  }
}

/**
 * Remove o PDF de ficha vinculado a um personagem no Postgres e no Storage (somente se exclusivo).
 * Falhas no Storage não bloqueiam a desvinculação no banco.
 */
export async function removeCharacterPdfRemote(characterId: string): Promise<void> {
  if (!isSupabaseConfigured || !supabase) return;

  const { data } = await supabase
    .from('characters')
    .select('pdf_sheet_path, data')
    .eq('id', characterId)
    .maybeSingle();

  const existingPath = data?.pdf_sheet_path?.trim() || '';
  const cleanedData =
    data?.data && typeof data.data === 'object'
      ? {
          ...(data.data as Record<string, unknown>),
          pdfSheetUrl: undefined,
          pdfSheetFileName: undefined,
          pdfSheetBlobId: undefined,
        }
      : undefined;

  await supabase
    .from('characters')
    .update({
      pdf_sheet_url: '',
      pdf_sheet_path: '',
      pdf_sheet_name: '',
      ...(cleanedData ? { data: cleanedData } : {}),
    })
    .eq('id', characterId);

  if (existingPath) {
    try {
      const { count } = await supabase
        .from('characters')
        .select('id', { count: 'exact', head: true })
        .eq('pdf_sheet_path', existingPath)
        .neq('id', characterId);

      if (!count || count === 0) {
        await deleteAssets([existingPath]);
      }
    } catch (storageErr) {
      console.warn('[ProjetoRPG Storage] Aviso ao remover PDF da ficha no Storage:', storageErr);
    }
  }
}

/**
 * Salva (upsert) o estado do Mapa Tático no Postgres (zero Base64).
 */
export async function upsertMapRemote(
  map: TacticalMapData,
  storagePaths?: { imagePath?: string; fogPath?: string },
  gmToken?: string | null,
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !supabase || !map.campaignId) return { ok: true };

  const cleanData: Record<string, unknown> = {
    ...map,
    imageUrl: sanitizeRemoteAssetUrl(map.imageUrl) || undefined,
    imageBlobId: undefined,
    fogMaskBlobId: undefined,
    tokens: (map.tokens ?? []).map((t) => ({
      ...t,
      avatarBlobId: undefined,
      imageUrl: sanitizeRemoteAssetUrl(t.imageUrl) || undefined,
    })),
  };
  const resolvedImagePath = storagePaths?.imagePath ?? extractStoragePathFromUrl(map.imageUrl) ?? '';
  const resolvedGmToken = readPersistedGmToken(gmToken);

  // Usa RPC validada por gm_token / posse de campanha
  const { error: rpcError } = await supabase.rpc('save_map_as_gm', {
    p_campaign_id: String(map.campaignId),
    p_map_id: String(map.id),
    p_name: map.name || 'Mapa Tático',
    p_image_url: sanitizeRemoteAssetUrl(map.imageUrl),
    p_image_path: resolvedImagePath,
    p_data: cleanData,
    p_gm_token: resolvedGmToken,
  });

  if (rpcError) {
    console.warn('[ProjetoRPG Sync] Erro ao salvar mapa no Supabase:', rpcError.message);
    return { ok: false, error: rpcError.message };
  }
  return { ok: true };
}

function readPersistedGmToken(provided?: string | null): string | null {
  if (provided && provided.trim().length > 0) return provided.trim();
  try {
    const raw = sessionStorage.getItem('mesaviva:tabSession:v1');
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { gmToken?: unknown };
    if (typeof parsed.gmToken === 'string' && parsed.gmToken.trim().length > 0) {
      return parsed.gmToken.trim();
    }
  } catch {
    // sessionStorage indisponível
  }
  return null;
}

/**
 * Exclui um mapa da campanha via RPC `delete_campaign_map` (validando gm_token)
 * e tenta limpar o arquivo exclusivo no Supabase Storage sem bloquear a UI caso o Storage falhe.
 */
export async function deleteCampaignMapRemote(params: {
  campaignId: string;
  mapId: string;
  gmToken?: string | null;
}): Promise<{ nextActiveMapId: string | null; deletedFiles: string[] }> {
  if (!isSupabaseConfigured || !supabase) {
    return { nextActiveMapId: null, deletedFiles: [] };
  }

  const resolvedGmToken = readPersistedGmToken(params.gmToken);

  const { data, error } = await supabase.rpc('delete_campaign_map', {
    p_campaign_id: String(params.campaignId),
    p_gm_token: resolvedGmToken,
    p_map_id: String(params.mapId),
  });

  if (error) {
    throw new Error(error.message || 'Falha ao apagar mapa no Supabase.');
  }

  const result = data as {
    next_active_map_id?: string | null;
    image_path?: string;
    can_delete_storage?: boolean;
  } | null;

  let deletedFiles: string[] = [];
  if (result?.can_delete_storage && result.image_path) {
    try {
      deletedFiles = await deleteAssets([result.image_path]);
    } catch (storageErr) {
      console.warn('[ProjetoRPG Storage] Aviso ao remover imagem do mapa:', storageErr);
    }
  }

  return {
    nextActiveMapId: result?.next_active_map_id ?? null,
    deletedFiles,
  };
}

/**
 * Define o mapa ativo da campanha automaticamente via RPC `set_active_campaign_map`.
 */
export async function setActiveCampaignMapRemote(params: {
  campaignId: string;
  mapId: string | null;
  gmToken?: string | null;
}): Promise<{ activeMapId: string | null }> {
  if (!isSupabaseConfigured || !supabase) {
    return { activeMapId: params.mapId };
  }

  const resolvedGmToken = readPersistedGmToken(params.gmToken);

  const { data, error } = await supabase.rpc('set_active_campaign_map', {
    p_campaign_id: String(params.campaignId),
    p_map_id: params.mapId === null ? null : String(params.mapId),
    p_gm_token: resolvedGmToken,
  });

  if (error) {
    throw new Error(error.message || 'Falha ao atualizar mapa ativo da campanha.');
  }

  const result = data as { active_map_id?: string | null } | null;
  return {
    activeMapId: result?.active_map_id ?? params.mapId,
  };
}

/**
 * Movimenta exclusivamente o próprio token do jogador via RPC `move_own_token`.
 */
export async function moveOwnTokenRemote(params: {
  sessionCode: string;
  mapId: string;
  tokenId: string;
  characterId?: string | null;
  playerId?: string | null;
  x: number;
  y: number;
}): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !supabase) return { ok: true };

  const { error } = await supabase.rpc('move_own_token', {
    p_session_code: params.sessionCode,
    p_map_id: String(params.mapId),
    p_token_id: String(params.tokenId),
    p_character_id: params.characterId ?? '',
    p_player_id: params.playerId ?? '',
    p_x: Math.round(params.x),
    p_y: Math.round(params.y),
  });

  if (error) {
    console.warn('[ProjetoRPG Map] Movimento rejeitado pelo servidor:', error.message);
    return { ok: false, error: error.message };
  }
  return { ok: true };
}

/**
 * Payload mínimo e seguro de um token de jogador (allowlist espelhada no banco).
 * Campos privilegiados (hidden, kind, hp, monsterStats, gmNotes, owners) nunca
 * são enviados — o banco os imposta/descarta.
 */
export interface PlayerTokenPayload {
  id: string;
  label: string;
  x: number;
  y: number;
  size: string;
  borderColor: string;
  imageUrl?: string;
  imagePath?: string;
  conditions?: string[];
}

/**
 * Cria ou atualiza UM token próprio do jogador via RPC `upsert_player_token`
 * (valida sessão ativa, propriedade do token, allowlist e limite de 10 tokens).
 * Lança erro quando o servidor rejeita — o chamador faz rollback + toast.
 */
export async function upsertPlayerTokenRemote(params: {
  campaignId: string;
  sessionCode: string;
  mapId: string;
  playerId?: string | null;
  characterId?: string | null;
  token: PlayerTokenPayload;
}): Promise<{ token_id: string; created: boolean }> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Supabase não configurado — sincronização de tokens indisponível.');
  }
  if (!params.sessionCode) {
    throw new Error('Sessão inválida: código da mesa ausente.');
  }

  const { data, error } = await supabase.rpc('upsert_player_token', {
    p_campaign_id: String(params.campaignId),
    p_session_code: params.sessionCode,
    p_map_id: String(params.mapId),
    p_player_id: params.playerId ?? '',
    p_character_id: params.characterId ?? '',
    p_token: {
      id: params.token.id,
      label: params.token.label,
      x: Math.round(params.token.x),
      y: Math.round(params.token.y),
      size: params.token.size,
      borderColor: params.token.borderColor,
      imageUrl: params.token.imageUrl ?? '',
      imagePath: params.token.imagePath ?? '',
      conditions: params.token.conditions ?? [],
    },
  });

  if (error) {
    throw new Error(error.message || 'Falha ao salvar token no Supabase.');
  }

  const result = data as { token_id?: string; created?: boolean } | null;
  return {
    token_id: result?.token_id ?? params.token.id,
    created: Boolean(result?.created),
  };
}

/**
 * Remove UM token próprio do jogador via RPC `delete_player_token`.
 * Retorna o caminho da imagem no Storage e se ela pode ser apagada
 * (nenhum outro token da campanha a referencia). Lança erro quando o
 * servidor rejeita — o chamador faz rollback + toast.
 */
export async function deletePlayerTokenRemote(params: {
  campaignId: string;
  sessionCode: string;
  mapId: string;
  tokenId: string;
  playerId?: string | null;
  characterId?: string | null;
}): Promise<{ image_path: string | null; can_delete_storage: boolean }> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Supabase não configurado — sincronização de tokens indisponível.');
  }
  if (!params.sessionCode) {
    throw new Error('Sessão inválida: código da mesa ausente.');
  }

  const { data, error } = await supabase.rpc('delete_player_token', {
    p_campaign_id: String(params.campaignId),
    p_session_code: params.sessionCode,
    p_map_id: String(params.mapId),
    p_token_id: params.tokenId,
    p_player_id: params.playerId ?? '',
    p_character_id: params.characterId ?? '',
  });

  if (error) {
    throw new Error(error.message || 'Falha ao remover token no Supabase.');
  }

  const result = data as { image_path?: string | null; can_delete_storage?: boolean } | null;
  return {
    image_path: result?.image_path ?? null,
    can_delete_storage: Boolean(result?.can_delete_storage),
  };
}

/**
 * Busca os detalhes de uma campanha no Postgres pelo ID.
 */
export async function fetchCampaignRemote(campaignId: string): Promise<Campaign | null> {
  if (!isSupabaseConfigured || !supabase || !campaignId) return null;

  const { data, error } = await supabase
    .from('campaigns')
    .select('id, name, system, description, active_map_id, created_at, updated_at')
    .eq('id', campaignId)
    .maybeSingle();

  if (error || !data) return null;

  return {
    id: data.id,
    name: data.name || 'Mesa de RPG',
    system: data.system || 'D&D 5e',
    description: data.description || '',
    activeMapId: data.active_map_id ?? null,
    createdAt: data.created_at ? new Date(data.created_at).getTime() : Date.now(),
    updatedAt: data.updated_at ? new Date(data.updated_at).getTime() : Date.now(),
  };
}

/**
 * Busca todas as fichas salvas do perfil do usuário no Postgres (para escolha ao entrar na sala).
 */
export async function fetchAllProfileCharactersRemote(): Promise<Character[]> {
  if (!isSupabaseConfigured || !supabase) return [];

  const { data, error } = await supabase
    .from('characters')
    .select('*')
    .order('updated_at', { ascending: false })
    .limit(100);

  if (error || !data) return [];

  return data.map((row) => {
    const raw = (row.data ?? {}) as Partial<Character>;
    return {
      ...(raw as Character),
      id: row.id,
      campaignId: row.campaign_id || raw.campaignId || '',
      name: row.name || raw.name || 'Personagem',
      race: row.race || raw.race || 'Humano',
      className: row.class_name || raw.className || 'Guerreiro',
      level: row.level ?? raw.level ?? 1,
      avatarUrl: row.avatar_url || raw.avatarUrl || undefined,
      tokenUrl: row.token_url || raw.tokenUrl || undefined,
      portraitUrl: row.portrait_url || raw.portraitUrl || undefined,
      organizationSymbolUrl: row.symbol_url || raw.organizationSymbolUrl || undefined,
      pdfSheetUrl: row.pdf_sheet_url || raw.pdfSheetUrl || undefined,
      pdfSheetFileName: row.pdf_sheet_name || raw.pdfSheetFileName || undefined,
      updatedAt: row.updated_at ? new Date(row.updated_at).getTime() : Date.now(),
    };
  });
}

/**
 * Busca todos os personagens vinculados a uma campanha no Postgres.
 */
export async function fetchCampaignCharactersRemote(campaignId: string): Promise<Character[]> {
  if (!isSupabaseConfigured || !supabase || !campaignId) return [];

  const { data, error } = await supabase
    .from('characters')
    .select('*')
    .eq('campaign_id', campaignId)
    .order('updated_at', { ascending: false });

  if (error || !data) return [];

  return data.map((row) => {
    const raw = (row.data ?? {}) as Partial<Character>;
    return {
      ...(raw as Character),
      id: row.id,
      campaignId: row.campaign_id || campaignId,
      name: row.name || raw.name || 'Personagem',
      race: row.race || raw.race || 'Humano',
      className: row.class_name || raw.className || 'Guerreiro',
      level: row.level ?? raw.level ?? 1,
      avatarUrl: row.avatar_url || raw.avatarUrl || undefined,
      tokenUrl: row.token_url || raw.tokenUrl || undefined,
      portraitUrl: row.portrait_url || raw.portraitUrl || undefined,
      organizationSymbolUrl: row.symbol_url || raw.organizationSymbolUrl || undefined,
      pdfSheetUrl: row.pdf_sheet_url || raw.pdfSheetUrl || undefined,
      pdfSheetFileName: row.pdf_sheet_name || raw.pdfSheetFileName || undefined,
      updatedAt: row.updated_at ? new Date(row.updated_at).getTime() : Date.now(),
    };
  });
}

/**
 * Busca os mapas de uma campanha no Postgres.
 */
export async function fetchCampaignMapsRemote(campaignId: string): Promise<TacticalMapData[]> {
  if (!isSupabaseConfigured || !supabase || !campaignId) return [];

  const { data, error } = await supabase
    .from('maps')
    .select('id, campaign_id, name, image_url, data, updated_at')
    .eq('campaign_id', campaignId)
    .order('updated_at', { ascending: false });

  if (error || !data) return [];

  return data.map((row) => mapRowToTacticalMap(row));
}

/**
 * Busca um mapa específico pelo ID no Postgres (usado quando active_map_id aponta
 * para um mapa ainda não presente no IndexedDB local do jogador).
 */
export async function fetchMapByIdRemote(
  campaignId: string,
  mapId: string,
): Promise<TacticalMapData | null> {
  if (!isSupabaseConfigured || !supabase || !campaignId || !mapId) return null;

  const { data, error } = await supabase
    .from('maps')
    .select('id, campaign_id, name, image_url, data, updated_at')
    .eq('campaign_id', campaignId)
    .eq('id', mapId)
    .maybeSingle();

  if (error || !data) return null;
  return mapRowToTacticalMap(data);
}

function mapRowToTacticalMap(row: {
  id: string;
  campaign_id: string;
  name?: string | null;
  image_url?: string | null;
  data?: unknown;
  updated_at?: string | null;
}): TacticalMapData {
  const raw = (row.data ?? {}) as Partial<TacticalMapData>;
  return {
    id: row.id,
    campaignId: row.campaign_id,
    name: row.name || raw.name || 'Mapa Tático',
    imageUrl: row.image_url || raw.imageUrl,
    width: raw.width ?? 1600,
    height: raw.height ?? 1000,
    gridEnabled: raw.gridEnabled ?? true,
    gridSize: raw.gridSize ?? 64,
    gridOffsetX: raw.gridOffsetX ?? 0,
    gridOffsetY: raw.gridOffsetY ?? 0,
    gridOpacity: raw.gridOpacity ?? 0.3,
    gridColor: raw.gridColor ?? '#FFFFFF',
    snapToGrid: raw.snapToGrid ?? true,
    fogEnabled: raw.fogEnabled ?? false,
    tokens: Array.isArray(raw.tokens) ? raw.tokens : [],
    drawings: Array.isArray(raw.drawings) ? raw.drawings : [],
    updatedAt: row.updated_at ? new Date(row.updated_at).getTime() : Date.now(),
  };
}

/**
 * Busca todas as campanhas acessíveis pelo usuário autenticado (com active_map_id e initiative_state).
 */
export async function fetchAllCampaignsRemote(): Promise<
  Array<{ campaign: Campaign; initiativeState: CombatSession | null }>
> {
  if (!isSupabaseConfigured || !supabase) return [];

  const { data, error } = await supabase
    .from('campaigns')
    .select('id, name, system, description, active_map_id, initiative_state, created_at, updated_at')
    .order('updated_at', { ascending: false })
    .limit(100);

  if (error || !data) return [];

  return data.map((row) => {
    const campaign: Campaign = {
      id: row.id,
      name: row.name || 'Mesa de RPG',
      system: row.system || 'D&D 5e',
      description: row.description || '',
      activeMapId: row.active_map_id ?? null,
      createdAt: row.created_at ? new Date(row.created_at).getTime() : Date.now(),
      updatedAt: row.updated_at ? new Date(row.updated_at).getTime() : Date.now(),
    };
    const rawInit = row.initiative_state as Partial<CombatSession> | null;
    const initiativeState: CombatSession | null =
      rawInit && typeof rawInit === 'object' && Array.isArray(rawInit.combatants)
        ? {
            id: rawInit.id || `combat-${row.id}`,
            campaignId: row.id,
            active: Boolean(rawInit.active),
            round: typeof rawInit.round === 'number' ? rawInit.round : 1,
            turnIndex: typeof rawInit.turnIndex === 'number' ? rawInit.turnIndex : 0,
            combatants: rawInit.combatants,
            updatedAt: typeof rawInit.updatedAt === 'number' ? rawInit.updatedAt : campaign.updatedAt,
          }
        : null;
    return { campaign, initiativeState };
  });
}

/**
 * Persiste o estado do rastreador de iniciativa na coluna `campaigns.initiative_state`.
 */
export async function upsertCampaignInitiativeRemote(
  campaignId: string,
  combat: CombatSession,
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !supabase || !campaignId) return { ok: true };

  const cleanCombat: CombatSession = {
    ...combat,
    campaignId,
    combatants: combat.combatants.map((c) => ({
      ...c,
      avatarBlobId: undefined,
    })),
  };

  const { error } = await supabase
    .from('campaigns')
    .update({ initiative_state: cleanCombat })
    .eq('id', campaignId);

  if (error) {
    return { ok: false, error: error.message };
  }
  return { ok: true };
}

/**
 * Busca todos os monstros do bestiário de uma campanha no Postgres.
 */
export async function fetchCampaignMonstersRemote(campaignId: string): Promise<Monster[]> {
  if (!isSupabaseConfigured || !supabase || !campaignId) return [];

  const { data, error } = await supabase
    .from('monsters')
    .select('id, campaign_id, name, data, token_url, updated_at')
    .eq('campaign_id', campaignId)
    .order('name', { ascending: true });

  if (error || !data) return [];

  return data.map((row) => {
    const raw = (row.data ?? {}) as Partial<Monster>;
    return {
      ...(raw as Monster),
      id: row.id,
      campaignId: row.campaign_id || campaignId,
      name: row.name || raw.name || 'Criatura',
      size: raw.size ?? 'Médio',
      type: raw.type ?? 'Criatura',
      alignment: raw.alignment ?? 'Imparcial',
      armorClass: raw.armorClass ?? 12,
      hpMax: raw.hpMax ?? 15,
      hpFormula: raw.hpFormula ?? '2d8+6',
      speed: raw.speed ?? '9 m',
      abilities: raw.abilities ?? { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
      challengeRating: raw.challengeRating ?? '1',
      traits: Array.isArray(raw.traits) ? raw.traits : [],
      actions: Array.isArray(raw.actions) ? raw.actions : [],
      tokenColor: raw.tokenColor ?? '#B83E3A',
      updatedAt: row.updated_at ? new Date(row.updated_at).getTime() : Date.now(),
    };
  });
}

/**
 * Salva (upsert) um monstro no Postgres (zero Base64 / zero blob:).
 */
export async function upsertMonsterRemote(monster: Monster): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !supabase || !monster.campaignId) return { ok: true };

  const cleanData: Record<string, unknown> = {
    ...monster,
    avatarBlobId: undefined,
  };

  const { error } = await supabase.from('monsters').upsert(
    {
      id: monster.id,
      campaign_id: monster.campaignId,
      name: monster.name || 'Criatura',
      data: cleanData,
      token_url: '',
      token_path: '',
    },
    { onConflict: 'id' },
  );

  if (error) {
    return { ok: false, error: error.message };
  }
  return { ok: true };
}

/**
 * Remove um monstro do Postgres.
 */
export async function deleteMonsterRemote(monsterId: string): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !supabase || !monsterId) return { ok: true };

  const { error } = await supabase.from('monsters').delete().eq('id', monsterId);
  if (error) {
    return { ok: false, error: error.message };
  }
  return { ok: true };
}
