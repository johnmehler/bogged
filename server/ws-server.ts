import { WebSocketServer, WebSocket } from 'ws';

const PORT = 8081;

interface ClientInfo {
  ws: WebSocket;
  roomId: string | null;
  twin: 'igor' | 'grichka' | null;
}

interface Room {
  id: string;
  size: 4 | 5;
  raceLength: 'quick' | 'standard' | 'quantum';
  letters: string[];
  crabIndex: number;
  quantumIndex: number;
  targetScore: number;
  players: Map<'igor' | 'grichka', WebSocket>;
  scores: { igor: number; grichka: number };
  winner: 'igor' | 'grichka' | null;
}

const rooms = new Map<string, Room>();
const clients = new Map<WebSocket, ClientInfo>();

function generateRoomCode(): string {
  const prefixes = ['BOG', 'CRB', 'QTM', 'CHIN', 'DUMP', 'PUMP'];
  const prefix = prefixes[Math.floor(Math.random() * prefixes.length)];
  const num = Math.floor(10 + Math.random() * 89);
  return `${prefix}${num}`;
}

function broadcastRoom(room: Room, payload: unknown, exclude?: WebSocket) {
  const msg = JSON.stringify(payload);
  room.players.forEach((ws) => {
    if (ws !== exclude && ws.readyState === WebSocket.OPEN) {
      ws.send(msg);
    }
  });
}

const wss = new WebSocketServer({ port: PORT });

console.log(`[BOGGED WS] Quantum Syndicate Relay listening on ws://localhost:${PORT}`);

wss.on('connection', (ws) => {
  clients.set(ws, { ws, roomId: null, twin: null });

  ws.on('message', (raw) => {
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(raw.toString());
    } catch {
      return;
    }

    const info = clients.get(ws);
    if (!info) return;

    if (data.type === 'create_room') {
      let roomId = generateRoomCode();
      while (rooms.has(roomId)) roomId = generateRoomCode();

      const hostTwin = (data.twin as 'igor' | 'grichka') || 'igor';
      const room: Room = {
        id: roomId,
        size: (data.size as 4 | 5) || 4,
        raceLength: (data.raceLength as 'quick' | 'standard' | 'quantum') || 'standard',
        letters: data.letters as string[],
        crabIndex: data.crabIndex as number,
        quantumIndex: data.quantumIndex as number,
        targetScore: data.targetScore as number,
        players: new Map([[hostTwin, ws]]),
        scores: { igor: 0, grichka: 0 },
        winner: null,
      };

      rooms.set(roomId, room);
      info.roomId = roomId;
      info.twin = hostTwin;

      ws.send(
        JSON.stringify({
          type: 'room_created',
          roomId,
          twin: hostTwin,
        })
      );
      return;
    }

    if (data.type === 'join_room') {
      const roomId = String(data.roomId || '').toUpperCase().trim();
      const room = rooms.get(roomId);
      if (!room) {
        ws.send(JSON.stringify({ type: 'error', message: 'Room not found in Quantum Ledger.' }));
        return;
      }
      if (room.players.size >= 2) {
        ws.send(JSON.stringify({ type: 'error', message: 'Both Bogdanoff twins are already in this room.' }));
        return;
      }

      const guestTwin: 'igor' | 'grichka' = room.players.has('igor') ? 'grichka' : 'igor';
      room.players.set(guestTwin, ws);
      info.roomId = roomId;
      info.twin = guestTwin;

      ws.send(
        JSON.stringify({
          type: 'room_joined',
          roomId,
          twin: guestTwin,
          size: room.size,
          raceLength: room.raceLength,
          letters: room.letters,
          crabIndex: room.crabIndex,
          quantumIndex: room.quantumIndex,
          targetScore: room.targetScore,
        })
      );

      broadcastRoom(room, { type: 'opponent_joined', opponentTwin: guestTwin }, ws);
      return;
    }

    if (data.type === 'submit_word' && info.roomId && info.twin) {
      const room = rooms.get(info.roomId);
      if (!room || room.winner) return;

      const points = Number(data.points || 0);
      room.scores[info.twin] += points;

      broadcastRoom(
        room,
        {
          type: 'opponent_word',
          twin: info.twin,
          word: data.word,
          points,
          bonuses: data.bonuses || [],
          totalScore: room.scores[info.twin],
        },
        ws
      );

      if (room.scores[info.twin] >= room.targetScore) {
        room.winner = info.twin;
        broadcastRoom(room, {
          type: 'match_over',
          winner: info.twin,
          scores: room.scores,
        });
      }
      return;
    }

    if (data.type === 'rematch' && info.roomId) {
      const room = rooms.get(info.roomId);
      if (!room) return;
      room.letters = data.letters as string[];
      room.crabIndex = data.crabIndex as number;
      room.quantumIndex = data.quantumIndex as number;
      room.targetScore = data.targetScore as number;
      room.scores = { igor: 0, grichka: 0 };
      room.winner = null;

      broadcastRoom(room, {
        type: 'rematch_start',
        letters: room.letters,
        crabIndex: room.crabIndex,
        quantumIndex: room.quantumIndex,
        targetScore: room.targetScore,
      });
    }
  });

  ws.on('close', () => {
    const info = clients.get(ws);
    if (info?.roomId && info.twin) {
      const room = rooms.get(info.roomId);
      if (room) {
        room.players.delete(info.twin);
        broadcastRoom(room, { type: 'opponent_left' });
        if (room.players.size === 0) {
          rooms.delete(info.roomId);
        }
      }
    }
    clients.delete(ws);
  });
});
