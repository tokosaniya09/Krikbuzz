import { createInitialState, generateNextBall } from '@krikbuzz/shared';

const state = createInitialState('diag', 42);
let s = state;
for (let i = 0; i < 10; i++) {
  const r = generateNextBall(s);
  if (!r) break;
  const { ball, nextState } = r;
  console.log(`ball ${i}: runs=${ball.runs} extra=${ball.extraRuns} isLegal=${ball.isLegal} totalRuns(next)=${nextState.totalRuns} wkts=${nextState.wickets} inn=${nextState.innings} bInO=${nextState.ballInOver} over=${nextState.over} complete=${nextState.isInningsComplete}`);
  s = nextState;
}
