import type { MonsterReviewItem } from '../../shared/monsterExtractionTypes';

export type AiProvider = 'ollama' | 'openai-compatible';

export interface AiConfigDto {
  enabled: boolean;
  provider: AiProvider;
  baseUrl: string;
  model: string;
  sdUrl?: string;
}

export interface AiStatusDto {
  online: boolean;
  models: string[];
  provider: AiProvider;
  baseUrl: string;
  model: string;
  enabled: boolean;
  error?: string;
}

export interface ReviewQueueItemDto extends MonsterReviewItem {
  campaignId?: string;
}

export async function fetchAiConfig(): Promise<AiConfigDto | null> {
  try {
    const res = await fetch('/api/ai/config');
    if (!res.ok) return null;
    const data = (await res.json()) as { ok: boolean; config?: AiConfigDto };
    return data.ok && data.config ? data.config : null;
  } catch {
    return null;
  }
}

export async function saveAiConfig(patch: Partial<AiConfigDto>): Promise<AiConfigDto> {
  const res = await fetch('/api/ai/config', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  const data = (await res.json()) as { ok: boolean; config?: AiConfigDto; error?: string };
  if (!res.ok || !data.ok || !data.config) {
    throw new Error(data.error || 'Erro ao salvar configuração de IA.');
  }
  return data.config;
}

export async function fetchAiStatus(params?: {
  provider?: AiProvider;
  baseUrl?: string;
}): Promise<AiStatusDto> {
  try {
    const qs = new URLSearchParams();
    if (params?.provider) qs.set('provider', params.provider);
    if (params?.baseUrl) qs.set('baseUrl', params.baseUrl);
    const url = `/api/ai/status${qs.toString() ? `?${qs.toString()}` : ''}`;
    const res = await fetch(url);
    if (!res.ok) {
      return {
        online: false,
        models: [],
        provider: params?.provider ?? 'ollama',
        baseUrl: params?.baseUrl ?? 'http://127.0.0.1:11434',
        model: 'qwen2.5:7b',
        enabled: true,
        error: 'Servidor local indisponível.',
      };
    }
    return (await res.json()) as AiStatusDto;
  } catch {
    return {
      online: false,
      models: [],
      provider: params?.provider ?? 'ollama',
      baseUrl: params?.baseUrl ?? 'http://127.0.0.1:11434',
      model: 'qwen2.5:7b',
      enabled: true,
      error: 'Servidor local indisponível.',
    };
  }
}

export async function testAiConnection(params: {
  provider?: AiProvider;
  baseUrl?: string;
  model?: string;
}): Promise<{ ok: boolean; reachable: boolean; modelAvailable: boolean; message: string }> {
  const res = await fetch('/api/ai/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return (await res.json()) as {
    ok: boolean;
    reachable: boolean;
    modelAvailable: boolean;
    message: string;
  };
}

export async function extractSinglePageApi(params: {
  pdfId: string;
  campaignId: string;
  pageNumber: number;
  pageText: string;
}): Promise<{ ok: boolean; monsters: ReviewQueueItemDto[]; error?: string }> {
  const res = await fetch('/api/ai/extract-page', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...params, saveToQueue: true }),
  });
  return (await res.json()) as { ok: boolean; monsters: ReviewQueueItemDto[]; error?: string };
}

export async function summarizePdfPageApi(params: {
  pageText: string;
  question?: string;
}): Promise<{ ok: boolean; summary: string; error?: string }> {
  const res = await fetch('/api/ai/summarize-page', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return (await res.json()) as { ok: boolean; summary: string; error?: string };
}

export async function uploadPdfToServer(
  pdfId: string,
  blob: Blob,
  campaignId?: string,
): Promise<string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/pdf',
    'x-pdf-id': pdfId,
  };
  if (campaignId) headers['x-campaign-id'] = campaignId;

  const res = await fetch('/api/ai/upload-pdf', {
    method: 'POST',
    headers,
    body: blob,
  });
  const data = (await res.json()) as { ok: boolean; pdfId?: string; error?: string };
  if (!res.ok || !data.ok || !data.pdfId) {
    throw new Error(data.error || 'Falha ao enviar PDF para o servidor local.');
  }
  return data.pdfId;
}

export async function deleteUploadedPdfOnServer(pdfId: string): Promise<void> {
  try {
    await fetch(`/api/ai/uploads/pdf/${encodeURIComponent(pdfId)}`, { method: 'DELETE' });
  } catch {
    // Modo offline — ignora
  }
}

export async function startPdfBestiaryExtractionApi(params: {
  pdfId: string;
  campaignId: string;
  mode: 'auto' | 'range' | 'page';
  startPage?: number;
  endPage?: number;
}): Promise<{ ok: boolean; jobId?: string; error?: string }> {
  const res = await fetch('/api/ai/extract-pdf', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return (await res.json()) as { ok: boolean; jobId?: string; error?: string };
}

export async function cancelExtractionJobApi(jobId: string): Promise<void> {
  await fetch(`/api/ai/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' });
}

export async function completeMonsterWithAiApi(params: {
  campaignId: string;
  prompt: string;
  saveToQueue?: boolean;
}): Promise<{ ok: boolean; monster: ReviewQueueItemDto | null; error?: string }> {
  const res = await fetch('/api/ai/complete-monster', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return (await res.json()) as {
    ok: boolean;
    monster: ReviewQueueItemDto | null;
    error?: string;
  };
}

export async function fetchReviewQueueApi(campaignId: string): Promise<ReviewQueueItemDto[]> {
  try {
    const res = await fetch(`/api/ai/review-queue?campaignId=${encodeURIComponent(campaignId)}`);
    if (!res.ok) return [];
    const data = (await res.json()) as { ok: boolean; items?: ReviewQueueItemDto[] };
    return data.ok && Array.isArray(data.items) ? data.items : [];
  } catch {
    return [];
  }
}

export async function updateReviewQueueItemApi(
  id: string,
  patch: Partial<ReviewQueueItemDto>,
): Promise<ReviewQueueItemDto | null> {
  const res = await fetch(`/api/ai/review-queue/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  const data = (await res.json()) as { ok: boolean; item?: ReviewQueueItemDto };
  return data.ok && data.item ? data.item : null;
}

export async function uploadTokenImageApi(file: File, campaignId?: string): Promise<string> {
  const headers: Record<string, string> = { 'Content-Type': file.type || 'image/png' };
  if (campaignId) headers['x-campaign-id'] = campaignId;
  const res = await fetch('/api/ai/upload-token', {
    method: 'POST',
    headers,
    body: file,
  });
  const data = (await res.json()) as { ok: boolean; tokenUrl?: string; error?: string };
  if (!res.ok || !data.ok || !data.tokenUrl) {
    throw new Error(data.error || 'Erro ao enviar imagem do token.');
  }
  return data.tokenUrl;
}

export async function approveReviewQueueApi(
  ids: string[],
): Promise<{ ok: boolean; approved: ReviewQueueItemDto[]; error?: string }> {
  const res = await fetch('/api/ai/review-queue/approve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids }),
  });
  return (await res.json()) as { ok: boolean; approved: ReviewQueueItemDto[]; error?: string };
}

export async function discardReviewQueueItemApi(id: string): Promise<boolean> {
  const res = await fetch(`/api/ai/review-queue/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  return res.ok;
}
