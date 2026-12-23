import { createInitialState, generateNextBall, DELIVERY_ODDS } from '@krikbuzz/shared';
import { getBucketFromRuns } from '@krikbuzz/shared';

interface OverStats {
  runs: number;
  bucket: string;
}

interface SimulationStats {
  totalBalls: number;
  totalRuns: number;
  totalWickets: number;
  avgRunsPerOver: number;
  bucketDistribution: Record<string, number>;
  bucketPercentages: Record<string, number>;
}

function runSimulation(numOvers: number = 40): SimulationStats {
  const state = createInitialState('sim-stats-match', 42);
  let currentState = state;
  const overRuns: number[] = [];
  let currentOverRuns = 0;
  let ballsInOver = 0;

  for (let i = 0; i < numOvers * 6; i++) {
    const { ball, nextState } = generateNextBall(currentState);
    currentOverRuns += ball.runs + ball.extraRuns;
    ballsInOver++;

    if (ballsInOver >= 6 || ball.isWicket && currentState.wickets + (ball.isWicket ? 1 : 0) >= 10) {
      overRuns.push(currentOverRuns);
      currentOverRuns = 0;
      ballsInOver = 0;
    }

    currentState = nextState;

    // Stop if match complete
    if (currentState.innings === 2 && (currentState.wickets >= 20 || currentState.over >= 20)) {
      break;
    }
  }

  // Handle remaining runs
  if (currentOverRuns > 0 || ballsInOver > 0) {
    overRuns.push(currentOverRuns);
  }

  const totalRuns = overRuns.reduce((a, b) => a + b, 0);
  const totalBalls = overRuns.length * 6;
  const totalWickets = currentState.wickets;

  const bucketCounts: Record<string, number> = { '0-5': 0, '6-10': 0, '11+': 0 };
  for (const runs of overRuns) {
    const bucket = getBucketFromRuns(runs);
    bucketCounts[bucket]++;
  }

  const totalOvers = overRuns.length;
  const bucketPercentages: Record<string, number> = {};
  for (const bucket of Object.keys(bucketCounts)) {
    bucketPercentages[bucket] = totalOvers > 0 ? (bucketCounts[bucket] / totalOvers) * 100 : 0;
  }

  return {
    totalBalls,
    totalRuns,
    totalWickets,
    avgRunsPerOver: totalOvers > 0 ? totalRuns / totalOvers : 0,
    bucketDistribution: bucketCounts,
    bucketPercentages,
  };
}

// Run multiple simulations with different seeds
function runMultipleSimulations(numSims: number = 5, oversPerSim: number = 40): void {
  console.log('=== Cricket Simulator Statistics ===\n');
  console.log(`Running ${numSims} simulations of ${oversPerSim} overs each...\n`);

  const allStats: SimulationStats[] = [];
  for (let seed = 1; seed <= numSims; seed++) {
    const state = createInitialState(`sim-${seed}`, seed);
    let currentState = state;
    const overRuns: number[] = [];
    let currentOverRuns = 0;
    let ballsInOver = 0;

    for (let i = 0; i < oversPerSim * 6; i++) {
      const { ball, nextState } = generateNextBall(currentState);
      currentOverRuns += ball.runs + ball.extraRuns;
      ballsInOver++;

      if (ballsInOver >= 6) {
        overRuns.push(currentOverRuns);
        currentOverRuns = 0;
        ballsInOver = 0;
      }

      currentState = nextState;

      if (currentState.innings === 2 && (currentState.wickets >= 20 || currentState.over >= 20)) {
        break;
      }
    }

    if (currentOverRuns > 0 || ballsInOver > 0) {
      overRuns.push(currentOverRuns);
    }

    const totalRuns = overRuns.reduce((a, b) => a + b, 0);
    const totalOvers = overRuns.length;
    const totalWickets = currentState.wickets;

    const bucketCounts: Record<string, number> = { '0-5': 0, '6-10': 0, '11+': 0 };
    for (const runs of overRuns) {
      const bucket = getBucketFromRuns(runs);
      bucketCounts[bucket]++;
    }

    const bucketPercentages: Record<string, number> = {};
    for (const bucket of Object.keys(bucketCounts)) {
      bucketPercentages[bucket] = totalOvers > 0 ? (bucketCounts[bucket] / totalOvers) * 100 : 0;
    }

    console.log(`Seed ${seed}:`);
    console.log(`  Overs: ${totalOvers}, Runs: ${totalRuns}, Wickets: ${totalWickets}`);
    console.log(`  Avg runs/over: ${(totalRuns / totalOvers).toFixed(2)}`);
    console.log(`  Buckets: 0-5: ${bucketPercentages['0-5'].toFixed(1)}%, 6-10: ${bucketPercentages['6-10'].toFixed(1)}%, 11+: ${bucketPercentages['11+'].toFixed(1)}%`);
    console.log();

    allStats.push({
      totalBalls: totalOvers * 6,
      totalRuns,
      totalWickets,
      avgRunsPerOver: totalRuns / totalOvers,
      bucketDistribution: bucketCounts,
      bucketPercentages,
    });
  }

  // Aggregate
  const avgRunsPerOver = allStats.reduce((sum, s) => sum + s.avgRunsPerOver, 0) / allStats.length;
  const avgBucketPct: Record<string, number> = { '0-5': 0, '6-10': 0, '11+': 0 };
  for (const stat of allStats) {
    for (const bucket of Object.keys(avgBucketPct)) {
      avgBucketPct[bucket] += stat.bucketPercentages[bucket];
    }
  }
  for (const bucket of Object.keys(avgBucketPct)) {
    avgBucketPct[bucket] /= allStats.length;
  }

  console.log('=== Aggregate (avg across seeds) ===');
  console.log(`Avg runs/over: ${avgRunsPerOver.toFixed(2)}`);
  console.log(`Avg bucket distribution: 0-5: ${avgBucketPct['0-5'].toFixed(1)}%, 6-10: ${avgBucketPct['6-10'].toFixed(1)}%, 11+: ${avgBucketPct['11+'].toFixed(1)}%`);
  console.log();

  // Check if buckets are in 25-45% range
  const inRange = Object.values(avgBucketPct).every(pct => pct >= 25 && pct <= 45);
  console.log(`Target: each bucket 25-45%. ${inRange ? '✓ PASS' : '✗ NEEDS TUNING'}`);
}

runMultipleSimulations(5, 40);