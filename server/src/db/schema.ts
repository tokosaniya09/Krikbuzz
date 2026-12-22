import {
  sqliteTable,
  text,
  integer,
  real,
  uniqueIndex,
  index,
  check,
} from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';

// Tables
export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  name: text('name').notNull(),
  role: text('role', { enum: ['fan', 'admin'] }).notNull().default('fan'),
  createdAt: text('created_at').notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const matches = sqliteTable('matches', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  status: text('status', { enum: ['live', 'finished', 'scheduled'] }).notNull().default('live'),
  createdAt: text('created_at').notNull().default(sql`CURRENT_TIMESTAMP`),
});

export const balls = sqliteTable('balls', {
  id: text('id').primaryKey(),
  matchId: text('match_id').notNull().references(() => matches.id, { onDelete: 'cascade' }),
  seq: integer('seq').notNull(),
  cycle: integer('cycle').notNull(),
  innings: integer('innings', { mode: 'number' }).notNull(), // 1 or 2
  over: integer('over').notNull(),
  ballInOver: integer('ball_in_over').notNull(), // 1-6, counts only legal balls
  batter: text('batter').notNull(),
  bowler: text('bowler').notNull(),
  runs: integer('runs').notNull(), // runs off the bat (0-6)
  extraType: text('extra_type', { enum: ['none', 'wide', 'noball', 'bye', 'legbye'] }).notNull().default('none'),
  extraRuns: integer('extra_runs').notNull().default(0),
  isLegal: integer('is_legal', { mode: 'boolean' }).notNull().default(true),
  isWicket: integer('is_wicket', { mode: 'boolean' }).notNull().default(false),
  wicketType: text('wicket_type', { enum: ['bowled', 'caught', 'lbw', 'run_out', 'stumped', 'hit_wicket', 'obstructing'] }),
  commentary: text('commentary'),
  createdAt: text('created_at').notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => ({
  matchSeqUnique: uniqueIndex('balls_match_seq_unique').on(table.matchId, table.seq),
  matchCycleInningsOverBallIdx: index('balls_match_cycle_innings_over_ball_idx').on(
    table.matchId,
    table.cycle,
    table.innings,
    table.over,
    table.ballInOver
  ),
  // Check constraints
  runsCheck: check('balls_runs_check', sql`${table.runs} >= 0 AND ${table.runs} <= 6`),
  ballInOverCheck: check('balls_ball_in_over_check', sql`${table.ball_in_over} >= 1 AND ${table.ball_in_over} <= 6`),
  extraRunsCheck: check('balls_extra_runs_check', sql`${table.extra_runs} >= 0`),
  inningsCheck: check('balls_innings_check', sql`${table.innings} IN (1, 2)`),
}));

export const predictions = sqliteTable('predictions', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  matchId: text('match_id').notNull().references(() => matches.id, { onDelete: 'cascade' }),
  cycle: integer('cycle').notNull(),
  innings: integer('innings', { mode: 'number' }).notNull(), // 1 or 2
  over: integer('over').notNull(),
  bucket: text('bucket', { enum: ['0-5', '6-10', '11+'] }).notNull(),
  points: integer('points'), // nullable until scored
  scoredAt: text('scored_at'),
  createdAt: text('created_at').notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => ({
  userMatchCycleInningsOverUnique: uniqueIndex('predictions_user_match_cycle_innings_over_unique').on(
    table.userId,
    table.matchId,
    table.cycle,
    table.innings,
    table.over
  ),
  matchUserIdx: index('predictions_match_user_idx').on(table.matchId, table.userId),
  inningsCheck: check('predictions_innings_check', sql`${table.innings} IN (1, 2)`),
}));

export const overResults = sqliteTable('over_results', {
  id: text('id').primaryKey(),
  matchId: text('match_id').notNull().references(() => matches.id, { onDelete: 'cascade' }),
  cycle: integer('cycle').notNull(),
  innings: integer('innings', { mode: 'number' }).notNull(), // 1 or 2
  over: integer('over').notNull(),
  actualRuns: integer('actual_runs').notNull(),
  actualBucket: text('actual_bucket', { enum: ['0-5', '6-10', '11+'] }).notNull(),
  scoredAt: text('scored_at').notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => ({
  matchCycleInningsOverUnique: uniqueIndex('over_results_match_cycle_innings_over_unique').on(
    table.matchId,
    table.cycle,
    table.innings,
    table.over
  ),
  inningsCheck: check('over_results_innings_check', sql`${table.innings} IN (1, 2)`),
}));

export const chatMessages = sqliteTable('chat_messages', {
  id: text('id').primaryKey(),
  matchId: text('match_id').notNull().references(() => matches.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  text: text('text').notNull(),
  createdAt: text('created_at').notNull().default(sql`CURRENT_TIMESTAMP`),
}, (table) => ({
  matchCreatedIdx: index('chat_messages_match_created_idx').on(table.matchId, table.createdAt),
}));