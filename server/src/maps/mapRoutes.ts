import fs from 'node:fs/promises';
import path from 'node:path';
import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import type { Server as SocketIOServer } from 'socket.io';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const MAPS_UPLOADS_DIR = path.join(UPLOADS_DIR, 'maps');
const TOKENS_UPLOADS_DIR = path.join(UPLOADS_DIR, 'tokens');
const MAPS_JSON_PATH = path.join(DATA_DIR, 'maps.json');

const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith('image/')) cb(null, true);
    else cb(new Error('Apenas arquivos de imagem são permitidos.'));
  },
});

async function writeJsonAtomic<T>(filePath: string, data: T): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tempPath = `${filePath}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
  await fs.writeFile(tempPath, JSON.stringify(data, null, 2), 'utf-8');
  await fs.rename(tempPath, filePath);
}

function sanitizeUrl(val: unknown): string {
  if (typeof val !== 'string') return '';
  const t = val.trim();
  if (t.toLowerCase().startsWith('data:')) return '';
  return t;
}

async function readMaps(): Promise<Record<string, unknown>[]> {
  try {
    const raw = await fs.readFile(MAPS_JSON_PATH, 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function createMapRouter(io?: SocketIOServer): Router {
  const router = Router();

  // Upload real de imagem de fundo do mapa -> ./data/uploads/maps/ (zero Base64)
  router.post('/upload', imageUpload.single('file'), async (req: Request, res: Response) => {
    const file = req.file;
    if (!file || !file.buffer?.length) {
      res.status(400).json({ ok: false, error: 'Nenhuma imagem enviada.' });
      return;
    }

    const rawId = typeof req.body?.mapId === 'string' && req.body.mapId.trim()
      ? req.body.mapId.trim()
      : `map-${Date.now()}`;
    const safeId = path.basename(rawId).replace(/[^a-zA-Z0-9._-]/g, '_');
    const rawExt = path.extname(file.originalname || '').toLowerCase().replace(/[^a-z0-9.]/g, '');
    const ext = rawExt && ['.png', '.jpg', '.jpeg', '.webp'].includes(rawExt) ? rawExt : '.png';
    const fileName = `${safeId}${ext}`;
    const targetPath = path.join(MAPS_UPLOADS_DIR, fileName);
    const tempPath = `${targetPath}.${Date.now()}.tmp`;

    try {
      await fs.mkdir(MAPS_UPLOADS_DIR, { recursive: true });
      await fs.writeFile(tempPath, file.buffer);
      await fs.rename(tempPath, targetPath);
      res.json({ ok: true, imageUrl: `/uploads/maps/${fileName}` });
    } catch (err) {
      await fs.unlink(tempPath).catch(() => {});
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Erro ao salvar imagem do mapa.',
      });
    }
  });

  // Upload real de imagem de token individual -> ./data/uploads/tokens/ (zero Base64)
  router.post('/token-image', imageUpload.single('file'), async (req: Request, res: Response) => {
    const file = req.file;
    if (!file || !file.buffer?.length) {
      res.status(400).json({ ok: false, error: 'Nenhuma imagem enviada.' });
      return;
    }

    const rawId = typeof req.body?.tokenId === 'string' && req.body.tokenId.trim()
      ? req.body.tokenId.trim()
      : `tok-${Date.now()}`;
    const safeId = path.basename(rawId).replace(/[^a-zA-Z0-9._-]/g, '_');
    const rawExt = path.extname(file.originalname || '').toLowerCase().replace(/[^a-z0-9.]/g, '');
    const ext = rawExt && ['.png', '.jpg', '.jpeg', '.webp'].includes(rawExt) ? rawExt : '.png';
    const fileName = `${safeId}${ext}`;
    const targetPath = path.join(TOKENS_UPLOADS_DIR, fileName);
    const tempPath = `${targetPath}.${Date.now()}.tmp`;

    try {
      await fs.mkdir(TOKENS_UPLOADS_DIR, { recursive: true });
      await fs.writeFile(tempPath, file.buffer);
      await fs.rename(tempPath, targetPath);
      res.json({ ok: true, imageUrl: `/uploads/tokens/${fileName}?v=${Date.now()}` });
    } catch (err) {
      await fs.unlink(tempPath).catch(() => {});
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Erro ao salvar imagem do token.',
      });
    }
  });

  // Persistência atômica do mapa em ./data/maps.json + broadcast Socket.io (zero Base64)
  router.put('/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id ?? '').trim();
    if (!id) {
      res.status(400).json({ ok: false, error: 'ID do mapa inválido.' });
      return;
    }

    const raw = req.body ?? {};
    const sanitizedTokens = Array.isArray(raw.tokens)
      ? raw.tokens.map((t: Record<string, unknown>) => ({
          ...t,
          imageUrl: sanitizeUrl(t.imageUrl),
        }))
      : [];

    const record = {
      id,
      campaignId: typeof raw.campaignId === 'string' ? raw.campaignId : '',
      name: typeof raw.name === 'string' ? raw.name : 'Mapa Tático',
      imageUrl: sanitizeUrl(raw.imageUrl),
      width: Number(raw.width) || 1600,
      height: Number(raw.height) || 1000,
      gridEnabled: Boolean(raw.gridEnabled),
      gridSize: Number(raw.gridSize) || 64,
      gridOffsetX: Number(raw.gridOffsetX) || 0,
      gridOffsetY: Number(raw.gridOffsetY) || 0,
      gridOpacity: typeof raw.gridOpacity === 'number' ? raw.gridOpacity : 0.3,
      gridColor: typeof raw.gridColor === 'string' ? raw.gridColor : '#A69D8F',
      snapToGrid: Boolean(raw.snapToGrid),
      fogEnabled: Boolean(raw.fogEnabled),
      tokens: sanitizedTokens,
      drawings: Array.isArray(raw.drawings) ? raw.drawings : [],
      updatedAt: Date.now(),
    };

    try {
      const all = await readMaps();
      const idx = all.findIndex((m) => m.id === id);
      if (idx >= 0) all[idx] = record;
      else all.push(record);
      await writeJsonAtomic(MAPS_JSON_PATH, all);

      // Emite atualização em tempo real para /mesa e Escudo do Mestre (filtrando campos do mestre na /mesa)
      io?.emit('map:updated', {
        map: record,
        showInitiativeBar: typeof raw.showInitiativeBar === 'boolean' ? raw.showInitiativeBar : undefined,
      });

      res.json({ ok: true, map: record });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Erro ao salvar mapa.',
      });
    }
  });

  return router;
}
