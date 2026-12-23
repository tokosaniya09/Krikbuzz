import { createInitialState, generateNextBall } from './shared/src/simulator.js';
import { createInitialState as createInitialState2, generateNextBall as generateNextBall2 } from '@krikbuzz/shared';

console.log("=== Source import ===");
let s = createInitialState('diag', 42);
for (let i = 0; i < 5; i++) {
  const r = generateNextBall(s);
  if (!r) break;
  const { ball, nextState } = r;
  console.log(`ball ${i}: runs=${ball.runs} extra=${ball.extraRuns} isLegal=${ball.isLegal} totalRuns(next)=${nextState.totalRuns}`);
  s = nextState;
}

console.log("\n=== Dist import (@krikbuzz/shared) ===");
let s2 = createInitialState2('diag', 42);
for (let i = 0; i < 5; i++) {
  const r = generateNextBall2(s2);
  if (!r) break;
  const { ball, nextState } = r;
  console.log(`ball ${i}: runs=${ball.runs} extra=${ball.extraRuns} isLegal=${ball.isLegal} totalRuns(next)=${nextState.totalRuns}`);
  s2 = nextState;
}
