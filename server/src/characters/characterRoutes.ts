import fs from 'node:fs/promises';
import path from 'node:path';
import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import type { Server as SocketIOServer } from 'socket.io';
import {
  AVATARS_UPLOADS_DIR,
  deleteServerCharacter,
  getServerCharacter,
  listServerCharacters,
  PORTRAITS_UPLOADS_DIR,
  removeCharacterPdfFile,
  SHEETS_UPLOADS_DIR,
  SYMBOLS_UPLOADS_DIR,
  TOKENS_UPLOADS_DIR,
  upsertServerCharacter,
} from './characterStore.ts';

const avatarUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith('image/')) {
      cb(null, true);
    } else {
      cb(new Error('Apenas arquivos de imagem são permitidos para avatar.'));
    }
  },
});

const pdfUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const isPdf =
      file.mimetype === 'application/pdf' ||
      file.originalname.toLowerCase().endsWith('.pdf');
    if (isPdf) {
      cb(null, true);
    } else {
      cb(new Error('Apenas arquivos PDF (.pdf) são permitidos.'));
    }
  },
});

import type { RoomManagerLike } from '../campaigns/campaignRoutes.ts';

export function createCharacterRouter(io?: SocketIOServer, rooms?: RoomManagerLike): Router {
  const router = Router();

  router.get('/', async (_req: Request, res: Response) => {
    try {
      const characters = await listServerCharacters();
      res.json({ ok: true, characters });
    } catch (err) {
      res.status(500).json({
        ok: false,
        characters: [],
        error: err instanceof Error ? err.message : 'Erro ao listar personagens.',
      });
    }
  });

  router.get('/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id ?? '').trim();
    if (!id) {
      res.status(400).json({ ok: false, error: 'ID inválido.' });
      return;
    }
    try {
      const character = await getServerCharacter(id);
      if (!character) {
        res.status(404).json({ ok: false, error: 'Personagem não encontrado.' });
        return;
      }
      res.json({ ok: true, character });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Erro ao buscar personagem.',
      });
    }
  });

  // Upload/substituição do avatar/token via multipart/form-data (zero Base64)
  router.post('/:id/avatar', avatarUpload.single('file'), async (req: Request, res: Response) => {
    const id = String(req.params.id ?? '').trim();
    if (!id) {
      res.status(400).json({ ok: false, error: 'ID da ficha inválido.' });
      return;
    }

    const file = req.file;
    if (!file || !file.buffer?.length) {
      res.status(400).json({ ok: false, error: 'Nenhuma imagem enviada.' });
      return;
    }

    const safeId = path.basename(id).replace(/[^a-zA-Z0-9._-]/g, '_');
    const rawExt = path.extname(file.originalname || '').toLowerCase().replace(/[^a-z0-9.]/g, '');
    const ext = rawExt && ['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(rawExt) ? rawExt : '.png';
    const fileName = `avatar-${safeId}${ext}`;
    const targetPath = path.join(AVATARS_UPLOADS_DIR, fileName);
    const tempPath = `${targetPath}.${Date.now()}.tmp`;

    try {
      await fs.mkdir(AVATARS_UPLOADS_DIR, { recursive: true });
      await fs.writeFile(tempPath, file.buffer);
      await fs.rename(tempPath, targetPath);

      const avatarUrl = `/uploads/avatars/${fileName}`;
      const campaignId =
        typeof req.body?.campaignId === 'string' ? req.body.campaignId : undefined;
      const name = typeof req.body?.name === 'string' ? req.body.name : undefined;

      await upsertServerCharacter({
        id,
        campaignId,
        name,
        avatarUrl,
      });

      res.json({ ok: true, avatarUrl });
    } catch (err) {
      await fs.unlink(tempPath).catch(() => {});
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Erro ao salvar avatar.',
      });
    }
  });

  // Upload do Token recortado em PNG físico (./data/uploads/tokens/)
  router.post('/:id/token', avatarUpload.single('file'), async (req: Request, res: Response) => {
    const id = String(req.params.id ?? '').trim();
    const file = req.file;
    if (!id || !file || !file.buffer?.length) {
      res.status(400).json({ ok: false, error: 'ID e imagem do token são obrigatórios.' });
      return;
    }

    const safeId = path.basename(id).replace(/[^a-zA-Z0-9._-]/g, '_');
    const fileName = `token-${safeId}.png`;
    const targetPath = path.join(TOKENS_UPLOADS_DIR, fileName);
    const tempPath = `${targetPath}.${Date.now()}.tmp`;

    try {
      await fs.mkdir(TOKENS_UPLOADS_DIR, { recursive: true });
      await fs.writeFile(tempPath, file.buffer);
      await fs.rename(tempPath, targetPath);

      const tokenUrl = `/uploads/tokens/${fileName}?v=${Date.now()}`;
      const campaignId =
        typeof req.body?.campaignId === 'string' ? req.body.campaignId : undefined;
      const name = typeof req.body?.name === 'string' ? req.body.name : undefined;
      const tokenSize =
        typeof req.body?.tokenSize === 'string'
          ? (req.body.tokenSize as 'tiny' | 'small' | 'medium' | 'large' | 'huge' | 'gargantuan')
          : undefined;
      const avatarColor =
        typeof req.body?.borderColor === 'string' ? req.body.borderColor : undefined;

      await upsertServerCharacter({
        id,
        campaignId,
        name,
        tokenUrl: `/uploads/tokens/${fileName}`,
        tokenSize,
        avatarColor,
      });

      res.json({ ok: true, tokenUrl });
    } catch (err) {
      await fs.unlink(tempPath).catch(() => {});
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Erro ao salvar token.',
      });
    }
  });

  // Upload de Retrato (portrait) ou Símbolo de Organização (symbol) em ./data/uploads/
  router.post('/:id/asset', avatarUpload.single('file'), async (req: Request, res: Response) => {
    const id = String(req.params.id ?? '').trim();
    const kind = String(req.query.kind ?? req.body?.kind ?? 'portrait').trim();
    const file = req.file;
    if (!id || !file || !file.buffer?.length) {
      res.status(400).json({ ok: false, error: 'ID e imagem são obrigatórios.' });
      return;
    }

    const isSymbol = kind === 'symbol';
    const targetDir = isSymbol ? SYMBOLS_UPLOADS_DIR : PORTRAITS_UPLOADS_DIR;
    const urlPrefix = isSymbol ? '/uploads/symbols' : '/uploads/portraits';
    const safeId = path.basename(id).replace(/[^a-zA-Z0-9._-]/g, '_');
    const rawExt = path.extname(file.originalname || '').toLowerCase().replace(/[^a-z0-9.]/g, '');
    const ext = rawExt && ['.png', '.jpg', '.jpeg', '.webp'].includes(rawExt) ? rawExt : '.png';
    const fileName = `${isSymbol ? 'symbol' : 'portrait'}-${safeId}${ext}`;
    const targetPath = path.join(targetDir, fileName);
    const tempPath = `${targetPath}.${Date.now()}.tmp`;

    try {
      await fs.mkdir(targetDir, { recursive: true });
      await fs.writeFile(tempPath, file.buffer);
      await fs.rename(tempPath, targetPath);

      const url = `${urlPrefix}/${fileName}`;
      const campaignId =
        typeof req.body?.campaignId === 'string' ? req.body.campaignId : undefined;
      const name = typeof req.body?.name === 'string' ? req.body.name : undefined;

      await upsertServerCharacter({
        id,
        campaignId,
        name,
        ...(isSymbol ? { organizationSymbolUrl: url } : { portraitUrl: url }),
      });

      res.json({ ok: true, url });
    } catch (err) {
      await fs.unlink(tempPath).catch(() => {});
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Erro ao salvar imagem.',
      });
    }
  });

  router.put('/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id ?? '').trim();
    if (!id) {
      res.status(400).json({ ok: false, error: 'ID inválido.' });
      return;
    }

    try {
      const saved = await upsertServerCharacter({
        ...(req.body ?? {}),
        id,
      });
      res.json({ ok: true, character: saved });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Dados inválidos.',
      });
    }
  });

  // Upload/substituição do PDF de ficha via multipart/form-data (multer) com escrita atômica
  router.post('/:id/pdf', pdfUpload.single('file'), async (req: Request, res: Response) => {
    const id = String(req.params.id ?? '').trim();
    if (!id) {
      res.status(400).json({ ok: false, error: 'ID da ficha inválido.' });
      return;
    }

    const file = req.file;
    if (!file || !file.buffer?.length) {
      res.status(400).json({ ok: false, error: 'Nenhum arquivo PDF enviado.' });
      return;
    }

    const safeId = path.basename(id).replace(/[^a-zA-Z0-9._-]/g, '_');
    const fileName = `sheet-${safeId}.pdf`;
    const targetPath = path.join(SHEETS_UPLOADS_DIR, fileName);
    const tempPath = `${targetPath}.${Date.now()}.tmp`;

    try {
      await fs.mkdir(SHEETS_UPLOADS_DIR, { recursive: true });
      await fs.writeFile(tempPath, file.buffer);
      await fs.rename(tempPath, targetPath);

      const pdfSheetUrl = `/uploads/sheets/${fileName}`;
      const originalName = file.originalname || `${safeId}.pdf`;
      const campaignId =
        typeof req.body?.campaignId === 'string' ? req.body.campaignId : undefined;
      const name = typeof req.body?.name === 'string' ? req.body.name : undefined;

      await upsertServerCharacter({
        id,
        campaignId,
        name,
        pdfSheetUrl,
        pdfSheetFileName: originalName,
      });

      res.json({
        ok: true,
        pdfSheetUrl,
        fileName: originalName,
      });
    } catch (err) {
      await fs.unlink(tempPath).catch(() => {});
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Erro ao salvar PDF da ficha.',
      });
    }
  });

  router.delete('/:id/pdf', async (req: Request, res: Response) => {
    const id = String(req.params.id ?? '').trim();
    try {
      await removeCharacterPdfFile(id);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Erro ao remover PDF da ficha.',
      });
    }
  });

  // Exclusão em lote de fichas (limpa disco, presença e notifica Mestre/Iniciativa/Mapa)
  router.post('/batch-delete', async (req: Request, res: Response) => {
    const rawIds = req.body?.ids;
    if (!Array.isArray(rawIds) || rawIds.length === 0) {
      res.status(400).json({ ok: false, error: 'Lista de IDs obrigatória.' });
      return;
    }

    const ids = rawIds
      .map((x) => (typeof x === 'string' ? x.trim() : ''))
      .filter(Boolean);

    const deletedIds: string[] = [];
    const deletedFiles: string[] = [];

    try {
      for (const id of ids) {
        const result = await deleteServerCharacter(id);
        deletedIds.push(id);
        deletedFiles.push(...result.deletedFiles);

        const kickResult = rooms?.kickCharacter({
          campaignId: result.campaignId || undefined,
          characterId: id,
        });
        if (kickResult) {
          for (const room of kickResult.affectedRooms) {
            const players = rooms?.listPlayers(room) ?? [];
            const payload = {
              roomCode: room.code,
              campaignId: room.campaignId ?? result.campaignId ?? '',
              players,
            };
            io?.to(room.code).emit('session:players-updated', payload);
            io?.to(room.code).emit('dm:room-players', payload);
          }
        }

        io?.emit('campaign:character-removed', {
          characterId: id,
          campaignId: result.campaignId ?? '',
        });
        io?.emit('character:deleted', {
          characterId: id,
          campaignId: result.campaignId ?? '',
        });
      }

      res.json({ ok: true, deletedIds, deletedFiles });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Erro ao excluir fichas em lote.',
      });
    }
  });

  router.delete('/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id ?? '').trim();
    if (!id) {
      res.status(400).json({ ok: false, error: 'ID inválido.' });
      return;
    }

    const queryCampaignId =
      typeof req.query.campaignId === 'string' ? req.query.campaignId.trim() : '';

    try {
      const result = await deleteServerCharacter(id);
      const campaignId = result.campaignId || queryCampaignId;

      // Remove presença em memória se o personagem estiver conectado
      const kickResult = rooms?.kickCharacter({ campaignId: campaignId || undefined, characterId: id });
      if (kickResult) {
        for (const room of kickResult.affectedRooms) {
          const players = rooms?.listPlayers(room) ?? [];
          const payload = {
            roomCode: room.code,
            campaignId: room.campaignId ?? campaignId,
            players,
          };
          io?.to(room.code).emit('session:players-updated', payload);
          io?.to(room.code).emit('dm:room-players', payload);
        }
      }

      // Emite evento em tempo real para o Mestre, Iniciativa e /mesa removerem ficha e token
      io?.emit('campaign:character-removed', {
        characterId: id,
        campaignId,
      });
      io?.emit('character:deleted', {
        characterId: id,
        campaignId,
      });

      res.json({
        ok: true,
        deletedId: id,
        foundOnDisk: result.found,
        deletedFiles: result.deletedFiles,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Erro ao excluir ficha.',
      });
    }
  });

  return router;
}
