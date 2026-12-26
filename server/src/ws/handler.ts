import { WebSocketServer, WebSocket } from 'ws';
import { IncomingMessage } from 'http';
import { parse } from 'url';
import { db, schema } from '../db/index.js';
import { eq, and, sql } from 'drizzle-orm';
import { WSMessage, WSBall, Scoreboard, Ball, computeScoreboard, WSInningsEnd, WSCycleStart, getOpenPredictionOver } from '@krikbuzz/shared';
import { broadcastAdapter } from './broadcast.js';

export function setupWebSocketServer(server: any) {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request: IncomingMessage, socket: any, head: Buffer) => {
    const { pathname, query } = parse(request.url || '', true);
    if (pathname === '/ws') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request, query);
      });
    } else {
      socket.destroy();
    }
  });

  wss.on('connection', (ws: WebSocket, request: IncomingMessage, query: any) => {
    const matchId = query.matchId;
    const since = query.since ? parseInt(query.since, 10) : 0;

    if (!matchId) {
      ws.close(4000, 'matchId required');
      return;
    }

    // Register client
    broadcastAdapter.addClient(matchId, ws);

    console.log(`🔌 Client connected to match ${matchId} (since=${since})`);

    // Mark this client as replaying if since > 0
    if (since > 0) {
      broadcastAdapter.setReplayingClient(ws);
    }

    // Send missed balls if since provided
    if (since > 0) {
      sendMissedBalls(ws, matchId, since, () => {
        // Atomically drain buffered messages and transition to live mode.
        // This prevents new live events from overtaking buffered messages
        // during the replay-to-live transition.
        broadcastAdapter.drainBufferedMessagesAndTransition(ws);
      });
    } else {
      // No replay needed, send current state immediately
      sendCurrentState(ws, matchId);
    }

    ws.on('close', () => {
      broadcastAdapter.removeClient(matchId, ws);
      // Remove from replaying set on disconnect
      broadcastAdapter.removeReplayingClient(ws);
      console.log(`🔌 Client disconnected from match ${matchId}`);
    });

    ws.on('error', (err) => {
      console.error('WebSocket error:', err);
      broadcastAdapter.removeClient(matchId, ws);
      broadcastAdapter.removeReplayingClient(ws);
    });
  });

  return wss;
}

export async function sendMissedBalls(ws: WebSocket, matchId: string, since: number, onReplayComplete?: () => void) {
  const { WS_REPLAY_CHUNK, WS_REPLAY_MAX } = await import('./broadcast.js');

  try {
    // Check if client is too far behind: total missed > MAX or since > newest seq
    const newestRes = await db.select({ seq: schema.balls.seq }).from(schema.balls)
      .where(eq(schema.balls.matchId, matchId))
      .orderBy(sql`${schema.balls.seq} DESC`)
      .limit(1);
    const newestSeq = newestRes.length ? newestRes[0].seq : 0;

    if (since > newestSeq) {
      // since is ahead of newest seq → resync
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'resync' }));
      if (onReplayComplete) onReplayComplete();
      return;
    }

    // Count missed
    const countRes = await db.select({ c: sql<number>`count(*)` }).from(schema.balls)
      .where(and(eq(schema.balls.matchId, matchId), sql`${schema.balls.seq} > ${since}`));
    const missedCount = Number(countRes[0]?.c ?? 0);

    if (missedCount > WS_REPLAY_MAX) {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'resync' }));
      if (onReplayComplete) onReplayComplete();
      return;
    }

    // Set initial lastSeqSent on client info if available
    const info = broadcastAdapter.findClient(ws);
    if (info) {
      info.lastSeqSent = since;
    }
    let lastSent = since;
    // Rolling accumulation for scoreboard (per cycle+innings)
    let accum: Ball[] = [];
    let accumCycle = -1;
    let accumInnings = -1;

    let caughtUp = false;
    while (!caughtUp) {
      const chunk = await db.select().from(schema.balls)
        .where(and(eq(schema.balls.matchId, matchId), sql`${schema.balls.seq} > ${lastSent}`))
        .orderBy(schema.balls.seq)
        .limit(WS_REPLAY_CHUNK);

      if (chunk.length === 0) { caughtUp = true; break; }

      for (const ball of chunk) {
        if (ball.seq <= lastSent) continue; // skip dup

        // Reset accumulator on cycle/innings change; seed with balls seq <= since
        // so replayed scoreboards match live ones.
        if (ball.cycle !== accumCycle || ball.innings !== accumInnings) {
          accum = [];
          accumCycle = ball.cycle;
          accumInnings = ball.innings;
          const seedBalls = await db.select().from(schema.balls)
            .where(and(
              eq(schema.balls.matchId, matchId),
              eq(schema.balls.cycle, ball.cycle),
              eq(schema.balls.innings, ball.innings),
              sql`${schema.balls.seq} <= ${since}`
            ))
            .orderBy(schema.balls.seq);
          for (const sb of seedBalls) {
            accum.push({
              id: sb.id, matchId: sb.matchId, seq: sb.seq, cycle: sb.cycle,
              innings: sb.innings as 1 | 2, over: sb.over, ballInOver: sb.ballInOver,
              batter: sb.batter, bowler: sb.bowler, runs: sb.runs,
              extraType: sb.extraType as any, extraRuns: sb.extraRuns, isLegal: sb.isLegal,
              isWicket: sb.isWicket, wicketType: sb.wicketType as any,
              commentary: sb.commentary || undefined, createdAt: new Date(sb.createdAt),
            });
          }
        }
        accum.push({
          id: ball.id, matchId: ball.matchId, seq: ball.seq, cycle: ball.cycle,
          innings: ball.innings as 1 | 2, over: ball.over, ballInOver: ball.ballInOver,
          batter: ball.batter, bowler: ball.bowler, runs: ball.runs,
          extraType: ball.extraType as any, extraRuns: ball.extraRuns, isLegal: ball.isLegal,
          isWicket: ball.isWicket, wicketType: ball.wicketType as any,
          commentary: ball.commentary || undefined, createdAt: new Date(ball.createdAt),
        });

        const scoreboard = computeScoreboard(accum);

        const msg: WSBall = {
          type: 'ball', seq: ball.seq, cycle: ball.cycle, innings: ball.innings as 1 | 2,
          over: ball.over, ballInOver: ball.ballInOver, batter: ball.batter, bowler: ball.bowler,
          runs: ball.runs, extraType: ball.extraType as any, extraRuns: ball.extraRuns,
          isLegal: ball.isLegal, isWicket: ball.isWicket, wicketType: ball.wicketType as any,
          scoreboard,
          createdAt: new Date(ball.createdAt).toISOString(),
        };
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
        lastSent = ball.seq;

        // Update client info lastSeqSent
        const clientInfo = broadcastAdapter.findClient(ws);
        if (clientInfo) {
          clientInfo.lastSeqSent = ball.seq;
        }
      }

      if (chunk.length < WS_REPLAY_CHUNK) caughtUp = true;
    }

    if (onReplayComplete) onReplayComplete();
  } catch (err) {
    console.error('[ws] sendMissedBalls failed:', err);
    // Clean up replay state
    const { broadcastAdapter } = await import('./broadcast.js');
    const info = broadcastAdapter.findClient(ws);
    if (info) info.isReplaying = false;
    try { ws.close(1011, 'replay error'); } catch { /* ignore */ }
  }
}

async function sendCurrentState(ws: WebSocket, matchId: string) {
  // Get latest ball for current state
  const latestBall = await db.select().from(schema.balls)
    .where(eq(schema.balls.matchId, matchId))
    .orderBy(sql`${schema.balls.seq} DESC`)
    .limit(1);

  if (latestBall.length === 0) return;

  const ball = latestBall[0];

  // Get all balls in this cycle/innings for scoreboard
  const allBalls = await db.select().from(schema.balls)
    .where(and(
      eq(schema.balls.matchId, matchId),
      eq(schema.balls.cycle, ball.cycle),
      eq(schema.balls.innings, ball.innings)
    ))
    .orderBy(schema.balls.seq);

  const transformedBalls: Ball[] = allBalls.map(b => ({
    id: b.id,
    matchId: b.matchId,
    seq: b.seq,
    cycle: b.cycle,
    innings: b.innings as 1 | 2,
    over: b.over,
    ballInOver: b.ballInOver,
    batter: b.batter,
    bowler: b.bowler,
    runs: b.runs,
    extraType: b.extraType as any,
    extraRuns: b.extraRuns,
    isLegal: b.isLegal,
    isWicket: b.isWicket,
    wicketType: b.wicketType as any,
    commentary: b.commentary || undefined,
    createdAt: new Date(b.createdAt),
  }));

  const scoreboard = computeScoreboard(transformedBalls);

  // Determine open for predictions (wrap to next innings/cycle at boundaries)
  const openOver = getOpenPredictionOver({
    matchId,
    cycle: ball.cycle,
    innings: ball.innings as 1 | 2,
    over: ball.over,
    ballInOver: ball.ballInOver,
    totalRuns: 0,
    wickets: 0,
    rng: {} as any,
    striker: '',
    nonStriker: '',
    nextBatterIndex: 0,
    bowler: '',
    lastBowler: null,
    targetRuns: null,
    isInningsComplete: false,
    isMatchComplete: false,
    inningsEndReason: null,
  });
  const openForPredictions = openOver.over;

  const overStartMsg = {
    type: 'over_start',
    cycle: ball.cycle,
    innings: ball.innings,
    over: ball.over,
    openForPredictions,
    scoreboard,
  };

  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(overStartMsg));
  }
}

export function broadcastToMatch(matchId: string, message: WSMessage) {
  broadcastAdapter.publish(matchId, message);
}

export function broadcastBall(matchId: string, ball: Ball, scoreboard: Scoreboard) {
  const msg: WSBall = {
    type: 'ball',
    seq: ball.seq,
    cycle: ball.cycle,
    innings: ball.innings,
    over: ball.over,
    ballInOver: ball.ballInOver,
    batter: ball.batter,
    bowler: ball.bowler,
    runs: ball.runs,
    extraType: ball.extraType,
    extraRuns: ball.extraRuns,
    isLegal: ball.isLegal,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    scoreboard,
    createdAt: ball.createdAt.toISOString(),
  };
  broadcastToMatch(matchId, msg);
}

export function broadcastCommentary(matchId: string, seq: number, text: string) {
  const msg = { type: 'commentary', seq, text } as const;
  broadcastToMatch(matchId, msg);
}

export function broadcastOverStart(matchId: string, cycle: number, innings: 1 | 2, over: number, openForPredictions: number, scoreboard: Scoreboard) {
  const msg = { type: 'over_start', cycle, innings, over, openForPredictions, scoreboard } as const;
  broadcastToMatch(matchId, msg);
}

export function broadcastOverEnd(matchId: string, cycle: number, innings: 1 | 2, over: number, actualBucket: '0-5' | '6-10' | '11+', runs: number) {
  const msg = { type: 'over_end', cycle, innings, over, actualBucket, runs } as const;
  broadcastToMatch(matchId, msg);
}

/** Broadcast an innings-end event with scoreboard */
export function broadcastInningsEnd(matchId: string, winner: 'innings' | 'match' | null, scoreboard: Scoreboard) {
  const msg = { type: 'innings_end', matchId, winner, scoreboard } as const;
  broadcastToMatch(matchId, msg);
}

/** Broadcast a cycle-start event with scoreboard */
export function broadcastCycleStart(matchId: string, cycle: number, innings: 1 | 2, scoreboard: Scoreboard) {
  const msg = { type: 'cycle_start', matchId, cycle, innings, scoreboard } as const;
  broadcastToMatch(matchId, msg);
}

export function broadcastChat(matchId: string, message: any) {
  const msg = { type: 'chat', ...message } as const;
  broadcastToMatch(matchId, msg);
}

export function broadcastLeaderboardUpdate(matchId: string, entries: any[]) {
  const msg = { type: 'leaderboard_update', entries } as const;
  broadcastToMatch(matchId, msg);
}