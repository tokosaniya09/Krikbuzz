import { createInitialState, generateNextBall, deriveState } from './shared/src/simulator.js';

const state = createInitialState('debug', 42);
let currentState = state;
let seq = 0;
const balls: any[] = [];
let inn1Legal = 0;

while (!currentState.isMatchComplete && seq < 500) {
  const result = generateNextBall(currentState);
  if (!result) break;
  const { ball, nextState } = result;
  balls.push({ ...ball, seq: seq++ });
  if (ball.innings === 1 && ball.isLegal) inn1Legal++;
  currentState = nextState;
  if (seq % 60 === 0 || currentState.innings === 2) {
    console.log(`seq=${seq} cycle=${currentState.cycle} inn=${currentState.innings} over=${currentState.over} bInOver=${currentState.ballInOver} runs=${currentState.totalRuns} wkts=${currentState.wickets} innComp=${currentState.isInningsComplete} matchComp=${currentState.isMatchComplete} reason=${currentState.inningsEndReason} target=${currentState.targetRuns}`);
  }
}
console.log('---');
console.log('Final: isMatchComplete=', currentState.isMatchComplete, 'isInningsComplete=', currentState.isInningsComplete, 'innings=', currentState.innings, 'cycle=', currentState.cycle, 'reason=', currentState.inningsEndReason);
console.log('inn1Legal=', inn1Legal, 'totalBalls=', balls.length);

const derived = deriveState('debug', balls.filter(b => b.innings === 1), 0, 1, null, 42);
console.log('Derived from inn1 balls only: innings=', derived.innings, 'over=', derived.over, 'bInOver=', derived.ballInOver, 'runs=', derived.totalRuns, 'wkts=', derived.wickets);
console.log('Live at that point (if still inn1): innings=', currentState.innings, 'over=', currentState.over, 'bInOver=', currentState.ballInOver, 'runs=', currentState.totalRuns, 'wkts=', currentState.wickets);
