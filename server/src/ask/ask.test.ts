import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { db, schema, pool } from '../db/index.js';
import { eq, and } from 'drizzle-orm';
import { randomUUID } from 'crypto';
import { currentScope, queryIntent } from './queries.js';
import { renderAnswer } from './templates.js';
import { keywordIntent } from './intents.js';
import { AskIntent } from '@krikbuzz/shared';

const MATCH = 'ask-test-match';
const USER = 'ask-test-user';

beforeAll(async () => {
  await db.insert(schema.matches).values({ id: MATCH, name: 'Ask Test', status: 'live' }).onConflictDoNothing();
  await db.insert(schema.users).values({ id: USER, email: 'asktest@example.com', passwordHash: 'x', name: 'Ask Tester', role: 'fan' }).onConflictDoNothing();

  // hand-made balls: cycle 1, innings 1
  const balls = [
    // over 1
    { batter: 'Virat', bowler: 'Bumrah', runs: 4, extraType: 'none', extraRuns: 0, isLegal: true, isWicket: false, over: 1, ballInOver: 1, wicketType: null },
    { batter: 'Virat', bowler: 'Bumrah', runs: 6, extraType: 'none', extraRuns: 0, isLegal: true, isWicket: false, over: 1, ballInOver: 2, wicketType: null },
    { batter: 'Rohit', bowler: 'Bumrah', runs: 1, extraType: 'wide', extraRuns: 1, isLegal: false, isWicket: false, over: 1, ballInOver: 2, wicketType: null },
    { batter: 'Rohit', bowler: 'Bumrah', runs: 0, extraType: 'noball', extraRuns: 1, isLegal: false, isWicket: false, over: 1, ballInOver: 2, wicketType: null },
    { batter: 'Rohit', bowler: 'Bumrah', runs: 2, extraType: 'none', extraRuns: 0, isLegal: true, isWicket: false, over: 1, ballInOver: 3, wicketType: null },
    { batter: 'Rohit', bowler: 'Bumrah', runs: 0, extraType: 'bye', extraRuns: 2, isLegal: true, isWicket: false, over: 1, ballInOver: 4, wicketType: null },
    { batter: 'Rohit', bowler: 'Bumrah', runs: 0, extraType: 'none', extraRuns: 0, isLegal: true, isWicket: true, over: 1, ballInOver: 5, wicketType: 'caught' },
    { batter: 'Kohli', bowler: 'Bumrah', runs: 3, extraType: 'none', extraRuns: 0, isLegal: true, isWicket: false, over: 1, ballInOver: 6, wicketType: null },
    // over 2
    { batter: 'Kohli', bowler: 'Shami', runs: 0, extraType: 'none', extraRuns: 0, isLegal: true, isWicket: true, over: 2, ballInOver: 1, wicketType: 'run_out' },
  ];
  let seq = 1;
  for (const b of balls) {
    await db.insert(schema.balls).values({
      id: randomUUID(), matchId: MATCH, seq: seq++, cycle: 1, innings: 1,
      over: b.over, ballInOver: b.ballInOver, batter: b.batter, bowler: b.bowler,
      runs: b.runs, extraType: b.extraType as any, extraRuns: b.extraRuns,
      isLegal: b.isLegal, isWicket: b.isWicket, wicketType: b.wicketType as any,
      createdAt: new Date(),
    });
  }
});

afterAll(async () => {
  await db.delete(schema.balls).where(eq(schema.balls.matchId, MATCH));
  await db.delete(schema.predictions).where(eq(schema.predictions.matchId, MATCH));
  await db.delete(schema.matches).where(eq(schema.matches.id, MATCH));
  await db.delete(schema.users).where(eq(schema.users.id, USER));
  await pool.end();
});

describe('ask queries', () => {
  it('current_score', async () => {
    const scope = await currentScope(MATCH, null);
    const f = await queryIntent(MATCH, AskIntent.CURRENT_SCORE, scope, USER);
    // runs: 4+6+1(wide)+1(noball)+2+2(byes)+0+3 + over2: 0 = 20
    expect(f!.runs).toBe(20);
    expect(f!.wickets).toBe(2);
    const ans = renderAnswer(f!);
    expect(ans).toContain('20/2');
  });

  it('top_scorer ignores byes', async () => {
    const scope = await currentScope(MATCH, null);
    const f = await queryIntent(MATCH, AskIntent.TOP_SCORER, scope, USER);
    // Virat 4+6=10, Rohit 1+2=3 (bye not credited), Kohli 3
    expect(f!.batter).toBe('Virat');
    expect(f!.runs).toBe(10);
  });

  it('top_wicket_taker ignores run-outs', async () => {
    const scope = await currentScope(MATCH, null);
    const f = await queryIntent(MATCH, AskIntent.TOP_WICKET_TAKER, scope, USER);
    // only caught counts -> Bumrah 1; run_out not credited to Shami
    expect(f!.bowler).toBe('Bumrah');
    expect(f!.wickets).toBe(1);
  });

  it('run_rate', async () => {
    const scope = await currentScope(MATCH, null);
    const f = await queryIntent(MATCH, AskIntent.RUN_RATE, scope, USER);
    expect(f!.runRate).toBeDefined();
  });

  it('wickets_fallen', async () => {
    const scope = await currentScope(MATCH, null);
    const f = await queryIntent(MATCH, AskIntent.WICKETS_FALLEN, scope, USER);
    expect(f!.wickets).toBe(2);
  });

  it('boundaries', async () => {
    const scope = await currentScope(MATCH, null);
    const f = await queryIntent(MATCH, AskIntent.BOUNDARIES, scope, USER);
    expect(f!.fours).toBe(1);
    expect(f!.sixes).toBe(1);
    expect(f!.total).toBe(2);
  });

  it('last_over_runs includes extras', async () => {
    const scope = await currentScope(MATCH, null);
    const f = await queryIntent(MATCH, AskIntent.LAST_OVER_RUNS, scope, USER);
    // last completed over is over 1? over 2 has a ball; lastOver = max = 2, runs 0
    expect(f!.over).toBe(2);
    expect(f!.runs).toBe(0);
  });

  it('highest_over', async () => {
    const scope = await currentScope(MATCH, null);
    const f = await queryIntent(MATCH, AskIntent.HIGHEST_OVER, scope, USER);
    expect(f!.over).toBe(1);
  });

  it('extras breakdown', async () => {
    const scope = await currentScope(MATCH, null);
    const f = await queryIntent(MATCH, AskIntent.EXTRAS, scope, USER);
    expect(f!.wides).toBe(1);
    expect(f!.noballs).toBe(1);
    expect(f!.byes).toBe(2);
    expect(f!.legbyes).toBe(0);
    expect(f!.total).toBe(4);
  });

  it('scope: first innings hint', async () => {
    const scope = await currentScope(MATCH, 1);
    expect(scope.innings).toBe(1);
  });

  it('empty innings returns null', async () => {
    const f = await queryIntent(MATCH, AskIntent.CURRENT_SCORE, { cycle: 1, innings: 2 }, USER);
    expect(f).toBeNull();
  });

  it('keyword matcher', () => {
    expect(keywordIntent('who is top scorer').intent).toBe(AskIntent.TOP_SCORER);
    expect(keywordIntent('run rate').intent).toBe(AskIntent.RUN_RATE);
    expect(keywordIntent('weather today').intent).toBe(AskIntent.UNSUPPORTED);
    expect(keywordIntent('first innings score').innings).toBe(1);
  });
});
