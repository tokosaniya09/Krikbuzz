import { WebSocketServer, WebSocket } from 'ws';
import { IncomingMessage } from 'http';
import { parse } from 'url';
import { db, schema } from '../db/index.js';
import { eq, and, sql } from 'drizzle-orm';
import { WSMessage, WSBall, Scoreboard, Ball, computeScoreboard, WSInningsEnd, WSCycleStart } from '@krikbuzz/shared';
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

async function sendMissedBalls(ws: WebSocket, matchId: string, since: number, onReplayComplete?: () => void) {
  // Fetch ALL balls for this match in ascending sequence order
  const allBalls = await db.select().from(schema.balls)
    .where(eq(schema.balls.matchId, matchId))
    .orderBy(schema.balls.seq);

  // Send missed balls (seq > since) in ascending order.
  // For each ball's scoreboard, use only balls with seq <= current ball's seq
  // to represent the match state at that point in time. No double-counting.
  let lastSeqSent = since;

  for (const ball of allBalls) {
    // Skip balls that are not in the missed range
    if (ball.seq <= since) continue;
    // Skip duplicates
    if (ball.seq <= lastSeqSent) continue;

    // Compute scoreboard using balls up to and including this ball's seq
    // This ensures the scoreboard represents the match state at this ball's sequence number
    const prefixBalls: Ball[] = [];
    for (const prev of allBalls) {
      if (prev.seq > ball.seq) break;
      prefixBalls.push({
        id: prev.id,
        matchId: prev.matchId,
        seq: prev.seq,
        cycle: prev.cycle,
        innings: prev.innings as 1 | 2,
        over: prev.over,
        ballInOver: prev.ballInOver,
        batter: prev.batter,
        bowler: prev.bowler,
        runs: prev.runs,
        extraType: prev.extraType as any,
        extraRuns: prev.extraRuns,
        isLegal: prev.isLegal,
        isWicket: prev.isWicket,
        wicketType: prev.wicketType as any,
        commentary: prev.commentary || undefined,
        createdAt: new Date(prev.createdAt),
      });
    }

    const scoreboard = computeScoreboard(prefixBalls);

    const msg: WSBall = {
      type: 'ball',
      seq: ball.seq,
      cycle: ball.cycle,
      innings: ball.innings as 1 | 2,
      over: ball.over,
      ballInOver: ball.ballInOver,
      batter: ball.batter,
      bowler: ball.bowler,
      runs: ball.runs,
      extraType: ball.extraType as any,
      extraRuns: ball.extraRuns,
      isLegal: ball.isLegal,
      isWicket: ball.isWicket,
      wicketType: ball.wicketType as any,
      scoreboard,
    };
    // Only send if socket is open
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }

    lastSeqSent = ball.seq;
  }

  // Replay completed - notify caller
  if (onReplayComplete) {
    onReplayComplete();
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

  // Determine open for predictions
  const openForPredictions = ball.over + 1;

  const overStartMsg = {
    type: 'over_start',
    cycle: ball.cycle,
    innings: ball.innings,
    over: ball.over,
    openForPredictions,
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