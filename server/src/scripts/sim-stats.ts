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

// Odds before tuning (the previous flat config).
const BEFORE_ODDS = {
  wide: 0.04,
  noBall: 0.01,
  bye: 0.01,
  legBye: 0.01,
  normalWicket: 0.08,
  normalDot: 0.40,
  normalRun1: 0.18,
  normalRun2: 0.10,
  normalRun3: 0.02,
  normalRun4: 0.10,
  normalRun5: 0.01,
  normalRun6: 0.04,
} as const;

interface OverResult {
  runs: number;
  bucket: string;
}

interface SimStats {
  totalOvers: number;
  totalRuns: number;
  totalWickets: number;
  totalInnings: number;
  totalLegalBalls: number;
  totalWides: number;
  totalNoBalls: number;
  avgRunsPerOver: number;
  avgRunsPerInnings: number;
  avgWicketsPerInnings: number;
  bucketDistribution: Record<string, number>;
  bucketPercentages: Record<string, number>;
  inningsEndReasons: Record<string, number>;
  wideShare: number;
  noBallShare: number;
}

/**
 * Simulate a continuous match across innings and cycles, counting exactly
 * `numOvers` full overs. The match state flows c1 i1 -> c1 i2 -> c2 i1 ...
 * through the shared applyBall transition. Only completed 6-legal-ball overs
 * are counted (partial overs at innings/cycle boundaries are discarded).
 */
function simulateContinuousOvers(
  numOvers: number,
  seed: number,
  odds: typeof DELIVERY_ODDS
): SimStats {
  let state = createInitialState(`stats-${seed}`, seed);
  let oversDone = 0;
  let totalRuns = 0;
  let totalWickets = 0;
  let totalInnings = 0;
  let totalLegalBalls = 0;
  let totalWides = 0;
  let totalNoBalls = 0;
  const allOverRuns: OverResult[] = [];
  const inningsEndReasons: Record<string, number> = {};

  let ballsInCurrentOver = 0;
  let currentOverRuns = 0;
  let cycleSeed = seed;

  while (oversDone < numOvers) {
    const result = generateNextBall(state, odds);
    if (!result) {
      // Innings 2 complete -> start next cycle, innings 1.
      cycleSeed++;
      state = createInitialState(`stats-${cycleSeed}`, cycleSeed);
      ballsInCurrentOver = 0;
      currentOverRuns = 0;
      continue;
    }
    const { ball, nextState } = result;
    const prevState = state;

    if (ball.extraType === 'wide') totalWides++;
    if (ball.extraType === 'noball') totalNoBalls++;

    currentOverRuns += ball.runs + ball.extraRuns;
    if (ball.isLegal) {
      ballsInCurrentOver++;
      totalLegalBalls++;
    }

    const inningsWickets = prevState.wickets + (ball.isWicket ? 1 : 0);

    // Detect innings 1 -> innings 2 boundary
    if (prevState.innings === 1 && nextState.innings === 2) {
      totalInnings++;
      totalWickets += inningsWickets;
      const reason = inningsWickets >= MAX_WICKETS ? 'all_out' : 'overs_complete';
      inningsEndReasons[reason] = (inningsEndReasons[reason] || 0) + 1;
      // Discard partial over at innings boundary
      ballsInCurrentOver = 0;
      currentOverRuns = 0;
    }

    // Detect innings 2 -> match complete -> next cycle
    if (prevState.innings === 2 && nextState.isMatchComplete) {
      totalInnings++;
      totalWickets += inningsWickets;
      const target = prevState.targetRuns;
      const inn2Total = prevState.totalRuns + ball.runs + ball.extraRuns;
      let reason: string;
      if (target !== null && inn2Total >= target) {
        reason = 'target_reached';
      } else if (inningsWickets >= MAX_WICKETS) {
        reason = 'all_out';
      } else {
        reason = 'overs_complete';
      }
      inningsEndReasons[reason] = (inningsEndReasons[reason] || 0) + 1;
      // Start next cycle, innings 1
      cycleSeed++;
      state = createInitialState(`stats-${cycleSeed}`, cycleSeed);
      ballsInCurrentOver = 0;
      currentOverRuns = 0;
      continue;
    }

    state = nextState;

    // Count a full over when 6 legal balls are done
    if (ballsInCurrentOver >= LEGAL_BALLS_PER_OVER) {
      allOverRuns.push({
        runs: currentOverRuns,
        bucket: getBucketFromRuns(currentOverRuns),
      });
      currentOverRuns = 0;
      ballsInCurrentOver = 0;
      oversDone++;
      totalRuns += allOverRuns[allOverRuns.length - 1].runs;
    }
  }

  const totalOvers = allOverRuns.length;
  const bucketCounts: Record<string, number> = { '0-5': 0, '6-10': 0, '11+': 0 };
  for (const { bucket } of allOverRuns) {
    bucketCounts[bucket] = (bucketCounts[bucket] || 0) + 1;
  }

  const bucketPercentages: Record<string, number> = {};
  for (const bucket of Object.keys(bucketCounts)) {
    bucketPercentages[bucket] = totalOvers > 0 ? (bucketCounts[bucket] / totalOvers) * 100 : 0;
  }

  return {
    totalOvers,
    totalRuns,
    totalWickets,
    totalInnings,
    totalLegalBalls,
    totalWides,
    totalNoBalls,
    avgRunsPerOver: totalOvers > 0 ? totalRuns / totalOvers : 0,
    avgRunsPerInnings: totalInnings > 0 ? totalRuns / totalInnings : 0,
    avgWicketsPerInnings: totalInnings > 0 ? totalWickets / totalInnings : 0,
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
  console.log(`Avg wkts/inn:   ${stats.avgWicketsPerInnings.toFixed(2)}`);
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

  console.log('--- ODDS (BEFORE TUNING) ---');
  console.log(JSON.stringify(BEFORE_ODDS, null, 2));
  console.log('');

  const before = simulateContinuousOvers(NUM_OVERS, 42, BEFORE_ODDS);
  printStats('BEFORE', 'old odds', before);

  console.log('--- ODDS (AFTER TUNING) ---');
  console.log(JSON.stringify(DELIVERY_ODDS, null, 2));
  console.log('');

  const after = simulateContinuousOvers(NUM_OVERS, 43, DELIVERY_ODDS);
  printStats('AFTER', 'tuned odds', after);

  console.log('=== Summary ===');
  console.log(
    `Avg runs/over:  ${before.avgRunsPerOver.toFixed(2)} -> ${after.avgRunsPerOver.toFixed(2)}`
  );
  console.log(
    `Avg wkts/inn:   ${before.avgWicketsPerInnings.toFixed(2)} -> ${after.avgWicketsPerInnings.toFixed(2)}`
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
