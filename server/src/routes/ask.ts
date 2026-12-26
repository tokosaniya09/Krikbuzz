import { Router, Response } from 'express';
import { z } from 'zod';
import { authMiddleware } from '../middleware/auth.js';
import { AskResponse, ErrorResponse } from '@krikbuzz/shared';
import { db, schema } from '../db/index.js';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'crypto';
import { grokGenerate } from '../services/grok.js';

const router = Router();

// GET /api/matches/:id/ask - get AI-generated answer about the match
router.get('/:id/ask', authMiddleware, async (req, res: Response<any | ErrorResponse>) => {
  const matchId = req.params.id;

  // Check match exists
  const match = await db.select().from(schema.matches)
    .where(eq(schema.matches.id, matchId))
    .limit(1);

  if (match.length === 0) {
    return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Match not found' } });
  }

  // For now, return a basic response indicating the match context
  // In a full implementation, this would call the LLM with match data
  res.json({
    answer: `This is match ${matchId}. The match is currently live with status information available through the dashboard.`,
    success: true,
  });
});

// POST /api/matches/:id/ask - ask AI a question about the match (auth required)
router.post('/:id/ask', authMiddleware, async (req, res: Response<any | ErrorResponse>) => {
  const { question } = req.body;
  const userId = (req as any).user?.id;
  const matchId = req.params.id;

  if (!question || question.trim().length === 0) {
    return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Question text is required' } });
  }

  if (!userId) {
    return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'User not authenticated' } });
  }

  // Check match exists
  const match = await db.select().from(schema.matches)
    .where(eq(schema.matches.id, matchId))
    .limit(1);

  if (match.length === 0) {
    return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Match not found' } });
  }

  // Grok-powered answer, grounded in match data only
  const prompt = `You are a cricket analyst. Answer the user's question about match ${matchId} using only match data available; do not invent statistics. Question: ${question.trim()}`;
  const answer = (await grokGenerate(prompt)) || 'AI commentary unavailable. Please try again later.';

  try {
    // Insert the ask record
    const [askRecord] = await db.insert(schema.chatMessages).values({
      id: randomUUID(),
      matchId,
      userId,
      text: question.trim(),
      question: question.trim(),
      answer,
      createdAt: new Date(),
    }).returning();

    res.status(201).json({ answer, success: true, ask: askRecord } as AskResponse);
  } catch (err) {
    console.error('Ask error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to process ask' } });
  }
});

export default router;