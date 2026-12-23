import { SeededRNG, createRngFromString } from './rng.js';

// Delivery odds (probabilities as decimals)
// These are top-level probabilities that sum to 1.0
// wide: 5%, noBall: 2%, bye: 3%, legBye: 3% = 13% extras
// Normal: 87% - within normal: wicket (run_out) ~2%, dot ~51%, runs 1-6 ~47%
const NORMAL_TOTAL = 1 - (0.05 + 0.02 + 0.03 + 0.03); // 0.87
const NORMAL_WICKET = 0.02;
const NORMAL_DOT = 0.51;
const NORMAL_RUNS_TOTAL = NORMAL_TOTAL - NORMAL_WICKET - NORMAL_DOT; // 0.34
// Distribute runs: balanced toward T20 cricket
const R1 = NORMAL_RUNS_TOTAL * 0.30;
const R2 = NORMAL_RUNS_TOTAL * 0.22;
const R3 = NORMAL_RUNS_TOTAL * 0.13;
const R4 = NORMAL_RUNS_TOTAL * 0.18;
const R5 = NORMAL_RUNS_TOTAL * 0.05;
const R6 = NORMAL_RUNS_TOTAL * 0.12;

export const DELIVERY_ODDS = {
  wide: 0.05,
  noBall: 0.02,
  bye: 0.03,
  legBye: 0.03,
  normal: {
    wicket: NORMAL_WICKET,
    dot: NORMAL_DOT,
    run1: R1,
    run2: R2,
    run3: R3,
    run4: R4,
    run5: R5,
    run6: R6,
  },
} as const;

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
  wicketType?: 'run_out';
  commentary?: string;
}

// Batter and bowler names
const BATSMEN = ['Batter1', 'Batter2', 'Batter3', 'Batter4', 'Batter5', 'Batter6', 'Batter7', 'Batter8', 'Batter9', 'Batter10', 'Batter11'];
const BOWLERS = ['Bowler1', 'Bowler2', 'Bowler3', 'Bowler4', 'Bowler5'];

/**
 * Create initial match state for a new match (cycle 0, innings 1)
 */
export function createInitialState(matchId: string, seed?: number): MatchState {
  const rng = seed !== undefined ? new SeededRNG(seed) : createRngFromString(matchId);
  // Pick first bowler randomly
  const bowlerIndex = rng.nextInt(0, BOWLERS.length - 1);
  return {
    matchId,
    cycle: 0,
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

  for (const ball of cycleBalls) {
    state = applyBall(state, {
      runs: ball.runs,
      extraType: ball.extraType,
      extraRuns: ball.extraRuns,
      isLegal: ball.isLegal,
      isWicket: ball.isWicket,
      wicketType: ball.wicketType,
    });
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
      // Innings 2 ended -> match complete, next cycle
      isMatchComplete = true;
      nextInnings = 1;
      nextOver = 0;
      nextBallInOver = 0;
      nextCycle = state.cycle + 1;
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

/**
 * Generate the next ball based on current match state.
 * Returns the ball object without seq, id, or createdAt (those are added by server).
 * Returns null if innings/match is complete (no more balls should be generated).
 */
export function generateNextBall(state: MatchState): { ball: GeneratedBall; nextState: MatchState } | null {
  // Don't generate if already complete
  if (state.isInningsComplete || state.isMatchComplete) {
    return null;
  }

  const rng = state.rng;
  const roll = rng.nextFloat();

  // Determine delivery type
  let extraType: 'none' | 'wide' | 'noball' | 'bye' | 'legbye' = 'none';
  let extraRuns = 0;
  let isLegal = true;
  let runs = 0;
  let isWicket = false;
  let wicketType: GeneratedBall['wicketType'] = undefined;

  const wideThreshold = DELIVERY_ODDS.wide;
  const noBallThreshold = wideThreshold + DELIVERY_ODDS.noBall;
  const byeThreshold = noBallThreshold + DELIVERY_ODDS.bye;
  const legByeThreshold = byeThreshold + DELIVERY_ODDS.legBye;

  if (roll < wideThreshold) {
    extraType = 'wide';
    extraRuns = 1 + rng.nextInt(0, 2); // 1-3 wide runs
    isLegal = false;
  } else if (roll < noBallThreshold) {
    extraType = 'noball';
    extraRuns = 1;
    isLegal = false;
    // No-ball: can have runs off bat, but no wicket except run_out
    const runRoll = rng.nextFloat();
    const normalOdds = DELIVERY_ODDS.normal;
    const wicketThreshold = normalOdds.wicket;
    const dotThreshold = wicketThreshold + normalOdds.dot;
    const run1Threshold = dotThreshold + normalOdds.run1;
    const run2Threshold = run1Threshold + normalOdds.run2;
    const run3Threshold = run2Threshold + normalOdds.run3;
    const run4Threshold = run3Threshold + normalOdds.run4;
    const run5Threshold = run4Threshold + normalOdds.run5;
    // run6 is the remainder
    if (runRoll < wicketThreshold) {
      // On no-ball, wicket is only run_out
      isWicket = true;
      wicketType = 'run_out';
      runs = 0;
    } else if (runRoll < dotThreshold) {
      runs = 0;
    } else if (runRoll < run1Threshold) {
      runs = 1;
    } else if (runRoll < run2Threshold) {
      runs = 2;
    } else if (runRoll < run3Threshold) {
      runs = 3;
    } else if (runRoll < run4Threshold) {
      runs = 4;
    } else if (runRoll < run5Threshold) {
      runs = 5;
    } else {
      runs = 6;
    }
  } else if (roll < byeThreshold) {
    extraType = 'bye';
    extraRuns = rng.nextInt(1, 4);
    isLegal = true;
  } else if (roll < legByeThreshold) {
    extraType = 'legbye';
    extraRuns = rng.nextInt(1, 4);
    isLegal = true;
  } else {
    // Normal delivery
    const normalRoll = rng.nextFloat();
    const normalOdds = DELIVERY_ODDS.normal;
    const wicketThreshold = normalOdds.wicket;
    const dotThreshold = wicketThreshold + normalOdds.dot;
    const run1Threshold = dotThreshold + normalOdds.run1;
    const run2Threshold = run1Threshold + normalOdds.run2;
    const run3Threshold = run2Threshold + normalOdds.run3;
    const run4Threshold = run3Threshold + normalOdds.run4;
    const run5Threshold = run4Threshold + normalOdds.run5;
    // run6 is remainder

    if (normalRoll < wicketThreshold) {
      isWicket = true;
      wicketType = 'run_out';
      runs = 0;
    } else if (normalRoll < dotThreshold) {
      runs = 0;
    } else if (normalRoll < run1Threshold) {
      runs = 1;
    } else if (normalRoll < run2Threshold) {
      runs = 2;
    } else if (normalRoll < run3Threshold) {
      runs = 3;
    } else if (normalRoll < run4Threshold) {
      runs = 4;
    } else if (normalRoll < run5Threshold) {
      runs = 5;
    } else {
      runs = 6;
    }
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
 * Get bucket from runs scored in an over
 */
export function getBucketFromRuns(runs: number): '0-5' | '6-10' | '11+' {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}