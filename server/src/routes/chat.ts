import { Router, Response } from 'express';
import { authMiddleware } from '../middleware/auth.js';
import { ChatMessage, ErrorResponse } from '@krikbuzz/shared';
import { db, schema } from '../db/index.js';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'crypto';

const router = Router();

// GET /api/matches/:id/chat - get chat messages for a match
router.get('/:id/chat', async (req, res: Response<any | ErrorResponse>) => {
  const messages = await db.select({
    id: schema.chatMessages.id,
    userId: schema.chatMessages.userId,
    text: schema.chatMessages.text,
    createdAt: schema.chatMessages.createdAt,
  }).from(schema.chatMessages)
    .where(eq(schema.chatMessages.matchId, req.params.id))
    .orderBy(schema.chatMessages.createdAt);

  res.json({ messages });
});

// POST /api/matches/:id/chat - send a chat message (auth required)
router.post('/:id/chat', authMiddleware, async (req, res: Response<any | ErrorResponse>) => {
  const { text } = req.body;
  const userId = (req as any).user?.id;
  const matchId = req.params.id;

  if (!text || text.trim().length === 0) {
    return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Message text is required' } });
  }

  if (!userId) {
    return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'User not authenticated' } });
  }

  try {
    // Get user name
    const [user] = await db.select({ name: schema.users.name }).from(schema.users)
      .where(eq(schema.users.id, userId)).limit(1);

    const message = await db.insert(schema.chatMessages).values({
      id: randomUUID(),
      matchId,
      userId,
      text: text.trim(),
      createdAt: new Date(),
    }).returning();

    // Broadcast to all websocket clients for this match
    const { broadcastChat } = await import('../ws/handler.js');
    broadcastChat(matchId, {
      id: message[0].id,
      userId: message[0].userId,
      userName: user?.name || 'Anonymous',
      text: message[0].text,
      createdAt: message[0].createdAt.toISOString(),
    });

    res.status(201).json({ message: message[0] });
  } catch (err) {
    console.error('Chat error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to send chat message' } });
  }
});

export default router;