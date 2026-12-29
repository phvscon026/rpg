import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';

export const AiProviderSchema = z.enum(['ollama', 'openai-compatible']);
export type AiProvider = z.infer<typeof AiProviderSchema>;

export const AiConfigSchema = z.object({
  enabled: z.boolean().default(true),
  provider: AiProviderSchema.default('ollama'),
  baseUrl: z.string().trim().min(1).default('http://127.0.0.1:11434'),
  model: z.string().trim().min(1).default('qwen2.5:7b'),
  sdUrl: z.string().trim().optional().default(''),
});

export type AiConfig = z.infer<typeof AiConfigSchema>;

export const DEFAULT_BASE_URLS: Record<AiProvider, string> = {
  ollama: 'http://127.0.0.1:11434',
  'openai-compatible': 'http://127.0.0.1:1234/v1',
};

export const DEFAULT_AI_CONFIG: AiConfig = {
  enabled: true,
  provider: 'ollama',
  baseUrl: DEFAULT_BASE_URLS.ollama,
  model: 'qwen2.5:7b',
  sdUrl: '',
};

const DATA_DIR = path.resolve(process.cwd(), 'data');
const CONFIG_PATH = path.join(DATA_DIR, 'ai-config.json');

export function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export async function readAiConfig(): Promise<AiConfig> {
  try {
    const raw = await fs.readFile(CONFIG_PATH, 'utf-8');
    const parsed = JSON.parse(raw);
    const result = AiConfigSchema.safeParse(parsed);
    if (!result.success) {
      return { ...DEFAULT_AI_CONFIG };
    }
    return {
      ...result.data,
      baseUrl: normalizeBaseUrl(result.data.baseUrl),
      sdUrl: result.data.sdUrl ? normalizeBaseUrl(result.data.sdUrl) : '',
    };
  } catch {
    return { ...DEFAULT_AI_CONFIG };
  }
}

export async function writeAiConfig(input: Partial<AiConfig>): Promise<AiConfig> {
  const current = await readAiConfig();
  const nextProvider = input.provider ?? current.provider;
  const fallbackBaseUrl =
    input.baseUrl ??
    (input.provider && input.provider !== current.provider
      ? DEFAULT_BASE_URLS[nextProvider]
      : current.baseUrl);

  const merged = {
    ...current,
    ...input,
    provider: nextProvider,
    baseUrl: fallbackBaseUrl,
  };
  const validated = AiConfigSchema.parse(merged);
  const normalized: AiConfig = {
    ...validated,
    baseUrl: normalizeBaseUrl(validated.baseUrl),
    sdUrl: validated.sdUrl ? normalizeBaseUrl(validated.sdUrl) : '',
  };

  await fs.mkdir(DATA_DIR, { recursive: true });
  const tempPath = `${CONFIG_PATH}.${Date.now()}.tmp`;
  await fs.writeFile(tempPath, JSON.stringify(normalized, null, 2), 'utf-8');
  await fs.rename(tempPath, CONFIG_PATH);
  return normalized;
}
