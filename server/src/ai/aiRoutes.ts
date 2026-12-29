import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import express, { Router, type Request, type Response } from 'express';
import type { Server as SocketIOServer } from 'socket.io';
import { z } from 'zod';
import {
  AiConfigSchema,
  AiProviderSchema,
  readAiConfig,
  writeAiConfig,
} from './aiConfigStore.ts';
import {
  cancelExtractionJob,
  getExtractionJob,
  PDF_UPLOADS_DIR,
  startBestiaryExtractionJob,
} from './bestiaryExtractionJob.ts';
import {
  chatTextWithLocalLlm,
  completeMonsterWithLocalLlm,
  extractMonstersWithLocalLlm,
  listLocalLlmModels,
  testLocalLlmConnection,
} from './localLlmClient.ts';
import { checkOllamaStatus } from './ollamaClient.ts';
import { registerCampaignUploadedFile } from '../campaigns/campaignStore.ts';
import {
  appendReviewItems,
  approveReviewItems,
  discardReviewItem,
  listReviewQueue,
  updateReviewItem,
} from './reviewQueueStore.ts';

const TOKEN_UPLOADS_DIR = path.resolve(process.cwd(), 'data', 'uploads', 'tokens');

const ExtractPageBodySchema = z.object({
  pdfId: z.string().optional().default(''),
  campaignId: z.string().optional(),
  pageNumber: z.coerce.number().int().min(1),
  pageText: z.string().min(1, 'O texto da página não pode estar vazio.'),
  mergedWithNextPage: z.boolean().optional().default(false),
  saveToQueue: z.boolean().optional().default(true),
  provider: AiProviderSchema.optional(),
  baseUrl: z.string().optional(),
  model: z.string().optional(),
});

const CompleteMonsterBodySchema = z.object({
  campaignId: z.string().optional(),
  prompt: z.string().trim().min(2, 'Descreva o monstro que deseja gerar.'),
  saveToQueue: z.boolean().optional().default(false),
  provider: AiProviderSchema.optional(),
  baseUrl: z.string().optional(),
  model: z.string().optional(),
});

const SummarizePageBodySchema = z.object({
  pageText: z.string().trim().min(10, 'Texto da página insuficiente para resumir.'),
  question: z.string().trim().optional(),
  provider: AiProviderSchema.optional(),
  baseUrl: z.string().optional(),
  model: z.string().optional(),
});

const TestBodySchema = z.object({
  provider: AiProviderSchema.optional(),
  baseUrl: z.string().optional(),
  model: z.string().optional(),
});

const StartBestiaryJobBodySchema = z.object({
  pdfId: z.string().trim().min(1, 'Informe o pdfId salvo em ./data/uploads/pdfs/.'),
  campaignId: z.string().optional(),
  mode: z.enum(['auto-detect', 'auto', 'range', 'page']).default('auto-detect'),
  startPage: z.coerce.number().int().min(1).optional(),
  endPage: z.coerce.number().int().min(1).optional(),
  provider: AiProviderSchema.optional(),
  baseUrl: z.string().optional(),
  model: z.string().optional(),
});

const ApproveQueueBodySchema = z.union([
  z.object({ id: z.string().min(1) }),
  z.object({ ids: z.array(z.string().min(1)).min(1) }),
]);

function inferImageExtension(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes('png')) return '.png';
  if (lower.includes('webp')) return '.webp';
  if (lower.includes('gif')) return '.gif';
  return '.jpg';
}

export function createAiRouter(io?: SocketIOServer): Router {
  const router = Router();

  router.get('/config', async (_req: Request, res: Response) => {
    try {
      const config = await readAiConfig();
      res.json({ ok: true, config });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Erro ao ler configuração de IA.',
      });
    }
  });

  router.put('/config', async (req: Request, res: Response) => {
    const parsed = AiConfigSchema.partial().safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        ok: false,
        error: 'Configuração inválida.',
        details: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
      });
      return;
    }

    try {
      const config = await writeAiConfig(parsed.data);
      res.json({ ok: true, config });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Erro ao salvar configuração de IA.',
      });
    }
  });

  router.get('/status', async (req: Request, res: Response) => {
    const saved = await readAiConfig();
    const providerParam = AiProviderSchema.safeParse(req.query.provider);
    const provider = providerParam.success ? providerParam.data : saved.provider;
    const baseUrl =
      typeof req.query.baseUrl === 'string' && req.query.baseUrl.trim()
        ? req.query.baseUrl.trim()
        : saved.baseUrl;

    if (provider === 'ollama') {
      const status = await checkOllamaStatus(baseUrl);
      res.json({
        online: status.online,
        models: status.models,
        provider,
        baseUrl,
        model: saved.model,
        enabled: saved.enabled,
        error: status.error,
      });
      return;
    }

    const list = await listLocalLlmModels({ provider, baseUrl });
    res.json({
      online: list.ok,
      models: list.models.map((m) => m.name),
      provider,
      baseUrl,
      model: saved.model,
      enabled: saved.enabled,
      error: list.error,
    });
  });

  router.get('/models', async (req: Request, res: Response) => {
    const saved = await readAiConfig();
    const providerParam = AiProviderSchema.safeParse(req.query.provider);
    const provider = providerParam.success ? providerParam.data : saved.provider;
    const baseUrl =
      typeof req.query.baseUrl === 'string' && req.query.baseUrl.trim()
        ? req.query.baseUrl.trim()
        : saved.baseUrl;

    const result = await listLocalLlmModels({ provider, baseUrl });
    res.json({
      ok: result.ok,
      provider,
      baseUrl,
      models: result.models,
      error: result.error,
    });
  });

  router.post('/test', async (req: Request, res: Response) => {
    const parsed = TestBodySchema.safeParse(req.body ?? {});
    const saved = await readAiConfig();
    const provider = parsed.success && parsed.data.provider ? parsed.data.provider : saved.provider;
    const baseUrl =
      parsed.success && parsed.data.baseUrl?.trim() ? parsed.data.baseUrl.trim() : saved.baseUrl;
    const model =
      parsed.success && parsed.data.model !== undefined ? parsed.data.model.trim() : saved.model;

    const result = await testLocalLlmConnection({ provider, baseUrl, model });
    res.json({ provider, ...result });
  });

  // Upload binário real de PDF para ./data/uploads/pdfs/
  router.post(
    '/upload-pdf',
    express.raw({ type: ['application/pdf', 'application/octet-stream'], limit: '80mb' }),
    async (req: Request, res: Response) => {
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        res.status(400).json({ ok: false, error: 'Nenhum arquivo PDF enviado.' });
        return;
      }

      const rawId = String(req.header('x-pdf-id') || `pdf-${crypto.randomUUID().slice(0, 8)}`);
      const campaignId = String(req.header('x-campaign-id') || '').trim();
      const safeBase = path.basename(rawId).replace(/[^a-zA-Z0-9._-]/g, '_');
      const fileName = safeBase.toLowerCase().endsWith('.pdf') ? safeBase : `${safeBase}.pdf`;

      try {
        await fs.mkdir(PDF_UPLOADS_DIR, { recursive: true });
        const targetPath = path.join(PDF_UPLOADS_DIR, fileName);
        await fs.writeFile(targetPath, req.body);
        if (campaignId) {
          await registerCampaignUploadedFile(campaignId, `pdfs/${fileName}`, fileName);
        }
        res.json({ ok: true, pdfId: fileName });
      } catch (err) {
        res.status(500).json({
          ok: false,
          error: err instanceof Error ? err.message : 'Erro ao salvar PDF no disco.',
        });
      }
    },
  );

  // Remoção de PDF físico em ./data/uploads/pdfs/ quando deletado da biblioteca
  router.delete('/uploads/pdf/:pdfId', async (req: Request, res: Response) => {
    const rawId = String(req.params.pdfId ?? '');
    const safeBase = path.basename(rawId).replace(/[^a-zA-Z0-9._-]/g, '_');
    const fileName = safeBase.toLowerCase().endsWith('.pdf') ? safeBase : `${safeBase}.pdf`;
    if (!safeBase || safeBase === '.' || safeBase === '..') {
      res.status(400).json({ ok: false, error: 'Identificador de PDF inválido.' });
      return;
    }
    try {
      await fs.unlink(path.join(PDF_UPLOADS_DIR, fileName));
      res.json({ ok: true, deleted: fileName });
    } catch {
      res.json({ ok: true, deleted: null });
    }
  });

  // Upload binário real de imagem de token para ./data/uploads/tokens/ (nunca Base64)
  router.post(
    '/upload-token',
    express.raw({ type: ['image/*', 'application/octet-stream'], limit: '10mb' }),
    async (req: Request, res: Response) => {
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        res.status(400).json({ ok: false, error: 'Nenhuma imagem enviada.' });
        return;
      }

      const ext = inferImageExtension(req.header('content-type') || 'image/png');
      const campaignId = String(req.header('x-campaign-id') || '').trim();
      const fileName = `tok-${crypto.randomUUID().slice(0, 10)}${ext}`;

      try {
        await fs.mkdir(TOKEN_UPLOADS_DIR, { recursive: true });
        await fs.writeFile(path.join(TOKEN_UPLOADS_DIR, fileName), req.body);
        if (campaignId) {
          await registerCampaignUploadedFile(campaignId, `tokens/${fileName}`);
        }
        res.json({ ok: true, tokenUrl: `/uploads/tokens/${fileName}` });
      } catch (err) {
        res.status(500).json({
          ok: false,
          error: err instanceof Error ? err.message : 'Erro ao salvar imagem do token.',
        });
      }
    },
  );

  router.post('/summarize-page', async (req: Request, res: Response) => {
    const parsed = SummarizePageBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        ok: false,
        summary: '',
        error: parsed.error.issues.map((i) => i.message).join('; '),
      });
      return;
    }

    const saved = await readAiConfig();
    const provider = parsed.data.provider ?? saved.provider;
    const baseUrl = parsed.data.baseUrl?.trim() || saved.baseUrl;
    const model = parsed.data.model?.trim() || saved.model;

    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });

    const userPrompt = parsed.data.question
      ? `Pergunta do Mestre: ${parsed.data.question}\n\nTexto da página do livro:\n${parsed.data.pageText}`
      : `Resuma de forma direta, objetiva e pronta para consulta rápida durante uma sessão de RPG presencial as regras ou informações principais desta página:\n\n${parsed.data.pageText}`;

    const result = await chatTextWithLocalLlm({
      provider,
      baseUrl,
      model,
      signal: controller.signal,
      messages: [
        {
          role: 'system',
          content:
            'Você é um assistente de regras para Mestres de RPG de mesa presencial. Responda SEMPRE em português do Brasil, de forma curta, clara, em tópicos objetivos, baseando-se APENAS no texto fornecido sem inventar regras.',
        },
        {
          role: 'user',
          content: userPrompt,
        },
      ],
    });

    if (res.writableEnded) return;
    if (!result.ok) {
      res.status(result.aborted ? 499 : 502).json({
        ok: false,
        summary: '',
        error: result.error,
      });
      return;
    }

    res.json({ ok: true, summary: result.text });
  });

  router.post('/extract-page', async (req: Request, res: Response) => {
    const parsed = ExtractPageBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        ok: false,
        monsters: [],
        error: parsed.error.issues.map((i) => i.message).join('; '),
      });
      return;
    }

    const saved = await readAiConfig();
    const provider = parsed.data.provider ?? saved.provider;
    const baseUrl = parsed.data.baseUrl?.trim() || saved.baseUrl;
    const model = parsed.data.model?.trim() || saved.model;

    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        controller.abort();
      }
    });

    const result = await extractMonstersWithLocalLlm({
      provider,
      baseUrl,
      model,
      pageText: parsed.data.pageText,
      pageNumber: parsed.data.pageNumber,
      sourcePdfId: parsed.data.pdfId,
      mergedWithNextPage: parsed.data.mergedWithNextPage,
      signal: controller.signal,
    });

    if (res.writableEnded) return;

    if (result.ok && result.monsters.length > 0 && parsed.data.saveToQueue) {
      await appendReviewItems(result.monsters, parsed.data.campaignId);
    }

    res.status(result.ok ? 200 : result.code === 'ABORTED' ? 499 : 502).json(result);
  });

  router.post('/complete-monster', async (req: Request, res: Response) => {
    const parsed = CompleteMonsterBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        ok: false,
        monster: null,
        monsters: [],
        error: parsed.error.issues.map((i) => i.message).join('; '),
      });
      return;
    }

    const saved = await readAiConfig();
    const provider = parsed.data.provider ?? saved.provider;
    const baseUrl = parsed.data.baseUrl?.trim() || saved.baseUrl;
    const model = parsed.data.model?.trim() || saved.model;

    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        controller.abort();
      }
    });

    const result = await completeMonsterWithLocalLlm({
      provider,
      baseUrl,
      model,
      prompt: parsed.data.prompt,
      signal: controller.signal,
    });

    if (res.writableEnded) return;

    if (result.ok && result.monsters.length > 0 && parsed.data.saveToQueue) {
      await appendReviewItems(result.monsters, parsed.data.campaignId);
    }

    res.status(result.ok ? 200 : result.code === 'ABORTED' ? 499 : 502).json({
      ...result,
      monster: result.monsters[0] ?? null,
    });
  });

  async function handleStartPdfExtraction(req: Request, res: Response) {
    const parsed = StartBestiaryJobBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        ok: false,
        error: parsed.error.issues.map((i) => i.message).join('; '),
      });
      return;
    }

    const saved = await readAiConfig();
    const provider = parsed.data.provider ?? saved.provider;
    const baseUrl = parsed.data.baseUrl?.trim() || saved.baseUrl;
    const model = parsed.data.model?.trim() || saved.model;

    const normalizedMode =
      parsed.data.mode === 'auto' || parsed.data.mode === 'auto-detect' ? 'auto-detect' : 'range';
    const startPage = parsed.data.startPage ?? 1;
    const endPage =
      parsed.data.mode === 'page' ? startPage : (parsed.data.endPage ?? startPage);

    try {
      const snapshot = await startBestiaryExtractionJob({
        pdfId: parsed.data.pdfId,
        campaignId: parsed.data.campaignId,
        mode: normalizedMode,
        startPage: normalizedMode === 'range' ? startPage : undefined,
        endPage: normalizedMode === 'range' ? endPage : undefined,
        provider,
        baseUrl,
        model,
        io,
      });
      res.status(202).json({ ok: true, jobId: snapshot.jobId, job: snapshot });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Erro ao iniciar extração do PDF.',
      });
    }
  }

  router.post('/extract-pdf', handleStartPdfExtraction);
  router.post('/jobs/extract-bestiary', handleStartPdfExtraction);

  router.get('/jobs/:jobId', (req: Request, res: Response) => {
    const jobId = String(req.params.jobId ?? '');
    const job = getExtractionJob(jobId);
    if (!job) {
      res.status(404).json({ ok: false, error: 'Job não encontrado.' });
      return;
    }
    res.json({ ok: true, job });
  });

  router.post('/jobs/:jobId/cancel', (req: Request, res: Response) => {
    const jobId = String(req.params.jobId ?? '');
    const cancelled = cancelExtractionJob(jobId);
    if (!cancelled) {
      res.status(404).json({
        ok: false,
        error: 'Job não encontrado ou já finalizado.',
      });
      return;
    }
    res.json({ ok: true, jobId, status: 'cancelled' });
  });

  // --- Fila de Revisão ---
  router.get('/review-queue', async (req: Request, res: Response) => {
    const campaignId =
      typeof req.query.campaignId === 'string' && req.query.campaignId.trim()
        ? req.query.campaignId.trim()
        : undefined;
    try {
      const items = await listReviewQueue(campaignId);
      res.json({ ok: true, items });
    } catch (err) {
      res.status(500).json({
        ok: false,
        items: [],
        error: err instanceof Error ? err.message : 'Erro ao ler fila de revisão.',
      });
    }
  });

  router.patch('/review-queue/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id ?? '');
    try {
      const updated = await updateReviewItem(id, req.body ?? {});
      if (!updated) {
        res.status(404).json({ ok: false, error: 'Item não encontrado na fila de revisão.' });
        return;
      }
      res.json({ ok: true, item: updated });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Erro ao atualizar item da fila.',
      });
    }
  });

  router.post('/review-queue/approve', async (req: Request, res: Response) => {
    const parsed = ApproveQueueBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        ok: false,
        error: 'Informe { id } ou { ids: [...] } para aprovar.',
      });
      return;
    }

    const ids = 'ids' in parsed.data ? parsed.data.ids : [parsed.data.id];
    try {
      const result = await approveReviewItems(ids);
      res.json({
        ok: true,
        approvedCount: result.approved.length,
        approved: result.approved,
        remainingCount: result.remaining.length,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Erro ao aprovar itens.',
      });
    }
  });

  router.delete('/review-queue/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id ?? '');
    try {
      const result = await discardReviewItem(id);
      if (!result.discarded) {
        res.status(404).json({ ok: false, error: 'Item não encontrado na fila de revisão.' });
        return;
      }
      res.json({ ok: true, id, remainingCount: result.remaining.length });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Erro ao descartar item.',
      });
    }
  });

  return router;
}
