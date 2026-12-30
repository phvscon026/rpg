import { Router, type Request, type Response } from 'express';
import type { Server as SocketIOServer } from 'socket.io';
import {
  deleteServerCampaign,
  listServerCampaigns,
  ServerCampaignRecordSchema,
  upsertServerCampaign,
} from './campaignStore.ts';
import {
  deleteServerCharacter,
  listServerCharactersByCampaign,
  upsertServerCharacter,
} from '../characters/characterStore.ts';
import { rejectIfPlayerRole, type SessionRegistry } from '../sessions/sessionRoutes.ts';

export interface RoomManagerLike {
  findRoomsByCampaign?: (campaignId: string) => Array<{ code: string; campaignId: string | null }>;
  kickCharacter: (params: {
    campaignId?: string;
    roomCode?: string;
    characterId: string;
  }) => {
    affectedRooms: Array<{ code: string; campaignId: string | null }>;
    kickedSocketIds: string[];
    removedCharacter: { id?: string; name?: string } | null;
  };
  listPlayers: (room: { code: string; campaignId: string | null }) => unknown[];
}

export function createCampaignRouter(
  io?: SocketIOServer,
  rooms?: RoomManagerLike,
  sessions?: SessionRegistry,
): Router {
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

  // Lista fichas sincronizadas nesta campanha
  router.get('/:campaignId/characters', async (req: Request, res: Response) => {
    const campaignId = String(req.params.campaignId ?? '').trim();
    if (!campaignId) {
      res.status(400).json({ ok: false, characters: [], error: 'campaignId obrigatório.' });
      return;
    }
    try {
      const characters = await listServerCharactersByCampaign(campaignId);
      res.json({ ok: true, characters });
    } catch (err) {
      res.status(500).json({
        ok: false,
        characters: [],
        error: err instanceof Error ? err.message : 'Erro ao listar fichas da campanha.',
      });
    }
  });

  // Upsert / vinculação bidirecional de ficha (Offline <-> Sessão Real) preservando o mesmo character.id
  router.post('/:campaignId/characters/sync', async (req: Request, res: Response) => {
    const campaignId = String(req.params.campaignId ?? '').trim();
    const rawChar = req.body?.character;
    const rawNotes = Array.isArray(req.body?.notes) ? req.body.notes : undefined;

    if (!campaignId || !rawChar || typeof rawChar.id !== 'string' || !rawChar.id.trim()) {
      res.status(400).json({ ok: false, error: 'Dados de campanha e personagem são obrigatórios.' });
      return;
    }

    try {
      const saved = await upsertServerCharacter({
        ...rawChar,
        id: rawChar.id.trim(),
        campaignId,
        notes: rawNotes,
      });

      // Notifica salas da campanha em tempo real (Escudo do Mestre, Iniciativa e Mapa)
      const targetRooms = rooms?.findRoomsByCampaign?.(campaignId) ?? [];
      for (const room of targetRooms) {
        io?.to(room.code).emit('dm:player-updated', {
          roomCode: room.code,
          campaignId,
          character: saved,
        });
      }
      io?.to(`campaign:${campaignId}`).emit('campaign:character-synced', {
        campaignId,
        character: saved,
      });

      res.json({ ok: true, character: saved });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Erro ao sincronizar ficha.',
      });
    }
  });

  // Remoção completa de jogador e personagem da campanha (ação exclusiva do Mestre)
  router.delete('/:campaignId/characters/:characterId', async (req: Request, res: Response) => {
    const campaignId = String(req.params.campaignId ?? '').trim();
    const characterId = String(req.params.characterId ?? '').trim();
    if (!campaignId || !characterId) {
      res.status(400).json({ ok: false, error: 'IDs de campanha e personagem são obrigatórios.' });
      return;
    }
    if (rejectIfPlayerRole(req, res, sessions, campaignId)) return;

    try {
      // 1. Remove personagem do disco e limpa avatar/PDF exclusivos em ./data/uploads/
      const diskResult = await deleteServerCharacter(characterId);

      // 2. Remove presença em memória da sessão e desconecta sockets ativos do jogador
      const kickResult = rooms?.kickCharacter({ campaignId, characterId }) ?? {
        affectedRooms: [],
        kickedSocketIds: [],
        removedCharacter: null,
      };

      const reason = 'Você e seu personagem foram removidos desta campanha pelo Mestre.';

      for (const sid of kickResult.kickedSocketIds) {
        const targetSocket = io?.sockets.sockets.get(sid);
        if (targetSocket) {
          targetSocket.emit('session:kicked', {
            campaignId,
            characterId,
            reason,
          });
          for (const room of kickResult.affectedRooms) {
            targetSocket.leave(room.code);
          }
          targetSocket.leave(`campaign:${campaignId}`);
        }
      }

      // 3. Notifica Mestre, /mesa e salas afetadas em tempo real
      io?.emit('campaign:character-removed', {
        campaignId,
        characterId,
        characterName: kickResult.removedCharacter?.name ?? '',
      });
      io?.emit('character:deleted', {
        campaignId,
        characterId,
      });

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

      res.json({
        ok: true,
        campaignId,
        characterId,
        foundOnDisk: diskResult.found,
        deletedFiles: diskResult.deletedFiles,
        kickedSockets: kickResult.kickedSocketIds.length,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Erro ao remover jogador da campanha.',
      });
    }
  });

  router.delete('/:id', async (req: Request, res: Response) => {
    const id = String(req.params.id ?? '').trim();
    if (!id) {
      res.status(400).json({ ok: false, error: 'ID da campanha inválido.' });
      return;
    }
    if (rejectIfPlayerRole(req, res, sessions, id)) return;

    try {
      const result = await deleteServerCampaign(id);
      if (!result.found) {
        res.status(404).json({ ok: false, error: 'Campanha não encontrada.' });
        return;
      }

      io?.emit('campaign:deleted', { campaignId: id });

      res.json({
        ok: true,
        deletedId: id,
        remainingCampaigns: result.remainingCampaigns,
        cleanup: {
          deletedFiles: result.deletedFiles,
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
