import { normalizeBaseUrl } from './aiConfigStore.ts';
import type { OllamaChatMessage } from './monsterExtractionPrompt.ts';

export interface OllamaStatusResult {
  online: boolean;
  models: string[];
  error?: string;
}

export interface ChatStructuredParams {
  baseUrl: string;
  model: string;
  messages: OllamaChatMessage[];
  schema: Record<string, unknown>;
  signal?: AbortSignal;
}

export interface ChatTextParams {
  baseUrl: string;
  model: string;
  messages: OllamaChatMessage[];
  signal?: AbortSignal;
}

function isAbortError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === 'AbortError' || err.name === 'TimeoutError' || err.message.includes('aborted'))
  );
}

function stripMarkdownFences(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : trimmed;
}

export async function checkOllamaStatus(baseUrl: string): Promise<OllamaStatusResult> {
  const cleanUrl = normalizeBaseUrl(baseUrl);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4000);

  try {
    const res = await fetch(`${cleanUrl}/api/tags`, {
      method: 'GET',
      signal: controller.signal,
    });
    if (!res.ok) {
      return {
        online: false,
        models: [],
        error: `Ollama retornou HTTP ${res.status}.`,
      };
    }
    const data = (await res.json()) as { models?: Array<{ name?: string }> };
    const models = Array.isArray(data?.models)
      ? data.models.map((m) => m.name).filter((n): n is string => typeof n === 'string' && n.length > 0)
      : [];
    return { online: true, models };
  } catch (err) {
    return {
      online: false,
      models: [],
      error: isAbortError(err)
        ? `Tempo esgotado (4s) ao conectar em ${cleanUrl}.`
        : `Ollama offline ou inacessível em ${cleanUrl}.`,
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function chatStructured<T = unknown>(
  params: ChatStructuredParams,
): Promise<{ ok: true; data: T } | { ok: false; error: string; aborted?: boolean }> {
  const cleanUrl = normalizeBaseUrl(params.baseUrl);
  try {
    const res = await fetch(`${cleanUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: params.signal,
      body: JSON.stringify({
        model: params.model,
        stream: false,
        format: params.schema,
        messages: params.messages,
        options: {
          temperature: 0,
          top_p: 0.1,
          num_ctx: 8192,
          num_predict: 4096,
        },
      }),
    });

    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      return {
        ok: false,
        error: `Ollama respondeu HTTP ${res.status}${txt ? `: ${txt.slice(0, 200)}` : ''}`,
      };
    }

    const payload = (await res.json()) as { message?: { content?: unknown } };
    const raw = typeof payload?.message?.content === 'string' ? payload.message.content : '';
    if (!raw.trim()) {
      return { ok: false, error: 'O modelo retornou resposta vazia.' };
    }

    const parsed = JSON.parse(stripMarkdownFences(raw)) as T;
    return { ok: true, data: parsed };
  } catch (err) {
    if (isAbortError(err)) {
      return { ok: false, error: 'Requisição cancelada.', aborted: true };
    }
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : `Erro ao consultar Ollama em ${cleanUrl}.`,
    };
  }
}

export async function chatText(
  params: ChatTextParams,
): Promise<{ ok: true; text: string } | { ok: false; error: string; aborted?: boolean }> {
  const cleanUrl = normalizeBaseUrl(params.baseUrl);
  try {
    const res = await fetch(`${cleanUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: params.signal,
      body: JSON.stringify({
        model: params.model,
        stream: false,
        messages: params.messages,
        options: {
          temperature: 0.2,
          num_ctx: 8192,
          num_predict: 1200,
        },
      }),
    });

    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      return {
        ok: false,
        error: `Ollama respondeu HTTP ${res.status}${txt ? `: ${txt.slice(0, 200)}` : ''}`,
      };
    }

    const payload = (await res.json()) as { message?: { content?: unknown } };
    const text = typeof payload?.message?.content === 'string' ? payload.message.content.trim() : '';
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
      error: `Não foi possível conectar ao Ollama em ${cleanUrl}. Verifique se o serviço está ligado.`,
    };
  }
}
