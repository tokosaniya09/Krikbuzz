import { SeededRNG, createRngFromString } from './rng.js';

// Delivery odds (probabilities as decimals)
// These are top-level probabilities that sum to 1.0
// wide: 5%, noBall: 2%, bye: 3%, legBye: 3% = 13% extras
// Normal: 87% - within normal: wicket ~2%, dot ~35%, runs 1-6 ~50%
const NORMAL_TOTAL = 1 - (0.05 + 0.02 + 0.03 + 0.03); // 0.87
const NORMAL_WICKET = 0.02;
const NORMAL_DOT = 0.51; // slightly more dots to push 0-5 up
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

// Match state for simulation
export interface MatchState {
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  over: number;        // 0-based over number
  ballInOver: number;  // 0-6, 0 = before first ball
  totalRuns: number;
  wickets: number;
  rng: SeededRNG;
}

// Ball result from generateNextBall
export interface GeneratedBall {
  matchId: string;
  seq: number;
  cycle: number;
  innings: 1 | 2;
  over: number;
  ballInOver: number;
  batter: string;
  bowler: string;
  runs: number;
  extraType: 'none' | 'wide' | 'noball' | 'bye' | 'legbye';
  extraRuns: number;
  isLegal: boolean;
  isWicket: boolean;
  wicketType?: 'bowled' | 'caught' | 'lbw' | 'runout' | 'stumped';
  commentary?: string;
}

// Wicket types that can occur
const WICKET_TYPES: Array<'bowled' | 'caught' | 'lbw' | 'runout' | 'stumped'> = [
  'bowled', 'caught', 'lbw', 'runout', 'stumped',
];

// Batter and bowler names (simplified)
const BATSMEN = ['Batter1', 'Batter2', 'Batter3', 'Batter4', 'Batter5', 'Batter6', 'Batter7', 'Batter8', 'Batter9', 'Batter10', 'Batter11'];
const BOWLERS = ['Bowler1', 'Bowler2', 'Bowler3', 'Bowler4', 'Bowler5'];

/**
 * Create initial match state for a new match
 */
export function createInitialState(matchId: string, seed?: number): MatchState {
  const rng = seed !== undefined ? new SeededRNG(seed) : createRngFromString(matchId);
  return {
    matchId,
    cycle: 0,
    innings: 1,
    over: 0,
    ballInOver: 0,
    totalRuns: 0,
    wickets: 0,
    rng,
  };
}

/**
 * Derive match state from a list of balls (for reconnect/replay)
 */
export function deriveState(matchId: string, balls: Array<{
  cycle: number;
  innings: 1 | 2;
  over: number;
  ballInOver: number;
  runs: number;
  extraType: string;
  extraRuns: number;
  isLegal: boolean;
  isWicket: boolean;
}>): MatchState {
  if (balls.length === 0) {
    return createInitialState(matchId);
  }

  // Sort by seq/cycle/over/ballInOver to ensure order
  const sorted = [...balls].sort((a, b) => {
    if (a.cycle !== b.cycle) return a.cycle - b.cycle;
    if (a.innings !== b.innings) return a.innings - b.innings;
    if (a.over !== b.over) return a.over - b.over;
    return a.ballInOver - b.ballInOver;
  });

  const last = sorted[sorted.length - 1];
  const totalRuns = sorted.reduce((sum, b) => sum + b.runs + b.extraRuns, 0);
  const wickets = sorted.reduce((sum, b) => sum + (b.isWicket ? 1 : 0), 0);

  // Determine next state
  // state.ballInOver = number of legal balls completed in this over so far
  // The last ball's ballInOver already reflects the count, so no increment needed
  let nextInnings = last.innings;
  let nextOver = last.over;
  let nextBallInOver = last.ballInOver;

  // If we've completed 6 legal balls, move to next over
  if (last.isLegal && nextBallInOver >= 6) {
    nextBallInOver = 0;
    nextOver++;
  }

  // Check innings change (all out or 20 overs)
  // Simplified: if wickets >= 10 or over >= 20, move to innings 2
  if (nextInnings === 1 && (wickets >= 10 || nextOver >= 20)) {
    nextInnings = 2;
    nextOver = 0;
    nextBallInOver = 0;
  }

  // Check match end (innings 2 complete)
  if (nextInnings === 2 && (wickets >= 20 || nextOver >= 20)) {
    // Match complete - keep state as is
  }

  // Reconstruct RNG state - this is approximate since we can't replay exact RNG calls
  // For reconnect, we'll need to store RNG state or re-derive from seed + ball count
  const rng = createRngFromString(matchId);

  return {
    matchId,
    cycle: last.cycle,
    innings: nextInnings,
    over: nextOver,
    ballInOver: nextBallInOver,
    totalRuns,
    wickets,
    rng,
  };
}

/**
 * Generate the next ball based on current match state.
 * Returns the ball object without seq, id, or createdAt (those are added by server).
 */
export function generateNextBall(state: MatchState): { ball: GeneratedBall; nextState: MatchState } {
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
    // No-ball can also have runs
    const runRoll = rng.nextFloat();
    if (runRoll < DELIVERY_ODDS.normal.wicket) {
      // Wicket on no-ball? No, no-ball can't be out (except run out)
      runs = 0;
    } else if (runRoll < DELIVERY_ODDS.normal.wicket + DELIVERY_ODDS.normal.dot) {
      runs = 0;
    } else {
      const runIndex = Math.floor((runRoll - DELIVERY_ODDS.normal.wicket - DELIVERY_ODDS.normal.dot) / 0.105);
      runs = Math.min(runIndex + 1, 6);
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
    const wicketThreshold = DELIVERY_ODDS.normal.wicket;
    const dotThreshold = wicketThreshold + DELIVERY_ODDS.normal.dot;

    if (normalRoll < wicketThreshold) {
      isWicket = true;
      wicketType = WICKET_TYPES[rng.nextInt(0, WICKET_TYPES.length - 1)];
      runs = 0;
    } else if (normalRoll < dotThreshold) {
      runs = 0;
    } else {
      const runIndex = Math.floor((normalRoll - dotThreshold) / 0.105);
      runs = Math.min(runIndex + 1, 6);
    }
  }

  // Determine batter and bowler
  const batterIndex = state.wickets % BATSMEN.length;
  const bowlerIndex = Math.floor(state.over / 1) % BOWLERS.length;
  const batter = BATSMEN[batterIndex];
  const bowler = BOWLERS[bowlerIndex];

  // Create ball
  const ball: GeneratedBall = {
    matchId: state.matchId,
    seq: 0, // Server will assign
    cycle: state.cycle,
    innings: state.innings,
    over: state.over,
    ballInOver: state.ballInOver + (isLegal ? 1 : 0), // Legal balls increment, extras don't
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

  // Calculate next state
  const nextBallInOver = isLegal ? state.ballInOver + 1 : state.ballInOver;
  let nextOver = state.over;
  let nextBallInOverFinal = nextBallInOver;

  if (isLegal && nextBallInOver > 6) {
    nextBallInOverFinal = 1;
    nextOver++;
  }

  let nextInnings = state.innings;
  let nextCycle = state.cycle;
  const nextWickets = state.wickets + (isWicket ? 1 : 0);
  const nextTotalRuns = state.totalRuns + runs + extraRuns;

  // Check innings change
  if (nextInnings === 1 && (nextWickets >= 10 || nextOver >= 20)) {
    nextInnings = 2;
    nextOver = 0;
    nextBallInOverFinal = 0;
    nextCycle = state.cycle + 1;
  }

  // Check match end
  if (nextInnings === 2 && (nextWickets >= 20 || nextOver >= 20)) {
    // Match complete
  }

  const nextState: MatchState = {
    matchId: state.matchId,
    cycle: nextCycle,
    innings: nextInnings,
    over: nextOver,
    ballInOver: nextBallInOverFinal,
    totalRuns: nextTotalRuns,
    wickets: nextWickets,
    rng,
  };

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