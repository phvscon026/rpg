export class RoomManager {
  constructor() {
    /** @type {Map<string, { code: string, dmSocketId: string | null, players: Map<string, any> }>} */
    this.rooms = new Map();
  }

  generateCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    return code;
  }

  createOrAttachDm(requestedCode, dmSocketId) {
    const code = (requestedCode || this.generateCode()).trim().toUpperCase();
    let room = this.rooms.get(code);
    if (!room) {
      room = { code, dmSocketId, players: new Map() };
      this.rooms.set(code, room);
    } else {
      room.dmSocketId = dmSocketId;
    }
    return room;
  }

  getRoom(code) {
    if (!code) return null;
    return this.rooms.get(code.trim().toUpperCase()) ?? null;
  }

  upsertPlayer(code, socketId, playerPayload) {
    const room = this.createOrAttachDm(code, this.getRoom(code)?.dmSocketId ?? null);
    const entry = {
      socketId,
      character: playerPayload,
      connectedAt: Date.now(),
    };
    room.players.set(socketId, entry);
    return room;
  }

  removeSocket(socketId) {
    const affectedRooms = [];
    for (const room of this.rooms.values()) {
      let changed = false;
      if (room.players.delete(socketId)) {
        changed = true;
      }
      if (room.dmSocketId === socketId) {
        room.dmSocketId = null;
      }
      if (changed) {
        affectedRooms.push(room);
      }
    }
    return affectedRooms;
  }

  listPlayers(room) {
    return Array.from(room.players.values()).map((entry) => ({
      socketId: entry.socketId,
      character: entry.character,
      connectedAt: entry.connectedAt,
    }));
  }
}
