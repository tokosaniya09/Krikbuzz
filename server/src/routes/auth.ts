import { Router, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import { db, schema } from '../db/index.js';
import { eq } from 'drizzle-orm';
import { generateToken, AuthenticatedRequest, requireAdmin } from '../middleware/auth.js';
import { AuthTokens, ErrorResponse, User, Role } from '@krikbuzz/shared';
import { randomUUID } from 'crypto';

const router = Router();

const authLimiter = process.env.NODE_ENV === 'test'
  ? (req: any, res: any, next: any) => next()
  : rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 5,
      message: { error: { code: 'RATE_LIMITED', message: 'Too many attempts, try again later' } },
      standardHeaders: true,
      legacyHeaders: false,
    });

const signupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  name: z.string().min(1).max(100),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string(),
});

router.post('/signup', authLimiter, async (req, res: Response<AuthTokens | ErrorResponse>) => {
  const parse = signupSchema.safeParse(req.body);
  if (!parse.success) {
    return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: parse.error.errors[0].message } });
  }

  const { email, password, name } = parse.data;

  const existing = await db.select().from(schema.users).where(eq(schema.users.email, email)).limit(1);
  if (existing.length > 0) {
    return res.status(409).json({ error: { code: 'EMAIL_EXISTS', message: 'Email already registered' } });
  }

  const passwordHash = await bcrypt.hash(password, 12);
  const [user] = await db.insert(schema.users).values({
    id: randomUUID(),
    email,
    passwordHash,
    name,
    role: 'fan',
  }).returning();

  const token = generateToken({
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    createdAt: user.createdAt,
  });

  res.status(201).json({ token, user: { id: user.id, email: user.email, name: user.name, role: user.role, createdAt: user.createdAt } });
});

router.post('/login', authLimiter, async (req, res: Response<AuthTokens | ErrorResponse>) => {
  const parse = loginSchema.safeParse(req.body);
  if (!parse.success) {
    return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: parse.error.errors[0].message } });
  }

  const { email, password } = parse.data;

  const [user] = await db.select().from(schema.users).where(eq(schema.users.email, email)).limit(1);
  if (!user) {
    return res.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' } });
  }

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    return res.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' } });
  }

  const token = generateToken({
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    createdAt: user.createdAt,
  });

  res.json({ token, user: { id: user.id, email: user.email, name: user.name, role: user.role, createdAt: user.createdAt } });
});

// Test-only route to verify requireAdmin middleware works
if (process.env.NODE_ENV === 'test') {
  const { authMiddleware } = await import('../middleware/auth.js');
  router.get('/test/admin-check', authMiddleware, requireAdmin, (req, res) => {
    res.json({ ok: true, user: (req as any).user });
  });
}

export default router;