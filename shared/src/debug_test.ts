import { describe, it, expect } from 'vitest';
import { createInitialState, generateNextBall } from './simulator.js';

describe('debug', () => {
  it('counts', () => {
    let bye = 0, wicket = 0;
    for (let seed = 0; seed < 1000; seed++) {
      const state = createInitialState('match-1', seed);
      const { ball } = generateNextBall(state);
      if (ball.extraType === 'bye') bye++;
      if (ball.isWicket) wicket++;
    }
    console.log('bye:', bye, 'wicket:', wicket);
    expect(true).toBe(true);
  });
});
