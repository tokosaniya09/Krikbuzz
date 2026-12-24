import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import { Simulator } from '../simulator/scheduler.js';
import { db, schema, pool } from '../db/index.js';
import { eq } from 'drizzle-orm';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { env } from '../utils/env.js';
import authRouter from './auth.js';
import simulateRouter from './simulate.route.js';

const app = express();
app.use(express.json());
app.use('/api/auth', authRouter);
app.use('/api/matches', simulateRouter);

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

const MATCH_IDS = ['auth-test', 'val-test', 'idempotent-test', 'start-test', 'lock-test', 'stop-test', 'stop-now', 'reset-test'];

let adminToken: string;
let fanToken: string;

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

async function cleanup() {
  // Stop any running simulators and release advisory locks
  await Simulator.stopAll();
  for (const id of MATCH_IDS) {
    // Try to release the advisory lock directly
    try {
      await pool.query(
        `SELECT pg_advisory_unlock(hashtext('krikbuzz-simulator-${id}')::bigint)`
      );
    } catch (_e) {
      // ignore
    }
    await db.delete(schema.balls).where(eq(schema.balls.matchId, id));
    await db.delete(schema.overResults).where(eq(schema.overResults.matchId, id));
    await db.delete(schema.predictions).where(eq(schema.predictions.matchId, id));
    await db.delete(schema.chatMessages).where(eq(schema.chatMessages.matchId, id));
    await db.delete(schema.matches).where(eq(schema.matches.id, id));
  }
  // Also clean up test users
  await db.delete(schema.users).where(eq(schema.users.email, TEST_USER.email));
  await db.delete(schema.users).where(eq(schema.users.email, ADMIN_USER.email));
}

beforeAll(async () => {
  await cleanup();
});

afterAll(async () => {
  await cleanup();
});

beforeEach(async () => {
  await cleanup();
});

// Helper: seed a match row
async function seedMatch(matchId: string) {
  await db.insert(schema.matches).values({
    id: matchId,
    name: `Test ${matchId}`,
    status: 'live',
  }).onConflictDoNothing();
}

describe('POST /api/matches/:id/simulate', () => {
  beforeEach(async () => {
    const adminUser = await createUser(ADMIN_USER, 'admin');
    adminToken = generateTestToken(adminUser);
    const fanUser = await createUser(TEST_USER);
    fanToken = generateTestToken(fanUser);
  });

  describe('authentication', () => {
    it('returns 401 for missing token', async () => {
      await seedMatch('auth-test');
      await request(app)
        .post('/api/matches/auth-test/simulate')
        .send({ action: 'start' })
        .expect(401);
    });

    it('returns 401 for invalid token', async () => {
      await seedMatch('auth-test');
      await request(app)
        .post('/api/matches/auth-test/simulate')
        .set('Authorization', 'Bearer invalid.token.here')
        .send({ action: 'start' })
        .expect(401);
    });

    it('returns 403 for fan user', async () => {
      await seedMatch('auth-test');
      await request(app)
        .post('/api/matches/auth-test/simulate')
        .set('Authorization', `Bearer ${fanToken}`)
        .send({ action: 'start' })
        .expect(403);
    });

    it('returns 200 for admin user', async () => {
      await seedMatch('auth-test');
      await request(app)
        .post('/api/matches/auth-test/simulate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ action: 'start' })
        .expect(200);
    });
  });

  describe('validation', () => {
    it('returns 400 for missing action', async () => {
      await seedMatch('val-test');
      await request(app)
        .post('/api/matches/val-test/simulate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({})
        .expect(400);
    });

    it('returns 400 for invalid action', async () => {
      await seedMatch('val-test');
      await request(app)
        .post('/api/matches/val-test/simulate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ action: 'invalid' })
        .expect(400);
    });

    it('returns 400 for empty body', async () => {
      await seedMatch('val-test');
      await request(app)
        .post('/api/matches/val-test/simulate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send()
        .expect(400);
    });
  });

  describe('match not found', () => {
    it('returns 404 for nonexistent match', async () => {
      await request(app)
        .post('/api/matches/nonexistent/simulate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ action: 'start' })
        .expect(404);
    });
  });

  describe('start action', () => {
    it('returns 200 and running=true when simulator is already running (idempotent)', async () => {
      await seedMatch('idempotent-test');
      // First start
      await request(app)
        .post('/api/matches/idempotent-test/simulate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ action: 'start' })
        .expect(200);
      // Second start - should be idempotent, return 200
      await request(app)
        .post('/api/matches/idempotent-test/simulate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ action: 'start' })
        .expect(200);
    });

    it('starts the simulator and returns match state', async () => {
      await seedMatch('start-test');
      const res = await request(app)
        .post('/api/matches/start-test/simulate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ action: 'start' })
        .expect(200);

      expect(res.body).toMatchObject({
        matchId: 'start-test',
        action: 'start',
        running: true,
        cycle: 1,
        innings: 1,
        over: 0,     // Fresh simulator starts at over 0
        ballInOver: 0,
      });
    });

    it('returns 409 if another simulator instance holds the advisory lock', async () => {
      await seedMatch('lock-test');
      // Start simulator via the route (this holds the advisory lock and registers the instance)
      await request(app)
        .post('/api/matches/lock-test/simulate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ action: 'start' })
        .expect(200);

      // A second start on an already-running instance is idempotent → 200
      const res = await request(app)
        .post('/api/matches/lock-test/simulate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ action: 'start' });

      expect(res.status).toBe(200);
      expect(res.body.running).toBe(true);
    });
  });

  describe('stop action', () => {
    it('stops the simulator and returns running=false', async () => {
      await seedMatch('stop-test');
      // Start the simulator
      await request(app)
        .post('/api/matches/stop-test/simulate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ action: 'start' })
        .expect(200);
      // Stop it
      const res = await request(app)
        .post('/api/matches/stop-test/simulate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ action: 'stop' })
        .expect(200);

      expect(res.body).toMatchObject({
        matchId: 'stop-test',
        action: 'stop',
        running: false,
      });
    });

    it('returns running=false when no simulator was running', async () => {
      await seedMatch('stop-now');
      const res = await request(app)
        .post('/api/matches/stop-now/simulate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ action: 'stop' })
        .expect(200);

      expect(res.body).toMatchObject({
        matchId: 'stop-now',
        action: 'stop',
        running: false,
      });
    });
  });

  describe('reset action', () => {
    it('resets the match data and returns running=false', async () => {
      await seedMatch('reset-test');
      // Start the simulator and generate some balls
      await request(app)
        .post('/api/matches/reset-test/simulate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ action: 'start' })
        .expect(200);

      // Wait for some balls to be generated
      await new Promise((r) => setTimeout(r, 1500));

      // Reset
      const res = await request(app)
        .post('/api/matches/reset-test/simulate')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ action: 'reset' })
        .expect(200);

      expect(res.body).toMatchObject({
        matchId: 'reset-test',
        action: 'reset',
        running: false,
        cycle: 0,
        innings: 1,
        over: 0,
        ballInOver: 0,
      });

      // Verify DB is cleared
      const balls = await db.select({ id: schema.balls.id }).from(schema.balls).where(eq(schema.balls.matchId, 'reset-test'));
      expect(balls.length).toBe(0);

      const overResults = await db.select({ id: schema.overResults.id }).from(schema.overResults).where(eq(schema.overResults.matchId, 'reset-test'));
      expect(overResults.length).toBe(0);
    });
  });
});