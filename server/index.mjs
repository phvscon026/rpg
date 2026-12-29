import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { Server } from 'socket.io';
import { RoomManager } from './roomManager.mjs';
import { createAiRouter } from './src/ai/aiRoutes.ts';
import { createCampaignRouter } from './src/campaigns/campaignRoutes.ts';

const PORT = Number(process.env.MESAVIVA_PORT || 3001);
const app = express();
app.use(express.json({ limit: '5mb' }));
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST'],
  },
  maxHttpBufferSize: 5 * 1024 * 1024, // 5MB para avatares em base64
});

app.use('/uploads', express.static(path.resolve(process.cwd(), 'data', 'uploads')));
app.use('/api/ai', createAiRouter(io));
app.use('/api/campaigns', createCampaignRouter(io));

const rooms = new RoomManager();

function getLocalIpv4Addresses() {
  const nets = os.networkInterfaces();
  const candidates = [];

  for (const [name, list] of Object.entries(nets)) {
    if (!list) continue;
    for (const net of list) {
      if (net.family === 'IPv4' && !net.internal) {
        candidates.push({
          interfaceName: name,
          address: net.address,
          isPrivate:
            net.address.startsWith('192.168.') ||
            net.address.startsWith('10.') ||
            /^172\.(1[6-9]|2\d|3[0-1])\./.test(net.address),
        });
      }
    }
  }

  candidates.sort((a, b) => Number(b.isPrivate) - Number(a.isPrivate));
  return candidates;
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, timestamp: Date.now() });
});

app.get('/api/network-info', (_req, res) => {
  const addresses = getLocalIpv4Addresses();
  res.json({
    port: PORT,
    addresses,
    primaryIp: addresses[0]?.address ?? 'localhost',
  });
});

io.on('connection', (socket) => {
  socket.on('dm:create-room', ({ roomCode } = {}, ack) => {
    const room = rooms.createOrAttachDm(roomCode, socket.id);
    socket.join(room.code);
    const players = rooms.listPlayers(room);
    ack?.({ ok: true, roomCode: room.code, players });
  });

  socket.on('player:join-room', ({ roomCode, character } = {}, ack) => {
    if (!roomCode) {
      ack?.({ ok: false, error: 'Código da sala obrigatório.' });
      return;
    }
    const normalized = roomCode.trim().toUpperCase();
    const room = rooms.upsertPlayer(normalized, socket.id, character);
    socket.join(room.code);

    const players = rooms.listPlayers(room);
    io.to(room.code).emit('dm:room-players', { roomCode: room.code, players });
    if (character) {
      io.to(room.code).emit('dm:player-updated', {
        roomCode: room.code,
        socketId: socket.id,
        character,
      });
    }

    ack?.({ ok: true, roomCode: room.code });
  });

  socket.on('player:sync-character', ({ roomCode, character } = {}) => {
    if (!roomCode || !character) return;
    const normalized = roomCode.trim().toUpperCase();
    const room = rooms.upsertPlayer(normalized, socket.id, character);
    io.to(room.code).emit('dm:player-updated', {
      roomCode: room.code,
      socketId: socket.id,
      character,
    });
    io.to(room.code).emit('dm:room-players', {
      roomCode: room.code,
      players: rooms.listPlayers(room),
    });
  });

  socket.on('disconnect', () => {
    const affected = rooms.removeSocket(socket.id);
    for (const room of affected) {
      io.to(room.code).emit('dm:room-players', {
        roomCode: room.code,
        players: rooms.listPlayers(room),
      });
    }
  });
});

server.listen(PORT, '0.0.0.0', () => {
  const ips = getLocalIpv4Addresses();
  const primary = ips[0]?.address ?? 'localhost';
  console.log(`[MesaViva Server] WebSocket ativo em http://${primary}:${PORT}`);
});
