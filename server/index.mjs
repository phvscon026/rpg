import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { Server } from 'socket.io';
import { RoomManager } from './roomManager.mjs';
import { createCampaignRouter } from './src/campaigns/campaignRoutes.ts';
import { createCharacterRouter } from './src/characters/characterRoutes.ts';
import { createMapRouter } from './src/maps/mapRoutes.ts';
import { createSessionRouter, SessionRegistry } from './src/sessions/sessionRoutes.ts';

const PORT = Number(process.env.PORT || process.env.MESAVIVA_PORT || 3001);
const DISCONNECT_GRACE_MS = 5000;

const ALLOWED_ORIGINS = String(process.env.FRONTEND_URL || '')
  .split(',')
  .map((s) => s.trim().replace(/\/+$/, ''))
  .filter(Boolean);

function isOriginAllowed(origin) {
  if (!origin) return true;
  if (ALLOWED_ORIGINS.length === 0) return true;
  const normalized = origin.replace(/\/+$/, '');
  return ALLOWED_ORIGINS.includes(normalized);
}

const app = express();

// CORS configurável via FRONTEND_URL (suporta múltiplas origens separadas por vírgula)
// AppSec (SEC-15): nunca emitir wildcard '*' com credenciais. Credenciais só são
// liberadas quando há allowlist explícita; o modo LAN (allowlist vazia) reflete a
// origem apenas para manter o fluxo de desenvolvimento/proxy funcionando.
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && isOriginAllowed(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    if (ALLOWED_ORIGINS.length > 0) {
      res.setHeader('Access-Control-Allow-Credentials', 'true');
    }
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, x-gm-token, x-session-role',
  );

  if (req.method === 'OPTIONS') {
    res.sendStatus(origin && isOriginAllowed(origin) ? 204 : 403);
    return;
  }
  next();
});

app.use(express.json({ limit: '5mb' }));
app.use(express.text({ type: 'text/plain', limit: '64kb' }));

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: (origin, callback) => {
      if (isOriginAllowed(origin)) callback(null, true);
      else callback(new Error(`Origem não permitida pelo CORS: ${origin}`));
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    // AppSec (SEC-15): credenciais apenas com allowlist explícita de origens
    credentials: ALLOWED_ORIGINS.length > 0,
  },
  maxHttpBufferSize: 5 * 1024 * 1024, // 5MB para avatares sincronizados
});

const rooms = new RoomManager();
const sessions = new SessionRegistry();

function emitRoomPlayers(room) {
  const players = rooms.listPlayers(room);
  const payload = {
    roomCode: room.code,
    campaignId: room.campaignId,
    players,
  };
  io.to(room.code).emit('session:players-updated', payload);
  io.to(room.code).emit('dm:room-players', payload);
}

function emitPlayerLeft(room, removedPlayer) {
  const payload = {
    roomCode: room.code,
    campaignId: room.campaignId,
    characterId: removedPlayer.characterId,
    characterName: removedPlayer.character?.name || 'Jogador',
  };
  io.to(room.code).emit('session:player-left', payload);
  emitRoomPlayers(room);
}

app.use('/uploads', express.static(path.resolve(process.cwd(), 'data', 'uploads')));
app.use('/api/sessions', createSessionRouter(io, rooms, sessions));
app.use('/api/campaigns', createCampaignRouter(io, rooms, sessions));
app.use('/api/characters', createCharacterRouter(io, rooms));
app.use('/api/maps', createMapRouter(io));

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
  socket.on('dm:create-room', ({ roomCode, campaignId } = {}, ack) => {
    const room = rooms.createOrAttachDm(roomCode, socket.id, campaignId || null);
    socket.join(room.code);
    if (room.campaignId) {
      socket.join(`campaign:${room.campaignId}`);
    }
    const players = rooms.listPlayers(room);
    ack?.({ ok: true, roomCode: room.code, campaignId: room.campaignId, players });
  });

  function handlePlayerJoin({ roomCode, campaignId, character } = {}, ack) {
    if (!roomCode) {
      ack?.({ ok: false, error: 'Código da sala obrigatório.' });
      return;
    }
    const normalized = roomCode.trim().toUpperCase();
    const { room } = rooms.upsertPlayer(normalized, socket.id, character, campaignId || null);
    socket.join(room.code);
    if (room.campaignId) {
      socket.join(`campaign:${room.campaignId}`);
    }

    emitRoomPlayers(room);
    if (character) {
      io.to(room.code).emit('dm:player-updated', {
        roomCode: room.code,
        campaignId: room.campaignId,
        socketId: socket.id,
        character,
      });
    }

    ack?.({ ok: true, roomCode: room.code, campaignId: room.campaignId });
  }

  socket.on('session:join', handlePlayerJoin);
  socket.on('player:join-room', handlePlayerJoin);

  socket.on('player:sync-character', ({ roomCode, campaignId, character } = {}) => {
    if (!roomCode || !character) return;
    const normalized = roomCode.trim().toUpperCase();
    const { room } = rooms.upsertPlayer(normalized, socket.id, character, campaignId || null);
    io.to(room.code).emit('dm:player-updated', {
      roomCode: room.code,
      campaignId: room.campaignId,
      socketId: socket.id,
      character,
    });
    emitRoomPlayers(room);
  });

  socket.on('session:leave', ({ roomCode, campaignId, characterId } = {}, ack) => {
    const results = rooms.leavePlayerImmediate({
      roomCode,
      campaignId,
      characterId,
      socketId: socket.id,
    });

    for (const { room, removedPlayer } of results) {
      socket.leave(room.code);
      if (room.campaignId) {
        socket.leave(`campaign:${room.campaignId}`);
      }
      if (removedPlayer) {
        emitPlayerLeft(room, removedPlayer);
      } else {
        emitRoomPlayers(room);
      }
    }

    ack?.({ ok: true });
  });

  socket.on('session:dice-roll', (payload = {}) => {
    const rawCode = typeof payload?.roomCode === 'string' ? payload.roomCode.replace(/[^A-Z0-9]/gi, '').toUpperCase() : '';
    if (!rawCode) return;
    io.to(rawCode).emit('session:dice-rolled', {
      roomCode: rawCode,
      playerName: payload.playerName || 'Jogador',
      formula: payload.formula || '1d20',
      total: Number(payload.total) || 0,
      rolls: Array.isArray(payload.rolls) ? payload.rolls : [],
      isCrit: Boolean(payload.isCrit),
      isFumble: Boolean(payload.isFumble),
      timestamp: Date.now(),
    });
  });

  socket.on('disconnect', () => {
    rooms.scheduleDisconnect(socket.id, DISCONNECT_GRACE_MS, (room, removedPlayer) => {
      emitPlayerLeft(room, removedPlayer);
    });
  });
});

server.listen(PORT, '0.0.0.0', () => {
  const ips = getLocalIpv4Addresses();
  const primary = ips[0]?.address ?? 'localhost';
  console.log(`[MesaViva Server] WebSocket ativo em http://${primary}:${PORT}`);
});
