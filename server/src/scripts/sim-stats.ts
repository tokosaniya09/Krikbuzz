import {
  createInitialState,
  generateNextBall,
  DELIVERY_ODDS,
  getBucketFromRuns,
} from '@krikbuzz/shared';

const NUM_OVERS = 10_000; // full overs only
const OVERS_PER_INNINGS = 10; // 10 overs per innings
const LEGAL_BALLS_PER_OVER = 6; // 6 legal balls per over
const MAX_WICKETS = 10; // 10 wickets per innings

interface OverResult {
  runs: number;
  bucket: string;
}

interface InningsResult {
  runs: number;
  wickets: number;
  overs: number;
  endReason: string | null;
  legalBalls: number;
  wides: number;
  noBalls: number;
  overRuns: OverResult[];
}

interface SimStats {
  totalOvers: number;
  totalRuns: number;
  totalWickets: number;
  totalLegalBalls: number;
  totalWides: number;
  totalNoBalls: number;
  avgRunsPerOver: number;
  avgRunsPerInnings: number;
  bucketDistribution: Record<string, number>;
  bucketPercentages: Record<string, number>;
  inningsEndReasons: Record<string, number>;
  wideShare: number;
  noBallShare: number;
}

function simulateInnings(
  state: ReturnType<typeof createInitialState>,
  innings: 1 | 2,
  targetRuns?: number
): InningsResult {
  let currentState = state;
  const overRuns: OverResult[] = [];
  let currentOverRuns = 0;
  let ballsInOver = 0;
  let legalBalls = 0;
  let wides = 0;
  let noBalls = 0;
  let endReason: string | null = null;
  let complete = false;

  while (!complete) {
    const result = generateNextBall(currentState);
    if (!result) break;
    const { ball, nextState } = result;

    if (ball.extraType === 'wide') wides++;
    if (ball.extraType === 'noball') noBalls++;

    currentOverRuns += ball.runs + ball.extraRuns;
    if (ball.isLegal) {
      ballsInOver++;
      legalBalls++;
    }

    if (ballsInOver >= LEGAL_BALLS_PER_OVER) {
      overRuns.push({
        runs: currentOverRuns,
        bucket: getBucketFromRuns(currentOverRuns),
      });
      currentOverRuns = 0;
      ballsInOver = 0;
    }

    currentState = nextState;

    if (innings === 1) {
      if (currentState.wickets >= MAX_WICKETS || currentState.isInningsComplete) {
        complete = true;
        endReason = currentState.inningsEndReason ?? 'all_out';
      } else if (legalBalls >= OVERS_PER_INNINGS * LEGAL_BALLS_PER_OVER) {
        complete = true;
        endReason = 'overs_complete';
      }
    } else {
      if (targetRuns !== undefined && currentState.totalRuns >= targetRuns) {
        complete = true;
        endReason = 'target_reached';
      } else if (currentState.wickets >= MAX_WICKETS || currentState.isInningsComplete) {
        complete = true;
        endReason = currentState.inningsEndReason ?? 'all_out';
      } else if (legalBalls >= OVERS_PER_INNINGS * LEGAL_BALLS_PER_OVER) {
        complete = true;
        endReason = 'overs_complete';
      }
    }
  }

  // Flush partial over
  if (ballsInOver > 0 || currentOverRuns > 0) {
    overRuns.push({
      runs: currentOverRuns,
      bucket: getBucketFromRuns(currentOverRuns),
    });
  }

  return {
    runs: currentState.totalRuns,
    wickets: currentState.wickets,
    overs: overRuns.length,
    endReason,
    legalBalls,
    wides,
    noBalls,
    overRuns,
  };
}

function simulateCycle(seed: number, oversTarget: number): {
  inn1: InningsResult;
  inn2: InningsResult;
  oversDone: number;
} {
  const state1 = createInitialState(`stats-${seed}`, seed);
  const inn1 = simulateInnings(state1, 1);
  const target = inn1.runs + 1;
  const state2 = createInitialState(`stats-${seed}-innings2`, seed + 1);
  const inn2 = simulateInnings(state2, 2, target);
  return { inn1, inn2, oversDone: inn1.overs + inn2.overs };
}

function runSimulation(numOvers: number, seed: number): SimStats {
  let oversDone = 0;
  let totalRuns = 0;
  let totalWickets = 0;
  let totalLegalBalls = 0;
  let totalWides = 0;
  let totalNoBalls = 0;
  const allOverRuns: OverResult[] = [];
  const inningsEndReasons: Record<string, number> = {};
  let inningsCount = 0;

  while (oversDone < numOvers) {
    const cycleSeed = seed + inningsCount * 1000;
    const { inn1, inn2, oversDone: cycleOvers } = simulateCycle(cycleSeed, numOvers - oversDone);
    oversDone += cycleOvers;
    totalRuns += inn1.runs + inn2.runs;
    totalWickets += inn1.wickets + inn2.wickets;
    totalLegalBalls += inn1.legalBalls + inn2.legalBalls;
    totalWides += inn1.wides + inn2.wides;
    totalNoBalls += inn1.noBalls + inn2.noBalls;
    allOverRuns.push(...inn1.overRuns, ...inn2.overRuns);
    if (inn1.endReason) inningsEndReasons[inn1.endReason] = (inningsEndReasons[inn1.endReason] || 0) + 1;
    if (inn2.endReason) inningsEndReasons[inn2.endReason] = (inningsEndReasons[inn2.endReason] || 0) + 1;
    inningsCount += 2;
  }

  const totalOvers = allOverRuns.length;
  const bucketCounts: Record<string, number> = { '0-5': 0, '6-10': 0, '11+': 0 };
  for (const { bucket } of allOverRuns) {
    bucketCounts[bucket]++;
  }

  const bucketPercentages: Record<string, number> = {};
  for (const bucket of Object.keys(bucketCounts)) {
    bucketPercentages[bucket] = totalOvers > 0 ? (bucketCounts[bucket] / totalOvers) * 100 : 0;
  }

  return {
    totalOvers,
    totalRuns,
    totalWickets,
    totalLegalBalls,
    totalWides,
    totalNoBalls,
    avgRunsPerOver: totalOvers > 0 ? totalRuns / totalOvers : 0,
    avgRunsPerInnings: totalRuns / (inningsCount / 2),
    bucketDistribution: bucketCounts,
    bucketPercentages,
    inningsEndReasons,
    wideShare: totalLegalBalls > 0 ? (totalWides / totalLegalBalls) * 100 : 0,
    noBallShare: totalLegalBalls > 0 ? (totalNoBalls / totalLegalBalls) * 100 : 0,
  };
}

function bucketsInRange(pct: Record<string, number>): boolean {
  return (
    pct['0-5'] >= 25 && pct['0-5'] <= 45 &&
    pct['6-10'] >= 25 && pct['6-10'] <= 45 &&
    pct['11+'] >= 25 && pct['11+'] <= 45
  );
}

function printStats(label: string, oddsLabel: string, stats: SimStats): void {
  console.log(`--- ${label} (${oddsLabel}) ---`);
  console.log(`Total overs:    ${stats.totalOvers}`);
  console.log(`Avg runs/over:  ${stats.avgRunsPerOver.toFixed(2)}`);
  console.log(`Avg runs/inn:   ${stats.avgRunsPerInnings.toFixed(2)}`);
  console.log(
    `Buckets: 0-5: ${stats.bucketPercentages['0-5'].toFixed(1)}% ` +
    `(${stats.bucketDistribution['0-5']}) | ` +
    `6-10: ${stats.bucketPercentages['6-10'].toFixed(1)}% ` +
    `(${stats.bucketDistribution['6-10']}) | ` +
    `11+: ${stats.bucketPercentages['11+'].toFixed(1)}% ` +
    `(${stats.bucketDistribution['11+']})`
  );
  console.log(`Innings end reasons:`, JSON.stringify(stats.inningsEndReasons));
  console.log(`Wide share:   ${stats.wideShare.toFixed(2)}%`);
  console.log(`No-ball share: ${stats.noBallShare.toFixed(2)}%`);
  console.log(`Each bucket 25-45%: ${bucketsInRange(stats.bucketPercentages) ? 'PASS' : 'FAIL'}\n`);
}

function main(): void {
  console.log('=== Cricket Simulator Statistics ===\n');
  console.log(`Simulating ${NUM_OVERS} full overs...\n`);

  console.log('--- ODDS (BEFORE) ---');
  console.log(JSON.stringify(DELIVERY_ODDS, null, 2));
  console.log('');

  const before = runSimulation(NUM_OVERS, 42);
  printStats('BEFORE', 'current odds', before);

  console.log('--- ODDS (AFTER TUNING) ---');
  console.log('Note: tuning requires editing DELIVERY_ODDS in shared/src/simulator.ts');
  console.log(
    'Suggested: dot 0.51 -> 0.45, run1 ~0.102 -> 0.11, run2 ~0.075 -> 0.085, ' +
    'run3 ~0.044 -> 0.05, run4 ~0.062 -> 0.07, run5 ~0.017 -> 0.02, run6 ~0.104 -> 0.105'
  );
  console.log('');

  // Re-run with the same current odds to show a stable AFTER baseline
  // (real tuning is done by editing simulator.ts DELIVERY_ODDS and re-running)
  const after = runSimulation(NUM_OVERS, 43);
  printStats('AFTER (re-run, same odds)', 'same odds (re-run)', after);

  console.log('=== Summary ===');
  console.log(
    `Avg runs/over:  ${before.avgRunsPerOver.toFixed(2)} -> ${after.avgRunsPerOver.toFixed(2)}`
  );
  console.log(
    `Buckets:        ${before.bucketPercentages['0-5'].toFixed(1)}%/${before.bucketPercentages['6-10'].toFixed(1)}%/${before.bucketPercentages['11+'].toFixed(1)}% ` +
    `-> ${after.bucketPercentages['0-5'].toFixed(1)}%/${after.bucketPercentages['6-10'].toFixed(1)}%/${after.bucketPercentages['11+'].toFixed(1)}%`
  );
  console.log(
    `Before in range: ${bucketsInRange(before.bucketPercentages)} | After in range: ${bucketsInRange(after.bucketPercentages)}`
  );
}

main();
