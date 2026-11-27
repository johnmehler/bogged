import { DurableObject } from 'cloudflare:workers';

export interface Env {
  BOGGED_ROOMS: DurableObjectNamespace<BoggedRoom>;
  ASSETS: Fetcher;
}

type TwinId = 'igor' | 'grichka';
type MatchWinner = TwinId | 'draw';
type RaceLength = 'quick' | 'standard' | 'quantum';

const RACE_DURATION_MS: Record<RaceLength, number> = {
  quick: 60_000,
  standard: 120_000,
  quantum: 180_000,
};

interface StoredWord {
  word: string;
  points: number;
  bonuses: string[];
  timestamp: number;
  by: TwinId;
}

interface PlayerSlot {
  token: string;
  connected: boolean;
  disconnectedAt: number | null;
}

interface RoomState {
  id: string;
  size: 4 | 5;
  raceLength: RaceLength;
  letters: string[];
  crabIndex: number;
  quantumIndex: number;
  targetScore: number;
  players: Partial<Record<TwinId, PlayerSlot>>;
  scores: { igor: number; grichka: number };
  words: { igor: StoredWord[]; grichka: StoredWord[] };
  winner: MatchWinner | null;
  startedAt: number | null;
  durationMs: number;
  createdAt: number;
}

interface SocketAttachment {
  twin: TwinId;
  token: string;
}

const RECONNECT_GRACE_MS = 30_000;
const ROOM_IDLE_TTL_MS = 60 * 60 * 1000;
const COUNTDOWN_MS = 3000;

function generateRoomCode(): string {
  const prefixes = ['BOG', 'CRB', 'QTM', 'CHIN', 'DUMP', 'PUMP'];
  const prefix = prefixes[Math.floor(Math.random() * prefixes.length)];
  const num = Math.floor(10 + Math.random() * 89);
  return `${prefix}${num}`;
}

export class BoggedRoom extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Edge-level ping/pong without waking the Durable Object from hibernation
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  private async getRoom(): Promise<RoomState | undefined> {
    return this.ctx.storage.get<RoomState>('room');
  }

  private async saveRoom(room: RoomState): Promise<void> {
    await this.ctx.storage.put('room', room);
  }

  private broadcast(payload: unknown, exclude?: WebSocket): void {
    const msg = JSON.stringify(payload);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === exclude) continue;
      try {
        ws.send(msg);
      } catch {
        // Ignore sockets that are already closing
      }
    }
  }

  private async scheduleNextAlarm(room: RoomState): Promise<void> {
    const deadlines: number[] = [];
    if (!room.winner && room.startedAt) {
      deadlines.push(room.startedAt + room.durationMs);
    }
    for (const twin of ['igor', 'grichka'] as TwinId[]) {
      const slot = room.players[twin];
      if (slot && !slot.connected && slot.disconnectedAt) {
        deadlines.push(slot.disconnectedAt + RECONNECT_GRACE_MS);
      }
    }
    if (deadlines.length > 0) {
      await this.ctx.storage.setAlarm(Math.min(...deadlines));
    }
  }

  private finalizeMatchIfExpired(room: RoomState, now = Date.now()): boolean {
    if (room.winner || !room.startedAt) return false;
    if (now < room.startedAt + room.durationMs - 250) return false;

    const winner: MatchWinner =
      room.scores.igor > room.scores.grichka
        ? 'igor'
        : room.scores.grichka > room.scores.igor
          ? 'grichka'
          : 'draw';

    room.winner = winner;
    this.broadcast({
      type: 'match_over',
      winner,
      scores: room.scores,
    });
    return true;
  }

  private sendErrorAndClose(server: WebSocket, message: string): void {
    try {
      server.send(JSON.stringify({ type: 'error', message }));
      server.close(1008, message);
    } catch {
      // Ignore
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // Room initialization via POST /init
    if (request.method === 'POST' && url.pathname === '/init') {
      const existing = await this.getRoom();
      const isActive =
        existing &&
        (Object.keys(existing.players).length > 0 ||
          Date.now() - existing.createdAt < ROOM_IDLE_TTL_MS);

      if (isActive) {
        return new Response(JSON.stringify({ error: 'Room code already in use' }), {
          status: 409,
          headers: { 'content-type': 'application/json' },
        });
      }

      const body = (await request.json()) as {
        roomId: string;
        size: 4 | 5;
        raceLength: RaceLength;
        letters: string[];
        crabIndex: number;
        quantumIndex: number;
        targetScore: number;
      };

      const raceLength: RaceLength = body.raceLength || 'standard';
      const room: RoomState = {
        id: body.roomId,
        size: body.size || 4,
        raceLength,
        letters: body.letters,
        crabIndex: body.crabIndex,
        quantumIndex: body.quantumIndex,
        targetScore: body.targetScore,
        players: {},
        scores: { igor: 0, grichka: 0 },
        words: { igor: [], grichka: [] },
        winner: null,
        startedAt: null,
        durationMs: RACE_DURATION_MS[raceLength] ?? 120_000,
        createdAt: Date.now(),
      };

      await this.saveRoom(room);
      return new Response(JSON.stringify({ ok: true, roomId: room.id }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    // WebSocket upgrade
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    const room = await this.getRoom();
    if (!room) {
      this.ctx.acceptWebSocket(server);
      this.sendErrorAndClose(server, 'Room not found in Quantum Ledger.');
      return new Response(null, { status: 101, webSocket: client });
    }

    const tokenParam = url.searchParams.get('token');
    const requestedTwin = url.searchParams.get('twin') as TwinId | null;

    // 1. Check for reconnect via token
    if (tokenParam) {
      const matchedTwin = (Object.keys(room.players) as TwinId[]).find(
        (t) => room.players[t]?.token === tokenParam
      );

      if (matchedTwin) {
        const slot = room.players[matchedTwin]!;
        slot.connected = true;
        slot.disconnectedAt = null;

        // Close any older socket for the same twin
        for (const existingWs of this.ctx.getWebSockets(matchedTwin)) {
          try {
            existingWs.close(1000, 'Replaced by reconnected session');
          } catch {
            // Ignore
          }
        }

        this.ctx.acceptWebSocket(server, [matchedTwin]);
        server.serializeAttachment({ twin: matchedTwin, token: tokenParam } satisfies SocketAttachment);
        await this.saveRoom(room);

        const oppTwin: TwinId = matchedTwin === 'igor' ? 'grichka' : 'igor';
        const oppSlot = room.players[oppTwin];

        server.send(
          JSON.stringify({
            type: 'room_sync',
            roomId: room.id,
            twin: matchedTwin,
            token: tokenParam,
            size: room.size,
            raceLength: room.raceLength,
            letters: room.letters,
            crabIndex: room.crabIndex,
            quantumIndex: room.quantumIndex,
            targetScore: room.targetScore,
            scores: room.scores,
            words: room.words,
            winner: room.winner,
            startedAt: room.startedAt,
            opponentJoined: Boolean(oppSlot),
            opponentConnected: Boolean(oppSlot?.connected),
          })
        );

        this.broadcast({ type: 'opponent_status', status: 'connected' }, server);
        return new Response(null, { status: 101, webSocket: client });
      }
    }

    // 2. New connection (host or guest)
    const activeCount = Object.keys(room.players).length;

    if (activeCount === 0) {
      const hostTwin: TwinId = requestedTwin === 'grichka' ? 'grichka' : 'igor';
      const token = crypto.randomUUID();
      room.players[hostTwin] = { token, connected: true, disconnectedAt: null };

      this.ctx.acceptWebSocket(server, [hostTwin]);
      server.serializeAttachment({ twin: hostTwin, token } satisfies SocketAttachment);
      await this.saveRoom(room);

      server.send(
        JSON.stringify({
          type: 'room_created',
          roomId: room.id,
          twin: hostTwin,
          token,
        })
      );
      return new Response(null, { status: 101, webSocket: client });
    }

    if (activeCount === 1) {
      const guestTwin: TwinId = room.players.igor ? 'grichka' : 'igor';
      const token = crypto.randomUUID();
      room.players[guestTwin] = { token, connected: true, disconnectedAt: null };
      if (!room.startedAt) {
        room.startedAt = Date.now() + COUNTDOWN_MS;
      }

      this.ctx.acceptWebSocket(server, [guestTwin]);
      server.serializeAttachment({ twin: guestTwin, token } satisfies SocketAttachment);
      await this.saveRoom(room);
      await this.scheduleNextAlarm(room);

      server.send(
        JSON.stringify({
          type: 'room_joined',
          roomId: room.id,
          twin: guestTwin,
          token,
          size: room.size,
          raceLength: room.raceLength,
          letters: room.letters,
          crabIndex: room.crabIndex,
          quantumIndex: room.quantumIndex,
          targetScore: room.targetScore,
          startedAt: room.startedAt,
        })
      );

      this.broadcast(
        {
          type: 'opponent_joined',
          opponentTwin: guestTwin,
          startedAt: room.startedAt,
        },
        server
      );
      return new Response(null, { status: 101, webSocket: client });
    }

    // 3. Room full
    this.ctx.acceptWebSocket(server);
    this.sendErrorAndClose(server, 'Both Bogdanoff twins are already in this room.');
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string') return;
    if (message === 'ping') return;

    let data: Record<string, unknown>;
    try {
      data = JSON.parse(message);
    } catch {
      return;
    }

    const attachment = ws.deserializeAttachment() as SocketAttachment | null;
    if (!attachment?.twin) return;

    const room = await this.getRoom();
    if (!room) return;

    const twin = attachment.twin;

    if (data.type === 'submit_word') {
      if (room.winner) return;
      if (room.startedAt && Date.now() < room.startedAt - 300) return;
      if (this.finalizeMatchIfExpired(room)) {
        await this.saveRoom(room);
        return;
      }

      const word = String(data.word || '').toUpperCase().trim();
      const points = Number(data.points || 0);
      const bonuses = Array.isArray(data.bonuses) ? (data.bonuses as string[]) : [];

      if (!word || points <= 0) return;

      // Deduplicate in case a client retries after a reconnect
      if (room.words[twin].some((w) => w.word === word)) {
        return;
      }

      const entry: StoredWord = {
        word,
        points,
        bonuses,
        timestamp: Date.now(),
        by: twin,
      };

      room.words[twin].unshift(entry);
      room.scores[twin] += points;

      this.broadcast(
        {
          type: 'opponent_word',
          twin,
          word,
          points,
          bonuses,
          totalScore: room.scores[twin],
        },
        ws
      );

      await this.saveRoom(room);
      return;
    }

    if (data.type === 'rematch') {
      room.letters = data.letters as string[];
      room.crabIndex = data.crabIndex as number;
      room.quantumIndex = data.quantumIndex as number;
      room.targetScore = data.targetScore as number;
      room.scores = { igor: 0, grichka: 0 };
      room.words = { igor: [], grichka: [] };
      room.winner = null;
      room.startedAt = Date.now() + COUNTDOWN_MS;

      await this.saveRoom(room);
      await this.scheduleNextAlarm(room);

      this.broadcast({
        type: 'rematch_start',
        letters: room.letters,
        crabIndex: room.crabIndex,
        quantumIndex: room.quantumIndex,
        targetScore: room.targetScore,
        startedAt: room.startedAt,
      });
      return;
    }

    if (data.type === 'leave_room') {
      delete room.players[twin];
      this.broadcast({ type: 'opponent_left' }, ws);
      try {
        ws.close(1000, 'Player left room');
      } catch {
        // Ignore
      }

      if (Object.keys(room.players).length === 0) {
        await this.ctx.storage.deleteAll();
      } else {
        await this.saveRoom(room);
      }
    }
  }

  async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    const attachment = ws.deserializeAttachment() as SocketAttachment | null;
    if (!attachment?.twin) return;

    const room = await this.getRoom();
    if (!room) return;

    const slot = room.players[attachment.twin];
    if (!slot || slot.token !== attachment.token) return;

    // Clean intentional close (1000) means leave_room or replaced session already handled it
    if (code === 1000) return;

    slot.connected = false;
    slot.disconnectedAt = Date.now();
    await this.saveRoom(room);

    this.broadcast({ type: 'opponent_status', status: 'reconnecting' }, ws);
    await this.scheduleNextAlarm(room);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws, 1006);
  }

  async alarm(): Promise<void> {
    const room = await this.getRoom();
    if (!room) return;

    const now = Date.now();
    let changed = this.finalizeMatchIfExpired(room, now);

    for (const twin of ['igor', 'grichka'] as TwinId[]) {
      const slot = room.players[twin];
      if (slot && !slot.connected && slot.disconnectedAt && now - slot.disconnectedAt >= RECONNECT_GRACE_MS - 500) {
        delete room.players[twin];
        this.broadcast({ type: 'opponent_left' });
        changed = true;
      }
    }

    if (Object.keys(room.players).length === 0) {
      await this.ctx.storage.deleteAll();
    } else {
      if (changed) {
        await this.saveRoom(room);
      }
      await this.scheduleNextAlarm(room);
    }
  }
}

const ALLOWED_ORIGINS = new Set([
  'https://bogged.johnmehler.io',
  'https://bogged.bogged.workers.dev',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);

function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('Origin') || '';
  const allowOrigin =
    ALLOWED_ORIGINS.has(origin) || origin.endsWith('.vercel.app')
      ? origin
      : 'https://bogged.johnmehler.io';
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin',
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    // CORS preflight for cross-origin frontend (e.g. bogged.johnmehler.io on Vercel)
    if (request.method === 'OPTIONS' && url.pathname === '/api/rooms') {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }

    // Create a new room and reserve a unique room code
    if (request.method === 'POST' && url.pathname === '/api/rooms') {
      const headers = { 'content-type': 'application/json', ...corsHeaders(request) };
      let body: Record<string, unknown>;
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return new Response(JSON.stringify({ error: 'Invalid JSON payload' }), {
          status: 400,
          headers,
        });
      }

      for (let attempt = 0; attempt < 8; attempt++) {
        const roomId = generateRoomCode();
        const id = env.BOGGED_ROOMS.idFromName(roomId);
        const stub = env.BOGGED_ROOMS.get(id);

        const initResp = await stub.fetch(
          new Request('https://do/init', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ ...body, roomId }),
          })
        );

        if (initResp.ok) {
          return new Response(JSON.stringify({ roomId }), {
            status: 201,
            headers,
          });
        }
      }

      return new Response(JSON.stringify({ error: 'Could not allocate room code' }), {
        status: 503,
        headers,
      });
    }

    // Route WebSocket connections directly to the room's Durable Object
    if (url.pathname === '/ws') {
      const roomId = url.searchParams.get('roomId')?.toUpperCase().trim();
      if (!roomId) {
        return new Response('Missing roomId', { status: 400 });
      }
      const id = env.BOGGED_ROOMS.idFromName(roomId);
      const stub = env.BOGGED_ROOMS.get(id);
      return stub.fetch(request);
    }

    // Serve static frontend assets (SPA fallback handled by wrangler assets config)
    return env.ASSETS.fetch(request);
  },
};
