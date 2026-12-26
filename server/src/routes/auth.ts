import { Router, Response, Request } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import { db, schema } from '../db/index.js';
import { eq } from 'drizzle-orm';
import { generateToken, AuthenticatedRequest, requireAdmin } from '../middleware/auth.js';
import { AuthTokens, ErrorResponse, User } from '@krikbuzz/shared';
import { randomUUID } from 'crypto';

const router = Router();

// Trust proxy for rate limiting behind reverse proxy (e.g., Railway, Fly.io)
// Note: express-rate-limit reads req.ip automatically when trust proxy is set on app

// ---- Rate limiters ----

// Signup: generous, configurable via env (default 200 per 15 min)
const SIGNUP_MAX = parseInt(process.env.SIGNUP_RATE_LIMIT_MAX || '200', 10);
const SIGNUP_WINDOW_MS = parseInt(process.env.SIGNUP_RATE_LIMIT_WINDOW_MS || String(15 * 60 * 1000), 10);

const signupLimiter = process.env.NODE_ENV === 'test'
  ? (_req: Request, _res: Response, next: () => void) => next()
  : rateLimit({
      windowMs: SIGNUP_WINDOW_MS,
      max: SIGNUP_MAX,
      message: { error: { code: 'RATE_LIMITED', message: 'Too many signup attempts, try again later' } },
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: (req) => ipKeyGenerator(req.ip || 'unknown'),
    });

// Login: failed attempts only, keyed by IP+email, 10 per 15 min
const loginLimiter = process.env.NODE_ENV === 'test'
  ? (_req: Request, _res: Response, next: () => void) => next()
  : rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 10,
      message: { error: { code: 'RATE_LIMITED', message: 'Too many login attempts, try again later' } },
      standardHeaders: true,
      legacyHeaders: false,
      skipSuccessfulRequests: true,
      keyGenerator: (req) => `${ipKeyGenerator(req.ip || 'unknown')}:${(req.body?.email || '').toLowerCase()}`,
    });

// ---- Validation schemas ----

const emailSchema = z.string().trim().toLowerCase().email();

// Password: min 8 chars, max 72 bytes (bcrypt limit)
const passwordSchema = z.string().min(8).refine(
  (val) => Buffer.byteLength(val, 'utf8') <= 72,
  { message: 'Password must be at most 72 bytes' }
);

const signupSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  name: z.string().min(1).max(100),
});

const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1),
});

// ---- Helpers ----

interface TokenPayload {
  id: string;
  email: string;
  name: string;
  role: 'fan' | 'admin';
  createdAt: string; // ISO string in token
}

async function handleSignup(req: Request, res: Response<AuthTokens | ErrorResponse>) {
  const parse = signupSchema.safeParse(req.body);
  if (!parse.success) {
    return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: parse.error.errors[0].message } });
  }

  const { email, password, name } = parse.data;

  const passwordHash = await bcrypt.hash(password, 12);

  try {
    const [user] = await db.insert(schema.users).values({
      id: randomUUID(),
      email, // Already normalized by schema
      passwordHash,
      name,
      role: 'fan',
    }).returning();

    const tokenPayload: TokenPayload = {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      createdAt: user.createdAt.toISOString(),
    };

    const token = generateToken(tokenPayload);

    res.cookie('kb_token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
    });

    return res.status(201).json({
      token,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        createdAt: user.createdAt,
      },
    });
  } catch (err: unknown) {
    // Unique constraint violation (race condition) - PostgreSQL error code 23505
    const pgErr = err as { code?: string };
    if (pgErr.code === '23505') {
      return res.status(409).json({ error: { code: 'EMAIL_EXISTS', message: 'Email already registered' } });
    }
    throw err;
  }
}

async function handleLogin(req: Request, res: Response<AuthTokens | ErrorResponse>) {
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

  const tokenPayload: TokenPayload = {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    createdAt: user.createdAt.toISOString(),
  };

  const token = generateToken(tokenPayload);

  res.cookie('kb_token', token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
  });

  return res.json({
    token,
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      createdAt: user.createdAt,
    },
  });
}

// ---- Routes ----

router.post('/signup', signupLimiter, async (req, res) => {
  try {
    await handleSignup(req, res);
  } catch (err) {
    console.error('Signup error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Signup failed' } });
  }
});

router.post('/login', loginLimiter, async (req, res) => {
  try {
    await handleLogin(req, res);
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Login failed' } });
  }
});

router.post('/logout', (req, res) => {
  res.clearCookie('kb_token', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
  });
  return res.json({ ok: true });
});

import { authMiddleware } from '../middleware/auth.js';
router.get('/me', authMiddleware, async (req: AuthenticatedRequest, res) => {
  const userId = req.user?.id;
  if (!userId) {
    return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Not authenticated' } });
  }
  const [user] = await db.select().from(schema.users).where(eq(schema.users.id, userId)).limit(1);
  if (!user) {
    return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'User not found' } });
  }
  return res.json({
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      createdAt: user.createdAt,
    }
  });
});

// Test-only route to verify requireAdmin middleware works
if (process.env.NODE_ENV === 'test') {
  const { authMiddleware } = await import('../middleware/auth.js');
  router.get('/test/admin-check', authMiddleware, requireAdmin, (req, res) => {
    res.json({ ok: true, user: (req as any).user });
  });
}

export default router;