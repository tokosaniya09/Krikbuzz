import { describe, it, expect } from 'vitest';
import { computeScoreboard } from './scoreboard.js';
import { Ball, ExtraType, WicketType } from './index.js';

function createBall(overrides: Partial<Ball> = {}): Ball {
  return {
    id: '1',
    matchId: 'match-1',
    seq: 1,
    cycle: 1,
    innings: 1,
    over: 1,
    ballInOver: 1,
    batter: 'Batter A',
    bowler: 'Bowler X',
    runs: 0,
    extraType: 'none',
    extraRuns: 0,
    isLegal: true,
    isWicket: false,
    createdAt: new Date(),
    ...overrides,
  };
}

describe('computeScoreboard', () => {
  describe('empty balls', () => {
    it('returns zeroed scoreboard for empty array', () => {
      const result = computeScoreboard([]);
      expect(result).toEqual({
        runs: 0,
        wickets: 0,
        overs: '0.0',
        runRate: 0,
        batter: { name: 'TBD', runs: 0, balls: 0 },
        bowler: { name: 'TBD', overs: 0, runs: 0, wickets: 0 },
      });
    });
  });

  describe('normal legal balls', () => {
    it('counts runs, wickets, legal balls for single ball', () => {
      const balls = [createBall({ runs: 4, seq: 1 })];
      const result = computeScoreboard(balls);
      expect(result.runs).toBe(4);
      expect(result.wickets).toBe(0);
      expect(result.overs).toBe('0.1');
      expect(result.batter.runs).toBe(4);
      expect(result.batter.balls).toBe(1);
      expect(result.bowler.runs).toBe(4);
      expect(result.bowler.wickets).toBe(0);
    });

    it('counts multiple legal balls in same over', () => {
      const balls = [
        createBall({ seq: 1, runs: 1 }),
        createBall({ seq: 2, runs: 2, ballInOver: 2 }),
        createBall({ seq: 3, runs: 4, ballInOver: 3 }),
      ];
      const result = computeScoreboard(balls);
      expect(result.runs).toBe(7);
      expect(result.overs).toBe('0.3');
      expect(result.batter.balls).toBe(3);
    });

    it('formats overs correctly across over boundary', () => {
      const balls = Array.from({ length: 7 }, (_, i) =>
        createBall({ seq: i + 1, runs: 1, over: i < 6 ? 1 : 2, ballInOver: i < 6 ? i + 1 : 1 })
      );
      const result = computeScoreboard(balls);
      expect(result.overs).toBe('1.1'); // 7 legal balls = 1.1 overs
      expect(result.runs).toBe(7);
    });

    it('tracks batter stats correctly', () => {
      const balls = [
        createBall({ seq: 1, batter: 'Batter A', runs: 4 }),
        createBall({ seq: 2, batter: 'Batter A', runs: 1 }),
        createBall({ seq: 3, batter: 'Batter B', runs: 6 }),
      ];
      const result = computeScoreboard(balls);
      expect(result.batter.name).toBe('Batter B'); // latest batter
      expect(result.batter.runs).toBe(6);
      expect(result.batter.balls).toBe(1);
    });

    it('tracks bowler stats correctly', () => {
      const balls = [
        createBall({ seq: 1, bowler: 'Bowler X', runs: 4 }),
        createBall({ seq: 2, bowler: 'Bowler X', runs: 1 }),
        createBall({ seq: 3, bowler: 'Bowler Y', runs: 6 }),
      ];
      const result = computeScoreboard(balls);
      expect(result.bowler.name).toBe('Bowler Y'); // latest bowler
      expect(result.bowler.runs).toBe(6);
      expect(result.bowler.wickets).toBe(0);
    });
  });

  describe('wides', () => {
    it('adds wide runs to total but not to batter', () => {
      const balls = [
        createBall({ seq: 1, runs: 0, extraType: 'wide', extraRuns: 1, isLegal: false, ballInOver: 1 }),
      ];
      const result = computeScoreboard(balls);
      expect(result.runs).toBe(1);
      expect(result.wickets).toBe(0);
      expect(result.overs).toBe('0.0'); // wide is not legal
      expect(result.batter.runs).toBe(0); // no runs off bat
      expect(result.batter.balls).toBe(0); // no ball faced
      expect(result.bowler.runs).toBe(1); // bowler concedes
    });

    it('multiple wides in same over do not increment ball count', () => {
      const balls = [
        createBall({ seq: 1, extraType: 'wide', extraRuns: 1, isLegal: false, ballInOver: 1 }),
        createBall({ seq: 2, extraType: 'wide', extraRuns: 1, isLegal: false, ballInOver: 1 }),
        createBall({ seq: 3, runs: 1, isLegal: true, ballInOver: 1 }),
      ];
      const result = computeScoreboard(balls);
      expect(result.runs).toBe(3);
      expect(result.overs).toBe('0.1'); // only 1 legal ball
    });

    it('wide + boundary (4 wides) adds 5 runs', () => {
      const balls = [
        createBall({ seq: 1, extraType: 'wide', extraRuns: 5, isLegal: false, ballInOver: 1 }),
      ];
      const result = computeScoreboard(balls);
      expect(result.runs).toBe(5);
      expect(result.batter.runs).toBe(0);
      expect(result.bowler.runs).toBe(5);
    });
  });

  describe('no-balls', () => {
    it('adds no-ball runs to total but not to batter balls faced', () => {
      const balls = [
        createBall({ seq: 1, runs: 1, extraType: 'noball', extraRuns: 1, isLegal: false, ballInOver: 1 }),
      ];
      const result = computeScoreboard(balls);
      expect(result.runs).toBe(2); // 1 off bat + 1 extra
      expect(result.overs).toBe('0.0');
      expect(result.batter.runs).toBe(1);
      expect(result.batter.balls).toBe(0);
      expect(result.bowler.runs).toBe(2);
    });

    it('wicket on no-ball does not count as wicket', () => {
      const balls = [
        createBall({
          seq: 1,
          runs: 0,
          extraType: 'noball',
          extraRuns: 1,
          isLegal: false,
          isWicket: true,
          wicketType: 'caught',
          ballInOver: 1
        }),
      ];
      const result = computeScoreboard(balls);
      expect(result.runs).toBe(1); // 1 extra run
      expect(result.wickets).toBe(0); // wicket on no-ball doesn't count
      expect(result.bowler.wickets).toBe(0);
    });

    it('no-ball + runs off bat counts runs but not ball', () => {
      const balls = [
        createBall({ seq: 1, runs: 4, extraType: 'noball', extraRuns: 1, isLegal: false, ballInOver: 1 }),
      ];
      const result = computeScoreboard(balls);
      expect(result.runs).toBe(5); // 4 + 1
      expect(result.batter.runs).toBe(4);
      expect(result.batter.balls).toBe(0);
      expect(result.bowler.runs).toBe(5);
    });
  });

  describe('byes and legbyes', () => {
    it('byes add to total but not batter runs', () => {
      const balls = [
        createBall({ seq: 1, runs: 0, extraType: 'bye', extraRuns: 2, isLegal: true, ballInOver: 1 }),
      ];
      const result = computeScoreboard(balls);
      expect(result.runs).toBe(2);
      expect(result.overs).toBe('0.1');
      expect(result.batter.runs).toBe(0);
      expect(result.batter.balls).toBe(1);
      expect(result.bowler.runs).toBe(2);
    });

    it('legbyes add to total but not batter runs', () => {
      const balls = [
        createBall({ seq: 1, runs: 0, extraType: 'legbye', extraRuns: 3, isLegal: true, ballInOver: 1 }),
      ];
      const result = computeScoreboard(balls);
      expect(result.runs).toBe(3);
      expect(result.batter.runs).toBe(0);
      expect(result.batter.balls).toBe(1);
    });

    it('byes/legbyes are legal balls', () => {
      const balls = [
        createBall({ seq: 1, extraType: 'bye', extraRuns: 1, isLegal: true, ballInOver: 1 }),
        createBall({ seq: 2, extraType: 'legbye', extraRuns: 1, isLegal: true, ballInOver: 2 }),
      ];
      const result = computeScoreboard(balls);
      expect(result.overs).toBe('0.2');
      expect(result.batter.balls).toBe(2);
    });
  });

  describe('wickets', () => {
    it('counts wicket on legal ball', () => {
      const balls = [
        createBall({ seq: 1, runs: 0, isWicket: true, wicketType: 'bowled', ballInOver: 1 }),
      ];
      const result = computeScoreboard(balls);
      expect(result.wickets).toBe(1);
      expect(result.bowler.wickets).toBe(1);
    });

    it('does not count wicket on no-ball', () => {
      const balls = [
        createBall({ seq: 1, runs: 0, extraType: 'noball', extraRuns: 1, isLegal: false, isWicket: true, wicketType: 'caught', ballInOver: 1 }),
      ];
      const result = computeScoreboard(balls);
      expect(result.wickets).toBe(0);
      expect(result.bowler.wickets).toBe(0);
    });

    it('counts multiple wickets', () => {
      const balls = [
        createBall({ seq: 1, isWicket: true, wicketType: 'bowled', ballInOver: 1 }),
        createBall({ seq: 2, isWicket: true, wicketType: 'caught', ballInOver: 2 }),
        createBall({ seq: 3, isWicket: true, wicketType: 'lbw', ballInOver: 3 }),
      ];
      const result = computeScoreboard(balls);
      expect(result.wickets).toBe(3);
      expect(result.bowler.wickets).toBe(3);
    });
  });

  describe('6th legal ball boundary', () => {
    it('formats overs correctly at 6 legal balls', () => {
      const balls = Array.from({ length: 6 }, (_, i) =>
        createBall({ seq: i + 1, runs: 1, ballInOver: i + 1 })
      );
      const result = computeScoreboard(balls);
      expect(result.overs).toBe('1.0');
      expect(result.runRate).toBe(6.0); // 6 runs in 1 over = 6.0
    });

    it('formats overs correctly at 12 legal balls', () => {
      const balls = Array.from({ length: 12 }, (_, i) =>
        createBall({ seq: i + 1, runs: 1, over: i < 6 ? 1 : 2, ballInOver: (i % 6) + 1 })
      );
      const result = computeScoreboard(balls);
      expect(result.overs).toBe('2.0');
      expect(result.runRate).toBe(6.0);
    });
  });

  describe('innings ending mid-over', () => {
    it('handles incomplete over at end of innings', () => {
      // 4 legal balls in the over
      const balls = Array.from({ length: 4 }, (_, i) =>
        createBall({ seq: i + 1, runs: 2, ballInOver: i + 1 })
      );
      const result = computeScoreboard(balls);
      expect(result.overs).toBe('0.4');
      expect(result.runs).toBe(8);
      // Run rate: 8 runs / (4/6) overs = 12.0
      expect(result.runRate).toBe(12.0);
    });

    it('handles single ball innings', () => {
      const balls = [createBall({ seq: 1, runs: 6, ballInOver: 1 })];
      const result = computeScoreboard(balls);
      expect(result.overs).toBe('0.1');
      expect(result.runs).toBe(6);
      expect(result.runRate).toBe(36.0); // 6 * 6 = 36
    });
  });

  describe('bowler overs display', () => {
    it('shows bowler overs in X.Y format', () => {
      const balls = Array.from({ length: 8 }, (_, i) =>
        createBall({ seq: i + 1, runs: 1, bowler: 'Bowler X', over: i < 6 ? 1 : 2, ballInOver: (i % 6) + 1 })
      );
      const result = computeScoreboard(balls);
      // 8 legal balls = 1.2 overs for bowler
      expect(result.bowler.overs).toBe(1.2);
    });

    it('handles bowler with no legal balls', () => {
      const balls = [
        createBall({ seq: 1, bowler: 'Bowler X', extraType: 'wide', extraRuns: 1, isLegal: false, ballInOver: 1 }),
      ];
      const result = computeScoreboard(balls);
      expect(result.bowler.overs).toBe(0);
    });
  });

  describe('run rate edge cases', () => {
    it('handles zero overs (no legal balls)', () => {
      const balls = [
        createBall({ seq: 1, extraType: 'wide', extraRuns: 2, isLegal: false, ballInOver: 1 }),
        createBall({ seq: 2, extraType: 'noball', extraRuns: 1, isLegal: false, ballInOver: 1 }),
      ];
      const result = computeScoreboard(balls);
      expect(result.overs).toBe('0.0');
      expect(result.runs).toBe(3);
      // Run rate with 0 overs: runs * 6 / max(1, ballsInOver) where ballsInOver = 0
      // So runs * 6 / 1 = 18
      expect(result.runRate).toBe(18.0);
    });
  });

  describe('complex scenarios', () => {
    it('mixed extras and legal balls', () => {
      const balls = [
        createBall({ seq: 1, runs: 1, ballInOver: 1 }),           // legal, 1 run
        createBall({ seq: 2, extraType: 'wide', extraRuns: 1, isLegal: false, ballInOver: 1 }), // wide
        createBall({ seq: 3, runs: 4, ballInOver: 2 }),           // legal, 4 runs
        createBall({ seq: 4, extraType: 'noball', extraRuns: 1, runs: 2, isLegal: false, ballInOver: 2 }), // no-ball + 2
        createBall({ seq: 5, runs: 6, ballInOver: 3 }),           // legal, 6 runs
        createBall({ seq: 6, extraType: 'bye', extraRuns: 2, isLegal: true, ballInOver: 4 }), // bye
      ];
      const result = computeScoreboard(balls);
      // Runs: 1 + 1 + 4 + (2+1) + 6 + 2 = 17
      expect(result.runs).toBe(17);
      // Legal balls: 1, 3, 5, 6 = 4 legal balls
      expect(result.overs).toBe('0.4');
      // Wickets: 0
      expect(result.wickets).toBe(0);
    });

    it('multiple batters and bowlers', () => {
      const balls = [
        createBall({ seq: 1, batter: 'A', bowler: 'X', runs: 4, ballInOver: 1 }),
        createBall({ seq: 2, batter: 'A', bowler: 'X', runs: 1, ballInOver: 2 }),
        createBall({ seq: 3, batter: 'B', bowler: 'X', runs: 6, ballInOver: 3 }),
        createBall({ seq: 4, batter: 'B', bowler: 'Y', runs: 2, ballInOver: 4 }),
      ];
      const result = computeScoreboard(balls);
      expect(result.batter.name).toBe('B');
      expect(result.batter.runs).toBe(8); // 6 + 2
      expect(result.batter.balls).toBe(2);
      expect(result.bowler.name).toBe('Y');
      expect(result.bowler.runs).toBe(2);
    });
  });
});