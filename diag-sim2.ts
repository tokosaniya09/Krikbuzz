import { createInitialState, generateNextBall } from '@krikbuzz/shared';

const NUM_OVERS = 100;
let oversDone = 0, cycles = 0;
while (oversDone < NUM_OVERS) {
  const cycleSeed = 42 + cycles * 1000;
  const state1 = createInitialState(`stats-${cycleSeed}`, cycleSeed);
  let s = state1;
  const overRuns1: number[] = [];
  let cur = 0, ballsInOver = 0, legal1 = 0, runs1 = 0;
  let complete = false;
  while (!complete) {
    const r = generateNextBall(s);
    if (!r) break;
    const { ball, nextState } = r;
    cur += ball.runs + ball.extraRuns;
    if (ball.isLegal) { ballsInOver++; legal1++; }
    if (ballsInOver === 6) { overRuns1.push(cur); cur = 0; ballsInOver = 0; }
    s = nextState;
    if (s.wickets >= 10 || s.isInningsComplete || legal1 >= 60) complete = true;
  }
  if (ballsInOver > 0 || cur > 0) overRuns1.push(cur);
  const inn1 = { runs: s.totalRuns, overs: overRuns1.length, legal: legal1 };
  const target = inn1.runs + 1;
  const state2 = createInitialState(`stats-${cycleSeed}-innings2`, cycleSeed + 1);
  s = state2;
  const overRuns2: number[] = [];
  cur = 0; ballsInOver = 0; legal2 = 0; complete = false;
  while (!complete) {
    const r = generateNextBall(s);
    if (!r) break;
    const { ball, nextState } = r;
    cur += ball.runs + ball.extraRuns;
    if (ball.isLegal) { ballsInOver++; legal2++; }
    if (ballsInOver === 6) { overRuns2.push(cur); cur = 0; ballsInOver = 0; }
    s = nextState;
    if ((target !== undefined && s.totalRuns >= target) || s.wickets >= 10 || s.isInningsComplete || legal2 >= 60) complete = true;
  }
  if (ballsInOver > 0 || cur > 0) overRuns2.push(cur);
  const inn2 = { runs: s.totalRuns, overs: overRuns2.length, legal: legal2 };
  console.log(`cycle ${cycles}: inn1 runs=${inn1.runs} overs=${inn1.overs} legal=${inn1.legal} | inn2 target=${target} runs=${inn2.runs} overs=${inn2.overs} legal=${inn2.legal} | cycle overs=${inn1.overs + inn2.overs}`);
  oversDone += inn1.overs + inn2.overs;
  cycles++;
  if (cycles >= 5) break;
}
