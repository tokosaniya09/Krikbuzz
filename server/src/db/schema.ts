import {
  pgTable,
  text,
  integer,
  real,
  uniqueIndex,
  index,
  check,
  boolean,
  timestamp,
  serial,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

// Tables
export const users = pgTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  name: text('name').notNull(),
  role: text('role', { enum: ['fan', 'admin'] }).notNull().default('fan'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const matches = pgTable('matches', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  status: text('status', { enum: ['live', 'finished', 'scheduled'] }).notNull().default('live'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const balls = pgTable('balls', {
  id: text('id').primaryKey(),
  matchId: text('match_id').notNull().references(() => matches.id, { onDelete: 'cascade' }),
  seq: integer('seq').notNull(),
  cycle: integer('cycle').notNull(),
  innings: integer('innings').notNull(), // 1 or 2
  over: integer('over').notNull(),
  ballInOver: integer('ball_in_over').notNull(), // 1-6, counts only legal balls
  batter: text('batter').notNull(),
  bowler: text('bowler').notNull(),
  runs: integer('runs').notNull(), // runs off the bat (0-6)
  extraType: text('extra_type', { enum: ['none', 'wide', 'noball', 'bye', 'legbye'] }).notNull().default('none'),
  extraRuns: integer('extra_runs').notNull().default(0),
  isLegal: boolean('is_legal').notNull().default(true),
  isWicket: boolean('is_wicket').notNull().default(false),
  wicketType: text('wicket_type', { enum: ['bowled', 'caught', 'lbw', 'run_out', 'stumped', 'hit_wicket', 'obstructing'] }),
  commentary: text('commentary'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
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
  ballInOverCheck: check('balls_ball_in_over_check', sql`${table.ballInOver} >= 0 AND ${table.ballInOver} <= 6`),
  extraRunsCheck: check('balls_extra_runs_check', sql`${table.extraRuns} >= 0`),
  inningsCheck: check('balls_innings_check', sql`${table.innings} IN (1, 2)`),
}));

export const predictions = pgTable('predictions', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  matchId: text('match_id').notNull().references(() => matches.id, { onDelete: 'cascade' }),
  cycle: integer('cycle').notNull(),
  innings: integer('innings').notNull(), // 1 or 2
  over: integer('over').notNull(),
  bucket: text('bucket', { enum: ['0-5', '6-10', '11+'] }).notNull(),
  points: integer('points'), // nullable until scored
  scoredAt: timestamp('scored_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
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

export const overResults = pgTable('over_results', {
  id: text('id').primaryKey(),
  matchId: text('match_id').notNull().references(() => matches.id, { onDelete: 'cascade' }),
  cycle: integer('cycle').notNull(),
  innings: integer('innings').notNull(), // 1 or 2
  over: integer('over').notNull(),
  actualRuns: integer('actual_runs').notNull(),
  actualBucket: text('actual_bucket', { enum: ['0-5', '6-10', '11+'] }).notNull(),
  scoredAt: timestamp('scored_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  matchCycleInningsOverUnique: uniqueIndex('over_results_match_cycle_innings_over_unique').on(
    table.matchId,
    table.cycle,
    table.innings,
    table.over
  ),
  inningsCheck: check('over_results_innings_check', sql`${table.innings} IN (1, 2)`),
}));

export const chatMessages = pgTable('chat_messages', {
  id: text('id').primaryKey(),
  matchId: text('match_id').notNull().references(() => matches.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  text: text('text').notNull(),
  question: text('question'), // for AI asks
  answer: text('answer'), // for AI answers
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  matchCreatedIdx: index('chat_messages_match_created_idx').on(table.matchId, table.createdAt),
}));

export const settings = pgTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});