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
  const bowlerStats = new Map<string, { overs: number; runs: number; wickets: number }>();

  for (const ball of balls) {
    // Runs: runs off bat + extras
    runs += ball.runs + ball.extraRuns;

    // Wickets: only count if not a no-ball wicket
    if (ball.isWicket && ball.extraType !== 'noball') {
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

    // Bowler stats: runs conceded (bat + extras), wickets, overs
    const bowlerKey = ball.bowler;
    const bwStat = bowlerStats.get(bowlerKey) || { overs: 0, runs: 0, wickets: 0 };
    bwStat.runs += ball.runs + ball.extraRuns;
    if (ball.isWicket && ball.extraType !== 'noball') {
      bwStat.wickets++;
    }
    // Overs for bowler: count legal balls bowled
    if (ball.isLegal) {
      bwStat.overs += 1/6; // Each legal ball = 1/6 of an over
    }
    bowlerStats.set(bowlerKey, bwStat);
  }

  // Current batter and bowler from the latest ball
  const latestBall = balls[balls.length - 1];
  const currentBatter = latestBall.batter;
  const currentBowler = latestBall.bowler;
  const batterInfo = batterStats.get(currentBatter) || { runs: 0, balls: 0 };
  const bowlerInfo = bowlerStats.get(currentBowler) || { overs: 0, runs: 0, wickets: 0 };

  // Format overs: "overs.balls" where balls is 0-5 (legal balls in current over)
  const overs = Math.floor(legalBalls / 6);
  const ballsInOver = legalBalls % 6;
  const oversStr = `${overs}.${ballsInOver}`;

  // Run rate: runs per over (one decimal)
  // If no overs completed, use balls faced * 6 / max(1, balls) for projected rate
  const runRate = overs > 0
    ? Math.round((runs / overs) * 10) / 10
    : Math.round((runs * 6 / Math.max(1, ballsInOver)) * 10) / 10;

  // Bowler overs display: X.Y where Y is 0-5 (tenths for display)
  const bowlerOversCompleted = Math.floor(bowlerInfo.overs);
  const bowlerBallsInOver = Math.round((bowlerInfo.overs - bowlerOversCompleted) * 6);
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