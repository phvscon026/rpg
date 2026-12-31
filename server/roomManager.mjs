import { randomInt } from 'node:crypto';

export class RoomManager {
  constructor() {
    /**
     * @type {Map<string, {
     *   code: string,
     *   campaignId: string | null,
     *   dmSocketIds: Set<string>,
     *   players: Map<string, {
     *     characterId: string,
     *     character: any,
     *     socketIds: Set<string>,
     *     connectedAt: number,
     *     disconnectTimer: ReturnType<typeof setTimeout> | null,
     *   }>
     * }>}
     */
    this.rooms = new Map();

    /** @type {Map<string, { roomCode: string, characterId: string }>} */
    this.socketToPlayer = new Map();
  }

  generateCode() {
    // AppSec (SEC-09): aleatoriedade criptográfica (Math.random é previsível)
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += chars[randomInt(chars.length)];
    }
    return code;
  }

  createOrAttachDm(requestedCode, dmSocketId, campaignId = null) {
    const code = (requestedCode || this.generateCode()).trim().toUpperCase();
    let room = this.rooms.get(code);
    if (!room) {
      room = {
        code,
        campaignId: campaignId || null,
        dmSocketIds: new Set(),
        players: new Map(),
      };
      this.rooms.set(code, room);
    }
    if (campaignId) {
      room.campaignId = campaignId;
    }
    if (dmSocketId) {
      room.dmSocketIds.add(dmSocketId);
    }
    return room;
  }

  getRoom(code) {
    if (!code) return null;
    return this.rooms.get(code.trim().toUpperCase()) ?? null;
  }

  findRoomsByCampaign(campaignId) {
    if (!campaignId) return [];
    const matches = [];
    for (const room of this.rooms.values()) {
      if (room.campaignId === campaignId) {
        matches.push(room);
      }
    }
    return matches;
  }

  /**
   * Registra a entrada (ou reconexão) de um jogador em uma sala.
   * Suporta múltiplas abas do mesmo personagem via Set<socketId> e cancela
   * qualquer timer de tolerância de desconexão pendente.
   */
  upsertPlayer(code, socketId, playerPayload, campaignId = null) {
    const existingRoom = this.getRoom(code);
    const room = this.createOrAttachDm(code, null, campaignId || existingRoom?.campaignId || null);
    const characterId = playerPayload?.id || socketId;

    // Se este socket estava vinculado a outro personagem/sala, limpa o vínculo anterior
    const prevLink = this.socketToPlayer.get(socketId);
    if (prevLink && (prevLink.roomCode !== room.code || prevLink.characterId !== characterId)) {
      this.leavePlayerImmediate({
        roomCode: prevLink.roomCode,
        characterId: prevLink.characterId,
        socketId,
      });
    }

    let entry = room.players.get(characterId);
    let reconnected = false;
    if (!entry) {
      entry = {
        characterId,
        character: playerPayload,
        socketIds: new Set([socketId]),
        connectedAt: Date.now(),
        disconnectTimer: null,
      };
      room.players.set(characterId, entry);
    } else {
      if (entry.disconnectTimer) {
        clearTimeout(entry.disconnectTimer);
        entry.disconnectTimer = null;
        reconnected = true;
      }
      entry.socketIds.add(socketId);
      if (playerPayload) {
        entry.character = playerPayload;
      }
    }

    this.socketToPlayer.set(socketId, { roomCode: room.code, characterId });
    return { room, entry, reconnected };
  }

  /**
   * Saída explícita e imediata do jogador (botão "Sair da Mesa", pagehide/beacon,
   * troca para modo offline ou troca de campanha).
   * Só remove o personagem da lista ativa quando o último socket dele sair.
   */
  leavePlayerImmediate({ roomCode, campaignId, characterId, socketId } = {}) {
    const results = [];

    // Caso 1: socketId conhecido no índice
    if (socketId && this.socketToPlayer.has(socketId)) {
      const link = this.socketToPlayer.get(socketId);
      this.socketToPlayer.delete(socketId);
      const room = this.rooms.get(link.roomCode);
      if (room) {
        const entry = room.players.get(link.characterId);
        if (entry) {
          entry.socketIds.delete(socketId);
          if (entry.socketIds.size === 0) {
            if (entry.disconnectTimer) {
              clearTimeout(entry.disconnectTimer);
              entry.disconnectTimer = null;
            }
            room.players.delete(link.characterId);
            results.push({
              room,
              removedPlayer: {
                characterId: entry.characterId,
                character: entry.character,
              },
            });
          } else {
            results.push({ room, removedPlayer: null });
          }
        }
      }
      return results;
    }

    // Caso 2: saída via sendBeacon ou payload sem socketId ativo
    const targetRooms = [];
    if (roomCode) {
      const r = this.getRoom(roomCode);
      if (r) targetRooms.push(r);
    } else if (campaignId) {
      targetRooms.push(...this.findRoomsByCampaign(campaignId));
    } else if (characterId) {
      for (const r of this.rooms.values()) {
        if (r.players.has(characterId)) targetRooms.push(r);
      }
    }

    for (const room of targetRooms) {
      if (!characterId) continue;
      const entry = room.players.get(characterId);
      if (!entry) continue;

      if (socketId) {
        entry.socketIds.delete(socketId);
        this.socketToPlayer.delete(socketId);
      } else {
        for (const sid of entry.socketIds) {
          this.socketToPlayer.delete(sid);
        }
        entry.socketIds.clear();
      }

      if (entry.socketIds.size === 0) {
        if (entry.disconnectTimer) {
          clearTimeout(entry.disconnectTimer);
          entry.disconnectTimer = null;
        }
        room.players.delete(characterId);
        results.push({
          room,
          removedPlayer: {
            characterId: entry.characterId,
            character: entry.character,
          },
        });
      } else {
        results.push({ room, removedPlayer: null });
      }
    }

    return results;
  }

  /**
   * Trata queda inesperada de conexão com período de tolerância (ex: 5000ms).
   * Se o jogador ainda tiver outra aba aberta, não marca como ausente.
   * Se reconectar dentro da tolerância, o timer é cancelado em upsertPlayer().
   */
  scheduleDisconnect(socketId, graceMs, onExpired) {
    // Limpa referência de DM se era um socket de mestre
    for (const room of this.rooms.values()) {
      room.dmSocketIds.delete(socketId);
    }

    const link = this.socketToPlayer.get(socketId);
    if (!link) return;
    this.socketToPlayer.delete(socketId);

    const room = this.rooms.get(link.roomCode);
    if (!room) return;

    const entry = room.players.get(link.characterId);
    if (!entry) return;

    entry.socketIds.delete(socketId);

    // Ainda há outra aba/dispositivo conectado com o mesmo personagem
    if (entry.socketIds.size > 0) {
      return;
    }

    if (entry.disconnectTimer) {
      clearTimeout(entry.disconnectTimer);
    }

    entry.disconnectTimer = setTimeout(() => {
      const currentRoom = this.rooms.get(link.roomCode);
      if (!currentRoom) return;
      const currentEntry = currentRoom.players.get(link.characterId);
      if (!currentEntry || currentEntry.socketIds.size > 0) return;

      currentEntry.disconnectTimer = null;
      currentRoom.players.delete(link.characterId);
      onExpired(currentRoom, {
        characterId: currentEntry.characterId,
        character: currentEntry.character,
      });
    }, graceMs);
  }

  /**
   * Remove forçadamente um personagem/jogador da campanha (ação do Mestre).
   * Retorna os sockets que precisam receber `session:kicked` e sair da sala.
   */
  kickCharacter({ campaignId, roomCode, characterId }) {
    if (!characterId) {
      return { affectedRooms: [], kickedSocketIds: [], removedCharacter: null };
    }

    const candidateRooms = new Set();
    if (roomCode) {
      const r = this.getRoom(roomCode);
      if (r) candidateRooms.add(r);
    }
    if (campaignId) {
      for (const r of this.findRoomsByCampaign(campaignId)) {
        candidateRooms.add(r);
      }
    }
    // Fallback: procura em qualquer sala onde este characterId esteja ativo
    for (const r of this.rooms.values()) {
      if (r.players.has(characterId)) {
        candidateRooms.add(r);
      }
    }

    const affectedRooms = [];
    const kickedSocketIds = new Set();
    let removedCharacter = null;

    for (const room of candidateRooms) {
      const entry = room.players.get(characterId);
      if (!entry) continue;

      if (entry.disconnectTimer) {
        clearTimeout(entry.disconnectTimer);
        entry.disconnectTimer = null;
      }

      for (const sid of entry.socketIds) {
        kickedSocketIds.add(sid);
        this.socketToPlayer.delete(sid);
      }

      removedCharacter = entry.character ?? removedCharacter;
      room.players.delete(characterId);
      affectedRooms.push(room);
    }

    return {
      affectedRooms,
      kickedSocketIds: Array.from(kickedSocketIds),
      removedCharacter,
    };
  }

  listPlayers(room) {
    return Array.from(room.players.values()).map((entry) => {
      const firstSocketId = Array.from(entry.socketIds)[0] ?? entry.characterId;
      return {
        characterId: entry.characterId,
        socketId: firstSocketId,
        socketCount: entry.socketIds.size,
        character: entry.character,
        connectedAt: entry.connectedAt,
      };
    });
  }
}
