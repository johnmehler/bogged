interface MetricsPayload {
  op?: string;
  sessionId?: string;
  playerId?: string;
  runId?: string;
  isMobile?: boolean;
  referrer?: string | null;
  gameMode?: string;
  boardSize?: number;
  raceLength?: string;
  difficulty?: string | null;
  myTwin?: string;
  winner?: string | null;
  playerWon?: boolean | null;
  playerScore?: number;
  opponentScore?: number | null;
  wordsFound?: number;
  durationSeconds?: number;
}

function decodeGeo(val: string | null): string | null {
  if (!val) return null;
  const trimmed = val.trim();
  if (!trimmed) return null;
  try {
    return decodeURIComponent(trimmed).slice(0, 128);
  } catch {
    return trimmed.slice(0, 128);
  }
}

async function dbRequest(
  baseUrl: string,
  apiKey: string,
  path: string,
  init: RequestInit
): Promise<Response> {
  return fetch(`${baseUrl}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: apiKey,
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });
}

async function ensureSession(
  baseUrl: string,
  apiKey: string,
  payload: MetricsPayload,
  headers: Headers
): Promise<void> {
  const { sessionId, playerId, isMobile, referrer } = payload;
  if (!sessionId || !playerId) return;

  await dbRequest(baseUrl, apiKey, 'bogged_sessions?on_conflict=id', {
    method: 'POST',
    headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
    body: JSON.stringify({
      id: String(sessionId).slice(0, 64),
      player_id: String(playerId).slice(0, 64),
      is_mobile: Boolean(isMobile),
      referrer: referrer ? String(referrer).slice(0, 255) : null,
      country: decodeGeo(headers.get('x-vercel-ip-country')),
      region: decodeGeo(headers.get('x-vercel-ip-country-region')),
      city: decodeGeo(headers.get('x-vercel-ip-city')),
      last_seen_at: new Date().toISOString(),
    }),
  });
}

async function incrementSessionCounter(
  baseUrl: string,
  apiKey: string,
  sessionId: string,
  field: 'games_started' | 'games_completed'
): Promise<void> {
  const res = await dbRequest(
    baseUrl,
    apiKey,
    `bogged_sessions?id=eq.${encodeURIComponent(sessionId)}&select=${field}`,
    { method: 'GET' }
  );
  if (!res.ok) return;
  const rows = (await res.json()) as Array<Record<string, number>>;
  const current = rows[0]?.[field] ?? 0;

  await dbRequest(
    baseUrl,
    apiKey,
    `bogged_sessions?id=eq.${encodeURIComponent(sessionId)}`,
    {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        [field]: current + 1,
        last_seen_at: new Date().toISOString(),
      }),
    }
  );
}

export async function POST(request: Request): Promise<Response> {
  const baseUrl = process.env.SUPABASE_URL || '';
  const apiKey = process.env.SUPABASE_ANON_KEY || '';
  if (!baseUrl || !apiKey) {
    return new Response(null, { status: 204 });
  }

  let payload: MetricsPayload;
  try {
    payload = (await request.json()) as MetricsPayload;
  } catch {
    return new Response(null, { status: 204 });
  }

  try {
    const op = payload.op;
    const sessionId = payload.sessionId ? String(payload.sessionId).slice(0, 64) : '';
    const playerId = payload.playerId ? String(payload.playerId).slice(0, 64) : '';
    const runId = payload.runId ? String(payload.runId).slice(0, 64) : '';

    if (op === 'session_start' && sessionId && playerId) {
      await ensureSession(baseUrl, apiKey, payload, request.headers);
    } else if (op === 'run_start' && runId && sessionId && playerId) {
      await ensureSession(baseUrl, apiKey, payload, request.headers);
      await Promise.all([
        incrementSessionCounter(baseUrl, apiKey, sessionId, 'games_started'),
        dbRequest(baseUrl, apiKey, 'bogged_runs', {
          method: 'POST',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({
            id: runId,
            session_id: sessionId,
            player_id: playerId,
            game_mode: String(payload.gameMode || 'ai').slice(0, 16),
            board_size: Number(payload.boardSize || 4),
            race_length: String(payload.raceLength || 'standard').slice(0, 16),
            difficulty: payload.difficulty ? String(payload.difficulty).slice(0, 16) : null,
            my_twin: String(payload.myTwin || 'igor').slice(0, 16),
            status: 'in_progress',
          }),
        }),
      ]);
    } else if (op === 'run_end' && runId) {
      const updates: Promise<unknown>[] = [
        dbRequest(baseUrl, apiKey, `bogged_runs?id=eq.${encodeURIComponent(runId)}`, {
          method: 'PATCH',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({
            status: 'completed',
            winner: payload.winner ? String(payload.winner).slice(0, 16) : null,
            player_won: typeof payload.playerWon === 'boolean' ? payload.playerWon : null,
            player_score: Number(payload.playerScore || 0),
            opponent_score:
              typeof payload.opponentScore === 'number' ? payload.opponentScore : null,
            words_found: Number(payload.wordsFound || 0),
            duration_seconds:
              typeof payload.durationSeconds === 'number' ? payload.durationSeconds : null,
            completed_at: new Date().toISOString(),
          }),
        }),
      ];
      if (sessionId) {
        updates.push(incrementSessionCounter(baseUrl, apiKey, sessionId, 'games_completed'));
      }
      await Promise.all(updates);
    } else if (op === 'session_end' && sessionId) {
      const now = new Date().toISOString();
      const updates: Promise<unknown>[] = [
        dbRequest(baseUrl, apiKey, `bogged_sessions?id=eq.${encodeURIComponent(sessionId)}`, {
          method: 'PATCH',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({ ended_at: now, last_seen_at: now }),
        }),
      ];
      if (runId) {
        updates.push(
          dbRequest(
            baseUrl,
            apiKey,
            `bogged_runs?id=eq.${encodeURIComponent(runId)}&status=eq.in_progress`,
            {
              method: 'PATCH',
              headers: { Prefer: 'return=minimal' },
              body: JSON.stringify({ status: 'abandoned' }),
            }
          )
        );
      }
      await Promise.all(updates);
    }
  } catch {
    // Never surface telemetry errors to players
  }

  return new Response(null, { status: 204 });
}
