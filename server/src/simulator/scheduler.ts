import { PoolClient } from 'pg';
import { EventEmitter } from 'events';
import {
  MatchState,
  GeneratedBall,
  Bucket,
  createInitialState,
  deriveState,
  generateNextBall,
  startNextCycle,
  DELIVERY_ODDS,
  getBucketFromRuns,
  scoreOverPredictions,
} from '@krikbuzz/shared';
import { pool } from '../db/index.js';
import { computeScoreboard } from '../shared/scoreboard.js';
import { WSBall, WSOverStart, WSOverEnd, WSInningsEnd, WSCycleStart, Scoreboard } from '@krikbuzz/shared';

// ---------------------------------------------------------------------------
// Event emitter: emitted AFTER each DB commit so listeners cannot stop the loop
// ---------------------------------------------------------------------------
const simulatorEvents = new EventEmitter();

// Expose the emitter so other modules (e.g. ws handler) can listen
export { simulatorEvents };

/** Fired after a ball is committed to DB. Payload: { ball, scoreboard } */
simulatorEvents.on('ball', async (payload: { ball: GeneratedBall; scoreboard: Scoreboard }) => {
  // Intentionally not awaited / not throwing-aware at this level;
  // each listener wraps its own try/catch.
});

/** Fired when an over ends. Payload: { actualBucket, runs, scoreboard } */
simulatorEvents.on('over_end', async (payload: { actualBucket: Bucket; runs: number; scoreboard: Scoreboard }) => {
  // Intentionally not awaited / not throwing-aware at this level;
  // each listener wraps its own try/catch.
});

/** Fired when innings ends. Payload: { winner, scoreboard } */
simulatorEvents.on('innings_end', async (payload: { winner: 'innings' | 'match' | null; scoreboard: Scoreboard }) => {
  // Intentionally not awaited / not throwing-aware at this level;
  // each listener wraps its own try/catch.
});

/** Fired when a new cycle starts. Payload: { cycle, innings, scoreboard } */
simulatorEvents.on('cycle_start', async (payload: { cycle: number; innings: 1 | 2; scoreboard: Scoreboard }) => {
  // Intentionally not awaited / not throwing-aware at this level;
  // each listener wraps its own try/catch.
});

/** Fired at the start of each tick (before transaction). Payload: { over } */
simulatorEvents.on('over_start', async (payload: { over: number }) => {
  // Intentionally not awaited / not throwing-aware at this level;
  // each listener wraps its own try/catch.
});

/**
 * Simulator — one long-lived loop that generates one ball per
 * BALL_INTERVAL_MS (default 2500 ms) while holding a PostgreSQL
 * advisory lock.  Only one instance may generate at a time.
 *
 * Lifecycle:
 *   1. Acquire pg_try_advisory_lock on a dedicated connection.
 *   2. Rebuild MatchState from DB via deriveState (new random seed).
 *   3. Start the drift-corrected setTimeout chain.
 *   4. On stop(): unlock, release client, clear timer.
 */
export class Simulator {
  private client: PoolClient | null = null;
  private timerId: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private matchId: string;
  private state: MatchState;
  private lastTarget = Date.now();

  constructor(matchId: string) {
    this.matchId = matchId;
    // Placeholder state; replaced on start() via rebuildState()
    this.state = createInitialState(matchId, Math.floor(Math.random() * 1000000) + 1);
  }

  /** Current match state (read-only for tests/observation). */
  get currentState(): MatchState {
    return this.state;
  }

  /** Start the simulator: acquire lock, rebuild state, start loop. */
  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;

    // 1. Acquire advisory lock on a dedicated connection
    await this.acquireLock();

    // 2. Rebuild state from DB
    await this.rebuildState();

    // 3. Start the drift-corrected loop
    this.scheduleNext();
  }

  /** Stop the simulator: unlock, release client, clear timer. */
  async stop(): Promise<void> {
    this.running = false;
    if (this.timerId !== null) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
    if (this.client !== null) {
      try {
        // Advisory lock is session-level, so pg_advisory_unlock is harmless if already released
        await this.client!.query(`SELECT pg_advisory_unlock(hashtext('krikbuzz-simulator-${this.matchId}')::bigint)`);
      } catch (_e) {
        // ignore
      }
      try {
        this.client.release();
      } catch (_e) {
        // ignore
      }
      this.client = null;
    }
  }

  /** Pause the current tick loop (resume after SIM_MAX_PAUSE_MS default 60s). */
  pause(): void {
    if (this.timerId !== null) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
  }

  /** Resume after a pause — clears the pause flag. */
  resume(): void {
    if (!this.running) return;
    this.scheduleNext();
  }

  /** Request that the next ball be generated immediately (for testing). */
  immediateNext(): void {
    this.scheduleNext(0); // 0 ms delay → fire asap
  }

  /** Acquire the advisory lock on a dedicated client. */
  private async acquireLock(): Promise<void> {
    const newClient = await pool.connect();
    this.client = newClient;

    const lockAcquired = await newClient.query<
      { acquired: boolean }
    >(`SELECT pg_try_advisory_lock(hashtext('krikbuzz-simulator-${this.matchId}')::bigint)`);

    if (!lockAcquired.rows[0].acquired) {
      // Another instance holds the lock; release this client and retry later
      newClient.release();
      this.client = null;
      throw new Error('Could not acquire advisory lock — another simulator instance is running.');
    }

    // Lock acquired; we hold the client for the lifetime of this instance
    // (it is not returned to the pool until stop()).
  }

  /** Rebuild MatchState from the database via deriveState. */
  private async rebuildState(): Promise<void> {
    // Query the latest ball to determine current cycle/innings
    const latest = await this.client!.query(`
      SELECT cycle, innings, over, ballInOver, seq, runs, extraRuns, isLegal, isWicket, wicketType, bowler
      FROM balls
      WHERE match_id = $1
      ORDER BY seq DESC
      LIMIT 1
    `, [this.matchId]);

    let currentCycle = 1;
    let currentInnings = 1;
    let targetRuns: number | null = null;

    if (latest.rowCount === 0) {
      // Empty database → start at cycle 1, innings 1
      const initialState = createInitialState(this.matchId, Math.floor(Math.random() * 1000000) + 1);
      // Persist initial state (0 balls → nothing to persist yet, just start generating)
      // We still need to emit the initial over_start and cycle_start for listeners
      simulatorEvents.emit('cycle_start', {
        cycle: initialState.cycle,
        innings: initialState.innings,
        scoreboard: computeScoreboard({
          runs: initialState.totalRuns,
          wickets: initialState.wickets,
          overs: '0.0',
          runRate: 0,
          batter: initialState.striker,
          bowler: initialState.bowler,
        }),
      });
      simulatorEvents.emit('over_start', { over: initialState.over });
      this.state = initialState;
      return;
    }

    const latestBall = latest.rows[0];
    currentCycle = latestBall.cycle;
    currentInnings = latestBall.innings;

    // Fetch all balls of the current cycle to rebuild state
    const allCycleBalls = await this.client!.query(`
      SELECT seq, cycle, innings, over, ballInOver, runs, extraRuns, isLegal, isWicket, wicketType, bowler
      FROM balls
      WHERE match_id = $1 AND cycle = $2
      ORDER BY seq
    `, [this.matchId, currentCycle]);

    const ballsData = allCycleBalls.rows;

    // Determine targetRuns: if we are about to start innings 2, derive from innings 1 total
    if (currentInnings === 2) {
      const inn1Total = ballsData
        .filter((b: any) => b.innings === 1)
        .reduce((sum: number, b: any) => sum + (b.runs || 0) + (b.extraRuns || 0), 0);
      targetRuns = inn1Total > 0 || ballsData.some((b: any) => b.innings === 1) ? inn1Total + 1 : null;
    }

    // Rebuild state via deriveState
    const lastBall = ballsData[ballsData.length - 1];
    const rebuilt = deriveState(
      this.matchId,
      ballsData.map((b: any) => ({
        seq: b.seq,
        cycle: b.cycle,
        innings: b.innings as 1 | 2,
        over: b.over,
        ballInOver: b.ballInOver,
        runs: b.runs,
        extraType: 'none',
        extraRuns: b.extraRuns || 0,
        isLegal: b.isLegal,
        isWicket: b.isWicket,
        bowler: b.bowler,
        wicketType: b.wicketType,
      })),
      currentCycle,
      currentInnings,
      targetRuns,
      // New random seed per restart
      Math.floor(Math.random() * 1000000) + 1
    );

    this.state = rebuilt;

    // Emit cycle_start / over_start based on current state
    simulatorEvents.emit('cycle_start', {
      cycle: rebuilt.cycle,
      innings: rebuilt.innings,
      scoreboard: computeScoreboard({
        runs: rebuilt.totalRuns,
        wickets: rebuilt.wickets,
        overs: '0.0',
        runRate: rebuilt.totalRuns / Math.max(1, (rebuilt.over * 6 + rebuilt.ballInOver)),
        batter: rebuilt.striker,
        bowler: rebuilt.bowler,
      }),
    });

    simulatorEvents.emit('over_start', { over: rebuilt.over });
  }

  /** Drift-corrected scheduled next-tick. */
  private scheduleNext(delayMs = 2500): void {
    if (!this.running) return;

    // Drift correction: schedule based on target times, not now()
    const target = this.lastTarget + 2500;
    const now = Date.now();
    const nextDelay = Math.max(0, target - now);

    // Log gap warning if we missed the window by > 3 s
    const gap = now - this.lastTarget;
    if (gap > 3000) {
      console.warn(`[Simulator] Gap of ${gap} ms exceeded 3000 ms threshold — possible drift or GC pause`);
    }

    this.lastTarget = target; // advance target regardless of whether we waited

    this.timerId = setTimeout(() => this.tick(), nextDelay);
  }

  /** One tick of the simulator — generate a ball, commit, broadcast. */
  private async tick(): Promise<void> {
    if (!this.running) return;

    // Generate the next ball
    const result = generateNextBall(this.state, DELIVERY_ODDS);
    if (result === null) {
      // Match is complete; start next cycle
      this.state = startNextCycle(this.state);
      simulatorEvents.emit('cycle_start', {
        cycle: this.state.cycle,
        innings: this.state.innings,
        scoreboard: computeScoreboard({
          runs: this.state.totalRuns,
          wickets: this.state.wickets,
          overs: '0.0',
          runRate: 0,
          batter: this.state.striker,
          bowler: this.state.bowler,
        }),
      });
      // Schedule next tick (could be another cycle start)
      this.scheduleNext();
      return;
    }

    const { ball, nextState } = result;

    // Run the transaction: insert ball + over_results + prediction scoring
    try {
      await this.transactionBall(ball, nextState);
    } catch (err) {
      // Transaction failed — retry the same ball after backoff
      console.error(`[Simulator] Transaction failed for ball, retrying:`, err);
      // Schedule a retry with backoff
      this.scheduleNext(1000);
      return;
    }

    // Transaction committed — now emit events (post-commit)
    const scoreboard = computeScoreboard({
      runs: nextState.totalRuns,
      wickets: nextState.wickets,
      overs: '0.0',
      runRate: nextState.totalRuns / Math.max(1, (nextState.over * 6 + nextState.ballInOver)),
      batter: nextState.striker,
      bowler: nextState.bowler,
    });

    // Emit post-commit events
    simulatorEvents.emit('ball', { ball, scoreboard });

    // Check if over just ended (6th legal ball)
    if (ball.isLegal && ball.ballInOver >= 6) {
      const actualRuns = ball.runs + ball.extraRuns; // per-ball, not per-over (computeScoreboard tracks totals)
      const actualBucket = getBucketFromRuns(ball.runs + ball.extraRuns);
      simulatorEvents.emit('over_end', { actualBucket, runs: actualRuns, scoreboard });
    }

    // Check if innings just ended
    if (nextState.isInningsComplete) {
      const winner: 'innings' | 'match' | null = nextState.innings === 1 ? 'innings' : 'match';
      simulatorEvents.emit('innings_end', { winner, scoreboard });
    }

    // Schedule next tick
    this.state = nextState;
    this.scheduleNext();
  }

  /** One-ball transaction: insert ball, over_results + scoring on 6th legal ball, commit. */
  private async transactionBall(ball: GeneratedBall, nextState: MatchState): Promise<void> {
    const now = new Date();

    await this.client!.query(`
      BEGIN
      -- Assign seq = max+1 (race-free under advisory lock)
      DECLARE tmp_seq INTEGER;
      SELECT COALESCE(MAX(seq), 0) + 1 INTO tmp_seq FROM balls WHERE match_id = $1;
      INSERT INTO balls (
        match_id, cycle, innings, over, ball_in_over, seq, runs, extraType, extraRuns,
        isLegal, isWicket, wicketType, batter, bowler, createdAt
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15
      )
      ON CONFLICT DO NOTHING;

      -- If this is the 6th legal ball of an over, insert over_results and score predictions
      IF $16 IS TRUE THEN
        -- Compute actual runs for this over (sum of runs+extraRuns for all legal balls in this over)
        DECLARE actual_runs INTEGER;
        SELECT COALESCE(SUM(runs + extraRuns), 0) INTO actual_runs
        FROM balls
        WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over = $4 AND isLegal = TRUE;

        -- actual bucket
        DECLARE actual_bucket TEXT;
        SELECT CASE WHEN actual_runs <= 5 THEN '0-5'
                     WHEN actual_runs <= 10 THEN '6-10'
                     ELSE '11+' END INTO actual_bucket;

        -- Insert over_results (unique on match_id, cycle, innings, over); skip if already exists
        INSERT INTO over_results (match_id, cycle, innings, over, actualRuns, actualBucket, scoredAt)
        VALUES ($1, $2, $3, $4, actual_runs, actual_bucket, now())
        ON CONFLICT (match_id, cycle, innings, over) DO NOTHING;

        -- Score predictions for this over
        UPDATE predictions
        SET points = CASE
          WHEN actual_bucket = bucket THEN 10
          WHEN actual_bucket = '0-5' AND bucket = '6-10' THEN 3
          WHEN actual_bucket = '6-10' AND bucket = '11+' THEN 3
          ELSE 0
        END,
          scored_at = now()
        WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over = $4
          AND points IS NULL;
      END IF;

      COMMIT;
    `, [
      this.matchId,
      this.state.cycle,
      this.state.innings,
      this.state.over,
      ball.isLegal, // boolean flag for "is 6th legal ball"
      ball.seq,
      ball.runs,
      ball.extraType,
      ball.extraRuns,
      ball.isLegal,
      ball.wicketType,
      ball.batter,
      ball.bowler,
      now,
      ball.isLegal && ball.ballInOver >= 6, // is this the 6th legal ball?
      this.state.cycle,
      this.state.innings,
      this.state.over,
    ]);
  }
}