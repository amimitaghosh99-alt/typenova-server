# TypeNova Authoritative Multiplayer Server

A custom, high-performance Node.js + Express + Socket.io server acting as the authoritative referee for the TypeNova multiplayer typing game.

All room, player, chat, and race states are managed strictly in server memory (RAM).

---

## 🚀 Getting Started

### 1. Installation

```bash
cd typenova-server
npm install
```

### 2. Run Server

**Development mode (auto-reload):**
```bash
npm run dev
```

**Production mode:**
```bash
npm start
```

The server listens on **`http://localhost:3001`** by default.

---

## 📡 Configuration & Environment Variables

Create a `.env` file in the `typenova-server` directory if needed:

```env
PORT=3001
CLIENT_ORIGIN=http://localhost:5173
```

- **PORT**: Port number (default `3001`)
- **CLIENT_ORIGIN**: Frontend URL allowed for CORS requests

---

## 🔌 Socket.io API Documentation

Connect from your Vite frontend:
```javascript
import { io } from "socket.io-client";
const socket = io("http://localhost:3001");
```

---

### 1. Lobby System Events

#### `create_lobby`
- **Direction**: Client ➔ Server
- **Payload**: `{ username: string }`
- **Action**: Generates a random 6-character uppercase room ID (e.g. `X7K9P2`), joins the socket, and initializes room state in RAM.
- **Emits Back**:
  - `lobby_created`: `{ roomId: string, room: RoomState }`
  - `lobby_state_update`: `RoomState`

#### `join_lobby`
- **Direction**: Client ➔ Server
- **Payload**: `{ roomId: string, username: string }`
- **Rules**: Max 4 players per room. Rejects if room doesn't exist, is full, or race is in progress.
- **Emits Back**:
  - `lobby_joined`: `{ roomId: string, room: RoomState }`
  - `lobby_state_update`: `RoomState` (broadcast to all players in the room)
  - `error`: `{ message: string }` (if room is full/invalid)

#### `leave_lobby`
- **Direction**: Client ➔ Server
- **Payload**: None
- **Action**: Removes client from current lobby. Reassigns host if host leaves. Destroys room if empty.

---

### 2. Game Loop Events

#### `start_race`
- **Direction**: Host Client ➔ Server
- **Payload**: `{ roomId: string }`
- **Action**: Validates caller is host. Starts 5-second countdown.
- **Emits to Room**:
  - `countdown_tick`: `{ secondsRemaining: number }` (emitted every second for 5s)
  - `race_started`: `{ roomId: string, snippet: string, startTime: number }` (when countdown hits 0)
  - `lobby_state_update`: `RoomState`

#### `player_progress`
- **Direction**: Client ➔ Server
- **Payload**:
  ```json
  {
    "roomId": "X7K9P2",
    "keystrokes": 142,
    "progress": 68.5,
    "wpm": 84,
    "accuracy": 98.2,
    "completed": false
  }
  ```
- **Action**: Server updates memory state for the player and immediately broadcasts `lobby_state_update` to all 4 players so UI graphs update in real time.
- **Completion**: When `completed: true` is sent, server records `finishTime` and calculates player `rank`.

---

### 3. Comms Terminal (Chat) Events

#### `send_message`
- **Direction**: Client ➔ Server
- **Payload**:
  ```json
  {
    "roomId": "X7K9P2",
    "message": "GG WP everyone!",
    "sender": "RacerOne"
  }
  ```
- **Action**: Appends to room chat history and broadcasts to all room members.
- **Emits to Room**:
  - `chat_message`: `{ id: string, sender: string, text: string, timestamp: string }`

---

## 📊 RoomState Data Structure

Broadcasted via `lobby_state_update`:

```json
{
  "roomId": "X7K9P2",
  "hostId": "socket_id_123",
  "status": "waiting", // "waiting" | "countdown" | "in_progress" | "finished"
  "textSnippet": "In the quiet depths of hyperspace...",
  "startTime": 1722750000000,
  "countdown": 5,
  "playerCount": 2,
  "maxPlayers": 4,
  "players": [
    {
      "id": "socket_id_123",
      "username": "NeonRacer",
      "isHost": true,
      "progress": 45.2,
      "keystrokes": 92,
      "wpm": 78,
      "accuracy": 99.1,
      "completed": false,
      "finishTime": null,
      "rank": null
    }
  ],
  "chatHistory": [
    {
      "id": "sys-1234",
      "sender": "SYSTEM",
      "text": "Lobby X7K9P2 created by NeonRacer.",
      "timestamp": "05:14 AM"
    }
  ]
}
```
