import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import { db, schema, pool } from '../db/index.js';
import { eq, and } from 'drizzle-orm';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { env } from '../utils/env.js';
import chatRouter from './chat.js';
import askRouter from './ask.js';
import { Simulator } from '../simulator/scheduler.js';

const TEST_USER = {
  email: 'chatask@example.com',
  password: 'password123',
  name: 'ChatAsk User',
};

const ADMIN_USER = {
  email: 'chatask-admin@example.com',
  password: 'adminpass123',
  name: 'ChatAsk Admin',
};

const MATCH_IDS = ['chatask-test', 'chatask-ask-test', 'chatask-no-match'];

let fanToken: string;
let adminToken: string;

const app = express();
app.use(express.json());
app.use('/api/matches', chatRouter);
app.use('/api/matches', askRouter);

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
    await db.delete(schema.chatMessages).where(eq(schema.chatMessages.matchId, id));
    await db.delete(schema.matches).where(eq(schema.matches.id, id));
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
  const adminUser = await createUser(ADMIN_USER, 'admin');
  adminToken = generateTestToken(adminUser);
  const fanUser = await createUser(TEST_USER);
  fanToken = generateTestToken(fanUser);
  await db.insert(schema.matches).values({ id: 'chatask-test', name: 'Chat Ask Test', status: 'live' }).onConflictDoNothing();
  await db.insert(schema.matches).values({ id: 'chatask-ask-test', name: 'Chat Ask Ask Test', status: 'live' }).onConflictDoNothing();
  await db.insert(schema.matches).values({ id: 'chatask-no-match', name: 'No Match', status: 'live' }).onConflictDoNothing();
});

describe('GET /api/matches/:id/chat', () => {
  it('returns empty messages for a match with no chat', async () => {
    const res = await request(app)
      .get('/api/matches/chatask-test/chat')
      .expect(200);
    expect(res.body.messages).toEqual([]);
  });

  it('returns previously posted chat messages', async () => {
    const fanUser = await db.select().from(schema.users).where(eq(schema.users.email, TEST_USER.email)).limit(1);
    await db.insert(schema.chatMessages).values({
      id: crypto.randomUUID(),
      matchId: 'chatask-test',
      userId: fanUser[0].id,
      text: 'Hello cricket!',
      createdAt: new Date(),
    });

    const res = await request(app)
      .get('/api/matches/chatask-test/chat')
      .expect(200);
    expect(res.body.messages.length).toBeGreaterThanOrEqual(1);
    expect(res.body.messages[0].text).toBe('Hello cricket!');
  });

});

describe('POST /api/matches/:id/chat', () => {
  it('returns 401 for missing token', async () => {
    await request(app)
      .post('/api/matches/chatask-test/chat')
      .send({ text: 'Hello' })
      .expect(401);
  });

  it('returns 400 for empty text', async () => {
    await request(app)
      .post('/api/matches/chatask-test/chat')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: '' })
      .expect(400);
  });

  it('returns 201 for valid chat message from fan', async () => {
    const res = await request(app)
      .post('/api/matches/chatask-test/chat')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: 'Great over!' })
      .expect(201);
    expect(res.body.message.text).toBe('Great over!');
    expect(res.body.message.userId).toBeDefined();
  });

  it('returns 201 for valid chat message from admin', async () => {
    const res = await request(app)
      .post('/api/matches/chatask-test/chat')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ text: 'Admin message' })
      .expect(201);
    expect(res.body.message.text).toBe('Admin message');
  });

});

describe('GET /api/matches/:id/ask', () => {
  it('returns 401 for missing token', async () => {
    await request(app)
      .get('/api/matches/chatask-ask-test/ask')
      .expect(401);
  });

  it('returns answer for fan user', async () => {
    const res = await request(app)
      .get('/api/matches/chatask-ask-test/ask')
      .set('Authorization', `Bearer ${fanToken}`)
      .expect(200);
    expect(res.body.success).toBe(true);
    expect(res.body.answer).toBeDefined();
  });

  it('returns answer for admin user', async () => {
    const res = await request(app)
      .get('/api/matches/chatask-ask-test/ask')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(res.body.success).toBe(true);
    expect(res.body.answer).toContain('chatask-ask-test');
  });

  it('returns 404 for nonexistent match', async () => {
    await request(app)
      .get('/api/matches/nonexistent-match/ask')
      .set('Authorization', `Bearer ${fanToken}`)
      .expect(404);
  });
});

describe('POST /api/matches/:id/ask', () => {
  it('returns 401 for missing token', async () => {
    await request(app)
      .post('/api/matches/chatask-ask-test/ask')
      .send({ question: 'Who is batting?' })
      .expect(401);
  });

  it('returns 400 for empty question', async () => {
    await request(app)
      .post('/api/matches/chatask-ask-test/ask')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ question: '' })
      .expect(400);
  });

  it('returns answer for valid question from fan', async () => {
    const res = await request(app)
      .post('/api/matches/chatask-ask-test/ask')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ question: 'How many runs?' })
      .expect(201);
    expect(res.body.success).toBe(true);
    expect(res.body.answer).toBeDefined();
  });

  it('persists question and answer in chat_messages', async () => {
    const fanUser = await db.select().from(schema.users).where(eq(schema.users.email, TEST_USER.email)).limit(1);
    await request(app)
      .post('/api/matches/chatask-ask-test/ask')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ question: 'Current score?' })
      .expect(201);

    const messages = await db.select().from(schema.chatMessages)
      .where(and(
        eq(schema.chatMessages.matchId, 'chatask-ask-test'),
        eq(schema.chatMessages.userId, fanUser[0].id),
      ));
    expect(messages.length).toBeGreaterThanOrEqual(1);
    const last = messages[messages.length - 1];
    expect(last.question).toBe('Current score?');
    expect(last.answer).toBeDefined();
  });

  it('returns 404 for nonexistent match', async () => {
    await request(app)
      .post('/api/matches/nonexistent-match-xyz/ask')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ question: 'Hello?' })
      .expect(404);
  });
});
