import type { Campaign, Character, Note, TacticalMapData } from '../../types';
import { isSupabaseConfigured, supabase } from './client';
import { deleteAssets, extractStoragePathFromUrl } from './storage';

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
      is_map_live: Boolean(campaign.isMapLive),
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
    data: cleanData,
    avatar_url: character.avatarUrl || '',
    avatar_path: storagePaths?.avatarPath ?? extractStoragePathFromUrl(character.avatarUrl) ?? '',
    token_url: character.tokenUrl || '',
    token_path: storagePaths?.tokenPath ?? extractStoragePathFromUrl(character.tokenUrl) ?? '',
    portrait_url: character.portraitUrl || '',
    portrait_path:
      storagePaths?.portraitPath ?? extractStoragePathFromUrl(character.portraitUrl) ?? '',
    symbol_url: character.organizationSymbolUrl || '',
    symbol_path:
      storagePaths?.symbolPath ??
      extractStoragePathFromUrl(character.organizationSymbolUrl) ??
      '',
    pdf_sheet_url: character.pdfSheetUrl || '',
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
 * Remove o PDF de ficha vinculado a um personagem no Postgres e no Storage.
 */
export async function removeCharacterPdfRemote(characterId: string): Promise<void> {
  if (!isSupabaseConfigured || !supabase) return;

  const { data } = await supabase
    .from('characters')
    .select('pdf_sheet_path')
    .eq('id', characterId)
    .maybeSingle();

  if (data?.pdf_sheet_path) {
    await deleteAssets([data.pdf_sheet_path]);
  }

  await supabase
    .from('characters')
    .update({ pdf_sheet_url: '', pdf_sheet_path: '', pdf_sheet_name: '' })
    .eq('id', characterId);
}

/**
 * Salva (upsert) o estado do Mapa Tático no Postgres (zero Base64).
 */
export async function upsertMapRemote(
  map: TacticalMapData,
  storagePaths?: { imagePath?: string; fogPath?: string },
  gmToken?: string | null,
): Promise<void> {
  if (!isSupabaseConfigured || !supabase || !map.campaignId) return;

  const cleanData: Record<string, unknown> = {
    ...map,
    imageBlobId: undefined,
    fogMaskBlobId: undefined,
  };
  const resolvedImagePath = storagePaths?.imagePath ?? extractStoragePathFromUrl(map.imageUrl) ?? '';

  // Usa RPC validada por gm_token / posse de campanha
  const { error: rpcError } = await supabase.rpc('save_map_as_gm', {
    p_campaign_id: map.campaignId,
    p_map_id: map.id,
    p_name: map.name || 'Mapa Tático',
    p_image_url: map.imageUrl || '',
    p_image_path: resolvedImagePath,
    p_data: cleanData,
    p_gm_token: gmToken ?? null,
  });

  if (rpcError) {
    console.warn('[MesaViva Sync] Erro ao salvar mapa no Supabase:', rpcError.message);
  }
}

/**
 * Exclui um mapa da campanha via RPC `delete_campaign_map` (validando gm_token)
 * e apaga os arquivos exclusivos retornados no Supabase Storage.
 */
export async function deleteCampaignMapRemote(params: {
  campaignId: string;
  mapId: string;
  gmToken?: string | null;
}): Promise<{ deletedFiles: string[]; wasLive: boolean }> {
  if (!isSupabaseConfigured || !supabase) {
    return { deletedFiles: [], wasLive: false };
  }

  const { data, error } = await supabase.rpc('delete_campaign_map', {
    p_campaign_id: params.campaignId,
    p_map_id: params.mapId,
    p_gm_token: params.gmToken ?? null,
  });

  if (error) {
    throw new Error(error.message || 'Falha ao apagar mapa no Supabase.');
  }

  const result = data as { storage_paths?: string[]; was_live?: boolean } | null;
  const paths = Array.isArray(result?.storage_paths) ? result.storage_paths : [];
  const deletedFiles = await deleteAssets(paths);
  return { deletedFiles, wasLive: Boolean(result?.was_live) };
}

/**
 * Define/Transmite ou encerra o mapa ao vivo da campanha via RPC `set_live_campaign_map`.
 */
export async function setLiveCampaignMapRemote(params: {
  campaignId: string;
  mapId: string | null;
  isLive: boolean;
  gmToken?: string | null;
}): Promise<{ activeMapId: string | null; isMapLive: boolean }> {
  if (!isSupabaseConfigured || !supabase) {
    return { activeMapId: params.mapId, isMapLive: params.isLive };
  }

  // Chaves e tipos EXATOS esperados pela RPC public.set_live_campaign_map
  // (text, text, boolean, text). Nunca enviar `undefined` — PostgREST não
  // resolve a assinatura e devolve "Could not find the function ...".
  const { data, error } = await supabase.rpc('set_live_campaign_map', {
    p_campaign_id: params.campaignId,
    p_map_id: params.mapId ?? null,
    p_is_live: Boolean(params.isLive),
    p_gm_token: params.gmToken ?? null,
  });

  if (error) {
    throw new Error(error.message || 'Falha ao atualizar transmissão do mapa.');
  }

  const result = data as { active_map_id?: string | null; is_map_live?: boolean } | null;
  return {
    activeMapId: result?.active_map_id ?? params.mapId,
    isMapLive: Boolean(result?.is_map_live),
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
}): Promise<boolean> {
  if (!isSupabaseConfigured || !supabase) return true;

  const { error } = await supabase.rpc('move_own_token', {
    p_session_code: params.sessionCode,
    p_map_id: params.mapId,
    p_token_id: params.tokenId,
    p_character_id: params.characterId ?? '',
    p_player_id: params.playerId ?? '',
    p_x: Math.round(params.x),
    p_y: Math.round(params.y),
  });

  if (error) {
    console.warn('[MesaViva Map] Movimento rejeitado pelo servidor:', error.message);
    return false;
  }
  return true;
}

/**
 * Busca os detalhes de uma campanha no Postgres pelo ID.
 */
export async function fetchCampaignRemote(campaignId: string): Promise<Campaign | null> {
  if (!isSupabaseConfigured || !supabase || !campaignId) return null;

  const { data, error } = await supabase
    .from('campaigns')
    .select('id, name, system, description, active_map_id, is_map_live, created_at, updated_at')
    .eq('id', campaignId)
    .maybeSingle();

  if (error || !data) return null;

  return {
    id: data.id,
    name: data.name || 'Mesa de RPG',
    system: data.system || 'D&D 5e',
    description: data.description || '',
    activeMapId: data.active_map_id ?? null,
    isMapLive: Boolean(data.is_map_live),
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

  return data.map((row) => {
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
  });
}
