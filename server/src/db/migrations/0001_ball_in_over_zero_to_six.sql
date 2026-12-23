-- Migration: Change ball_in_over CHECK constraint from 1-6 to 0-6
-- Allows ball_in_over = 0 for "before first ball" state

ALTER TABLE "balls" DROP CONSTRAINT IF EXISTS "balls_ball_in_over_check";

ALTER TABLE "balls" ADD CONSTRAINT "balls_ball_in_over_check" CHECK ("ball_in_over" >= 0 AND "ball_in_over" <= 6);