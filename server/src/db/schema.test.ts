import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { pool } from './index.js';
import { randomUUID } from 'crypto';

describe('Database schema constraints', () => {
  const matchId = randomUUID();
  const testMatchId = randomUUID();

  beforeAll(async () => {
    // Create test match
    await pool.query(
      'INSERT INTO matches (id, name, status) VALUES ($1, $2, $3)',
      [matchId, 'Test Match', 'live']
    );
  });

  afterAll(async () => {
    // Cleanup
    await pool.query('DELETE FROM balls WHERE match_id = $1', [matchId]);
    await pool.query('DELETE FROM matches WHERE id = $1', [matchId]);
    await pool.end();
  });

  it('enforces unique constraint on (match_id, seq) for balls', async () => {
    const seq = 1;
    const ballData = {
      id: randomUUID(),
      match_id: matchId,
      seq,
      cycle: 1,
      innings: 1,
      over: 1,
      ball_in_over: 1,
      batter: 'Test Batter',
      bowler: 'Test Bowler',
      runs: 0,
      extra_type: 'none',
      extra_runs: 0,
      is_legal: true,
      is_wicket: false,
    };

    // First insert should succeed
    await pool.query(
      `INSERT INTO balls (id, match_id, seq, cycle, innings, over, ball_in_over, batter, bowler, runs, extra_type, extra_runs, is_legal, is_wicket)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [
        ballData.id, ballData.match_id, ballData.seq, ballData.cycle, ballData.innings,
        ballData.over, ballData.ball_in_over, ballData.batter, ballData.bowler,
        ballData.runs, ballData.extra_type, ballData.extra_runs, ballData.is_legal, ballData.is_wicket
      ]
    );

    // Second insert with same (match_id, seq) should fail
    const ballData2 = { ...ballData, id: randomUUID() };
    await expect(
      pool.query(
        `INSERT INTO balls (id, match_id, seq, cycle, innings, over, ball_in_over, batter, bowler, runs, extra_type, extra_runs, is_legal, is_wicket)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
        [
          ballData2.id, ballData2.match_id, ballData2.seq, ballData2.cycle, ballData2.innings,
          ballData2.over, ballData2.ball_in_over, ballData2.batter, ballData2.bowler,
          ballData2.runs, ballData2.extra_type, ballData2.extra_runs, ballData2.is_legal, ballData2.is_wicket
        ]
      )
    ).rejects.toThrow(/duplicate key value violates unique constraint/);
  });
});