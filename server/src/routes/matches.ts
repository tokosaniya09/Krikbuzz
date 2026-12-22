import { Router, Response } from 'express';
import { db, schema } from '../db';
import { eq, desc, and, sql } from 'drizzle-orm';
import { MatchListResponse, BallsResponse, LeaderboardResponse, LeaderboardEntry, Ball, ErrorResponse, Scoreboard } from '@krikbuzz/shared';
import { AuthenticatedRequest } from '../middleware/auth';
import { authMiddleware } from '../middleware/auth';

const router = Router();

// GET /api/matches - list all matches
router.get('/', async (_req, res: Response<MatchListResponse | ErrorResponse>) => {
  const matches = await db.select().from(schema.matches).orderBy(desc(schema.matches.createdAt));
  res.json({ matches });
});

// GET /api/matches/:id - get match with current state
router.get('/:id', async (req, res: Response<any | ErrorResponse>) => {
  const match = await db.select().from(schema.matches).where(eq(schema.matches.id, req.params.id)).limit(1);
  if (match.length === 0) {
    return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Match not found' } });
  }

  // Get latest balls for scoreboard
  const latestBalls = await db.select().from(schema.balls)
    .where(eq(schema.balls.matchId, req.params.id))
    .orderBy(desc(schema.balls.seq))
    .limit(1);

  // Get current cycle and innings from latest ball
  let currentCycle = 1;
  let currentInnings = 1;
  let currentOver = 1;
  let openForPredictions = 1;
  let legalBallsInCurrentOver = 0;

  if (latestBalls.length > 0) {
    const ball = latestBalls[0];
    currentCycle = ball.cycle;
    currentInnings = ball.innings;
    currentOver = ball.over;
    legalBallsInCurrentOver = ball.ballInOver;
    // Next over is open for predictions (unless innings ended)
    openForPredictions = currentOver + 1;
  }

  // Calculate scoreboard from balls
  const allBalls = await db.select().from(schema.balls)
    .where(and(eq(schema.balls.matchId, req.params.id), eq(schema.balls.cycle, currentCycle), eq(schema.balls.innings, currentInnings)))
    .orderBy(schema.balls.seq);

  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  const batterStats = new Map<string, { runs: number; balls: number }>();
  const bowlerStats = new Map<string, { overs: number; runs: number; wickets: number }>();

  for (const ball of allBalls) {
    runs += ball.runs + ball.extraRuns;
    if (ball.isWicket) wickets++;
    if (ball.isLegal) legalBalls++;

    // Batter stats
    const batterKey = ball.batter;
    const bStat = batterStats.get(batterKey) || { runs: 0, balls: 0 };
    bStat.runs += ball.runs;
    if (ball.isLegal) bStat.balls++;
    batterStats.set(batterKey, bStat);

    // Bowler stats
    const bowlerKey = ball.bowler;
    const bwStat = bowlerStats.get(bowlerKey) || { overs: 0, runs: 0, wickets: 0 };
    bwStat.runs += ball.runs + ball.extraRuns;
    if (ball.isWicket) bwStat.wickets++;
    // Overs calculation for bowler
    bowlerStats.set(bowlerKey, bwStat);
  }

  // Current batter and bowler (from latest ball)
  const currentBatter = latestBalls[0]?.batter || 'TBD';
  const currentBowler = latestBalls[0]?.bowler || 'TBD';
  const batterInfo = batterStats.get(currentBatter) || { runs: 0, balls: 0 };
  const bowlerInfo = bowlerStats.get(currentBowler) || { overs: 0, runs: 0, wickets: 0 };

  const overs = Math.floor(legalBalls / 6);
  const ballsInOver = legalBalls % 6;
  const oversStr = `${overs}.${ballsInOver}`;
  const runRate = overs > 0 ? Math.round((runs / overs) * 10) / 10 : runs * 6 / Math.max(1, ballsInOver);

  const scoreboard: Scoreboard = {
    runs,
    wickets,
    overs: oversStr,
    runRate,
    batter: { name: currentBatter, runs: batterInfo.runs, balls: batterInfo.balls },
    bowler: { name: currentBowler, overs: Math.floor(legalBalls / 6) + (ballsInOver / 10), runs: bowlerInfo.runs, wickets: bowlerInfo.wickets },
  };

  res.json({
    match: match[0],
    scoreboard,
    currentCycle,
    currentInnings,
    currentOver,
    openForPredictions,
    legalBallsInCurrentOver,
  });
});

// GET /api/matches/:id/balls?since=<seq>
router.get('/:id/balls', async (req, res: Response<BallsResponse | ErrorResponse>) => {
  const since = req.query.since ? parseInt(req.query.since as string, 10) : 0;
  const balls = await db.select().from(schema.balls)
    .where(and(eq(schema.balls.matchId, req.params.id), sql`${schema.balls.seq} > ${since}`))
    .orderBy(schema.balls.seq);

  // Transform to shared Ball type
  const transformedBalls: Ball[] = balls.map(b => ({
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

  res.json({ balls: transformedBalls });
});

// GET /api/matches/:id/leaderboard
router.get('/:id/leaderboard', async (req, res: Response<LeaderboardResponse | ErrorResponse>) => {
  const predictions = await db.select().from(schema.predictions)
    .where(eq(schema.predictions.matchId, req.params.id));

  // Sum points per user
  const userPoints = new Map<string, { name: string; points: number }>();
  for (const p of predictions) {
    if (p.points !== null && p.points > 0) {
      const existing = userPoints.get(p.userId) || { name: '', points: 0 };
      existing.points += p.points;
      userPoints.set(p.userId, existing);
    }
  }

  // Get user names
  const userIds = Array.from(userPoints.keys());
  if (userIds.length > 0) {
    const users = await db.select().from(schema.users).where(sql`${schema.users.id} IN (${userIds.map(() => '?').join(',')})`, ...userIds);
    for (const u of users) {
      const entry = userPoints.get(u.id);
      if (entry) entry.name = u.name;
    }
  }

  const leaderboard: LeaderboardEntry[] = Array.from(userPoints.entries())
    .map(([userId, { name, points }]) => ({ userId, name, points }))
    .sort((a, b) => b.points - a.points);

  res.json({ leaderboard });
});

export default router;