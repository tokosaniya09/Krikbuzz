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
export type WicketType = (typeof WICKET_TYPES)[number];

export const WICKET_TYPES = ['bowled', 'caught', 'lbw', 'stumped', 'hit_wicket', 'run_out', 'obstructing'] as const;

export type { WicketType };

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

/**
 * Get the over predictions open for, given the current match state.
 * Predictions for over N+1 open at the first ball of over N, and lock at the
 * first ball of over N+1. Handles innings and cycle transitions.
 */
export function getOpenPredictionOver(state: MatchState): { cycle: number; innings: 1 | 2; over: number } {
  // Predictions for over N+1 open at the first ball of over N.
  // state.over is 0-based (current over about to be bowled).
  // The 1-based over currently being bowled is state.over + 1 (= N).
  // Predictions open for N+1 = state.over + 2.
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