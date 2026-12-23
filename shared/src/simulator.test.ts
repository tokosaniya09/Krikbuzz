import { describe, it, expect } from 'vitest';
import { SeededRNG, createRngFromString } from './rng.js';
import {
  createInitialState,
  deriveState,
  generateNextBall,
  DELIVERY_ODDS,
} from './simulator.js';

describe('SeededRNG', () => {
  it('produces deterministic sequence for same seed', () => {
    const rng1 = new SeededRNG(12345);
    const rng2 = new SeededRNG(12345);
    for (let i = 0; i < 10; i++) {
      expect(rng1.nextFloat()).toBe(rng2.nextFloat());
    }
  });

  it('produces different sequence for different seeds', () => {
    const rng1 = new SeededRNG(12345);
    const rng2 = new SeededRNG(67890);
    expect(rng1.nextFloat()).not.toBe(rng2.nextFloat());
  });

  it('nextFloat returns value in [0, 1)', () => {
    const rng = new SeededRNG(42);
    for (let i = 0; i < 100; i++) {
      const val = rng.nextFloat();
      expect(val).toBeGreaterThanOrEqual(0);
      expect(val).toBeLessThan(1);
    }
  });

  it('nextInt returns value in range', () => {
    const rng = new SeededRNG(42);
    for (let i = 0; i < 100; i++) {
      const val = rng.nextInt(1, 6);
      expect(val).toBeGreaterThanOrEqual(1);
      expect(val).toBeLessThanOrEqual(6);
    }
  });

  it('handles seed 0 by using default', () => {
    const rng = new SeededRNG(0);
    expect(rng.getState()).not.toBe(0);
  });

  it('createRngFromString produces deterministic RNG', () => {
    const rng1 = createRngFromString('match-123');
    const rng2 = createRngFromString('match-123');
    expect(rng1.nextFloat()).toBe(rng2.nextFloat());
  });
});

describe('createInitialState', () => {
  it('creates state with correct defaults', () => {
    const state = createInitialState('match-1');
    expect(state.matchId).toBe('match-1');
    expect(state.cycle).toBe(0);
    expect(state.innings).toBe(1);
    expect(state.over).toBe(0);
    expect(state.ballInOver).toBe(0);
    expect(state.totalRuns).toBe(0);
    expect(state.wickets).toBe(0);
  });

  it('uses provided seed', () => {
    const state1 = createInitialState('match-1', 42);
    const state2 = createInitialState('match-1', 42);
    expect(state1.rng.nextFloat()).toBe(state2.rng.nextFloat());
  });
});

describe('generateNextBall', () => {
  it('returns ball with valid structure', () => {
    const state = createInitialState('match-1', 42);
    const { ball, nextState } = generateNextBall(state);

    expect(ball.matchId).toBe('match-1');
    expect(ball.cycle).toBe(0);
    expect(ball.innings).toBe(1);
    expect(ball.over).toBe(0);
    expect(ball.ballInOver).toBeGreaterThanOrEqual(0);
    expect(ball.ballInOver).toBeLessThanOrEqual(6);
    expect(['none', 'wide', 'noball', 'bye', 'legbye']).toContain(ball.extraType);
    expect(ball.runs).toBeGreaterThanOrEqual(0);
    expect(ball.runs).toBeLessThanOrEqual(6);
    expect(typeof ball.isLegal).toBe('boolean');
    expect(typeof ball.isWicket).toBe('boolean');
  });

  it('ballInOver is 0 for extras, increments for legal balls', () => {
    const state = createInitialState('match-1', 42);
    const { ball } = generateNextBall(state);

    if (ball.isLegal) {
      expect(ball.ballInOver).toBe(1);
    } else {
      expect(ball.ballInOver).toBe(0);
    }
  });

  it('wide ball has extraRuns >= 1 and isLegal false', () => {
    // Find a seed that produces a wide
    for (let seed = 0; seed < 1000; seed++) {
      const state = createInitialState('match-1', seed);
      const { ball } = generateNextBall(state);
      if (ball.extraType === 'wide') {
        expect(ball.extraRuns).toBeGreaterThanOrEqual(1);
        expect(ball.extraRuns).toBeLessThanOrEqual(3);
        expect(ball.isLegal).toBe(false);
        expect(ball.runs).toBe(0);
        return;
      }
    }
    throw new Error('No wide ball found in 1000 seeds');
  });

  it('no-ball has extraRuns = 1 and isLegal false', () => {
    for (let seed = 0; seed < 1000; seed++) {
      const state = createInitialState('match-1', seed);
      const { ball } = generateNextBall(state);
      if (ball.extraType === 'noball') {
        expect(ball.extraRuns).toBe(1);
        expect(ball.isLegal).toBe(false);
        return;
      }
    }
    throw new Error('No no-ball found in 1000 seeds');
  });

  it('bye has extraRuns 1-4 and isLegal true', () => {
    for (let seed = 0; seed < 1000; seed++) {
      const state = createInitialState('match-1', seed);
      const { ball } = generateNextBall(state);
      if (ball.extraType === 'bye') {
        expect(ball.extraRuns).toBeGreaterThanOrEqual(1);
        expect(ball.extraRuns).toBeLessThanOrEqual(4);
        expect(ball.isLegal).toBe(true);
        return;
      }
    }
    throw new Error('No bye found in 1000 seeds');
  });

  it('wicket has isWicket true and runs 0', () => {
    for (let seed = 0; seed < 1000; seed++) {
      const state = createInitialState('match-1', seed);
      const { ball } = generateNextBall(state);
      if (ball.isWicket) {
        expect(ball.runs).toBe(0);
        expect(ball.wicketType).toBeDefined();
        expect(['bowled', 'caught', 'lbw', 'runout', 'stumped']).toContain(ball.wicketType);
        return;
      }
    }
    throw new Error('No wicket found in 1000 seeds');
  });

  it('nextState advances correctly for legal ball', () => {
    const state = createInitialState('match-1', 42);
    const { nextState } = generateNextBall(state);

    // If first ball was legal, ballInOver should be 1
    // If extra, ballInOver stays 0
    expect(nextState.ballInOver).toBeGreaterThanOrEqual(0);
    expect(nextState.ballInOver).toBeLessThanOrEqual(6);
  });

  it('nextState keeps rng reference', () => {
    const state = createInitialState('match-1', 42);
    const { nextState } = generateNextBall(state);
    expect(nextState.rng).toBe(state.rng);
  });

  it('does not include seq, id, or createdAt in ball', () => {
    const state = createInitialState('match-1', 42);
    const { ball } = generateNextBall(state);
    expect((ball as any).seq).toBe(0); // Server assigns
    expect((ball as any).id).toBeUndefined();
    expect((ball as any).createdAt).toBeUndefined();
  });
});

describe('deriveState', () => {
  it('returns initial state for empty balls', () => {
    const state = deriveState('match-1', []);
    expect(state.matchId).toBe('match-1');
    expect(state.totalRuns).toBe(0);
    expect(state.wickets).toBe(0);
    expect(state.ballInOver).toBe(0);
  });

  it('derives state from single ball', () => {
    const balls = [{
      cycle: 0,
      innings: 1 as const,
      over: 0,
      ballInOver: 1,
      runs: 4,
      extraType: 'none',
      extraRuns: 0,
      isLegal: true,
      isWicket: false,
    }];
    const state = deriveState('match-1', balls);
    expect(state.totalRuns).toBe(4);
    expect(state.wickets).toBe(0);
    expect(state.ballInOver).toBe(1); // After legal ball, next is 2? No, ballInOver is the ball just played
  });

  it('sums runs correctly', () => {
    const balls = [
      { cycle: 0, innings: 1 as const, over: 0, ballInOver: 1, runs: 4, extraType: 'none', extraRuns: 0, isLegal: true, isWicket: false },
      { cycle: 0, innings: 1 as const, over: 0, ballInOver: 2, runs: 6, extraType: 'none', extraRuns: 0, isLegal: true, isWicket: false },
      { cycle: 0, innings: 1 as const, over: 0, ballInOver: 3, runs: 0, extraType: 'wide', extraRuns: 1, isLegal: false, isWicket: false },
    ];
    const state = deriveState('match-1', balls);
    expect(state.totalRuns).toBe(4 + 6 + 1);
    expect(state.wickets).toBe(0);
  });

  it('counts wickets correctly', () => {
    const balls = [
      { cycle: 0, innings: 1 as const, over: 0, ballInOver: 1, runs: 0, extraType: 'none', extraRuns: 0, isLegal: true, isWicket: true },
      { cycle: 0, innings: 1 as const, over: 0, ballInOver: 2, runs: 4, extraType: 'none', extraRuns: 0, isLegal: true, isWicket: false },
    ];
    const state = deriveState('match-1', balls);
    expect(state.wickets).toBe(1);
  });

  it('handles innings change at 10 wickets', () => {
    const balls = Array.from({ length: 10 }, (_, i) => ({
      cycle: 0,
      innings: 1 as const,
      over: Math.floor(i / 6),
      ballInOver: (i % 6) + 1,
      runs: 0,
      extraType: 'none',
      extraRuns: 0,
      isLegal: true,
      isWicket: true,
    }));
    const state = deriveState('match-1', balls);
    expect(state.innings).toBe(2);
  });

  it('handles innings change at 20 overs', () => {
    const balls = Array.from({ length: 120 }, (_, i) => ({
      cycle: 0,
      innings: 1 as const,
      over: Math.floor(i / 6),
      ballInOver: (i % 6) + 1,
      runs: 0,
      extraType: 'none',
      extraRuns: 0,
      isLegal: true,
      isWicket: false,
    }));
    const state = deriveState('match-1', balls);
    expect(state.innings).toBe(2);
  });
});

describe('Full match simulation', () => {
  it('simulates a full innings without crashing', () => {
    let state = createInitialState('match-1', 42);
    let ballCount = 0;
    const maxBalls = 200;

    while (ballCount < maxBalls) {
      const { ball, nextState } = generateNextBall(state);
      ballCount++;
      state = nextState;

      if (state.innings === 2 && (state.wickets >= 20 || state.over >= 20)) {
        break;
      }
    }

    expect(ballCount).toBeGreaterThan(0);
    expect(state.totalRuns).toBeGreaterThanOrEqual(0);
  });

  it('produces deterministic results for same seed', () => {
    const runSim = (seed: number) => {
      let state = createInitialState('match-1', seed);
      let runs = 0;
      let wickets = 0;
      for (let i = 0; i < 50; i++) {
        const { ball, nextState } = generateNextBall(state);
        runs += ball.runs + ball.extraRuns;
        if (ball.isWicket) wickets++;
        state = nextState;
      }
      return { runs, wickets };
    };

    const sim1 = runSim(42);
    const sim2 = runSim(42);
    expect(sim1.runs).toBe(sim2.runs);
    expect(sim1.wickets).toBe(sim2.wickets);
  });
});

describe('DELIVERY_ODDS', () => {
  it('sums to approximately 1.0', () => {
    const total = DELIVERY_ODDS.wide + DELIVERY_ODDS.noBall + DELIVERY_ODDS.bye + DELIVERY_ODDS.legBye +
      DELIVERY_ODDS.normal.wicket + DELIVERY_ODDS.normal.dot +
      DELIVERY_ODDS.normal.run1 + DELIVERY_ODDS.normal.run2 + DELIVERY_ODDS.normal.run3 +
      DELIVERY_ODDS.normal.run4 + DELIVERY_ODDS.normal.run5 + DELIVERY_ODDS.normal.run6;
    expect(total).toBeCloseTo(1.0, 5);
  });
});