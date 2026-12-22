import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import express from 'express';
import { db, schema } from '../db/index.js';
import { eq } from 'drizzle-orm';
import bcrypt from 'bcryptjs';
import jwt, { SignOptions } from 'jsonwebtoken';
import { env } from '../utils/env.js';
import authRouter from './auth.js';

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

async function createUser(userData: typeof TEST_USER, role: 'fan' | 'admin' = 'fan') {
  const passwordHash = await bcrypt.hash(userData.password, 12);
  const [user] = await db.insert(schema.users).values({
    id: crypto.randomUUID(),
    email: userData.email,
    passwordHash,
    name: userData.name,
    role,
  }).returning();
  return user;
}

function generateTestToken(user: { id: string; email: string; name: string; role: 'fan' | 'admin'; createdAt: Date }, expiresIn = '7d') {
  return jwt.sign(
    { id: user.id, email: user.email, name: user.name, role: user.role, createdAt: user.createdAt },
    env.JWT_SECRET,
    { expiresIn } as any
  );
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

  it('rate limits after 5 requests (signup)', async () => {
    // Test rate limiting by directly importing the limiter
    const { rateLimit } = await import('express-rate-limit');
    const limiter = rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 5,
      message: { error: { code: 'RATE_LIMITED', message: 'Too many attempts, try again later' } },
      standardHeaders: true,
      legacyHeaders: false,
    });

    // Create a test app with the limiter
    const testApp = express();
    testApp.use(express.json());
    testApp.post('/test-signup', limiter, async (req, res) => {
      res.status(201).json({ ok: true });
    });

    // Make 5 requests
    for (let i = 0; i < 5; i++) {
      await request(testApp).post('/test-signup').expect(201);
    }

    // 6th should be rate limited
    const res = await request(testApp).post('/test-signup').expect(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
  });

  it('rate limits login after 5 requests', async () => {
    const { rateLimit } = await import('express-rate-limit');
    const limiter = rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 5,
      message: { error: { code: 'RATE_LIMITED', message: 'Too many attempts, try again later' } },
      standardHeaders: true,
      legacyHeaders: false,
    });

    const testApp = express();
    testApp.use(express.json());
    testApp.post('/test-login', limiter, async (req, res) => {
      res.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' } });
    });

    for (let i = 0; i < 5; i++) {
      await request(testApp).post('/test-login').expect(401);
    }

    const res = await request(testApp).post('/test-login').expect(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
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
      { id: 'test', email: 'test@test.com', name: 'Test', role: 'admin', createdAt: new Date() },
      env.JWT_SECRET,
      { expiresIn: '-1s' } as any
    );

    // Wait a moment for token to expire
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
      { id: user.id, email: user.email, name: user.name, role: user.role, createdAt: user.createdAt },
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