import { WebSocketServer, WebSocket } from 'ws';
import { IncomingMessage } from 'http';
import { parse } from 'url';
import { db, schema } from '../db/index.js';
import { eq, and, sql } from 'drizzle-orm';
import { WSMessage, WSBall, Scoreboard, Ball } from '@krikbuzz/shared';

// Track connected clients per match
const clients = new Map<string, Set<WebSocket>>();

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
    if (!clients.has(matchId)) {
      clients.set(matchId, new Set());
    }
    clients.get(matchId)!.add(ws);

    console.log(`🔌 Client connected to match ${matchId} (since=${since})`);

    // Send missed balls if since provided
    if (since > 0) {
      sendMissedBalls(ws, matchId, since);
    }

    // Send current state
    sendCurrentState(ws, matchId);

    ws.on('close', () => {
      clients.get(matchId)?.delete(ws);
      console.log(`🔌 Client disconnected from match ${matchId}`);
    });

    ws.on('error', (err) => {
      console.error('WebSocket error:', err);
      clients.get(matchId)?.delete(ws);
    });
  });

  return wss;
}

async function sendMissedBalls(ws: WebSocket, matchId: string, since: number) {
  const balls = await db.select().from(schema.balls)
    .where(and(eq(schema.balls.matchId, matchId), sql`${schema.balls.seq} > ${since}`))
    .orderBy(schema.balls.seq);

  for (const ball of balls) {
    const scoreboard = await calculateScoreboard(matchId, ball.cycle, ball.innings, ball.seq);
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
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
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
  const scoreboard = await calculateScoreboard(matchId, ball.cycle, ball.innings, ball.seq);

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

async function calculateScoreboard(matchId: string, cycle: number, innings: number, upToSeq: number): Promise<Scoreboard> {
  const balls = await db.select().from(schema.balls)
    .where(and(
      eq(schema.balls.matchId, matchId),
      eq(schema.balls.cycle, cycle),
      eq(schema.balls.innings, innings),
      sql`${schema.balls.seq} <= ${upToSeq}`
    ))
    .orderBy(schema.balls.seq);

  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  const batterStats = new Map<string, { runs: number; balls: number }>();
  const bowlerStats = new Map<string, { overs: number; runs: number; wickets: number }>();

  for (const ball of balls) {
    runs += ball.runs + ball.extraRuns;
    if (ball.isWicket) wickets++;
    if (ball.isLegal) legalBalls++;

    const batterKey = ball.batter;
    const bStat = batterStats.get(batterKey) || { runs: 0, balls: 0 };
    bStat.runs += ball.runs;
    if (ball.isLegal) bStat.balls++;
    batterStats.set(batterKey, bStat);

    const bowlerKey = ball.bowler;
    const bwStat = bowlerStats.get(bowlerKey) || { overs: 0, runs: 0, wickets: 0 };
    bwStat.runs += ball.runs + ball.extraRuns;
    if (ball.isWicket) bwStat.wickets++;
    bowlerStats.set(bowlerKey, bwStat);
  }

  const currentBatter = balls[balls.length - 1]?.batter || 'TBD';
  const currentBowler = balls[balls.length - 1]?.bowler || 'TBD';
  const batterInfo = batterStats.get(currentBatter) || { runs: 0, balls: 0 };
  const bowlerInfo = bowlerStats.get(currentBowler) || { overs: 0, runs: 0, wickets: 0 };

  const overs = Math.floor(legalBalls / 6);
  const ballsInOver = legalBalls % 6;
  const oversStr = `${overs}.${ballsInOver}`;
  const runRate = overs > 0 ? Math.round((runs / overs) * 10) / 10 : runs * 6 / Math.max(1, ballsInOver);

  return {
    runs,
    wickets,
    overs: oversStr,
    runRate,
    batter: { name: currentBatter, runs: batterInfo.runs, balls: batterInfo.balls },
    bowler: { name: currentBowler, overs: Math.floor(legalBalls / 6) + (ballsInOver / 10), runs: bowlerInfo.runs, wickets: bowlerInfo.wickets },
  };
}

export function broadcastToMatch(matchId: string, message: WSMessage) {
  const matchClients = clients.get(matchId);
  if (!matchClients) return;

  const data = JSON.stringify(message);
  for (const ws of matchClients) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(data);
    }
  }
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

export function broadcastOverStart(matchId: string, cycle: number, innings: 1 | 2, over: number, openForPredictions: number) {
  const msg = { type: 'over_start', cycle, innings, over, openForPredictions } as const;
  broadcastToMatch(matchId, msg);
}

export function broadcastOverEnd(matchId: string, cycle: number, innings: 1 | 2, over: number, actualBucket: '0-5' | '6-10' | '11+', runs: number) {
  const msg = { type: 'over_end', cycle, innings, over, actualBucket, runs } as const;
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