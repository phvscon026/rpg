import { generateUUID } from '../../utils/uuid';
import { getSupabase, isSupabaseConfigured, supabase } from './client';
import { deleteAssets, uploadAsset } from './storage';

export interface CreatedSessionResult {
  sessionId: string;
  code: string;
  formattedCode: string;
  campaignId: string;
  campaignName: string;
  gmToken: string;
}

export interface JoinedSessionResult {
  sessionId: string;
  code: string;
  formattedCode: string;
  campaignId: string;
  campaignName: string;
}

export interface SharedRulebookItem {
  id: string;
  code: string;
  campaignId: string;
  title: string;
  fileName: string;
  pdfUrl: string;
  filePath: string;
  uploadedBy: string;
  addedAt: number;
}

/**
 * Cria uma sessão ativa como Mestre via RPC `create_table_session`.
 */
export async function createTableSession(params: {
  campaignId: string;
  campaignName: string;
  campaignSystem?: string;
}): Promise<CreatedSessionResult> {
  const client = getSupabase();
  const { data, error } = await client.rpc('create_table_session', {
    p_campaign_id: params.campaignId,
    p_campaign_name: params.campaignName,
    p_campaign_system: params.campaignSystem || 'D&D 5e',
  });

  if (error) {
    throw new Error(error.message || 'Não foi possível criar a sessão no Supabase.');
  }

  const row = data as {
    session_id?: string;
    code?: string;
    formatted_code?: string;
    campaign_id?: string;
    campaign_name?: string;
    gm_token?: string;
  } | null;

  if (!row?.code || !row?.gm_token || !row?.session_id) {
    throw new Error('Resposta inválida ao criar sessão da mesa.');
  }

  return {
    sessionId: row.session_id,
    code: row.code,
    formattedCode: row.formatted_code || row.code,
    campaignId: row.campaign_id || params.campaignId,
    campaignName: row.campaign_name || params.campaignName,
    gmToken: row.gm_token,
  };
}

/**
 * Valida o código de sala e entra como Jogador via RPC `join_table_session`.
 * Nunca recebe `gm_token`.
 */
export async function joinTableSession(code: string): Promise<JoinedSessionResult> {
  const client = getSupabase();
  const cleaned = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!cleaned) {
    throw new Error('Digite o código da mesa gerado pelo Mestre.');
  }

  const { data, error } = await client.rpc('join_table_session', {
    p_code: cleaned,
  });

  if (error) {
    throw new Error(error.message || 'Erro ao validar o código da mesa.');
  }

  const row = data as {
    session_id?: string;
    code?: string;
    formatted_code?: string;
    campaign_id?: string;
    campaign_name?: string;
  } | null;

  if (!row?.code || !row?.campaign_id || !row?.session_id) {
    throw new Error('Código de mesa inválido ou sessão já encerrada pelo Mestre.');
  }

  return {
    sessionId: row.session_id,
    code: row.code,
    formattedCode: row.formatted_code || row.code,
    campaignId: row.campaign_id,
    campaignName: row.campaign_name || 'Mesa de RPG',
  };
}

/**
 * Valida se o `gmToken` armazenado no `sessionStorage` ainda corresponde a uma sessão ativa.
 */
export async function validateGmToken(sessionId: string, gmToken: string): Promise<boolean> {
  if (!isSupabaseConfigured || !supabase) return true; // fallback offline
  const { data, error } = await supabase.rpc('validate_gm_token', {
    p_session_id: sessionId,
    p_gm_token: gmToken,
  });
  if (error) return false;
  return Boolean(data);
}

/**
 * Encerra a sessão ativa como Mestre via RPC `end_table_session`.
 */
export async function endTableSession(code: string, gmToken: string): Promise<boolean> {
  if (!isSupabaseConfigured || !supabase) return true;
  const { data, error } = await supabase.rpc('end_table_session', {
    p_code: code,
    p_gm_token: gmToken,
  });
  if (error) {
    throw new Error(error.message || 'Erro ao encerrar sessão.');
  }
  return Boolean(data);
}

/**
 * Remove personagem da campanha como Mestre via RPC `remove_character_as_gm`
 * e apaga fisicamente seus arquivos no Supabase Storage.
 */
export async function removeCharacterAsGm(params: {
  campaignId: string;
  characterId: string;
  gmToken: string;
}): Promise<{ deletedFiles: string[] }> {
  if (!isSupabaseConfigured || !supabase) {
    return { deletedFiles: [] };
  }

  const { data, error } = await supabase.rpc('remove_character_as_gm', {
    p_campaign_id: params.campaignId,
    p_character_id: params.characterId,
    p_gm_token: params.gmToken,
  });

  if (error) {
    throw new Error(error.message || 'Não foi possível remover o personagem da campanha.');
  }

  const result = data as { storage_paths?: string[] } | null;
  const paths = Array.isArray(result?.storage_paths) ? result.storage_paths : [];
  const deletedFiles = await deleteAssets(paths);
  return { deletedFiles };
}

/**
 * Exclui campanha no Postgres via RPC `delete_campaign_complete` e apaga
 * todos os arquivos físicos vinculados no Supabase Storage.
 */
export async function deleteCampaignRemote(
  campaignId: string,
  gmToken?: string | null,
): Promise<{ deletedFiles: string[] }> {
  if (!isSupabaseConfigured || !supabase) {
    return { deletedFiles: [] };
  }

  const { data, error } = await supabase.rpc('delete_campaign_complete', {
    p_campaign_id: campaignId,
    p_gm_token: gmToken ?? null,
  });

  if (error) {
    throw new Error(error.message || 'Falha ao excluir campanha no Supabase.');
  }

  const result = data as { storage_paths?: string[] } | null;
  const paths = Array.isArray(result?.storage_paths) ? result.storage_paths : [];
  const deletedFiles = await deleteAssets(paths);
  return { deletedFiles };
}

/**
 * Lista os livros PDF compartilhados da campanha/sessão.
 */
export async function listSessionRulebooks(campaignId: string): Promise<SharedRulebookItem[]> {
  if (!isSupabaseConfigured || !supabase) return [];

  const { data, error } = await supabase
    .from('rulebooks')
    .select('id, campaign_id, session_code, title, file_name, file_url, file_path, uploaded_by, created_at')
    .eq('campaign_id', campaignId)
    .order('created_at', { ascending: false });

  if (error || !data) return [];

  return data.map((row) => ({
    id: row.id,
    code: row.session_code || '',
    campaignId: row.campaign_id,
    title: row.title,
    fileName: row.file_name,
    pdfUrl: row.file_url,
    filePath: row.file_path,
    uploadedBy: row.uploaded_by || 'Mesa',
    addedAt: row.created_at ? new Date(row.created_at).getTime() : Date.now(),
  }));
}

/**
 * Envia um livro PDF para o Storage (`pdfs/`) e registra na tabela `rulebooks`.
 */
export async function uploadSessionRulebook(params: {
  campaignId: string;
  roomCode: string;
  file: File;
  uploadedBy: string;
}): Promise<SharedRulebookItem> {
  const client = getSupabase();
  const uploaded = await uploadAsset('pdfs', params.file, params.file.name);
  if (!uploaded) {
    throw new Error('Não foi possível enviar o arquivo PDF para o Storage.');
  }

  const id = generateUUID();
  const title = params.file.name.replace(/\.pdf$/i, '').trim() || 'Livro PDF';

  const { data, error } = await client.rpc('add_session_rulebook', {
    p_id: id,
    p_campaign_id: params.campaignId,
    p_session_code: params.roomCode,
    p_title: title,
    p_file_name: params.file.name,
    p_file_url: uploaded.url,
    p_file_path: uploaded.path,
    p_uploaded_by: params.uploadedBy || 'Jogador',
  });

  if (error || !data) {
    // Limpa arquivo órfão recém-enviado ao Storage caso a gravação no banco falhe
    await deleteAssets([uploaded.path]);
    throw new Error(error?.message || 'Erro ao salvar metadados do livro PDF.');
  }

  const row = data as {
    id?: string;
    campaign_id?: string;
    session_code?: string;
    title?: string;
    file_name?: string;
    file_url?: string;
    file_path?: string;
    uploaded_by?: string;
    created_at?: string;
  };

  return {
    id: row.id || id,
    code: row.session_code || params.roomCode,
    campaignId: row.campaign_id || params.campaignId,
    title: row.title || title,
    fileName: row.file_name || params.file.name,
    pdfUrl: row.file_url || uploaded.url,
    filePath: row.file_path || uploaded.path,
    uploadedBy: row.uploaded_by || params.uploadedBy,
    addedAt: row.created_at ? new Date(row.created_at).getTime() : Date.now(),
  };
}

function readGmTokenFromTabSession(provided?: string | null): string | null {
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
 * Remove um livro PDF da sessão via RPC SECURITY DEFINER `delete_session_rulebook`
 * e limpa o arquivo físico no Supabase Storage de forma não bloqueante (somente se exclusivo).
 */
export async function deleteSessionRulebook(params: {
  campaignId: string;
  rulebookId: string;
  gmToken?: string | null;
  sessionCode?: string | null;
}): Promise<{ deletedRulebookId: string; deletedFiles: string[] }> {
  if (!isSupabaseConfigured || !supabase) {
    return { deletedRulebookId: params.rulebookId, deletedFiles: [] };
  }

  const resolvedGmToken = readGmTokenFromTabSession(params.gmToken);
  const resolvedCode =
    params.sessionCode && params.sessionCode.trim().length > 0
      ? params.sessionCode.trim()
      : null;

  const { data, error } = await supabase.rpc('delete_session_rulebook', {
    p_campaign_id: String(params.campaignId),
    p_rulebook_id: String(params.rulebookId),
    p_gm_token: resolvedGmToken,
    p_session_code: resolvedCode,
  });

  if (error) {
    throw new Error(error.message || 'Falha ao remover livro PDF da sessão.');
  }

  const result = data as {
    deleted_rulebook_id?: string;
    file_path?: string;
    can_delete_storage?: boolean;
  } | null;

  let deletedFiles: string[] = [];
  if (result?.can_delete_storage && result.file_path) {
    try {
      deletedFiles = await deleteAssets([result.file_path]);
    } catch (storageErr) {
      console.warn('[ProjetoRPG Storage] Aviso ao remover livro PDF do Storage:', storageErr);
    }
  }

  return {
    deletedRulebookId: result?.deleted_rulebook_id || params.rulebookId,
    deletedFiles,
  };
}
