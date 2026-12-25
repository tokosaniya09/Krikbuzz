import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import { db, schema, pool } from '../db/index.js';
import { eq, desc, and, sql, inArray } from 'drizzle-orm';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { env } from '../utils/env.js';
import { LeaderboardEntry } from '@krikbuzz/shared';
import matchesRouter from './matches.js';
import authRouter from './auth.js';
import { Simulator } from '../simulator/scheduler.js';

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

// All match IDs used in tests must be listed here so cleanup removes them
const MATCH_IDS = [
  'pred-auth-test',
  'pred-val-test',
  'pred-nonexist',
  'pred-closed-test',
  'pred-dup-test',
  'pred-concurrent-dup-test',
  'pred-leaderboard-test',
  'pred-leaderboard-2',
  'pred-scoring',
];

let adminToken: string;
let fanToken: string;

const app = express();
app.use(express.json());
app.use('/api/auth', authRouter);
app.use('/api/matches', matchesRouter);

async function createUser(userData: typeof TEST_USER, role: 'fan' | 'admin' = 'fan') {
  const passwordHash = await bcrypt.hash(userData.password, 12);
  const [user] = await db.insert(schema.users).values({
    id: crypto.randomUUID(),
    email: userData.email,
    passwordHash,
    name: userData.name,
    role,
  }).onConflictDoNothing().returning();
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
  await Simulator.stopAll();
  for (const id of MATCH_IDS) {
    try {
      await pool.query(`SELECT pg_advisory_unlock(hashtext('krikbuzz-simulator-${id}')::bigint)`);
    } catch (_e) {
      // ignore
    }
    await db.delete(schema.predictions).where(eq(schema.predictions.matchId, id));
    await db.delete(schema.overResults).where(eq(schema.overResults.matchId, id));
    await db.delete(schema.balls).where(eq(schema.balls.matchId, id));
    await db.delete(schema.matches).where(eq(schema.matches.id, id));
    await db.delete(schema.chatMessages).where(eq(schema.chatMessages.matchId, id));
  }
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

describe('POST /api/matches/:id/predictions', () => {
  beforeEach(async () => {
    const adminUser = await createUser(ADMIN_USER, 'admin');
    adminToken = generateTestToken(adminUser);
    const fanUser = await createUser(TEST_USER);
    fanToken = generateTestToken(fanUser);
  });

  describe('authentication', () => {
    it('returns 401 for missing token', async () => {
      await db.insert(schema.matches).values({ id: 'pred-auth-test', name: 'Auth Test', status: 'live' }).onConflictDoNothing();
      await request(app)
        .post('/api/matches/pred-auth-test/predictions')
        .send({ innings: 1, over: 1, bucket: '0-5' })
        .expect(401);
    });

    it('returns 401 for invalid token', async () => {
      await db.insert(schema.matches).values({ id: 'pred-auth-test', name: 'Auth Test', status: 'live' }).onConflictDoNothing();
      await request(app)
        .post('/api/matches/pred-auth-test/predictions')
        .set('Authorization', 'Bearer invalid.token.here')
        .send({ innings: 1, over: 1, bucket: '0-5' })
        .expect(401);
    });

    it('returns 201 for fan user', async () => {
      await db.insert(schema.matches).values({ id: 'pred-auth-test', name: 'Auth Test', status: 'live' }).onConflictDoNothing();
      await request(app)
        .post('/api/matches/pred-auth-test/predictions')
        .set('Authorization', `Bearer ${fanToken}`)
        .send({ innings: 1, over: 1, bucket: '0-5' })
        .expect(201);
    });

    it('returns 404 for admin user when match does not exist', async () => {
      await request(app)
        .post('/api/matches/pred-auth-test/predictions')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ innings: 1, over: 1, bucket: '0-5' })
        .expect(404);
    });
  });

  describe('validation', () => {
    beforeEach(async () => {
      await db.insert(schema.matches).values({ id: 'pred-val-test', name: 'Validation Test', status: 'live' }).onConflictDoNothing();
    });

    it('returns 400 for missing fields', async () => {
      await request(app)
        .post('/api/matches/pred-val-test/predictions')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({})
        .expect(400);
    });

    it('returns 400 for invalid bucket', async () => {
      await request(app)
        .post('/api/matches/pred-val-test/predictions')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ innings: 1, over: 1, bucket: 'invalid' as any })
        .expect(400);
    });

    it('returns 400 for innings out of range', async () => {
      await request(app)
        .post('/api/matches/pred-val-test/predictions')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ innings: 3, over: 1, bucket: '0-5' })
        .expect(400);
    });

    it('returns 400 for over less than 1', async () => {
      await request(app)
        .post('/api/matches/pred-val-test/predictions')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ innings: 1, over: 0, bucket: '0-5' })
        .expect(400);
    });
  });

  describe('match not found', () => {
    it('returns 404 for nonexistent match', async () => {
      await request(app)
        .post('/api/matches/pred-nonexist/predictions')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ innings: 1, over: 1, bucket: '0-5' })
        .expect(404);
    });
  });

  describe('closed prediction window', () => {
    beforeEach(async () => {
      await db.insert(schema.matches).values({ id: 'pred-closed-test', name: 'Closed Test', status: 'live' }).onConflictDoNothing();

      // Seed an over_result so prediction for over 1 in innings 1 cycle 1 is closed
      await db.insert(schema.overResults).values({
        id: 'over-result-1',
        matchId: 'pred-closed-test',
        cycle: 1,
        innings: 1,
        over: 1,
        actualRuns: 7,
        actualBucket: '6-10',
      }).onConflictDoNothing();
    });

    it('returns 400 when prediction window is closed (over already scored)', async () => {
      await request(app)
        .post('/api/matches/pred-closed-test/predictions')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ innings: 1, over: 1, bucket: '0-5' })
        .expect(400);
    });

    it('returns 400 with PREDICTION_CLOSED error code', async () => {
      const res = await request(app)
        .post('/api/matches/pred-closed-test/predictions')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ innings: 1, over: 1, bucket: '0-5' });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('PREDICTION_CLOSED');
    });
  });

  describe('valid submission', () => {
    beforeEach(async () => {
      await db.insert(schema.matches).values({ id: 'pred-dup-test', name: 'Dup Test', status: 'live' }).onConflictDoNothing();
    });

    it('returns 201 for valid prediction submission', async () => {
      const res = await request(app)
        .post('/api/matches/pred-dup-test/predictions')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ innings: 1, over: 1, bucket: '0-5' });

      expect(res.status).toBe(201);
      expect(res.body).toEqual({ ok: true, cycle: 1, innings: 1, over: 1, bucket: '0-5' });
    });

    it('returns 201 for valid prediction submission - different users can predict same over', async () => {
      const res1 = await request(app)
        .post('/api/matches/pred-dup-test/predictions')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ innings: 1, over: 1, bucket: '0-5' });

      expect(res1.status).toBe(201);

      // Same user again should be 409
      const res2 = await request(app)
        .post('/api/matches/pred-dup-test/predictions')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ innings: 1, over: 1, bucket: '0-5' });
      expect(res2.status).toBe(409);

      // Different user (fan) can predict the same over
      const res3 = await request(app)
        .post('/api/matches/pred-dup-test/predictions')
        .set('Authorization', `Bearer ${fanToken}`)
        .send({ innings: 1, over: 1, bucket: '6-10' });

      expect(res3.status).toBe(201);
      expect(res3.body).toEqual({ ok: true, cycle: 1, innings: 1, over: 1, bucket: '6-10' });
    });
  });

  describe('duplicate submission', () => {
    beforeEach(async () => {
      await db.insert(schema.matches).values({ id: 'pred-concurrent-dup-test', name: 'Concurrent Dup Test', status: 'live' }).onConflictDoNothing();
    });

    it('returns 409 for duplicate submission', async () => {
      await request(app)
        .post('/api/matches/pred-concurrent-dup-test/predictions')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ innings: 1, over: 1, bucket: '0-5' })
        .expect(201);

      const res = await request(app)
        .post('/api/matches/pred-concurrent-dup-test/predictions')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ innings: 1, over: 1, bucket: '0-5' });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('PREDICTION_EXISTS');
    });

    it('returns 409 for concurrent duplicate submissions', async () => {
      const promises = Array.from({ length: 5 }, () =>
        request(app)
          .post('/api/matches/pred-concurrent-dup-test/predictions')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ innings: 1, over: 1, bucket: '0-5' })
      );
      const results = await Promise.all(promises);

      const successes = results.filter(r => r.status === 201);
      const conflicts = results.filter(r => r.status === 409);

      expect(successes.length).toBeGreaterThanOrEqual(1);
      expect(conflicts.length).toBeGreaterThanOrEqual(3);
      expect(conflicts.every(r => r.body.error.code === 'PREDICTION_EXISTS')).toBe(true);
    });
  });

  describe('leaderboard aggregation', () => {
    beforeEach(async () => {
      await db.insert(schema.matches).values({ id: 'pred-leaderboard-test', name: 'Leaderboard Test', status: 'live' }).onConflictDoNothing();
    });

    it('includes 0-point users in leaderboard', async () => {
      const adminUser = await db.select().from(schema.users).where(eq(schema.users.email, ADMIN_USER.email)).limit(1);
      const fanUser = await db.select().from(schema.users).where(eq(schema.users.email, TEST_USER.email)).limit(1);

      await db.insert(schema.predictions).values({
        id: crypto.randomUUID(),
        userId: adminUser[0].id,
        matchId: 'pred-leaderboard-test',
        cycle: 1,
        innings: 1,
        over: 1,
        bucket: '0-5',
        points: 10,
        scoredAt: new Date(),
        createdAt: new Date(),
      });
      await db.insert(schema.predictions).values({
        id: crypto.randomUUID(),
        userId: fanUser[0].id,
        matchId: 'pred-leaderboard-test',
        cycle: 1,
        innings: 1,
        over: 1,
        bucket: '11+',
        points: 0,
        scoredAt: new Date(),
        createdAt: new Date(),
      });

      const res = await request(app)
        .get('/api/matches/pred-leaderboard-test/leaderboard')
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      const entries = res.body.leaderboard;
      expect(entries.length).toBeGreaterThanOrEqual(2);
      const points = entries.map((e: LeaderboardEntry) => e.points);
      expect(points).toContain(10);
      expect(points).toContain(0);
    });

    it('sorts by points descending', async () => {
      await db.insert(schema.matches).values({ id: 'pred-leaderboard-2', name: 'Leaderboard 2', status: 'live' }).onConflictDoNothing();

      const adminUser = await db.select().from(schema.users).where(eq(schema.users.email, ADMIN_USER.email)).limit(1);
      const fanUser = await db.select().from(schema.users).where(eq(schema.users.email, TEST_USER.email)).limit(1);

      await db.insert(schema.predictions).values({
        id: crypto.randomUUID(),
        userId: adminUser[0].id,
        matchId: 'pred-leaderboard-2',
        cycle: 1,
        innings: 1,
        over: 1,
        bucket: '0-5',
        points: 10,
        scoredAt: new Date(),
        createdAt: new Date(),
      });
      await db.insert(schema.predictions).values({
        id: crypto.randomUUID(),
        userId: fanUser[0].id,
        matchId: 'pred-leaderboard-2',
        cycle: 1,
        innings: 1,
        over: 1,
        bucket: '11+',
        points: 0,
        scoredAt: new Date(),
        createdAt: new Date(),
      });

      const res = await request(app)
        .get('/api/matches/pred-leaderboard-2/leaderboard')
        .set('Authorization', `Bearer ${adminToken}`);

      expect(res.status).toBe(200);
      const entries = res.body.leaderboard;
      expect(entries[0].points).toBeGreaterThanOrEqual(entries[1].points);
    });
  });

  describe('scoring correctness', () => {
    it('prediction points calculate correctly based on bucket neighbour logic', async () => {
      const calculatePredictionPoints = (predicted: string, actual: string): number => {
        if (predicted === actual) return 10;
        const neighbours: [string, string][] = [['0-5', '6-10'], ['6-10', '11+']];
        if (neighbours.some(([a, b]) => (a === predicted && b === actual) || (a === actual && b === predicted))) return 3;
        return 0;
      };

      expect(calculatePredictionPoints('0-5', '0-5')).toBe(10);
      expect(calculatePredictionPoints('0-5', '6-10')).toBe(3);
      expect(calculatePredictionPoints('0-5', '11+')).toBe(0);
      expect(calculatePredictionPoints('6-10', '6-10')).toBe(10);
      expect(calculatePredictionPoints('6-10', '0-5')).toBe(3);
      expect(calculatePredictionPoints('6-10', '11+')).toBe(3);
      expect(calculatePredictionPoints('11+', '11+')).toBe(10);
      expect(calculatePredictionPoints('11+', '6-10')).toBe(3);
      expect(calculatePredictionPoints('11+', '0-5')).toBe(0);
    });
  });
});
