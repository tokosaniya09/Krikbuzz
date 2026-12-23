import { Ball, Scoreboard, BatterInfo, BowlerInfo, ExtraType, WicketType } from './index.js';

/**
 * Pure function to compute scoreboard from an array of balls.
 * No side effects, no database calls.
 *
 * @param balls Array of balls in chronological order (oldest first)
 * @returns Scoreboard object
 */
export function computeScoreboard(balls: Ball[]): Scoreboard {
  if (balls.length === 0) {
    return {
      runs: 0,
      wickets: 0,
      overs: '0.0',
      runRate: 0,
      batter: { name: 'TBD', runs: 0, balls: 0 },
      bowler: { name: 'TBD', overs: 0, runs: 0, wickets: 0 },
    };
  }

  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  const batterStats = new Map<string, { runs: number; balls: number }>();
  const bowlerStats = new Map<string, { legalBalls: number; runs: number; wickets: number }>();

  for (const ball of balls) {
    // Runs: runs off bat + extras
    runs += ball.runs + ball.extraRuns;

    // Wickets: count isWicket as given (including run-out on no-ball)
    // The generator must only create valid wickets
    if (ball.isWicket) {
      wickets++;
    }

    // Legal balls: only count legal deliveries
    if (ball.isLegal) {
      legalBalls++;
    }

    // Batter stats: runs off bat, balls faced (legal only)
    const batterKey = ball.batter;
    const bStat = batterStats.get(batterKey) || { runs: 0, balls: 0 };
    bStat.runs += ball.runs; // runs off bat only
    if (ball.isLegal) bStat.balls++;
    batterStats.set(batterKey, bStat);

    // Bowler stats: runs conceded (bat + extras), wickets, legal balls bowled
    const bowlerKey = ball.bowler;
    const bwStat = bowlerStats.get(bowlerKey) || { legalBalls: 0, runs: 0, wickets: 0 };
    bwStat.runs += ball.runs + ball.extraRuns;
    if (ball.isWicket) {
      bwStat.wickets++;
    }
    // Overs for bowler: count legal balls bowled
    if (ball.isLegal) {
      bwStat.legalBalls++;
    }
    bowlerStats.set(bowlerKey, bwStat);
  }

  // Current batter and bowler from the latest ball
  const latestBall = balls[balls.length - 1];
  const currentBatter = latestBall.batter;
  const currentBowler = latestBall.bowler;
  const batterInfo = batterStats.get(currentBatter) || { runs: 0, balls: 0 };
  const bowlerInfo = bowlerStats.get(currentBowler) || { legalBalls: 0, runs: 0, wickets: 0 };

  // Format overs: "overs.balls" where balls is 0-5 (legal balls in current over)
  const overs = Math.floor(legalBalls / 6);
  const ballsInOver = legalBalls % 6;
  const oversStr = `${overs}.${ballsInOver}`;

  // Run rate: runs * 6 / legalBalls, rounded to 1 decimal; 0 when no legal balls
  const runRate = legalBalls > 0
    ? Math.round((runs * 6 / legalBalls) * 10) / 10
    : 0;

  // Bowler overs display: count legal balls as integer, format as whole overs plus balls
  // 18 legal balls = 3.0, 9 = 1.3 (1 over + 3 balls)
  const bowlerOversCompleted = Math.floor(bowlerInfo.legalBalls / 6);
  const bowlerBallsInOver = bowlerInfo.legalBalls % 6;
  const bowlerOversDisplay = bowlerOversCompleted + (bowlerBallsInOver / 10);

  return {
    runs,
    wickets,
    overs: oversStr,
    runRate,
    batter: { name: currentBatter, runs: batterInfo.runs, balls: batterInfo.balls },
    bowler: { name: currentBowler, overs: bowlerOversDisplay, runs: bowlerInfo.runs, wickets: bowlerInfo.wickets },
  };
}