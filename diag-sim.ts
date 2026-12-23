import { createInitialState, generateNextBall } from './shared/src/simulator.js';

function runOne(seed: number) {
  let s = createInitialState('diag', seed);
  const runsPerOver: number[] = [];
  let curOver = 0;
  let ballsInOver = 0;
  let legal = 0, wides = 0, noBalls = 0, totalRuns = 0;
  const seen: string[] = [];
  let guard = 0;
  while (!s.isMatchComplete && guard++ < 500) {
    const r = generateNextBall(s);
    if (!r) { console.log('null at', s.over, s.ballInOver, s.innings, s.totalRuns, s.isInningsComplete, s.inningsEndReason); break; }
    const { ball, nextState } = r;
    curOver += ball.runs + ball.extraRuns;
    if (ball.extraType === 'wide') wides++;
    if (ball.extraType === 'noball') noBalls++;
    if (ball.isLegal) { ballsInOver++; legal++; }
    if (ballsInOver === 6) { runsPerOver.push(curOver); curOver = 0; ballsInOver = 0; }
    if (nextState.innings !== s.innings) seen.push(`${s.innings}->${nextState.innings} after ${ball.seq} runs=${nextState.totalRuns} target=${nextState.targetRuns}`);
    s = nextState;
  }
  console.log(`seed ${seed}: legal=${legal} overs=${runsPerOver.length} total=${s.totalRuns} wides=${wides} nob=${noBalls} finalRuns=${s.totalRuns}`);
  console.log('  first 12 over runs:', runsPerOver.slice(0, 12).join(','));
  console.log('  over stats: min', Math.min(...runsPerOver), 'max', Math.max(...runsPerOver), 'avg', (runsPerOver.reduce((a,b)=>a+b,0)/runsPerOver.length).toFixed(2));
  console.log('  transitions:', seen.join(' | '));
}
runOne(42);
runOne(7);
