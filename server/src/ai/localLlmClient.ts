import crypto from 'node:crypto';
import {
  MonsterExtractionResponseSchema,
  type ExtractedMonster,
  type MonsterReviewItem,
} from '../../../shared/monsterExtractionTypes.ts';
import { DEFAULT_BASE_URLS, normalizeBaseUrl, type AiProvider } from './aiConfigStore.ts';
import {
  buildMonsterCompletionMessages,
  buildMonsterExtractionMessages,
  type OllamaChatMessage,
} from './monsterExtractionPrompt.ts';
import { MONSTER_EXTRACTION_SCHEMA } from './monsterExtractionSchema.ts';
import {
  completeMonsterWithOllama,
  extractMonstersWithOllama,
  listOllamaModels,
  testOllamaConnection,
  type ListOllamaModelsResult,
  type OllamaExtractionResult,
  type OllamaModelInfo,
  type TestOllamaConnectionResult,
} from './ollamaExtractor.ts';

export interface LocalLlmExtractParams {
  provider: AiProvider;
  baseUrl?: string;
  model: string;
  pageText: string;
  pageNumber: number;
  sourcePdfId?: string;
  mergedWithNextPage?: boolean;
  signal?: AbortSignal;
}

export interface LocalLlmCompleteParams {
  provider: AiProvider;
  baseUrl?: string;
  model: string;
  prompt: string;
  signal?: AbortSignal;
}

export interface LocalLlmConnectionParams {
  provider: AiProvider;
  baseUrl?: string;
  model?: string;
}

function resolveBaseUrl(provider: AiProvider, baseUrl?: string): string {
  const chosen = baseUrl?.trim() ? baseUrl : DEFAULT_BASE_URLS[provider];
  return normalizeBaseUrl(chosen);
}

function stripMarkdownCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fencedMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fencedMatch) {
    return fencedMatch[1].trim();
  }
  return trimmed;
}

function isAbortError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === 'AbortError' || err.name === 'TimeoutError' || err.message.includes('aborted'))
  );
}

function toReviewItem(
  monster: ExtractedMonster,
  sourcePdfId: string,
  sourcePage: number,
): MonsterReviewItem {
  return {
    ...monster,
    id: crypto.randomUUID(),
    sourcePdfId,
    sourcePage,
    tokenUrl: '',
    status: 'pending',
  };
}

async function runOpenAiCompatibleChat(params: {
  baseUrl: string;
  model: string;
  messages: OllamaChatMessage[];
  sourcePdfId: string;
  sourcePage: number;
  signal?: AbortSignal;
}): Promise<OllamaExtractionResult> {
  const cleanUrl = normalizeBaseUrl(params.baseUrl);
  const endpoint = `${cleanUrl}/chat/completions`;

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: params.signal,
      body: JSON.stringify({
        model: params.model,
        temperature: 0,
        messages: params.messages,
        response_format: {
          type: 'json_schema',
          json_schema: {
            name: 'monster_extraction',
            strict: true,
            schema: MONSTER_EXTRACTION_SCHEMA,
          },
        },
      }),
    });
  } catch (err) {
    if (isAbortError(err)) {
      return {
        ok: false,
        monsters: [],
        code: 'ABORTED',
        error: 'Extração cancelada pelo usuário.',
      };
    }
    return {
      ok: false,
      monsters: [],
      code: 'OLLAMA_OFFLINE',
      error: `Não foi possível conectar ao servidor OpenAI-compatible em ${cleanUrl}. Verifique se LM Studio / llama.cpp / LocalAI está ativo.`,
      details: err instanceof Error ? err.message : String(err),
    };
  }

  if (!response.ok) {
    const bodyText = await response.text().catch(() => '');
    return {
      ok: false,
      monsters: [],
      code: 'HTTP_ERROR',
      error: `Servidor OpenAI-compatible respondeu com HTTP ${response.status}. Verifique se o modelo "${params.model}" está carregado.`,
      details: bodyText.slice(0, 500),
    };
  }

  let data: { choices?: Array<{ message?: { content?: unknown } }> };
  try {
    data = (await response.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
  } catch (err) {
    return {
      ok: false,
      monsters: [],
      code: 'INVALID_JSON',
      error: 'Resposta HTTP do servidor local não é um JSON válido.',
      details: err instanceof Error ? err.message : String(err),
    };
  }

  const rawContent =
    typeof data?.choices?.[0]?.message?.content === 'string'
      ? data.choices[0].message.content
      : '';
  if (!rawContent.trim()) {
    return {
      ok: false,
      monsters: [],
      code: 'INVALID_JSON',
      error: 'O modelo retornou conteúdo vazio.',
    };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(stripMarkdownCodeFences(rawContent));
  } catch (err) {
    return {
      ok: false,
      monsters: [],
      code: 'INVALID_JSON',
      error: 'A saída do modelo não pôde ser interpretada como JSON válido.',
      details: err instanceof Error ? err.message : String(err),
    };
  }

  const validation = MonsterExtractionResponseSchema.safeParse(parsedJson);
  if (!validation.success) {
    const summary = validation.error.issues
      .slice(0, 5)
      .map((issue) => `${issue.path.join('.') || 'root'}: ${issue.message}`)
      .join('; ');
    return {
      ok: false,
      monsters: [],
      code: 'SCHEMA_VALIDATION_ERROR',
      error: `A ficha retornada não passou na validação do schema (${summary}).`,
      details: summary,
    };
  }

  return {
    ok: true,
    monsters: validation.data.monsters.map((m) =>
      toReviewItem(m, params.sourcePdfId, params.sourcePage),
    ),
  };
}

async function listOpenAiCompatibleModels(baseUrl: string): Promise<ListOllamaModelsResult> {
  const cleanUrl = normalizeBaseUrl(baseUrl);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const response = await fetch(`${cleanUrl}/models`, {
      method: 'GET',
      signal: controller.signal,
    });
    if (!response.ok) {
      return {
        ok: false,
        models: [],
        error: `Servidor OpenAI-compatible retornou HTTP ${response.status} ao listar modelos.`,
      };
    }

    const data = (await response.json()) as {
      data?: Array<{ id?: string; created?: number }>;
    };

    const models: OllamaModelInfo[] = Array.isArray(data?.data)
      ? data.data
          .filter((m): m is { id: string; created?: number } => typeof m?.id === 'string' && m.id.length > 0)
          .map((m) => ({
            name: m.id,
            size: 0,
            modifiedAt: m.created ? new Date(m.created * 1000).toISOString() : '',
          }))
      : [];

    return { ok: true, models };
  } catch (err) {
    const timedOut = isAbortError(err);
    return {
      ok: false,
      models: [],
      error: timedOut
        ? `Tempo esgotado (5s) ao conectar em ${cleanUrl}.`
        : `Servidor OpenAI-compatible inacessível em ${cleanUrl}. Verifique se LM Studio / llama.cpp está ligado.`,
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function extractMonstersWithLocalLlm(
  params: LocalLlmExtractParams,
): Promise<OllamaExtractionResult> {
  const baseUrl = resolveBaseUrl(params.provider, params.baseUrl);
  if (params.provider === 'ollama') {
    return extractMonstersWithOllama({
      baseUrl,
      model: params.model,
      pageText: params.pageText,
      pageNumber: params.pageNumber,
      sourcePdfId: params.sourcePdfId,
      mergedWithNextPage: params.mergedWithNextPage,
      signal: params.signal,
    });
  }

  const messages = buildMonsterExtractionMessages({
    pageText: params.pageText,
    pageNumber: params.pageNumber,
    mergedWithNextPage: params.mergedWithNextPage,
  });

  return runOpenAiCompatibleChat({
    baseUrl,
    model: params.model,
    messages,
    sourcePdfId: params.sourcePdfId ?? '',
    sourcePage: params.pageNumber,
    signal: params.signal,
  });
}

export async function completeMonsterWithLocalLlm(
  params: LocalLlmCompleteParams,
): Promise<OllamaExtractionResult> {
  const baseUrl = resolveBaseUrl(params.provider, params.baseUrl);
  if (params.provider === 'ollama') {
    return completeMonsterWithOllama({
      baseUrl,
      model: params.model,
      prompt: params.prompt,
      signal: params.signal,
    });
  }

  const messages = buildMonsterCompletionMessages(params.prompt);
  return runOpenAiCompatibleChat({
    baseUrl,
    model: params.model,
    messages,
    sourcePdfId: 'ai-generated',
    sourcePage: 0,
    signal: params.signal,
  });
}

export async function chatTextWithLocalLlm(params: {
  provider: AiProvider;
  baseUrl?: string;
  model: string;
  messages: OllamaChatMessage[];
  signal?: AbortSignal;
}): Promise<{ ok: true; text: string } | { ok: false; error: string; aborted?: boolean }> {
  const cleanUrl = resolveBaseUrl(params.provider, params.baseUrl);
  const endpoint =
    params.provider === 'ollama' ? `${cleanUrl}/api/chat` : `${cleanUrl}/chat/completions`;

  try {
    const body =
      params.provider === 'ollama'
        ? {
            model: params.model,
            stream: false,
            messages: params.messages,
            options: { temperature: 0.2, num_ctx: 8192, num_predict: 1200 },
          }
        : {
            model: params.model,
            temperature: 0.2,
            messages: params.messages,
          };

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: params.signal,
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      return {
        ok: false,
        error: `Servidor local respondeu HTTP ${res.status}${txt ? `: ${txt.slice(0, 200)}` : ''}`,
      };
    }

    const payload = (await res.json()) as {
      message?: { content?: unknown };
      choices?: Array<{ message?: { content?: unknown } }>;
    };
    const raw =
      params.provider === 'ollama'
        ? payload?.message?.content
        : payload?.choices?.[0]?.message?.content;
    const text = typeof raw === 'string' ? raw.trim() : '';
    if (!text) {
      return { ok: false, error: 'O modelo retornou resposta vazia.' };
    }
    return { ok: true, text };
  } catch (err) {
    if (isAbortError(err)) {
      return { ok: false, error: 'Requisição cancelada.', aborted: true };
    }
    return {
      ok: false,
      error: `Não foi possível conectar ao servidor de IA local em ${cleanUrl}.`,
    };
  }
}

export async function listLocalLlmModels(
  params: LocalLlmConnectionParams,
): Promise<ListOllamaModelsResult> {
  const baseUrl = resolveBaseUrl(params.provider, params.baseUrl);
  if (params.provider === 'ollama') {
    return listOllamaModels(baseUrl);
  }
  return listOpenAiCompatibleModels(baseUrl);
}

export async function testLocalLlmConnection(
  params: LocalLlmConnectionParams,
): Promise<TestOllamaConnectionResult> {
  const baseUrl = resolveBaseUrl(params.provider, params.baseUrl);
  if (params.provider === 'ollama') {
    return testOllamaConnection(baseUrl, params.model);
  }

  const listResult = await listOpenAiCompatibleModels(baseUrl);
  if (!listResult.ok) {
    return {
      ok: false,
      reachable: false,
      modelAvailable: false,
      models: [],
      message:
        listResult.error ??
        `Servidor OpenAI-compatible inacessível em ${baseUrl}. Verifique se está ativo.`,
    };
  }

  if (!params.model?.trim()) {
    return {
      ok: true,
      reachable: true,
      modelAvailable: listResult.models.length > 0,
      models: listResult.models,
      message: `Conectado ao servidor OpenAI-compatible em ${baseUrl} (${listResult.models.length} modelo(s) disponível(is)).`,
    };
  }

  const target = params.model.trim().toLowerCase();
  const modelAvailable = listResult.models.some((m) => m.name.toLowerCase() === target);

  if (!modelAvailable) {
    return {
      ok: false,
      reachable: true,
      modelAvailable: false,
      models: listResult.models,
      message: `Servidor ativo em ${baseUrl}, mas o modelo "${params.model}" não está listado em /models.`,
    };
  }

  return {
    ok: true,
    reachable: true,
    modelAvailable: true,
    models: listResult.models,
    message: `Conectado ao servidor OpenAI-compatible em ${baseUrl} com o modelo "${params.model}".`,
  };
}
