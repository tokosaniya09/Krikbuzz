import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { app } from '../index';

describe('Health endpoint', () => {
  it('GET /api/health returns { status: "ok" }', async () => {
    const response = await request(app).get('/api/health').expect(200);
    expect(response.body).toEqual({ status: 'ok' });
  });
});