import { Router, type Request, type Response } from 'express';
import type { Server as SocketIOServer } from 'socket.io';
import { cancelExtractionJobsForCampaign } from '../ai/bestiaryExtractionJob.ts';
import { removeReviewItemsForCampaign } from '../ai/reviewQueueStore.ts';
import {
  deleteServerCampaign,
  listServerCampaigns,
  ServerCampaignRecordSchema,
  upsertServerCampaign,
} from './campaignStore.ts';

export function createCampaignRouter(io?: SocketIOServer): Router {
  const router = Router();

  router.get('/', async (_req: Request, res: Response) => {
    try {
      const campaigns = await listServerCampaigns();
      res.json({ ok: true, campaigns });
    } catch (err) {
      res.status(500).json({
        ok: false,
        campaigns: [],
        error: err instanceof Error ? err.message : 'Erro ao listar campanhas.',
      });
    }
  });

  router.put('/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id ?? '').trim();
    const parsed = ServerCampaignRecordSchema.safeParse({
      ...(req.body ?? {}),
      id,
    });
    if (!parsed.success) {
      res.status(400).json({
        ok: false,
        error: 'Dados de campanha inválidos.',
      });
      return;
    }

    try {
      const saved = await upsertServerCampaign(parsed.data);
      res.json({ ok: true, campaign: saved });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Erro ao salvar campanha.',
      });
    }
  });

  router.delete('/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id ?? '').trim();
    if (!id) {
      res.status(400).json({ ok: false, error: 'ID da campanha inválido.' });
      return;
    }

    try {
      const result = await deleteServerCampaign(id);
      if (!result.found) {
        res.status(404).json({ ok: false, error: 'Campanha não encontrada.' });
        return;
      }

      const pdfIds = result.deletedCampaign?.pdfIds ?? [];
      const cancelledJobs = cancelExtractionJobsForCampaign(id, pdfIds);
      const removedReviewItems = await removeReviewItemsForCampaign(id, pdfIds);

      io?.emit('campaign:deleted', { campaignId: id });

      res.json({
        ok: true,
        deletedId: id,
        remainingCampaigns: result.remainingCampaigns,
        cleanup: {
          deletedFiles: result.deletedFiles,
          cancelledJobs,
          removedReviewItems,
        },
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Erro ao excluir campanha.',
      });
    }
  });

  return router;
}
