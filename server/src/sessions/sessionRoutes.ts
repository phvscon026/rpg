import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';

function safeRandomUUID(): string {
  if (typeof randomUUID === 'function') {
    return randomUUID();
  }
  const bytes = randomBytes(16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}
import path from 'node:path';
import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import type { Server as SocketIOServer } from 'socket.io';

export interface ActiveTableSession {
  sessionId: string;
  code: string; // 6 chars sem hífen (ex: K7P4M9)
  formattedCode: string; // ex: K7P-4M9
  campaignId: string;
  campaignName: string;
  gmToken: string;
  createdAt: number;
  active: boolean;
}

export interface SharedSessionPdf {
  id: string;
  code: string;
  campaignId: string;
  title: string;
  fileName: string;
  pdfUrl: string;
  uploadedBy: string;
  addedAt: number;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const PDFS_UPLOADS_DIR = path.join(DATA_DIR, 'uploads', 'pdfs');
const SESSION_PDFS_JSON = path.join(DATA_DIR, 'session-pdfs.json');

const pdfUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 100 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const isPdf =
      file.mimetype === 'application/pdf' ||
      file.originalname.toLowerCase().endsWith('.pdf');
    if (isPdf) cb(null, true);
    else cb(new Error('Apenas arquivos PDF (.pdf) são permitidos.'));
  },
});

export function normalizeRoomCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

export function formatRoomCode(raw: string): string {
  const clean = normalizeRoomCode(raw);
  if (clean.length === 6) return `${clean.slice(0, 3)}-${clean.slice(3)}`;
  return clean;
}

function generateUnambiguousCode(): string {
  // Sem 0, O, 1, I para facilitar digitação no celular
  // AppSec (SEC-09): aleatoriedade criptográfica (Math.random é previsível)
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += chars[randomInt(chars.length)];
  }
  return out;
}

async function writeJsonAtomic<T>(filePath: string, data: T): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tempPath = `${filePath}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
  await fs.writeFile(tempPath, JSON.stringify(data, null, 2), 'utf-8');
  await fs.rename(tempPath, filePath);
}

async function readSharedPdfs(): Promise<SharedSessionPdf[]> {
  try {
    const raw = await fs.readFile(SESSION_PDFS_JSON, 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export class SessionRegistry {
  private byCode = new Map<string, ActiveTableSession>();

  createSession(campaignId: string, campaignName: string): ActiveTableSession {
    let code = generateUnambiguousCode();
    while (this.byCode.has(code)) {
      code = generateUnambiguousCode();
    }

    const session: ActiveTableSession = {
      sessionId: `sess-${safeRandomUUID().slice(0, 10)}`,
      code,
      formattedCode: formatRoomCode(code),
      campaignId,
      campaignName: campaignName || 'Campanha MesaViva',
      gmToken: randomBytes(24).toString('hex'),
      createdAt: Date.now(),
      active: true,
    };

    this.byCode.set(code, session);
    return session;
  }

  getActiveByCode(rawCode: string): ActiveTableSession | null {
    const clean = normalizeRoomCode(rawCode);
    const s = this.byCode.get(clean);
    if (!s || !s.active) return null;
    return s;
  }

  validateGmTokenForCode(rawCode: string, token?: string | null): boolean {
    if (!token) return false;
    const s = this.getActiveByCode(rawCode);
    return Boolean(s && s.gmToken === token);
  }

  validateGmTokenForCampaign(campaignId: string, token?: string | null): boolean {
    if (!token) return false;
    for (const s of this.byCode.values()) {
      if (s.active && s.campaignId === campaignId && s.gmToken === token) {
        return true;
      }
    }
    return false;
  }

  hasActiveSessionForCampaign(campaignId: string): boolean {
    for (const s of this.byCode.values()) {
      if (s.active && s.campaignId === campaignId) return true;
    }
    return false;
  }

  endSession(rawCode: string): ActiveTableSession | null {
    const clean = normalizeRoomCode(rawCode);
    const s = this.byCode.get(clean);
    if (!s) return null;
    s.active = false;
    this.byCode.delete(clean);
    return s;
  }
}

export function rejectIfPlayerRole(
  req: Request,
  res: Response,
  registry?: SessionRegistry,
  campaignId?: string,
): boolean {
  const roleHeader = String(req.headers['x-session-role'] ?? '').toLowerCase();
  const gmToken = typeof req.headers['x-gm-token'] === 'string' ? req.headers['x-gm-token'] : '';

  if (roleHeader === 'player') {
    res.status(403).json({
      ok: false,
      error: 'Acesso negado: esta ação é exclusiva do Mestre da sessão.',
    });
    return true;
  }

  if (registry && campaignId && registry.hasActiveSessionForCampaign(campaignId)) {
    if (!registry.validateGmTokenForCampaign(campaignId, gmToken)) {
      res.status(403).json({
        ok: false,
        error: 'Token de Mestre inválido ou ausente para esta sessão ativa.',
      });
      return true;
    }
  }

  return false;
}

export function createSessionRouter(
  io: SocketIOServer,
  rooms: {
    createOrAttachDm: (code: string, dmSocketId: string | null, campaignId?: string | null) => { code: string };
    leavePlayerImmediate: (params: Record<string, unknown>) => Array<{
      room: { code: string; campaignId: string | null };
      removedPlayer: { characterId: string; character?: { name?: string } } | null;
    }>;
    listPlayers: (room: { code: string; campaignId: string | null }) => unknown[];
  },
  registry: SessionRegistry,
): Router {
  const router = Router();

  // Mestre cria sessão ativa e recebe Código de Mesa único + gmToken
  router.post('/create', (req: Request, res: Response) => {
    const campaignId = String(req.body?.campaignId ?? '').trim();
    const campaignName = String(req.body?.campaignName ?? 'Mesa de RPG').trim();
    if (!campaignId) {
      res.status(400).json({ ok: false, error: 'campaignId é obrigatório para criar a sessão.' });
      return;
    }

    const session = registry.createSession(campaignId, campaignName);
    rooms.createOrAttachDm(session.code, null, campaignId);

    res.json({
      ok: true,
      sessionId: session.sessionId,
      code: session.code,
      formattedCode: session.formattedCode,
      campaignId: session.campaignId,
      campaignName: session.campaignName,
      role: 'gm',
      gmToken: session.gmToken,
    });
  });

  // Jogador entra obrigatoriamente validando o Código de Mesa
  router.post('/join', (req: Request, res: Response) => {
    const rawCode = String(req.body?.code ?? '');
    const playerName = String(req.body?.playerName ?? '').trim() || 'Jogador';
    const cleanCode = normalizeRoomCode(rawCode);

    if (!cleanCode) {
      res.status(400).json({ ok: false, error: 'Informe o código da mesa.' });
      return;
    }

    const session = registry.getActiveByCode(cleanCode);
    if (!session) {
      res.status(404).json({
        ok: false,
        error: 'Código de mesa inválido ou sessão encerrada.',
      });
      return;
    }

    const playerId = `plr-${safeRandomUUID().slice(0, 10)}`;

    res.json({
      ok: true,
      role: 'player',
      sessionId: session.sessionId,
      code: session.code,
      formattedCode: session.formattedCode,
      campaignId: session.campaignId,
      campaignName: session.campaignName,
      playerId,
      playerName,
    });
  });

  // Mestre encerra sessão (exige x-gm-token válido -> 403 caso contrário)
  router.post('/:code/end', (req: Request, res: Response) => {
    const rawCode = String(req.params.code ?? '');
    const gmToken = typeof req.headers['x-gm-token'] === 'string' ? req.headers['x-gm-token'] : '';

    if (!registry.validateGmTokenForCode(rawCode, gmToken)) {
      res.status(403).json({
        ok: false,
        error: 'Apenas o Mestre da sessão pode encerrar esta mesa.',
      });
      return;
    }

    const ended = registry.endSession(rawCode);
    if (!ended) {
      res.status(404).json({ ok: false, error: 'Sessão não encontrada.' });
      return;
    }

    io.to(ended.code).emit('session:ended', {
      code: ended.code,
      campaignId: ended.campaignId,
      reason: 'A sessão foi encerrada pelo Mestre.',
    });

    res.json({ ok: true, endedCode: ended.code });
  });

  // Lista livros PDF compartilhados na sessão/campanha
  router.get('/:code/pdfs', async (req: Request, res: Response) => {
    const cleanCode = normalizeRoomCode(String(req.params.code ?? ''));
    const campaignId = String(req.query.campaignId ?? '').trim();
    const session = registry.getActiveByCode(cleanCode);
    const targetCampaignId = session?.campaignId || campaignId;

    try {
      const all = await readSharedPdfs();
      const filtered = all.filter(
        (p) =>
          (cleanCode && p.code === cleanCode) ||
          (targetCampaignId && p.campaignId === targetCampaignId),
      );
      res.json({ ok: true, pdfs: filtered });
    } catch (err) {
      res.status(500).json({
        ok: false,
        pdfs: [],
        error: err instanceof Error ? err.message : 'Erro ao listar PDFs da sessão.',
      });
    }
  });

  // Jogador ou Mestre sobe livro PDF via multipart/form-data -> ./data/uploads/pdfs/ (zero Base64)
  router.post('/:code/pdfs', pdfUpload.single('file'), async (req: Request, res: Response) => {
    const cleanCode = normalizeRoomCode(String(req.params.code ?? ''));
    const file = req.file;
    if (!file || !file.buffer?.length) {
      res.status(400).json({ ok: false, error: 'Nenhum arquivo PDF enviado.' });
      return;
    }

    const session = registry.getActiveByCode(cleanCode);
    const campaignId = session?.campaignId || String(req.body?.campaignId ?? '').trim();
    const uploadedBy = String(req.body?.uploadedBy ?? 'Mesa').trim();

    const pdfId = `pdf-${safeRandomUUID().slice(0, 10)}`;
    const fileName = `${pdfId}.pdf`;
    const targetPath = path.join(PDFS_UPLOADS_DIR, fileName);
    const tempPath = `${targetPath}.${Date.now()}.tmp`;

    try {
      await fs.mkdir(PDFS_UPLOADS_DIR, { recursive: true });
      await fs.writeFile(tempPath, file.buffer);
      await fs.rename(tempPath, targetPath);

      const record: SharedSessionPdf = {
        id: pdfId,
        code: cleanCode,
        campaignId,
        title: file.originalname.replace(/\.pdf$/i, '') || 'Livro de Regras',
        fileName: file.originalname || fileName,
        pdfUrl: `/uploads/pdfs/${fileName}`,
        uploadedBy,
        addedAt: Date.now(),
      };

      const all = await readSharedPdfs();
      all.unshift(record);
      await writeJsonAtomic(SESSION_PDFS_JSON, all);

      if (cleanCode) {
        io.to(cleanCode).emit('session:pdfs-updated', {
          code: cleanCode,
          campaignId,
          pdf: record,
        });
      }

      res.json({ ok: true, pdf: record });
    } catch (err) {
      await fs.unlink(tempPath).catch(() => {});
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Erro ao salvar livro PDF.',
      });
    }
  });

  // Saída limpa via navigator.sendBeacon
  router.post('/leave', (req: Request, res: Response) => {
    let body = req.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch {
        body = {};
      }
    }
    const { roomCode, campaignId, characterId, socketId } = body ?? {};
    const results = rooms.leavePlayerImmediate({ roomCode, campaignId, characterId, socketId });

    for (const { room, removedPlayer } of results) {
      if (socketId) {
        io.sockets.sockets.get(socketId)?.leave(room.code);
      }
      const players = rooms.listPlayers(room);
      if (removedPlayer) {
        io.to(room.code).emit('session:player-left', {
          roomCode: room.code,
          campaignId: room.campaignId,
          characterId: removedPlayer.characterId,
          characterName: removedPlayer.character?.name || 'Jogador',
        });
      }
      io.to(room.code).emit('session:players-updated', {
        roomCode: room.code,
        campaignId: room.campaignId,
        players,
      });
      io.to(room.code).emit('dm:room-players', {
        roomCode: room.code,
        campaignId: room.campaignId,
        players,
      });
    }

    res.json({ ok: true });
  });

  return router;
}
