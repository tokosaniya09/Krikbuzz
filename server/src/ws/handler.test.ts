import { describe, it, expect, vi, beforeEach } from 'vitest';
import { sendMissedBalls } from './handler.js';
import { db } from '../db/index.js';
import { broadcastAdapter } from './broadcast.js';
import { computeScoreboard, Ball, WSBall } from '@krikbuzz/shared';

// Mock DB and broadcast
vi.mock('../db/index', () => ({
  db: {
    select: vi.fn(),
  },
  schema: { balls: {} as any }
}));

vi.mock('./broadcast', () => ({
  broadcastAdapter: {
    addClient: vi.fn(),
    findClient: vi.fn(),
    removeClient: vi.fn(),
    removeReplayingClient: vi.fn(),
    setReplayingClient: vi.fn(),
    drainBufferedMessagesAndTransition: vi.fn(),
  },
  WS_REPLAY_CHUNK: 10,
  WS_REPLAY_MAX: 100,
}));

describe('handler replay tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('resyncs when client is too far behind (since > newest seq)', async () => {
    const ws = { send: vi.fn(), readyState: 1 } as any;

    (db.select as any).mockReturnValue({
      from: () => ({
        where: () => ({
          orderBy: () => ({
            limit: () => Promise.resolve([{ seq: 5 }])
          })
        })
      })
    });

    await sendMissedBalls(ws, 'm1', 10);

    expect(ws.send).toHaveBeenCalledWith(JSON.stringify({ type: 'resync' }));
  });

  it('resyncs when missed count > WS_REPLAY_MAX', async () => {
    const ws = { send: vi.fn(), readyState: 1 } as any;

    let callCount = 0;
    (db.select as any).mockImplementation(() => ({
      from: () => {
        callCount++;
        if (callCount === 1) {
          return {
            where: () => ({
              orderBy: () => ({
                limit: () => Promise.resolve([{ seq: 200 }])
              })
            })
          };
        } else {
          return {
            where: () => Promise.resolve([{ c: 101 }])
          };
        }
      }
    }));

    await sendMissedBalls(ws, 'm1', 10);

    expect(ws.send).toHaveBeenCalledWith(JSON.stringify({ type: 'resync' }));
  });

  it('reconnect with since=N in the middle of an innings & replayed ball equals live ball structure', async () => {
    const ws = { send: vi.fn(), readyState: 1 } as any;

    const missedBall = {
      id: 'b15', matchId: 'm1', seq: 15, cycle: 1, innings: 1, over: 2, ballInOver: 3,
      batter: 'Player A', bowler: 'Player B', runs: 4, extraType: null, extraRuns: 0,
      isLegal: true, isWicket: false, wicketType: null, commentary: 'Four!', createdAt: '2026-12-25T00:00:00Z'
    };

    let callCount = 0;
    (db.select as any).mockImplementation(() => ({
      from: () => {
        callCount++;
        if (callCount === 1) {
          return { where: () => ({ orderBy: () => ({ limit: () => Promise.resolve([{ seq: 20 }]) }) }) };
        } else if (callCount === 2) {
          return { where: () => Promise.resolve([{ c: 1 }]) };
        } else if (callCount === 3) {
          return { where: () => ({ orderBy: () => ({ limit: () => Promise.resolve([missedBall]) }) }) };
        } else if (callCount === 4) {
          return { where: () => ({ orderBy: () => Promise.resolve([]) }) }; // seed balls
        } else {
          return { where: () => ({ orderBy: () => ({ limit: () => Promise.resolve([]) }) }) }; // empty next chunk
        }
      }
    }));

    const onComplete = vi.fn();
    await sendMissedBalls(ws, 'm1', 10, onComplete);

    expect(ws.send).toHaveBeenCalledTimes(1);
    const sentMsg: WSBall = JSON.parse(ws.send.mock.calls[0][0]);

    const expectedScoreboard = computeScoreboard([
      { ...missedBall, innings: 1, commentary: 'Four!', createdAt: new Date(missedBall.createdAt) }
    ] as unknown as Ball[]);

    expect(sentMsg.type).toBe('ball');
    expect(sentMsg.seq).toBe(15);
    expect(sentMsg.scoreboard).toEqual(expectedScoreboard);
    expect(onComplete).toHaveBeenCalled();
  });

  it('resets scoreboard accumulator between innings and between cycles during replay', async () => {
    const ws = { send: vi.fn(), readyState: 1 } as any;

    const ball1 = { id: 'b1', matchId: 'm1', seq: 11, cycle: 1, innings: 1, over: 1, ballInOver: 1, batter: 'A', bowler: 'B', runs: 6, extraType: null, extraRuns: 0, isLegal: true, isWicket: false, wicketType: null, createdAt: '2026-12-25T00:00:00Z' };
    const ball2 = { id: 'b2', matchId: 'm1', seq: 20, cycle: 1, innings: 2, over: 0, ballInOver: 1, batter: 'C', bowler: 'D', runs: 4, extraType: null, extraRuns: 0, isLegal: true, isWicket: false, wicketType: null, createdAt: '2026-12-25T00:00:00Z' };
    const ball3 = { id: 'b3', matchId: 'm1', seq: 25, cycle: 2, innings: 1, over: 0, ballInOver: 1, batter: 'E', bowler: 'F', runs: 2, extraType: null, extraRuns: 0, isLegal: true, isWicket: false, wicketType: null, createdAt: '2026-12-25T00:00:00Z' };

    let callCount = 0;
    (db.select as any).mockImplementation(() => ({
      from: () => {
        callCount++;
        if (callCount === 1) {
          return { where: () => ({ orderBy: () => ({ limit: () => Promise.resolve([{ seq: 30 }]) }) }) };
        } else if (callCount === 2) {
          return { where: () => Promise.resolve([{ c: 3 }]) };
        } else if (callCount === 3) {
          return { where: () => ({ orderBy: () => ({ limit: () => Promise.resolve([ball1, ball2, ball3]) }) }) };
        } else if (callCount >= 4 && callCount <= 6) {
          return { where: () => ({ orderBy: () => Promise.resolve([]) }) }; // seed balls for each
        } else {
          return { where: () => ({ orderBy: () => ({ limit: () => Promise.resolve([]) }) }) };
        }
      }
    }));

    await sendMissedBalls(ws, 'm1', 10);

    expect(ws.send).toHaveBeenCalledTimes(3);

    const msg1: WSBall = JSON.parse(ws.send.mock.calls[0][0]);
    const msg2: WSBall = JSON.parse(ws.send.mock.calls[1][0]);
    const msg3: WSBall = JSON.parse(ws.send.mock.calls[2][0]);

    expect(msg1.scoreboard.runs).toBe(6);
    expect(msg2.scoreboard.runs).toBe(4);
    expect(msg3.scoreboard.runs).toBe(2);
  });

  it('handles a ball committed between registration and replay query correctly', async () => {
    const ws = { send: vi.fn(), readyState: 1 } as any;

    const ball11 = { id: 'b11', matchId: 'm1', seq: 11, cycle: 1, innings: 1, over: 1, ballInOver: 1, batter: 'A', bowler: 'B', runs: 1, extraType: null, extraRuns: 0, isLegal: true, isWicket: false, wicketType: null, createdAt: '2026-12-25T00:00:00Z' };

    let callCount = 0;
    (db.select as any).mockImplementation(() => ({
      from: () => {
        callCount++;
        if (callCount === 1) {
          return { where: () => ({ orderBy: () => ({ limit: () => Promise.resolve([{ seq: 10 }]) }) }) };
        } else if (callCount === 2) {
          return { where: () => Promise.resolve([{ c: 0 }]) };
        } else if (callCount === 3) {
          return { where: () => ({ orderBy: () => ({ limit: () => Promise.resolve([ball11]) }) }) };
        } else if (callCount === 4) {
          return { where: () => ({ orderBy: () => Promise.resolve([]) }) };
        } else {
          return { where: () => ({ orderBy: () => ({ limit: () => Promise.resolve([]) }) }) };
        }
      }
    }));

    await sendMissedBalls(ws, 'm1', 10);

    expect(ws.send).toHaveBeenCalledWith(expect.stringContaining('"seq":11'));
  });

  it('cleans up replay state on DB failure during replay', async () => {
    const ws = { send: vi.fn(), close: vi.fn(), readyState: 1 } as any;

    let callCount = 0;
    (db.select as any).mockImplementation(() => ({
      from: () => {
        callCount++;
        if (callCount === 1) {
          return { where: () => ({ orderBy: () => ({ limit: () => Promise.resolve([{ seq: 20 }]) }) }) };
        } else if (callCount === 2) {
          return { where: () => Promise.resolve([{ c: 1 }]) };
        } else {
          return { where: () => ({ orderBy: () => ({ limit: () => Promise.reject(new Error('DB failure')) }) }) };
        }
      }
    }));

    (broadcastAdapter.findClient as any).mockReturnValue({ isReplaying: true });

    await sendMissedBalls(ws, 'm1', 10);

    expect(broadcastAdapter.findClient).toHaveBeenCalledWith(ws);
    expect(ws.close).toHaveBeenCalledWith(1011, 'replay error');
  });
});
