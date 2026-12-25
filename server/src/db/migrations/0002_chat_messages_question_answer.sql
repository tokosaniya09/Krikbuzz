-- Migration: Add question and answer columns to chat_messages
-- Safe to re-run: uses ADD COLUMN IF NOT EXISTS so existing columns are preserved.
-- Does not touch existing migration history.

ALTER TABLE "chat_messages" ADD COLUMN IF NOT EXISTS "question" text;
ALTER TABLE "chat_messages" ADD COLUMN IF NOT EXISTS "answer" text;
