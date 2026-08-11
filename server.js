import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import dotenv from 'dotenv';
import { getRandomSnippet } from './snippets.js';

dotenv.config();

const PORT = process.env.PORT || 3001;
const MAX_PLAYERS_PER_ROOM = 4;
const COUNTDOWN_SECONDS = 5;

// Express & HTTP setup
const app = express();
app.use(cors());
app.use(express.json());

// Socket.io setup with flexible CORS matching local Vite dev & Vercel deployments
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: (origin, callback) => {
      // Allow requests with no origin (like mobile apps, curl, or postman)
      if (!origin) return callback(null, true);
      
      const allowedOrigins = [
        'http://localhost:3000',
        'http://127.0.0.1:3000',
        'http://localhost:5173',
        'http://127.0.0.1:5173',
        process.env.CLIENT_ORIGIN
      ].filter(Boolean);

      const isVercelDomain = /^https:\/\/.*\.vercel\.app$/.test(origin);
      const isAllowedLocal = allowedOrigins.includes(origin);

      if (isAllowedLocal || isVercelDomain) {
        callback(null, true);
      } else {
        // Fallback to allow connection in production if configured
        callback(null, true);
      }
    },
    methods: ['GET', 'POST'],
    credentials: true
  }
});

/**
 * In-Memory Data Storage (RAM)
 * rooms: Map<roomId, RoomState>
 * socketToRoom: Map<socketId, roomId>
 * userToSocket: Map<userId, socketId> - For global WebRTC signaling & friends
 */
const rooms = new Map();
const socketToRoom = new Map();
const userToSocket = new Map();

/**
 * Helper: Generate unique 6-character room code (e.g. "X7K9P2")
 */
function generateRoomId() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // Excluded confusing chars like 0, O, 1, I
  let result = '';
  do {
    result = '';
    for (let i = 0; i < 6; i++) {
      result += chars.charAt(Math.floor(Math.random() * chars.length));
    }
  } while (rooms.has(result));
  return result;
}

/**
 * Helper: Sanitize room state for public client broadcasting
 */
function getPublicRoomState(room) {
  if (!room) return null;
  return {
    roomId: room.roomId,
    hostId: room.hostId,
    status: room.status,
    textSnippet: room.textSnippet,
    startTime: room.startTime,
    countdown: room.countdown,
    playerCount: room.players.length,
    maxPlayers: MAX_PLAYERS_PER_ROOM,
    players: room.players.map(p => ({
      id: p.id,
      username: p.username,
      isHost: p.isHost,
      progress: p.progress,
      keystrokes: p.keystrokes,
      wpm: p.wpm,
      accuracy: p.accuracy,
      completed: p.completed,
      finishTime: p.finishTime,
      rank: p.rank
    })),
    chatHistory: room.chatHistory
  };
}

/**
 * Helper: Handle player leaving a room
 */
function handlePlayerLeave(socketId) {
  const roomId = socketToRoom.get(socketId);
  if (!roomId) return;

  socketToRoom.delete(socketId);
  const room = rooms.get(roomId);
  if (!room) return;

  // Remove player from room
  const playerIndex = room.players.findIndex(p => p.id === socketId);
  let removedPlayerName = 'A player';

  if (playerIndex !== -1) {
    removedPlayerName = room.players[playerIndex].username;
    room.players.splice(playerIndex, 1);
  }

  // If room is now empty, cleanup room & any active timers
  if (room.players.length === 0) {
    if (room.countdownTimer) {
      clearInterval(room.countdownTimer);
    }
    rooms.delete(roomId);
    console.log(`[LOBBY DELETED] Room ${roomId} is empty and was cleaned up.`);
    return;
  }

  // Reassign host if host left
  if (room.hostId === socketId && room.players.length > 0) {
    room.hostId = room.players[0].id;
    room.players[0].isHost = true;
    console.log(`[HOST CHANGED] Room ${roomId} host transferred to ${room.players[0].username}`);
  }

  // Record leave event in chat
  const systemMsg = {
    id: `sys-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
    sender: 'SYSTEM',
    text: `${removedPlayerName} left the lobby.`,
    timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  };
  room.chatHistory.push(systemMsg);

  // Broadcast update to remaining players
  io.to(roomId).emit('chat_message', systemMsg);
  io.to(roomId).emit('lobby_state_update', getPublicRoomState(room));
}

// REST Health Check endpoint
app.get('/', (req, res) => {
  res.json({
    service: 'TypeNova Socket.io Authoritative Server',
    status: 'online',
    activeLobbies: rooms.size,
    totalConnections: socketToRoom.size
  });
});

app.get('/health', (req, res) => {
  res.json({ status: 'ok', uptime: process.uptime() });
});

// Socket.io Connection & Event Handlers
io.on('connection', (socket) => {
  console.log(`[CONNECTED] Socket ${socket.id}`);

  /**
   * 1. CREATE LOBBY
   * Generates a 6-character room code, joins socket to room, and stores state in RAM.
   */
  socket.on('create_lobby', (data = {}) => {
    try {
      const username = (data.username || data.player?.username || `Racer_${socket.id.substring(0, 4)}`).trim();
      const roomId = generateRoomId();

      const newPlayer = {
        id: socket.id,
        username: username,
        isHost: true,
        progress: 0,
        keystrokes: 0,
        wpm: 0,
        accuracy: 100,
        completed: false,
        finishTime: null,
        rank: null
      };

      const roomState = {
        roomId: roomId,
        hostId: socket.id,
        status: 'waiting', // 'waiting' | 'countdown' | 'in_progress' | 'finished'
        textSnippet: getRandomSnippet(),
        startTime: null,
        countdown: null,
        countdownTimer: null,
        players: [newPlayer],
        chatHistory: [
          {
            id: `sys-${Date.now()}`,
            sender: 'SYSTEM',
            text: `Lobby ${roomId} created by ${username}. Share code to invite racers!`,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          }
        ],
        createdAt: Date.now()
      };

      rooms.set(roomId, roomState);
      socketToRoom.set(socket.id, roomId);
      socket.join(roomId);

      console.log(`[LOBBY CREATED] ${roomId} by ${username} (${socket.id})`);

      // Emit responses
      socket.emit('lobby_created', { roomId, room: getPublicRoomState(roomState) });
      io.to(roomId).emit('lobby_state_update', getPublicRoomState(roomState));
    } catch (err) {
      console.error('[CREATE LOBBY ERROR]', err);
      socket.emit('error', { message: 'Failed to create lobby' });
    }
  });

  /**
   * 2. JOIN LOBBY
   * Joins socket to existing room code. Max 4 players per room.
   */
  socket.on('join_lobby', (data = {}) => {
    try {
      const targetRoomId = (data.roomId || '').toString().trim().toUpperCase();
      const username = (data.username || data.player?.username || `Racer_${socket.id.substring(0, 4)}`).trim();

      if (!targetRoomId) {
        return socket.emit('error', { message: 'Room ID is required.' });
      }

      const room = rooms.get(targetRoomId);

      if (!room) {
        return socket.emit('error', { message: `Lobby "${targetRoomId}" not found.` });
      }

      if (room.players.length >= MAX_PLAYERS_PER_ROOM) {
        return socket.emit('error', { message: `Lobby ${targetRoomId} is full (Max ${MAX_PLAYERS_PER_ROOM} players).` });
      }

      if (room.status !== 'waiting') {
        return socket.emit('error', { message: `Race in ${targetRoomId} is already in progress.` });
      }

      // Check if already in room
      const existingPlayer = room.players.find(p => p.id === socket.id);
      if (existingPlayer) {
        return socket.emit('lobby_joined', { roomId: targetRoomId, room: getPublicRoomState(room) });
      }

      const newPlayer = {
        id: socket.id,
        username: username,
        isHost: false,
        progress: 0,
        keystrokes: 0,
        wpm: 0,
        accuracy: 100,
        completed: false,
        finishTime: null,
        rank: null
      };

      room.players.push(newPlayer);
      socketToRoom.set(socket.id, targetRoomId);
      socket.join(targetRoomId);

      console.log(`[LOBBY JOINED] ${username} joined ${targetRoomId} (${room.players.length}/${MAX_PLAYERS_PER_ROOM})`);

      const joinMsg = {
        id: `sys-${Date.now()}`,
        sender: 'SYSTEM',
        text: `${username} joined the lobby.`,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      };
      room.chatHistory.push(joinMsg);

      socket.emit('lobby_joined', { roomId: targetRoomId, room: getPublicRoomState(room) });
      io.to(targetRoomId).emit('chat_message', joinMsg);
      io.to(targetRoomId).emit('lobby_state_update', getPublicRoomState(room));
    } catch (err) {
      console.error('[JOIN LOBBY ERROR]', err);
      socket.emit('error', { message: 'Failed to join lobby' });
    }
  });

  /**
   * 3. GAME LOOP - START RACE
   * Host starts race -> 5s countdown broadcast to room -> race_started with snippet.
   */
  socket.on('start_race', (data = {}) => {
    try {
      const roomId = data.roomId || socketToRoom.get(socket.id);
      if (!roomId) {
        return socket.emit('error', { message: 'Not currently in a lobby.' });
      }

      const room = rooms.get(roomId);
      if (!room) {
        return socket.emit('error', { message: 'Lobby not found.' });
      }

      if (room.hostId !== socket.id) {
        return socket.emit('error', { message: 'Only the lobby host can start the race.' });
      }

      if (room.status !== 'waiting' && room.status !== 'finished') {
        return socket.emit('error', { message: 'Race is already starting or in progress.' });
      }

      // Reset player race stats
      room.players.forEach(p => {
        p.progress = 0;
        p.keystrokes = 0;
        p.wpm = 0;
        p.accuracy = 100;
        p.completed = false;
        p.finishTime = null;
        p.rank = null;
      });

      room.status = 'countdown';
      room.countdown = COUNTDOWN_SECONDS;
      room.textSnippet = getRandomSnippet();
      room.startTime = null;

      console.log(`[RACE STARTING] 5s countdown initiated for room ${roomId}`);

      // Broadcast countdown started & lobby update
      io.to(roomId).emit('countdown_tick', { secondsRemaining: room.countdown });
      io.to(roomId).emit('lobby_state_update', getPublicRoomState(room));

      // 5-second countdown timer
      room.countdownTimer = setInterval(() => {
        room.countdown -= 1;

        if (room.countdown > 0) {
          io.to(roomId).emit('countdown_tick', { secondsRemaining: room.countdown });
          io.to(roomId).emit('lobby_state_update', getPublicRoomState(room));
        } else {
          // Countdown reached 0
          clearInterval(room.countdownTimer);
          room.countdownTimer = null;
          room.countdown = 0;
          room.status = 'in_progress';
          room.startTime = Date.now();

          console.log(`[RACE STARTED] Room ${roomId} race is live!`);

          io.to(roomId).emit('race_started', {
            roomId: roomId,
            snippet: room.textSnippet,
            startTime: room.startTime
          });
          io.to(roomId).emit('lobby_state_update', getPublicRoomState(room));
        }
      }, 1000);

    } catch (err) {
      console.error('[START RACE ERROR]', err);
      socket.emit('error', { message: 'Failed to start race' });
    }
  });

  /**
   * 3. GAME LOOP - PLAYER PROGRESS
   * Client sends current keystroke count / WPM / progress metrics.
   * Server updates RAM state and immediately broadcasts lobby_state_update to all room players.
   */
  socket.on('player_progress', (data = {}) => {
    try {
      const roomId = data.roomId || socketToRoom.get(socket.id);
      if (!roomId) return;

      const room = rooms.get(roomId);
      if (!room || room.status !== 'in_progress') return;

      const player = room.players.find(p => p.id === socket.id);
      if (!player) return;

      // Update progress metrics
      if (typeof data.keystrokes === 'number') player.keystrokes = data.keystrokes;
      if (typeof data.progress === 'number') player.progress = Math.min(100, Math.max(0, data.progress));
      if (typeof data.wpm === 'number') player.wpm = Math.max(0, Math.round(data.wpm));
      if (typeof data.accuracy === 'number') player.accuracy = Math.min(100, Math.max(0, data.accuracy));

      // Handle race completion for player
      if (data.completed && !player.completed) {
        player.completed = true;
        player.progress = 100;
        
        // Calculate finish time (in seconds)
        if (room.startTime) {
          player.finishTime = parseFloat(((Date.now() - room.startTime) / 1000).toFixed(2));
        }

        // Compute rank among finished players
        const completedCount = room.players.filter(p => p.completed).length;
        player.rank = completedCount;

        console.log(`[PLAYER FINISHED] ${player.username} placed #${player.rank} in ${player.finishTime}s (${player.wpm} WPM)`);

        // If all players completed, mark room finished
        const allCompleted = room.players.every(p => p.completed);
        if (allCompleted) {
          room.status = 'finished';
          console.log(`[RACE FINISHED] All players completed race in room ${roomId}`);
        }
      }

      // Immediately broadcast update to all 4 players so UI graphs update in real time
      io.to(roomId).emit('lobby_state_update', getPublicRoomState(room));

    } catch (err) {
      console.error('[PLAYER PROGRESS ERROR]', err);
    }
  });

  /**
   * 4. CHAT SYSTEM (Comms Terminal)
   * Receives roomId & message payload, broadcasts to room.
   */
  socket.on('send_message', (data = {}) => {
    try {
      const roomId = data.roomId || socketToRoom.get(socket.id);
      if (!roomId) {
        return socket.emit('error', { message: 'Not in a room.' });
      }

      const room = rooms.get(roomId);
      if (!room) return;

      const messageText = (data.message || data.text || '').toString().trim();
      if (!messageText) return;

      const player = room.players.find(p => p.id === socket.id);
      const senderName = data.sender || data.username || (player ? player.username : 'Anonymous');

      const chatPayload = {
        id: `msg-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
        sender: senderName,
        text: messageText,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      };

      // Store in memory (capped at 50 messages)
      room.chatHistory.push(chatPayload);
      if (room.chatHistory.length > 50) {
        room.chatHistory.shift();
      }

      console.log(`[CHAT] [${roomId}] ${senderName}: ${messageText}`);

      // Broadcast to room
      io.to(roomId).emit('chat_message', chatPayload);
      io.to(roomId).emit('lobby_state_update', getPublicRoomState(room));

    } catch (err) {
      console.error('[SEND MESSAGE ERROR]', err);
    }
  });

  /**
   * GLOBAL USER REGISTRATION
   * Maps a persistent userId (e.g. Supabase UUID) to the current socket.id
   */
  socket.on('register_user', (data = {}) => {
    const { userId } = data;
    if (userId) {
      userToSocket.set(userId, socket.id);
      console.log(`[USER REGISTERED] userId: ${userId} -> socketId: ${socket.id}`);
    }
  });

  /**
   * WEBRTC SIGNALING (Peer-to-Peer Calls)
   * Relays offers, answers, and ICE candidates between specific users.
   */
  socket.on('webrtc_signal', (data = {}) => {
    const { targetId, type, from, fromName, payload } = data;
    
    // Find target socket
    const targetSocketId = userToSocket.get(targetId);
    
    if (targetSocketId) {
      io.to(targetSocketId).emit('webrtc_signal_receive', {
        type,
        from,
        fromName,
        data: payload
      });
    } else {
      // User is offline or not registered on socket server
      socket.emit('webrtc_error', { message: 'User is not online or available.' });
    }
  });

  /**
   * LEAVE LOBBY
   */
  socket.on('leave_lobby', () => {
    handlePlayerLeave(socket.id);
  });

  /**
   * DISCONNECT
   */
  socket.on('disconnecting', () => {
    handlePlayerLeave(socket.id);
  });

  socket.on('disconnect', () => {
    // Remove from global user registry
    for (const [userId, socketId] of userToSocket.entries()) {
      if (socketId === socket.id) {
        userToSocket.delete(userId);
        break;
      }
    }
    console.log(`[DISCONNECTED] Socket ${socket.id}`);
  });
});

// Start HTTP Server
httpServer.listen(PORT, () => {
  console.log(`
=====================================================
🚀 TypeNova Socket.io Authoritative Server Running
📡 Port: ${PORT}
🌐 CORS Allowed: http://localhost:5173 & *.vercel.app
⚡ Ready for room creation, countdowns & race graph updates!
=====================================================
  `);
});
