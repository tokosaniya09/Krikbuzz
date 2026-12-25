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
  getOpenPredictionOver,
  Ball,
} from '@krikbuzz/shared';
import { pool } from '../db/index.js';
import { WSBall, WSOverStart, WSOverEnd, WSInningsEnd, WSCycleStart, Scoreboard, computeScoreboard } from '@krikbuzz/shared';

// ---------------------------------------------------------------------------
// Event emitter: emitted AFTER each DB commit so listeners cannot stop the loop
// ---------------------------------------------------------------------------
const BALL_INTERVAL_MS = parseInt(process.env.BALL_INTERVAL_MS || '2500', 10);
const simulatorEvents = new EventEmitter();

// Expose the emitter so other modules (e.g. ws handler) can listen
export { simulatorEvents };

/** Fired after a ball is committed to DB. Payload: { ball, scoreboard } */
simulatorEvents.on('ball', async (payload: { ball: Ball; scoreboard: Scoreboard }) => {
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
 * Emit an event but swallow per-listener errors so a throwing listener
 * never stops the simulator loop.
 */
function safeEmit(event: string | symbol, ...args: unknown[]): void {
  const listeners = simulatorEvents.listeners(event);
  for (const listener of listeners) {
    try {
      (listener as (...a: unknown[]) => unknown)(...args);
    } catch (_e) {
      // Listener error — do not crash the simulator loop
    }
  }
}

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
  private paused = false;
  private isBootRetrying = false;
  private isAcquiring = false; // set in start(); cleared in acquireLock after lock/timeout
  private retryTimerId: ReturnType<typeof setTimeout> | null = null;
  private retryResolver: (() => void) | null = null;
  private autoResumeTimerId: ReturnType<typeof setTimeout> | null = null;
  private currentTickPromise: Promise<void> | null = null;
  private matchId: string;
  private state: MatchState;
  private cycleBalls: Ball[] = []; // Track balls in current cycle for scoreboard
  private lastTarget = Date.now();

  // Static registry: one simulator per match ID
  static #simulators = new Map<string, Simulator>();

  constructor(matchId: string) {
    this.matchId = matchId;
    // Placeholder state; replaced on start() via rebuildState()
    this.state = createInitialState(matchId, Math.floor(Math.random() * 1000000) + 1);
  }

  /** Current match state (read-only for tests/observation). */
  get currentState(): MatchState {
    return this.state;
  }

  /** Whether the simulator for this match is currently running. */
  isRunning(): boolean {
    return this.running;
  }

  /** Get the simulator instance for a given match ID, if it exists. */
  static getSimulator(matchId: string): Simulator | undefined {
    return Simulator.#simulators.get(matchId);
  }

  /** Register this simulator instance in the static registry. */
  static register(matchId: string, sim: Simulator): void {
    Simulator.#simulators.set(matchId, sim);
  }

  /** Unregister this simulator instance from the static registry. */
  static unregister(matchId: string): void {
    Simulator.#simulators.delete(matchId);
  }

  /** Stop all running simulators (useful for test cleanup / graceful shutdown). */
  static async stopAll(): Promise<void> {
    await Promise.all(
      Array.from(Simulator.#simulators.values()).map((sim) => sim.stop())
    );
  }

  /** Start the simulator: acquire lock, rebuild state, start loop. */
  async start(timeoutMs = 5000): Promise<void> {
    if (this.running) return;

    // Register in static registry
    Simulator.register(this.matchId, this);
    this.isAcquiring = true;

    try {
      await this.acquireLock(timeoutMs);
    } catch (err) {
      Simulator.unregister(this.matchId);
      throw err;
    } finally {
      this.isAcquiring = false;
    }

    // Lock acquired — only now mark as running
    this.running = true;

    // 2. Rebuild state from DB
    await this.rebuildState();

    // 3. Start the drift-corrected loop — first tick fires immediately so
    //    the first ball is generated without waiting a full interval.
    this.scheduleNext(0);
  }

  /** Start with a retry loop for boot/startup. Can be interrupted by stop(). */
  async startBootRetry(retryIntervalMs = 5000): Promise<void> {
    this.isBootRetrying = true;
    while (this.isBootRetrying) {
      try {
        await this.start(retryIntervalMs);
        this.isBootRetrying = false;
        return;
      } catch (_err) {
        if (!this.isBootRetrying) return;
        await new Promise<void>((resolve) => {
          this.retryResolver = resolve;
          this.retryTimerId = setTimeout(() => {
            this.retryTimerId = null;
            this.retryResolver = null;
            resolve();
          }, retryIntervalMs);
        });
      }
    }
  }

  /** Stop the simulator: unlock, release client, clear timer. */
  async stop(): Promise<void> {
    this.running = false;
    this.isBootRetrying = false;

    if (this.retryTimerId !== null) {
      clearTimeout(this.retryTimerId);
      this.retryTimerId = null;
    }
    if (this.retryResolver) {
      const res = this.retryResolver;
      this.retryResolver = null;
      res();
    }
    if (this.timerId !== null) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
    if (this.autoResumeTimerId !== null) {
      clearTimeout(this.autoResumeTimerId);
      this.autoResumeTimerId = null;
    }

    // Wait for any in-flight tick to finish before releasing the client
    if (this.currentTickPromise) {
      await this.currentTickPromise;
    }

    if (this.client !== null) {
      const c = this.client;
      this.client = null;
      try {
        // Advisory lock is session-level, so pg_advisory_unlock is harmless if already released
        await c.query(`SELECT pg_advisory_unlock(hashtext('krikbuzz-simulator-${this.matchId}')::bigint)`);
      } catch (_e) {
        // ignore
      }
      try {
        c.release();
      } catch (_e) {
        // ignore
      }
    }
    // Unregister from static registry
    Simulator.unregister(this.matchId);
  }

  /** Pause the current tick loop (resume after SIM_MAX_PAUSE_MS default 60s). */
  pause(): void {
    if (!this.running || this.paused) return;
    this.paused = true;
    if (this.timerId !== null) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
    if (this.autoResumeTimerId !== null) {
      clearTimeout(this.autoResumeTimerId);
      this.autoResumeTimerId = null;
    }
    const maxPause = parseInt(process.env.SIM_MAX_PAUSE_MS || '60000', 10);
    this.autoResumeTimerId = setTimeout(() => {
      this.autoResumeTimerId = null;
      if (this.paused) {
        this.resume();
      }
    }, maxPause);
  }

  /** Resume after a pause — clears the pause flag. */
  resume(): void {
    if (!this.running || !this.paused) return;
    this.paused = false;
    if (this.autoResumeTimerId !== null) {
      clearTimeout(this.autoResumeTimerId);
      this.autoResumeTimerId = null;
    }
    this.scheduleNext();
  }

  /** Whether the simulator is currently paused. */
  isPaused(): boolean {
    return this.paused;
  }

  /** Request that the next ball be generated immediately (for testing). */
  immediateNext(): void {
    this.scheduleNext(0); // 0 ms delay → fire asap
  }

  /** Acquire the advisory lock on a dedicated client. */
  private async acquireLock(timeoutMs = 5000): Promise<void> {
    const startTime = Date.now();
    while (true) {
      const newClient = await pool.connect();
      try {
        const lockAcquired = await newClient.query<{ acquired: boolean }>(
          `SELECT pg_try_advisory_lock(hashtext('krikbuzz-simulator-${this.matchId}')::bigint) as acquired`
        );

        if (lockAcquired.rows[0].acquired) {
          this.client = newClient;

          const handleConnLoss = (err?: Error) => {
            if (!this.running && !this.client) return;
            this.running = false;
            if (this.timerId !== null) {
              clearTimeout(this.timerId);
              this.timerId = null;
            }
            if (this.client !== null) {
              const c = this.client;
              this.client = null;
              try {
                c.release(err || new Error('Connection lost'));
              } catch (_e) {
                // ignore
              }
            }
            Simulator.unregister(this.matchId);
          };

          newClient.on('error', (err: Error) => handleConnLoss(err));
          newClient.on('end', () => handleConnLoss(new Error('Connection ended')));
          return;
        }

        newClient.release();
      } catch (err) {
        newClient.release();
        throw err;
      }

      if (Date.now() - startTime >= timeoutMs) {
        const err = new Error('LOCK_HELD: Could not acquire advisory lock — lock held by another process.');
        (err as any).code = 'LOCK_HELD';
        throw err;
      }

      if (!this.running && !this.isAcquiring && !this.isBootRetrying) {
        const err = new Error('Simulator stopped');
        (err as any).code = 'STOPPED';
        throw err;
      }

      await new Promise((r) => setTimeout(r, 100));
    }
  }

  /** Rebuild MatchState from the database via deriveState. */
  private async rebuildState(): Promise<void> {
    // Query the latest ball to determine current cycle/innings
    const latest = await this.client!.query(`
      SELECT cycle, innings, over, ball_in_over as "ballInOver", seq, runs, extra_runs as "extraRuns", is_legal as "isLegal", is_wicket as "isWicket", wicket_type as "wicketType", bowler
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
      this.cycleBalls = [];
      const scoreboard = computeScoreboard([]);

      // We still need to emit the initial over_start and cycle_start for listeners
      safeEmit('cycle_start', {
        cycle: initialState.cycle,
        innings: initialState.innings,
        scoreboard,
      });
      safeEmit('over_start', { over: initialState.over });
      this.state = initialState;
      return;
    }

    const latestBall = latest.rows[0];
    currentCycle = latestBall.cycle;
    currentInnings = latestBall.innings;

    // Fetch all balls of the current cycle to rebuild state
    const allCycleBalls = await this.client!.query(`
      SELECT id, match_id as "matchId", seq, cycle, innings, over, ball_in_over as "ballInOver",
             runs, extra_type as "extraType", extra_runs as "extraRuns",
             is_legal as "isLegal", is_wicket as "isWicket", wicket_type as "wicketType",
             batter, bowler, created_at as "createdAt", commentary
      FROM balls
      WHERE match_id = $1 AND cycle = $2
      ORDER BY seq
    `, [this.matchId, currentCycle]);

    const ballsData = allCycleBalls.rows.map((b: any) => ({
      ...b,
      innings: b.innings as 1 | 2,
      createdAt: new Date(b.createdAt),
      extraType: b.extraType || 'none',
    }));

    this.cycleBalls = ballsData;

    // Determine targetRuns: if we are about to start innings 2, derive from innings 1 total
    if (currentInnings === 2) {
      const inn1Total = ballsData
        .filter((b: any) => b.innings === 1)
        .reduce((sum: number, b: any) => sum + (b.runs || 0) + (b.extraRuns || 0), 0);
      targetRuns = inn1Total > 0 || ballsData.some((b: any) => b.innings === 1) ? inn1Total + 1 : null;
    }

    // Rebuild state via deriveState
    const rebuilt = deriveState(
      this.matchId,
      ballsData,
      currentCycle,
      currentInnings as 1 | 2,
      targetRuns,
      // New random seed per restart
      Math.floor(Math.random() * 1000000) + 1
    );

    this.state = rebuilt;
    const scoreboard = computeScoreboard(ballsData.filter((b: any) => b.innings === rebuilt.innings));

    // Emit cycle_start / over_start based on current state
    safeEmit('cycle_start', {
      cycle: rebuilt.cycle,
      innings: rebuilt.innings,
      scoreboard,
    });

    safeEmit('over_start', { over: rebuilt.over });
  }

  /** Drift-corrected scheduled next-tick. */
  private scheduleNext(delayMs?: number): void {
    if (!this.running || this.paused) return;

    // Clear any existing timer to ensure only one tick loop exists
    if (this.timerId !== null) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }

    const now = Date.now();
    let nextDelay: number;

    if (delayMs === undefined) {
      // Default: drift-corrected interval based on last target
      const target = this.lastTarget + BALL_INTERVAL_MS;
      nextDelay = Math.max(0, target - now);

      // Log gap warning if we missed the window by > 3 s
      const gap = now - this.lastTarget;
      if (gap > 3000) {
        console.warn(`[Simulator] Gap of ${gap} ms exceeded 3000 ms threshold — possible drift or GC pause`);
      }
    } else {
      // Explicit delay: 0 for immediate (testing), 1000 for backoff on error
      nextDelay = delayMs;
    }

    this.lastTarget = now + nextDelay;

    this.timerId = setTimeout(() => {
      this.currentTickPromise = this.tick().finally(() => { this.currentTickPromise = null; });
    }, nextDelay);
  }

  /** One tick of the simulator — generate a ball, commit, broadcast. */
  private async tick(): Promise<void> {
    if (!this.running) return;

    // Generate the next ball
    const result = generateNextBall(this.state, DELIVERY_ODDS);
    if (result === null) {
      // Match is complete; start next cycle AND generate first ball of next cycle in same tick
      this.state = startNextCycle(this.state);
      this.cycleBalls = []; // Reset cycle balls for new cycle
      const scoreboard = computeScoreboard([]);

      safeEmit('cycle_start', {
        cycle: this.state.cycle,
        innings: this.state.innings,
        scoreboard,
      });

      // Generate the first ball of the new cycle in the same tick
      const nextResult = generateNextBall(this.state, DELIVERY_ODDS);
      if (nextResult === null) {
        this.scheduleNext();
        return;
      }
      const { ball, nextState } = nextResult;

      // Run the transaction
      try {
        await this.transactionBall(ball, nextState);
      } catch (err) {
        console.error(`[Simulator] Transaction failed for ball, retrying:`, err);
        this.scheduleNext(1000);
        return;
      }

      const committedBall: Ball = {
        id: `${this.matchId}-${ball.seq}`,
        matchId: this.matchId,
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
        commentary: ball.commentary,
        createdAt: new Date(),
      };
      this.cycleBalls.push(committedBall);
      const sb = computeScoreboard(this.cycleBalls.filter(b => b.innings === nextState.innings));
      safeEmit('ball', { ball: committedBall, scoreboard: sb });

      // Emit over_start with open_for_predictions at the start of each over
      if (ball.isLegal && ball.ballInOver === 1) {
        const pred = getOpenPredictionOver(nextState);
        safeEmit('over_start', {
          over: nextState.over,
          openForPredictions: pred.over,
          cycle: pred.cycle,
          innings: pred.innings,
          scoreboard: sb,
        });
      }

      if (ball.isLegal && ball.ballInOver >= 6) {
        const actualRuns = ball.runs + ball.extraRuns;
        const actualBucket = getBucketFromRuns(actualRuns);
        safeEmit('over_end', { actualBucket, runs: actualRuns, scoreboard: sb });
        if (!nextState.isInningsComplete && !nextState.isMatchComplete) {
          safeEmit('over_start', { over: nextState.over });
        }
      }
      if (nextState.isInningsComplete) {
        const winner: 'innings' | 'match' | null = nextState.innings === 1 ? 'innings' : 'match';
        safeEmit('innings_end', { winner, scoreboard: sb });
      }
      this.state = nextState;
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

    // Transaction committed — now update local ball list and emit events
    const committedBall: Ball = {
      id: `${this.matchId}-${ball.seq}`,
      matchId: this.matchId,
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
      commentary: ball.commentary,
      createdAt: new Date(),
    };
    this.cycleBalls.push(committedBall);

    const scoreboard = computeScoreboard(this.cycleBalls.filter(b => b.innings === nextState.innings));

    // Emit post-commit events
    safeEmit('ball', { ball: committedBall, scoreboard });

    // Check if over just ended (6th legal ball)
    if (ball.isLegal && ball.ballInOver >= 6) {
      const actualRuns = ball.runs + ball.extraRuns;
      const actualBucket = getBucketFromRuns(actualRuns);
      safeEmit('over_end', { actualBucket, runs: actualRuns, scoreboard });

      // Start of next over (unless innings/match ended)
      if (!nextState.isInningsComplete && !nextState.isMatchComplete) {
        safeEmit('over_start', { over: nextState.over });
      }
    }

    // Check if innings just ended
    if (nextState.isInningsComplete) {
      const winner: 'innings' | 'match' | null = nextState.innings === 1 ? 'innings' : 'match';
      safeEmit('innings_end', { winner, scoreboard });
    }

    // Schedule next tick
    this.state = nextState;
    this.scheduleNext();
  }

  /** One-ball transaction: insert ball, over_results + scoring on 6th legal ball, commit. */
  private async transactionBall(ball: GeneratedBall, nextState: MatchState): Promise<void> {
    const now = new Date();
    const isSixthLegalBall = ball.isLegal && ball.ballInOver >= 6;

    try {
      await this.client!.query('BEGIN');

      // Assign seq = max+1 (race-free under advisory lock)
      const seqRes = await this.client!.query(`
        SELECT COALESCE(MAX(seq), 0) + 1 as seq FROM balls WHERE match_id = $1
      `, [this.matchId]);
      const nextSeq = seqRes.rows[0].seq;
      ball.seq = nextSeq; // Update the ball object with the actual sequence

      await this.client!.query(`
        INSERT INTO balls (
          id, match_id, cycle, innings, over, ball_in_over, seq, runs, extra_type, extra_runs,
          is_legal, is_wicket, wicket_type, batter, bowler, created_at, commentary
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17
        )
      `, [
        `${this.matchId}-${nextSeq}`,
        this.matchId,
        ball.cycle,
        ball.innings,
        ball.over, // Store as 1-based
        ball.ballInOver,
        nextSeq,
        ball.runs,
        ball.extraType,
        ball.extraRuns,
        ball.isLegal,
        ball.isWicket,
        ball.wicketType || null,
        ball.batter,
        ball.bowler,
        now,
        ball.commentary || null,
      ]);

      if (isSixthLegalBall) {
        // Compute actual runs for this over
        const overRes = await this.client!.query(`
          SELECT COALESCE(SUM(runs + extra_runs), 0) as runs
          FROM balls
          WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over = $4
        `, [this.matchId, ball.cycle, ball.innings, ball.over]);

        const actualRuns = parseInt(overRes.rows[0].runs, 10);
        const actualBucket = getBucketFromRuns(actualRuns);

        // Insert over_results
        await this.client!.query(`
          INSERT INTO over_results (id, match_id, cycle, innings, over, actual_runs, actual_bucket, scored_at)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
          ON CONFLICT (match_id, cycle, innings, over) DO NOTHING
        `, [
          `${this.matchId}-${ball.cycle}-${ball.innings}-${ball.over}`,
          this.matchId,
          ball.cycle,
          ball.innings,
          ball.over,
          actualRuns,
          actualBucket,
          now,
        ]);

        // Score predictions
        await this.client!.query(`
          UPDATE predictions
          SET points = CASE
            WHEN bucket = $5 THEN 10
            WHEN ($5 = '0-5' AND bucket = '6-10') OR ($5 = '6-10' AND bucket = '0-5') THEN 3
            WHEN ($5 = '6-10' AND bucket = '11+') OR ($5 = '11+' AND bucket = '6-10') THEN 3
            ELSE 0
          END,
          scored_at = $6
          WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over = $4
            AND points IS NULL
        `, [
          this.matchId,
          ball.cycle,
          ball.innings,
          ball.over,
          actualBucket,
          now,
        ]);
      }

      await this.client!.query('COMMIT');
    } catch (err) {
      await this.client!.query('ROLLBACK');
      throw err;
    }
  }
}