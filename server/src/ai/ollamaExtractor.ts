import crypto from 'node:crypto';
import {
  MonsterExtractionResponseSchema,
  type ExtractedMonster,
  type MonsterReviewItem,
} from '../../../shared/monsterExtractionTypes.ts';
import { MONSTER_EXTRACTION_SCHEMA } from './monsterExtractionSchema.ts';
import {
  buildMonsterCompletionMessages,
  buildMonsterExtractionMessages,
} from './monsterExtractionPrompt.ts';
import { normalizeBaseUrl } from './aiConfigStore.ts';

export interface ExtractMonstersParams {
  baseUrl: string;
  model: string;
  pageText: string;
  pageNumber: number;
  sourcePdfId?: string;
  mergedWithNextPage?: boolean;
  signal?: AbortSignal;
}

export interface CompleteMonsterParams {
  baseUrl: string;
  model: string;
  prompt: string;
  signal?: AbortSignal;
}

export interface OllamaExtractionResult {
  ok: boolean;
  monsters: MonsterReviewItem[];
  error?: string;
  code?:
    | 'OLLAMA_OFFLINE'
    | 'HTTP_ERROR'
    | 'ABORTED'
    | 'INVALID_JSON'
    | 'SCHEMA_VALIDATION_ERROR'
    | 'UNKNOWN_ERROR';
  details?: string;
}

export interface OllamaModelInfo {
  name: string;
  size: number;
  modifiedAt: string;
}

export interface ListOllamaModelsResult {
  ok: boolean;
  models: OllamaModelInfo[];
  error?: string;
}

export interface TestOllamaConnectionResult {
  ok: boolean;
  reachable: boolean;
  modelAvailable: boolean;
  models: OllamaModelInfo[];
  message: string;
}

function stripMarkdownCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fencedMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fencedMatch) {
    return fencedMatch[1].trim();
  }
  return trimmed;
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

function isAbortError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === 'AbortError' || err.name === 'TimeoutError' || err.message.includes('aborted'))
  );
}

async function runStructuredOllamaChat(params: {
  baseUrl: string;
  model: string;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  sourcePdfId: string;
  sourcePage: number;
  signal?: AbortSignal;
}): Promise<OllamaExtractionResult> {
  const cleanUrl = normalizeBaseUrl(params.baseUrl);
  const endpoint = `${cleanUrl}/api/chat`;

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: params.signal,
      body: JSON.stringify({
        model: params.model,
        stream: false,
        format: MONSTER_EXTRACTION_SCHEMA,
        messages: params.messages,
        options: {
          temperature: 0,
          top_p: 0.1,
          num_ctx: 8192,
          num_predict: 4096,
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
      error: `Não foi possível conectar ao Ollama em ${cleanUrl}. Verifique se o serviço está em execução.`,
      details: err instanceof Error ? err.message : String(err),
    };
  }

  if (!response.ok) {
    const bodyText = await response.text().catch(() => '');
    return {
      ok: false,
      monsters: [],
      code: 'HTTP_ERROR',
      error: `Ollama respondeu com erro HTTP ${response.status}. Verifique se o modelo "${params.model}" está instalado.`,
      details: bodyText.slice(0, 500),
    };
  }

  let data: { message?: { content?: unknown } };
  try {
    data = (await response.json()) as { message?: { content?: unknown } };
  } catch (err) {
    return {
      ok: false,
      monsters: [],
      code: 'INVALID_JSON',
      error: 'Resposta HTTP do Ollama não é um JSON válido.',
      details: err instanceof Error ? err.message : String(err),
    };
  }

  const rawContent = typeof data?.message?.content === 'string' ? data.message.content : '';
  if (!rawContent.trim()) {
    return {
      ok: false,
      monsters: [],
      code: 'INVALID_JSON',
      error: 'O modelo retornou conteúdo vazio.',
    };
  }

  const cleanedContent = stripMarkdownCodeFences(rawContent);
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(cleanedContent);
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
      error: `A ficha retornada pelo modelo não passou na validação do schema (${summary}).`,
      details: summary,
    };
  }

  const items = validation.data.monsters.map((monster) =>
    toReviewItem(monster, params.sourcePdfId, params.sourcePage),
  );

  return {
    ok: true,
    monsters: items,
  };
}

export async function extractMonstersWithOllama(
  params: ExtractMonstersParams,
): Promise<OllamaExtractionResult> {
  const messages = buildMonsterExtractionMessages({
    pageText: params.pageText,
    pageNumber: params.pageNumber,
    mergedWithNextPage: params.mergedWithNextPage,
  });

  return runStructuredOllamaChat({
    baseUrl: params.baseUrl,
    model: params.model,
    messages,
    sourcePdfId: params.sourcePdfId ?? '',
    sourcePage: params.pageNumber,
    signal: params.signal,
  });
}

export async function completeMonsterWithOllama(
  params: CompleteMonsterParams,
): Promise<OllamaExtractionResult> {
  const messages = buildMonsterCompletionMessages(params.prompt);

  return runStructuredOllamaChat({
    baseUrl: params.baseUrl,
    model: params.model,
    messages,
    sourcePdfId: 'ai-generated',
    sourcePage: 0,
    signal: params.signal,
  });
}

export async function listOllamaModels(baseUrl: string): Promise<ListOllamaModelsResult> {
  const cleanUrl = normalizeBaseUrl(baseUrl);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const response = await fetch(`${cleanUrl}/api/tags`, {
      method: 'GET',
      signal: controller.signal,
    });

    if (!response.ok) {
      return {
        ok: false,
        models: [],
        error: `Ollama retornou HTTP ${response.status} ao listar modelos.`,
      };
    }

    const data = (await response.json()) as {
      models?: Array<{ name?: string; size?: number; modified_at?: string }>;
    };

    const models: OllamaModelInfo[] = Array.isArray(data?.models)
      ? data.models
          .filter((m): m is { name: string; size?: number; modified_at?: string } =>
            typeof m?.name === 'string' && m.name.length > 0,
          )
          .map((m) => ({
            name: m.name,
            size: typeof m.size === 'number' ? m.size : 0,
            modifiedAt: typeof m.modified_at === 'string' ? m.modified_at : '',
          }))
      : [];

    return { ok: true, models };
  } catch (err) {
    const timedOut = isAbortError(err);
    return {
      ok: false,
      models: [],
      error: timedOut
        ? `Tempo esgotado (5s) ao conectar no Ollama em ${cleanUrl}.`
        : `Ollama não está acessível em ${cleanUrl}. Verifique se o serviço local está ligado.`,
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function testOllamaConnection(
  baseUrl: string,
  model?: string,
): Promise<TestOllamaConnectionResult> {
  const cleanUrl = normalizeBaseUrl(baseUrl);
  const listResult = await listOllamaModels(cleanUrl);

  if (!listResult.ok) {
    return {
      ok: false,
      reachable: false,
      modelAvailable: false,
      models: [],
      message:
        listResult.error ??
        `Ollama desligado ou inacessível em ${cleanUrl}. Inicie o Ollama para usar a extração por IA.`,
    };
  }

  if (!model || !model.trim()) {
    return {
      ok: true,
      reachable: true,
      modelAvailable: listResult.models.length > 0,
      models: listResult.models,
      message: `Conectado ao Ollama em ${cleanUrl} (${listResult.models.length} modelo(s) disponível(is)).`,
    };
  }

  const target = model.trim().toLowerCase();
  const modelAvailable = listResult.models.some((m) => {
    const candidate = m.name.toLowerCase();
    return candidate === target || candidate === `${target}:latest`;
  });

  if (!modelAvailable) {
    return {
      ok: false,
      reachable: true,
      modelAvailable: false,
      models: listResult.models,
      message: `Ollama está ativo em ${cleanUrl}, mas o modelo "${model}" não foi encontrado localmente. Rode "ollama pull ${model}" ou escolha outro modelo instalado.`,
    };
  }

  return {
    ok: true,
    reachable: true,
    modelAvailable: true,
    models: listResult.models,
    message: `Conectado ao Ollama em ${cleanUrl} com o modelo "${model}" pronto para uso.`,
  };
}
