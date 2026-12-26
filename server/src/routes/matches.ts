import { randomUUID } from 'crypto';
import { Router, Response } from 'express';
import { z } from 'zod';
import { db, schema } from '../db/index.js';
import { eq, desc, and, sql, inArray } from 'drizzle-orm';
import { authMiddleware, AuthenticatedRequest } from '../middleware/auth.js';
import { MatchListResponse, BallsResponse, LeaderboardResponse, LeaderboardEntry, Ball, ErrorResponse, computeScoreboard, getOpenPredictionOver } from '@krikbuzz/shared';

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
    // Next over is open for predictions (unless innings ended) — wrap at boundaries
    const openOver = getOpenPredictionOver({
      matchId: req.params.id,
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
    openForPredictions = openOver.over;
  }

  // Calculate scoreboard from balls using shared computeScoreboard
  const allBalls = await db.select().from(schema.balls)
    .where(and(eq(schema.balls.matchId, req.params.id), eq(schema.balls.cycle, currentCycle), eq(schema.balls.innings, currentInnings)))
    .orderBy(schema.balls.seq);

  // Transform to shared Ball type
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

  // Sum points per user (include all scored predictions, even 0 points)
  const userPoints = new Map<string, { name: string; points: number }>();
  for (const p of predictions) {
    if (p.points !== null) {
      const existing = userPoints.get(p.userId) || { name: '', points: 0 };
      existing.points += p.points;
      userPoints.set(p.userId, existing);
    }
  }

  // Get user names
  const userIds = Array.from(userPoints.keys());
  if (userIds.length > 0) {
    const users = await db.select().from(schema.users).where(inArray(schema.users.id, userIds));
    for (const u of users) {
      const entry = userPoints.get(u.id);
      if (entry) entry.name = u.name;
    }
  }

  const leaderboard: LeaderboardEntry[] = Array.from(userPoints.entries())
    .map(([userId, { name, points }]) => ({ userId, name, points }))
    .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name) || a.userId.localeCompare(b.userId));

  res.json({ leaderboard });
});

const PredictionSchema = z.object({
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(1),
  bucket: z.enum(['0-5', '6-10', '11+']),
});

// POST /api/matches/:id/predictions
router.post('/:id/predictions', authMiddleware, async (req: AuthenticatedRequest, res: Response<any | ErrorResponse>) => {
  const parseResult = PredictionSchema.safeParse(req.body);
  if (!parseResult.success) {
    return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid prediction payload' } });
  }
  const { innings, over, bucket } = parseResult.data;
  const matchId = req.params.id;
  const userId = req.user!.id;

  // Match exists
  const match = await db.select().from(schema.matches).where(eq(schema.matches.id, matchId)).limit(1);
  if (match.length === 0) {
    return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Match not found' } });
  }

  // Get latest ball to derive current cycle and open prediction over
  const latestBalls = await db.select().from(schema.balls)
    .where(eq(schema.balls.matchId, matchId))
    .orderBy(desc(schema.balls.seq))
    .limit(1);

  let cycle = 1;
  let currentInnings = 1;
  let currentOver = 1;
  let legalBallsInOver = 0;
  if (latestBalls.length > 0) {
    const b = latestBalls[0];
    cycle = b.cycle;
    currentInnings = b.innings;
    currentOver = b.over;
    legalBallsInOver = b.ballInOver;
  }

  let openOver: { cycle: number; innings: 1 | 2; over: number };
  if (latestBalls.length === 0) {
    // Fresh match with no balls: over 1 is open for predictions
    openOver = { cycle: 1, innings: 1, over: 1 };
  } else {
    openOver = getOpenPredictionOver({
      matchId,
      cycle,
      innings: currentInnings as 1 | 2,
      over: currentOver - 1,
    ballInOver: legalBallsInOver,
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
  }

  // Validate against the computed open over (cycle/innings may wrap at boundaries)
  if (openOver.innings !== innings || openOver.over !== over) {
    return res.status(400).json({ error: { code: 'PREDICTION_CLOSED', message: 'Prediction window is closed for this over' } });
  }

  const predCycle = openOver.cycle;
  const predInnings = openOver.innings;
  const predOver = openOver.over;

  // Ensure over not already scored
  const scored = await db.select().from(schema.overResults)
    .where(and(
      eq(schema.overResults.matchId, matchId),
      eq(schema.overResults.cycle, predCycle),
      eq(schema.overResults.innings, predInnings),
      eq(schema.overResults.over, predOver)
    ))
    .limit(1);
  if (scored.length > 0) {
    return res.status(400).json({ error: { code: 'PREDICTION_CLOSED', message: 'Prediction window is closed for this over' } });
  }

  try {
    await db.insert(schema.predictions).values({
      id: randomUUID(),
      userId,
      matchId,
      cycle: predCycle,
      innings: predInnings,
      over: predOver,
      bucket,
      points: null,
      scoredAt: null,
      createdAt: new Date(),
    });
  } catch (err: any) {
    if (err.code === '23505') {
      return res.status(409).json({ error: { code: 'PREDICTION_EXISTS', message: 'Prediction already exists for this over' } });
    }
    throw err;
  }

  return res.status(201).json({ ok: true, cycle: predCycle, innings: predInnings, over: predOver, bucket });
});

// GET /api/matches/:id/my-prediction
router.get('/:id/my-prediction', authMiddleware, async (req: AuthenticatedRequest, res: Response<any | ErrorResponse>) => {
  const matchId = req.params.id;
  const userId = req.user!.id;

  // Get current match state to find the relevant over
  const latestBalls = await db.select().from(schema.balls)
    .where(eq(schema.balls.matchId, matchId))
    .orderBy(desc(schema.balls.seq))
    .limit(1);

  let cycle = 1;
  let innings = 1;
  let over = 1;
  let ballInOver = 0;

  if (latestBalls.length > 0) {
    const b = latestBalls[0];
    cycle = b.cycle;
    innings = b.innings;
    over = b.over;
    ballInOver = b.ballInOver;
  }

  const openOver = getOpenPredictionOver({
    matchId,
    cycle,
    innings: innings as 1 | 2,
    over: over - 1,
    ballInOver,
    totalRuns: 0, wickets: 0, rng: {} as any, striker: '', nonStriker: '', nextBatterIndex: 0, bowler: '', lastBowler: null, targetRuns: null, isInningsComplete: false, isMatchComplete: false, inningsEndReason: null,
  });

  // Find prediction for this open over
  const [prediction] = await db.select().from(schema.predictions)
    .where(and(
      eq(schema.predictions.matchId, matchId),
      eq(schema.predictions.userId, userId),
      eq(schema.predictions.cycle, openOver.cycle),
      eq(schema.predictions.innings, openOver.innings),
      eq(schema.predictions.over, openOver.over)
    ))
    .limit(1);

  if (!prediction) {
    return res.json({ prediction: null });
  }

  return res.json({
    prediction: {
      cycle: prediction.cycle,
      innings: prediction.innings,
      over: prediction.over,
      bucket: prediction.bucket,
    }
  });
});

export default router;