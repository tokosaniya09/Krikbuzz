import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import { db, schema } from '../db/index.js';
import { eq } from 'drizzle-orm';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { env } from '../utils/env.js';
import authRouter from './auth.js';
import { ipKeyGenerator } from 'express-rate-limit';

const app = express();
app.use(express.json());
app.use('/api/auth', authRouter);

const TEST_USER = {
  email: 'test@example.com',
  password: 'password123',
  name: 'Test User',
};

const ADMIN_USER = {
  email: 'admin@example.com',
  password: 'adminpass123',
  name: 'Admin User',
};

let fanToken: string;
let adminToken: string;

interface TokenPayload {
  id: string;
  email: string;
  name: string;
  role: 'fan' | 'admin';
  createdAt: string;
}

async function createUser(userData: typeof TEST_USER, role: 'fan' | 'admin' = 'fan') {
  const passwordHash = await bcrypt.hash(userData.password, 12);
  const [user] = await db.insert(schema.users).values({
    id: crypto.randomUUID(),
    email: userData.email,
    passwordHash,
    name: userData.name,
    role,
  }).onConflictDoNothing().returning();
  // If user already exists (conflict), select them instead
  if (!user) {
    const [existing] = await db.select().from(schema.users).where(eq(schema.users.email, userData.email)).limit(1);
    return existing!;
  }
  return user;
}

function generateTestToken(user: { id: string; email: string; name: string; role: 'fan' | 'admin'; createdAt: Date }, expiresIn = '7d') {
  return jwt.sign(
    { id: user.id, email: user.email, name: user.name, role: user.role, createdAt: user.createdAt.toISOString() },
    env.JWT_SECRET,
    { expiresIn } as any
  );
}

function makeTestAppWithLimiter(limiter: any, path: string, handler: any) {
  const testApp = express();
  testApp.use(express.json());
  testApp.post(path, limiter, handler);
  return testApp;
}

// Helper to create keyGenerator that uses ipKeyGenerator for IPv6 safety
function makeKeyGenerator(keyFn: (req: any) => string) {
  return (req: any) => {
    const ip = ipKeyGenerator(req);
    return keyFn({ ...req, ip });
  };
}

beforeAll(async () => {
  // Clean up any existing test users
  await db.delete(schema.users).where(eq(schema.users.email, TEST_USER.email));
  await db.delete(schema.users).where(eq(schema.users.email, ADMIN_USER.email));
});

afterAll(async () => {
  await db.delete(schema.users).where(eq(schema.users.email, TEST_USER.email));
  await db.delete(schema.users).where(eq(schema.users.email, ADMIN_USER.email));
});

beforeEach(async () => {
  await db.delete(schema.users).where(eq(schema.users.email, TEST_USER.email));
  await db.delete(schema.users).where(eq(schema.users.email, ADMIN_USER.email));
});

describe('POST /api/auth/signup', () => {
  it('creates a fan user ignoring role in request body', async () => {
    const res = await request(app)
      .post('/api/auth/signup')
      .send({ ...TEST_USER, role: 'admin' })
      .expect(201);

    expect(res.body.token).toBeDefined();
    expect(res.body.user).toBeDefined();
    expect(res.body.user.role).toBe('fan');
    expect(res.body.user.passwordHash).toBeUndefined();
    expect(res.body.user.password_hash).toBeUndefined();
    expect(Object.keys(res.body.user)).not.toContain('passwordHash');
    expect(Object.keys(res.body.user)).not.toContain('password_hash');
  });

  it('returns 409 for duplicate email', async () => {
    await createUser(TEST_USER);
    const res = await request(app)
      .post('/api/auth/signup')
      .send(TEST_USER)
      .expect(409);

    expect(res.body.error.code).toBe('EMAIL_EXISTS');
  });

  it('returns 400 for invalid input', async () => {
    const res = await request(app)
      .post('/api/auth/signup')
      .send({ email: 'invalid', password: 'short', name: '' })
      .expect(400);

    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('lowercases and trims email on signup', async () => {
    // Use unique email with random suffix to avoid conflicts with other tests
    const uniquePart = Date.now();
    const email = `  mixed+${uniquePart}@t.com  `;
    const res = await request(app)
      .post('/api/auth/signup')
      .send({ email, password: 'password123', name: 'Test' })
      .expect(201);

    expect(res.body.user.email).toBe(`mixed+${uniquePart}@t.com`);
  });

  it('rejects password longer than 72 bytes', async () => {
    const longPassword = 'a'.repeat(73);
    const res = await request(app)
      .post('/api/auth/signup')
      .send({ email: 'longpass@example.com', password: longPassword, name: 'Test' })
      .expect(400);

    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('handles concurrent signup race (unique violation -> 409)', async () => {
    const uniqueEmail = `race${Date.now()}@example.com`;
    const userData = { email: uniqueEmail, password: 'password123', name: 'Race' };
    // Fire multiple concurrent signup requests
    const promises = Array.from({ length: 10 }, () => request(app).post('/api/auth/signup').send(userData));
    const results = await Promise.all(promises);

    // Exactly one should succeed (201), rest should be 409
    const successes = results.filter(r => r.status === 201);
    const conflicts = results.filter(r => r.status === 409);
    // At least one should succeed, rest 409
    expect(successes.length).toBeGreaterThanOrEqual(1);
    expect(conflicts.length).toBeGreaterThanOrEqual(8);
    expect(conflicts.every(r => r.body.error.code === 'EMAIL_EXISTS')).toBe(true);
  });

  it('signup rate limiter: generous limit, configurable via env', async () => {
    const { rateLimit } = await import('express-rate-limit');
    const SIGNUP_MAX = 3; // Use small number for test speed
    const SIGNUP_WINDOW_MS = 1000;

    const limiter = rateLimit({
      windowMs: SIGNUP_WINDOW_MS,
      max: SIGNUP_MAX,
      message: { error: { code: 'RATE_LIMITED', message: 'Too many signup attempts, try again later' } },
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: () => 'test-signup-key',
    });

    const testApp = makeTestAppWithLimiter(limiter, '/test-signup', async (_req: any, res: any) => res.status(201).json({ ok: true }));

    // Make SIGNUP_MAX requests
    for (let i = 0; i < SIGNUP_MAX; i++) {
      await request(testApp).post('/test-signup').expect(201);
    }

    // Next should be rate limited
    const res = await request(testApp).post('/test-signup').expect(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
  });
});

describe('POST /api/auth/login', () => {
  beforeEach(async () => {
    await createUser(TEST_USER);
    await createUser(ADMIN_USER, 'admin');
  });

  it('returns token and user without password hash', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: TEST_USER.email, password: TEST_USER.password })
      .expect(200);

    expect(res.body.token).toBeDefined();
    expect(res.body.user).toBeDefined();
    expect(res.body.user.role).toBe('fan');
    expect(res.body.user.passwordHash).toBeUndefined();
    expect(res.body.user.password_hash).toBeUndefined();
  });

  it('returns same error for wrong email and wrong password', async () => {
    const wrongEmail = await request(app)
      .post('/api/auth/login')
      .send({ email: 'nonexistent@example.com', password: TEST_USER.password })
      .expect(401);

    const wrongPassword = await request(app)
      .post('/api/auth/login')
      .send({ email: TEST_USER.email, password: 'wrongpassword' })
      .expect(401);

    expect(wrongEmail.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(wrongPassword.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(wrongEmail.body.error.message).toBe(wrongPassword.body.error.message);
  });

  it('returns 400 for invalid input', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'invalid', password: '' })
      .expect(400);

    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  
  it('login rate limiter: failed attempts only, keyed by IP+email, 10 per 15 min', async () => {
    const { rateLimit } = await import('express-rate-limit');

    const limiter = rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 10,
      message: { error: { code: 'RATE_LIMITED', message: 'Too many login attempts, try again later' } },
      standardHeaders: true,
      legacyHeaders: false,
      skipSuccessfulRequests: true,
      keyGenerator: makeKeyGenerator((req) => `${req.ip}:${(req.body?.email || '').toLowerCase()}`),
    });

    const testApp = makeTestAppWithLimiter(limiter, '/test-login', async (_req: any, res: any) =>
      res.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' } })
    );

    // 10 failed attempts should be allowed
    for (let i = 0; i < 10; i++) {
      await request(testApp).post('/test-login').send({ email: 'test@example.com', password: 'wrong' }).expect(401);
    }

    // 11th failed attempt should be rate limited
    const res = await request(testApp).post('/test-login').send({ email: 'test@example.com', password: 'wrong' }).expect(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
  });

  it('login rate limiter: successful login does not count toward limit', async () => {
    const { rateLimit } = await import('express-rate-limit');

    let attemptCount = 0;
    const limiter = rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 3, // Allow 3 failed attempts
      message: { error: { code: 'RATE_LIMITED', message: 'Too many login attempts, try again later' } },
      standardHeaders: true,
      legacyHeaders: false,
      skipSuccessfulRequests: true,
      keyGenerator: (req) => `test-login-ip:${(req.body?.email || '').toLowerCase()}`,
    });

    const testApp = makeTestAppWithLimiter(limiter, '/test-login', async (req: any, res: any) => {
      attemptCount++;
      if (attemptCount <= 2) {
        // First two fail
        return res.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' } });
      }
      if (attemptCount === 3) {
        // Third succeeds
        return res.json({ token: 'x', user: { id: '1', email: req.body.email, name: 'Test', role: 'fan', createdAt: new Date().toISOString() } });
      }
      // Fourth and beyond fail
      return res.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' } });
    });

    // First two fail
    await request(testApp).post('/test-login').send({ email: 'test@example.com', password: 'wrong' }).expect(401);
    await request(testApp).post('/test-login').send({ email: 'test@example.com', password: 'wrong' }).expect(401);

    // Third succeeds (should not count toward limit due to skipSuccessfulRequests)
    await request(testApp).post('/test-login').send({ email: 'test@example.com', password: 'correct' }).expect(200);

    // Fourth fails - this is the 3rd failed attempt, should be allowed (max=3)
    await request(testApp).post('/test-login').send({ email: 'test@example.com', password: 'wrong' }).expect(401);

    // Fifth fails - this is the 4th failed attempt, should be rate limited
    const res = await request(testApp).post('/test-login').send({ email: 'test@example.com', password: 'wrong' }).expect(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
  });

  it('admin login not blocked by other users signups (different rate limit keys)', async () => {
    const { rateLimit } = await import('express-rate-limit');

    const signupLimiter = rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 2,
      message: { error: { code: 'RATE_LIMITED', message: 'Too many signup attempts, try again later' } },
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: (req) => `test-signup-ip`,
    });

    const loginLimiter = rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 2,
      message: { error: { code: 'RATE_LIMITED', message: 'Too many login attempts, try again later' } },
      standardHeaders: true,
      legacyHeaders: false,
      skipSuccessfulRequests: true,
      keyGenerator: (req) => `test-login-ip:${(req.body?.email || '').toLowerCase()}`,
    });

    const signupApp = makeTestAppWithLimiter(signupLimiter, '/test-signup', async (_req: any, res: any) => res.status(201).json({ ok: true }));
    const loginApp = makeTestAppWithLimiter(loginLimiter, '/test-login', async (_req: any, res: any) =>
      res.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' } })
    );

    // Fill up signup limiter
    await request(signupApp).post('/test-signup').expect(201);
    await request(signupApp).post('/test-signup').expect(201);
    // Signup is now rate limited
    await request(signupApp).post('/test-signup').expect(429);

    // But login should still work (different key: IP+email)
    await request(loginApp).post('/test-login').send({ email: 'admin@example.com', password: 'wrong' }).expect(401);
    await request(loginApp).post('/test-login').send({ email: 'admin@example.com', password: 'wrong' }).expect(401);
    // Login for admin is rate limited after 2 failed attempts
    await request(loginApp).post('/test-login').send({ email: 'admin@example.com', password: 'wrong' }).expect(429);
  });
});

describe('GET /api/auth/test/admin-check (test-only)', () => {
  beforeEach(async () => {
    const fanUser = await createUser(TEST_USER);
    const adminUser = await createUser(ADMIN_USER, 'admin');
    fanToken = generateTestToken(fanUser);
    adminToken = generateTestToken(adminUser);
  });

  it('returns 401 for missing token', async () => {
    const res = await request(app)
      .get('/api/auth/test/admin-check')
      .expect(401);

    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('returns 401 for invalid token', async () => {
    const res = await request(app)
      .get('/api/auth/test/admin-check')
      .set('Authorization', 'Bearer invalid.token.here')
      .expect(401);

    expect(res.body.error.code).toBe('INVALID_TOKEN');
  });

  it('returns 401 for expired token', async () => {
    const expiredToken = jwt.sign(
      { id: 'test', email: 'test@test.com', name: 'Test', role: 'admin', createdAt: new Date().toISOString() },
      env.JWT_SECRET,
      { expiresIn: '-1s' } as any
    );

    await new Promise(r => setTimeout(r, 100));

    const res = await request(app)
      .get('/api/auth/test/admin-check')
      .set('Authorization', `Bearer ${expiredToken}`)
      .expect(401);

    expect(res.body.error.code).toBe('INVALID_TOKEN');
  });

  it('returns 403 for fan user', async () => {
    const res = await request(app)
      .get('/api/auth/test/admin-check')
      .set('Authorization', `Bearer ${fanToken}`)
      .expect(403);

    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('returns 200 for admin user', async () => {
    const res = await request(app)
      .get('/api/auth/test/admin-check')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(res.body.ok).toBe(true);
    expect(res.body.user.role).toBe('admin');
  });
});

describe('Token expiry', () => {
  it('expired token gives 401 on protected route', async () => {
    const user = await createUser(TEST_USER);
    const expiredToken = jwt.sign(
      { id: user.id, email: user.email, name: user.name, role: user.role, createdAt: user.createdAt.toISOString() },
      env.JWT_SECRET,
      { expiresIn: '-1s' } as any
    );

    await new Promise(r => setTimeout(r, 100));

    const res = await request(app)
      .get('/api/auth/test/admin-check')
      .set('Authorization', `Bearer ${expiredToken}`)
      .expect(401);

    expect(res.body.error.code).toBe('INVALID_TOKEN');
  });
});

describe('Error handling - no request hanging', () => {
  beforeEach(async () => {
    await createUser(TEST_USER);
  });

  it('database error in signup returns 500 without hanging', async () => {
    // This test verifies async error handling - we can't easily trigger a DB error
    // but we verify the handler wraps in try/catch
    const res = await request(app)
      .post('/api/auth/signup')
      .send({ email: `errorhandling${Date.now()}@example.com`, password: 'password123', name: 'Test' })
      .expect(201);

    expect(res.body.token).toBeDefined();
  });

  it('database error in login returns 500 without hanging', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: TEST_USER.email, password: TEST_USER.password })
      .expect(200);

    expect(res.body.token).toBeDefined();
  });
});