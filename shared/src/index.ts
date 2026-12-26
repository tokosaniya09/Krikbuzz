import { MatchState, GeneratedBall, WicketType, DeliveryOdds, createInitialState, deriveState, generateNextBall, startNextCycle, DELIVERY_ODDS, WICKET_DISTRIBUTION, getOpenPredictionOver } from './simulator.js';
export type { MatchState, GeneratedBall, WicketType, DeliveryOdds };
export { createInitialState, deriveState, generateNextBall, startNextCycle, DELIVERY_ODDS, WICKET_DISTRIBUTION, getOpenPredictionOver };

// Shared types and message definitions for Krikbuzz Live

export type Role = 'fan' | 'admin';

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  createdAt: Date;
}

export interface Match {
  id: string;
  name: string;
  status: 'live' | 'finished' | 'scheduled';
  createdAt: Date;
}

export interface Ball {
  id: string;
  matchId: string;
  seq: number;
  cycle: number;
  innings: 1 | 2;
  over: number;
  ballInOver: number; // 1-6, counts only legal balls
  batter: string;
  bowler: string;
  runs: number; // runs off the bat (0-6)
  extraType: ExtraType;
  extraRuns: number;
  isLegal: boolean;
  isWicket: boolean;
  wicketType?: WicketType;
  commentary?: string;
  createdAt: Date;
}

export type ExtraType = 'none' | 'wide' | 'noball' | 'bye' | 'legbye';

export interface OverResult {
  id: string;
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  over: number;
  actualRuns: number;
  actualBucket: Bucket;
  scoredAt: Date;
}

export type Bucket = '0-5' | '6-10' | '11+';

export interface Prediction {
  id: string;
  userId: string;
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  over: number;
  bucket: Bucket;
  points: number | null; // null until scored
  scoredAt: Date | null;
  createdAt: Date;
}

export interface ChatMessage {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: Date;
}

export interface Scoreboard {
  runs: number;
  wickets: number;
  overs: string; // e.g., "12.3"
  runRate: number; // one decimal
  batter: BatterInfo;
  bowler: BowlerInfo;
}

export interface BatterInfo {
  name: string;
  runs: number;
  balls: number;
}

export interface BowlerInfo {
  name: string;
  overs: number; // e.g., 4.2
  runs: number;
  wickets: number;
}

// WebSocket message types
export type WSMessage =
  | WSBall
  | WSCommentary
  | WSOverStart
  | WSOverEnd
  | WSInningsEnd
  | WSCycleStart
  | WSChat
  | WSLeaderboardUpdate
  | WSError
  | WSPing
  | WSPong;

export interface WSBall {
  type: 'ball';
  seq: number;
  cycle: number;
  innings: 1 | 2;
  over: number;
  ballInOver: number;
  batter: string;
  bowler: string;
  runs: number;
  extraType: ExtraType;
  extraRuns: number;
  isLegal: boolean;
  isWicket: boolean;
  wicketType?: WicketType;
  scoreboard: Scoreboard;
  /** ISO timestamp of when this ball was committed by the simulator. */
  createdAt: string;
}

export interface WSCommentary {
  type: 'commentary';
  seq: number;
  text: string;
}

export interface WSOverStart {
  type: 'over_start';
  cycle: number;
  innings: 1 | 2;
  over: number;
  openForPredictions: number;
}

export interface WSOverEnd {
  type: 'over_end';
  cycle: number;
  innings: 1 | 2;
  over: number;
  actualBucket: Bucket;
  runs: number;
}

export interface WSInningsEnd {
  type: 'innings_end';
  matchId: string;
  winner: 'innings' | 'match' | null;
  scoreboard: Scoreboard;
}

export interface WSCycleStart {
  type: 'cycle_start';
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  scoreboard: Scoreboard;
}

export interface WSChat {
  type: 'chat';
  id: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: string; // ISO string
}

export interface WSLeaderboardUpdate {
  type: 'leaderboard_update';
  entries: LeaderboardEntry[];
}

export interface LeaderboardEntry {
  userId: string;
  name: string;
  points: number;
}

export interface WSError {
  type: 'error';
  code: string;
  message: string;
}

export interface WSPing {
  type: 'ping';
}

export interface WSPong {
  type: 'pong';
}

// API response types
export interface HealthResponse {
  status: 'ok';
}

export interface AuthTokens {
  token: string;
  user: User;
}

export interface MatchListResponse {
  matches: Match[];
}

export interface BallsResponse {
  balls: Ball[];
}

export interface LeaderboardResponse {
  leaderboard: LeaderboardEntry[];
}

export interface AskResponse {
  answer: string;
}

export interface ChatResponse {
  id: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: string;
}

export interface ErrorResponse {
  error: {
    code: string;
    message: string;
  };
}

// Helper functions
export { computeScoreboard } from './scoreboard.js';
export { SeededRNG, createRngFromString } from './rng.js';

export function getBucketFromRuns(runs: number): Bucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function areNeighbourBuckets(b1: Bucket, b2: Bucket): boolean {
  const neighbours: [Bucket, Bucket][] = [
    ['0-5', '6-10'],
    ['6-10', '11+'],
  ];
  return neighbours.some(([a, b]) => (a === b1 && b === b2) || (a === b2 && b === b1));
}

export function calculatePredictionPoints(predicted: Bucket, actual: Bucket): number {
  if (predicted === actual) return 10;
  if (areNeighbourBuckets(predicted, actual)) return 3;
  return 0;
}

/**
 * Score all predictions for an over against the actual bucket.
 * 10 points for exact bucket match, 3 for a neighbouring bucket,
 * 0 otherwise. 0-5 and 11+ are NOT neighbours.
 */
export function scoreOverPredictions(
  predictions: { id: string; bucket: Bucket }[],
  actualBucket: Bucket
): { id: string; points: number }[] {
  return predictions.map((pred) => {
    const points = calculatePredictionPoints(pred.bucket, actualBucket);
    return { id: pred.id, points };
  });
}

export function formatOvers(legalBalls: number): string {
  const overs = Math.floor(legalBalls / 6);
  const balls = legalBalls % 6;
  return `${overs}.${balls}`;
}

export function parseOvers(oversStr: string): number {
  const [overs, balls] = oversStr.split('.').map(Number);
  return (overs || 0) * 6 + (balls || 0);
}
export * from './ask.js';
