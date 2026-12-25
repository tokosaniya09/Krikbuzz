import { SeededRNG, createRngFromString } from './rng.js';

// Delivery odds (probabilities as decimals)
// These are flat, top-level probabilities that must sum to exactly 1.0
// Wide 4%, no-ball 1%, bye 1%, leg bye 1%, wicket 8%, dot 40%,
// run1 18%, run2 10%, run3 2%, run4 10%, run5 1%, run6 4%
export const DELIVERY_ODDS = {
  wide: 0.04,
  noBall: 0.01,
  bye: 0.01,
  legBye: 0.01,
  normalWicket: 0.08, // ~8% of deliveries are wickets (4-6 per innings)
  normalDot: 0.40,
  normalRun1: 0.18,
  normalRun2: 0.10,
  normalRun3: 0.02,
  normalRun4: 0.10,
  normalRun5: 0.01,
  normalRun6: 0.04,
} as const;

// Wicket distribution probabilities (must sum to 1.0)
// Used when a wicket occurs on a legal ball.
export const WICKET_DISTRIBUTION = {
  caught: 0.61,
  bowled: 0.22,
  lbw: 0.10,
  stumped: 0.04,
  run_out: 0.02,
  hit_wicket: 0.01,
} as const;

export const WICKET_TYPES = ['bowled', 'caught', 'lbw', 'stumped', 'hit_wicket', 'run_out', 'obstructing'] as const;
export type WicketType = (typeof WICKET_TYPES)[number];

// Match format constants
export const MATCH_FORMAT = {
  oversPerInnings: 10,
  maxWickets: 10,
  legalBallsPerOver: 6,
  legalBallsPerInnings: 10 * 6, // 60
} as const;

// Match state for simulation
export interface MatchState {
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  over: number;        // 0-based over number within innings (0-9)
  ballInOver: number;  // 0-6, 0 = before first ball, 1-6 = legal balls completed
  totalRuns: number;   // runs in current innings
  wickets: number;     // wickets in current innings
  // Batting state
  striker: string;     // current striker
  nonStriker: string;  // current non-striker
  nextBatterIndex: number; // index of next batter to come in (0-10)
  // Bowling state
  bowler: string;      // current bowler
  lastBowler: string | null; // bowler who bowled previous over
  // Innings 2 target
  targetRuns: number | null; // target for innings 2 (innings 1 total + 1)
  // RNG
  rng: SeededRNG;
  // Whether the innings/match has ended
  isInningsComplete: boolean;
  isMatchComplete: boolean;
  inningsEndReason: string | null;
}

// Ball result from generateNextBall
export interface GeneratedBall {
  matchId: string;
  seq: number;
  cycle: number;
  innings: 1 | 2;
  over: number;        // 1-based over number (1-10)
  ballInOver: number;  // 1-6, the legal ball number within the over
  batter: string;      // striker facing the ball
  bowler: string;
  runs: number;        // runs off bat
  extraType: 'none' | 'wide' | 'noball' | 'bye' | 'legbye';
  extraRuns: number;
  isLegal: boolean;
  isWicket: boolean;
  wicketType?: WicketType;
  commentary?: string;
}

// Batter and bowler names
const BATSMEN = ['Batter1', 'Batter2', 'Batter3', 'Batter4', 'Batter5', 'Batter6', 'Batter7', 'Batter8', 'Batter9', 'Batter10', 'Batter11'];
const BOWLERS = ['Bowler1', 'Bowler2', 'Bowler3', 'Bowler4', 'Bowler5'];

/**
 * Create initial match state for a new match (cycle 1, innings 1)
 */
export function createInitialState(matchId: string, seed?: number): MatchState {
  const rng = seed !== undefined ? new SeededRNG(seed) : createRngFromString(matchId);
  // Pick first bowler randomly
  const bowlerIndex = rng.nextInt(0, BOWLERS.length - 1);
  return {
    matchId,
    cycle: 1,
    innings: 1,
    over: 0,
    ballInOver: 0,
    totalRuns: 0,
    wickets: 0,
    striker: BATSMEN[0],
    nonStriker: BATSMEN[1],
    nextBatterIndex: 2,
    bowler: BOWLERS[bowlerIndex],
    lastBowler: null,
    targetRuns: null,
    rng,
    isInningsComplete: false,
    isMatchComplete: false,
    inningsEndReason: null,
  };
}

/**
 * Pick a wicket type based on the distribution
 */
function pickWicketType(rng: SeededRNG, isNoBall: boolean): WicketType {
  if (isNoBall) return 'run_out';

  const roll = rng.nextFloat();
  let cumulative = 0;
  for (const [type, prob] of Object.entries(WICKET_DISTRIBUTION)) {
    cumulative += prob;
    if (roll < cumulative) return type as WicketType;
  }
  return 'caught'; // Fallback
}

/**
 * Pick a new bowler who didn't bowl the previous over
 */
function pickNewBowler(rng: SeededRNG, lastBowler: string | null): string {
  const available = BOWLERS.filter(b => b !== lastBowler);
  return available[rng.nextInt(0, available.length - 1)];
}

/**
 * Determine if innings 2 should end (target reached, all out, or overs complete)
 */
function checkInnings2End(state: MatchState): { complete: boolean; reason: string | null } {
  if (state.innings !== 2) return { complete: false, reason: null };
  if (state.targetRuns !== null && state.totalRuns >= state.targetRuns) {
    return { complete: true, reason: 'target_reached' };
  }
  if (state.wickets >= MATCH_FORMAT.maxWickets) {
    return { complete: true, reason: 'all_out' };
  }
  if (state.over >= MATCH_FORMAT.oversPerInnings) {
    return { complete: true, reason: 'overs_complete' };
  }
  return { complete: false, reason: null };
}

/**
 * Derive match state from a list of balls (for reconnect/replay).
 * Replays the full cycle (innings 1 then innings 2) through the shared
 * applyBall transition and returns the state after the last ball of the
 * requested innings. Because the transition is shared with generateNextBall,
 * the derived state matches the live state exactly.
 *
 * targetRuns is a fallback for the case where the ball list contains no
 * innings-1 balls; when present it overrides the derived innings-1 total.
 */
export function deriveState(
  matchId: string,
  balls: Array<{
    seq: number;
    cycle: number;
    innings: 1 | 2;
    over: number;
    ballInOver: number;
    runs: number;
    extraType: string;
    extraRuns: number;
    isLegal: boolean;
    isWicket: boolean;
    bowler: string;
    wicketType?: string;
  }>,
  currentCycle: number,
  currentInnings: 1 | 2,
  targetRuns: number | null = null,
  seed?: number
): MatchState {
  // All balls in the current cycle, ordered by seq
  const cycleBalls = balls
    .filter(b => b.cycle === currentCycle)
    .sort((a, b) => a.seq - b.seq);

  // Replay the cycle from a fresh innings-1 state
  let state: MatchState = { ...createInitialState(matchId, seed), cycle: currentCycle };
  let snapshot: MatchState = state;
  let snapshotReached = false;

  for (let i = 0; i < cycleBalls.length; i++) {
    const ball = cycleBalls[i];

    // The bowler comes from the persisted ball, not a random draw.
    state.bowler = ball.bowler;
    state.innings = ball.innings;

    // lastBowler: the bowler who bowled the most recently completed over
    // within the same innings (among balls already replayed).
    const prevOverBall = cycleBalls
      .slice(0, i)
      .reverse()
      .find(b => b.innings === ball.innings && b.over !== ball.over);
    state.lastBowler = prevOverBall ? prevOverBall.bowler : null;

    state = applyBall(state, {
      runs: ball.runs,
      extraType: ball.extraType,
      extraRuns: ball.extraRuns,
      isLegal: ball.isLegal,
      isWicket: ball.isWicket,
      wicketType: ball.wicketType,
    });

    // applyBall may have moved to innings 2 / next cycle on an innings end.
    // Restore bowler/innings from the persisted ball context for the next ball.
    if (i + 1 < cycleBalls.length) {
      state.bowler = cycleBalls[i + 1].bowler;
      state.innings = cycleBalls[i + 1].innings;
    }

    if (ball.innings === currentInnings) {
      snapshot = state;
      snapshotReached = true;
    }
  }

  if (!snapshotReached) {
    // No balls in the requested innings yet. For innings 2 we need a target;
    // if the caller supplied one use it, otherwise derive from innings-1 balls.
    if (currentInnings === 2) {
      let target = targetRuns;
      if (target === null) {
        const inn1Total = cycleBalls
          .filter(b => b.innings === 1)
          .reduce((sum, b) => sum + b.runs + b.extraRuns, 0);
        target = inn1Total > 0 || cycleBalls.some(b => b.innings === 1) ? inn1Total + 1 : null;
      }
      const base = createInitialState(matchId, seed);
      return {
        ...base,
        cycle: currentCycle,
        innings: 2,
        targetRuns: target,
        rng: seed !== undefined ? new SeededRNG(seed + 1) : createRngFromString(matchId + '-innings2'),
      };
    }
    return { ...state, cycle: currentCycle };
  }

  // Innings 2: the target is computed by applyBall when innings 1 completed,
  // but if the caller supplied one, prefer it (it equals inn1 total + 1).
  if (currentInnings === 2 && targetRuns !== null && snapshot.targetRuns !== targetRuns) {
    snapshot = { ...snapshot, targetRuns };
  }

  return snapshot;
}

/**
 * Apply a single ball to the current state, returning the new state.
 * Shared by generateNextBall and deriveState so the two can never diverge.
 * Extras (wide/no-ball) do not advance ballInOver; bye/legbye are legal.
 * When innings 1 ends, the returned state is a FRESH innings 2 (same cycle,
 * target = totalRuns + 1, batters/bowler reset) — never a completed state.
 */
function applyBall(
  state: MatchState,
  ball: {
    runs: number;
    extraType: string;
    extraRuns: number;
    isLegal: boolean;
    isWicket: boolean;
    wicketType?: string;
  }
): MatchState {
  let nextBallInOver = state.ballInOver;
  let nextOver = state.over;
  let nextStriker = state.striker;
  let nextNonStriker = state.nonStriker;
  let nextBatterIndex = state.nextBatterIndex;
  let nextBowler = state.bowler;
  let nextLastBowler = state.lastBowler;
  let nextWickets = state.wickets;
  let nextTotalRuns = state.totalRuns + ball.runs + ball.extraRuns;
  let nextInnings = state.innings;
  let nextCycle = state.cycle;
  let nextTargetRuns = state.targetRuns;
  let isInningsComplete = false;
  let isMatchComplete = false;
  let inningsEndReason: string | null = null;

  if (ball.isLegal) {
    nextBallInOver++;
    nextWickets += ball.isWicket ? 1 : 0;

    // Batting rotation
    if (ball.runs % 2 === 1) {
      [nextStriker, nextNonStriker] = [nextNonStriker, nextStriker];
    }

    // Wicket: new batter at striker's end
    if (ball.isWicket) {
      if (nextBatterIndex < BATSMEN.length) {
        nextStriker = BATSMEN[nextBatterIndex];
        nextBatterIndex++;
      }
    }

    // End of over: swap striker/non-striker, change bowler
    if (nextBallInOver >= MATCH_FORMAT.legalBallsPerOver) {
      // Over complete
      nextBallInOver = 0;
      nextOver++;
      // Swap striker/non-striker at end of over
      [nextStriker, nextNonStriker] = [nextNonStriker, nextStriker];
      // Change bowler
      nextLastBowler = nextBowler;
      nextBowler = pickNewBowler(state.rng, nextLastBowler);
    }
  }

  // Check innings end
  if (nextInnings === 1) {
    if (nextWickets >= MATCH_FORMAT.maxWickets) {
      isInningsComplete = true;
      inningsEndReason = 'all_out';
    } else if (nextOver >= MATCH_FORMAT.oversPerInnings) {
      // 10 overs completed (60 legal balls)
      isInningsComplete = true;
      inningsEndReason = 'overs_complete';
    }
  } else {
    // Innings 2
    const endCheck = checkInnings2End({
      ...state,
      totalRuns: nextTotalRuns,
      wickets: nextWickets,
      over: nextOver,
      ballInOver: nextBallInOver,
      innings: 2,
    } as MatchState);
    if (endCheck.complete) {
      isInningsComplete = true;
      inningsEndReason = endCheck.reason;
    }
  }

  // Handle innings/match transitions
  if (isInningsComplete) {
    if (nextInnings === 1) {
      // Innings 1 ended -> start innings 2 (same cycle). The new innings 2
      // must be playable: clear the completed flags and reset bowling/batting.
      // totalRuns resets to 0 (per-innings score); target = inn1 final total + 1.
      const inn1FinalTotal = nextTotalRuns;
      nextInnings = 2;
      nextOver = 0;
      nextBallInOver = 0;
      nextTotalRuns = 0;
      nextTargetRuns = inn1FinalTotal + 1;
      // Reset batting for innings 2
      nextStriker = BATSMEN[0];
      nextNonStriker = BATSMEN[1];
      nextBatterIndex = 2;
      // New bowler for innings 2
      nextLastBowler = null;
      nextBowler = pickNewBowler(state.rng, null);
      isInningsComplete = false;
      inningsEndReason = null;
    } else {
      // Innings 2 ended -> match complete. The finished cycle keeps its own
      // cycle number with isMatchComplete true; startNextCycle is the only
      // place that increments the cycle.
      isMatchComplete = true;
      nextInnings = 1;
      nextOver = 0;
      nextBallInOver = 0;
      nextTargetRuns = null;
    }
  }

  return {
    matchId: state.matchId,
    cycle: nextCycle,
    innings: nextInnings,
    over: nextOver,
    ballInOver: nextBallInOver,
    totalRuns: nextTotalRuns,
    wickets: nextWickets,
    striker: nextStriker,
    nonStriker: nextNonStriker,
    nextBatterIndex,
    bowler: nextBowler,
    lastBowler: nextLastBowler,
    targetRuns: nextTargetRuns,
    rng: state.rng,
    isInningsComplete,
    isMatchComplete,
    inningsEndReason,
  };
}

export type DeliveryOdds = Record<keyof typeof DELIVERY_ODDS, number>;

/**
 * Generate the next ball based on current match state.
 * Returns the ball object without seq, id, or createdAt (those are added by server).
 * Returns null if innings/match is complete (no more balls should be generated).
 * `odds` defaults to DELIVERY_ODDS; callers (e.g. the stats script) can pass a
 * different odds config to compare before/after tuning.
 */
export function generateNextBall(
  state: MatchState,
  odds: DeliveryOdds = DELIVERY_ODDS
): { ball: GeneratedBall; nextState: MatchState } | null {
  // Don't generate if already complete
  if (state.isInningsComplete || state.isMatchComplete) {
    return null;
  }

  const rng = state.rng;
  const roll = rng.nextFloat();

  // Determine delivery type using the supplied odds directly
  let extraType: 'none' | 'wide' | 'noball' | 'bye' | 'legbye' = 'none';
  let extraRuns = 0;
  let isLegal = true;
  let runs = 0;
  let isWicket = false;
  let wicketType: WicketType | undefined = undefined;

  let cumulative = 0;

  // 1. Check for Wide
  cumulative += odds.wide;
  if (roll < cumulative) {
    extraType = 'wide';
    extraRuns = 1 + rng.nextInt(0, 2); // 1-3 wide runs
    isLegal = false;
  }
  // 2. Check for No Ball
  else if (roll < (cumulative += odds.noBall)) {
    extraType = 'noball';
    extraRuns = 1;
    isLegal = false;
    // On no-ball, wicket is only run_out. Chance is 5% of no-balls.
    if (rng.nextFloat() < 0.05) {
      isWicket = true;
      wicketType = 'run_out';
      runs = 0;
    } else {
      // Small chance of runs off the bat on a no-ball
      const runRoll = rng.nextFloat();
      if (runRoll < 0.20) runs = 1;
      else if (runRoll < 0.30) runs = 2;
      else if (runRoll < 0.40) runs = 4;
      else if (runRoll < 0.45) runs = 6;
      else runs = 0;
    }
  }
  // 3. Check for Bye
  else if (roll < (cumulative += odds.bye)) {
    extraType = 'bye';
    extraRuns = rng.nextInt(1, 4);
    isLegal = true;
  }
  // 4. Check for Leg Bye
  else if (roll < (cumulative += odds.legBye)) {
    extraType = 'legbye';
    extraRuns = rng.nextInt(1, 4);
    isLegal = true;
  }
  // 5. Check for Normal Wicket
  else if (roll < (cumulative += odds.normalWicket)) {
    isWicket = true;
    wicketType = pickWicketType(rng, false);
    runs = 0;
    isLegal = true;
  }
  // 6. Check for Normal Dot
  else if (roll < (cumulative += odds.normalDot)) {
    runs = 0;
    isLegal = true;
  }
  // 7. Normal Runs
  else if (roll < (cumulative += odds.normalRun1)) {
    runs = 1;
    isLegal = true;
  }
  else if (roll < (cumulative += odds.normalRun2)) {
    runs = 2;
    isLegal = true;
  }
  else if (roll < (cumulative += odds.normalRun3)) {
    runs = 3;
    isLegal = true;
  }
  else if (roll < (cumulative += odds.normalRun4)) {
    runs = 4;
    isLegal = true;
  }
  else if (roll < (cumulative += odds.normalRun5)) {
    runs = 5;
    isLegal = true;
  }
  else {
    runs = 6;
    isLegal = true;
  }

  // Current batter and bowler
  const batter = state.striker;
  const bowler = state.bowler;

  // ballInOver on the ball: 1-6 for legal balls (count after this ball), 0 for extras
  const ballBallInOver = isLegal ? state.ballInOver + 1 : 0;

  // Create ball (over is 1-based for output)
  const ball: GeneratedBall = {
    matchId: state.matchId,
    seq: 0, // Server will assign
    cycle: state.cycle,
    innings: state.innings,
    over: state.over + 1, // 1-based for output
    ballInOver: ballBallInOver,
    batter,
    bowler,
    runs,
    extraType,
    extraRuns,
    isLegal,
    isWicket,
    wicketType,
    commentary: generateCommentary(runs, extraType, extraRuns, isWicket, wicketType),
  };

  // Advance state with the shared transition logic
  const nextState = applyBall(state, {
    runs,
    extraType,
    extraRuns,
    isLegal,
    isWicket,
    wicketType,
  });

  return { ball, nextState };
}

function generateCommentary(
  runs: number,
  extraType: string,
  extraRuns: number,
  isWicket: boolean,
  wicketType?: string
): string {
  if (isWicket) {
    return `WICKET! ${wicketType}!`;
  }
  if (extraType === 'wide') {
    return `Wide ball, ${extraRuns} runs`;
  }
  if (extraType === 'noball') {
    return `No ball, ${extraRuns + runs} runs`;
  }
  if (extraType === 'bye') {
    return `Bye, ${extraRuns} runs`;
  }
  if (extraType === 'legbye') {
    return `Leg bye, ${extraRuns} runs`;
  }
  if (runs === 0) {
    return 'Dot ball';
  }
  if (runs === 4) {
    return 'FOUR!';
  }
  if (runs === 6) {
    return 'SIX!';
  }
  return `${runs} run${runs > 1 ? 's' : ''}`;
}

/**
 * Start a new cycle, incrementing the cycle count
 */
export function startNextCycle(state: MatchState): MatchState {
  return {
    ...createInitialState(state.matchId, state.rng.nextUint32()),
    cycle: state.cycle + 1,
  };
}

/**
 * Get bucket from runs scored in an over
 */
export function getBucketFromRuns(runs: number): '0-5' | '6-10' | '11+' {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}


/**
 * Determine which over predictions open for, given the current match state.
 * Predictions for over N+1 open at over N's first ball and lock at over N+1's first ball,
 * including the next innings and cycle.
 */
export function getOpenPredictionOver(state: MatchState): { cycle: number; innings: 1 | 2; over: number } {
  let openOver = state.over + 2;
  let innings = state.innings;
  let cycle = state.cycle;

  // If we've completed all overs in this innings, wrap to next innings/cycle
  if (openOver > MATCH_FORMAT.oversPerInnings) {
    if (innings === 1) {
      innings = 2;
      openOver = 1;
    } else {
      // Next cycle
      cycle = cycle + 1;
      innings = 1;
      openOver = 1;
    }
  }

  return { cycle, innings, over: openOver };
}

/**
 * Determine which over predictions open for, given the current match state.
 * Predictions for over N+1 open at over N's first ball and lock at over N+1's first ball,
 * including the next innings and cycle.
 */
export function getOpenPredictionOverWithLock(state: MatchState): {
  cycle: number;
  innings: 1 | 2;
  over: number;
  open_for_predictions: number;
} {
  const base = getOpenPredictionOver(state);
  return {
    cycle: base.cycle,
    innings: base.innings,
    over: base.over,
    open_for_predictions: state.over + 2,
  };
}