import { AskIntent, AskFacts } from '@krikbuzz/shared';

export function renderAnswer(facts: AskFacts): string {
  const s = `cycle ${facts.scope.cycle}, innings ${facts.scope.innings}`;
  switch (facts.intent) {
    case AskIntent.CURRENT_SCORE:
      return `In the current innings (${s}): ${facts.runs}/${facts.wickets} in ${facts.overs} overs (run rate ${facts.runRate}).`;
    case AskIntent.TOP_SCORER:
      return `In the current innings (${s}): top scorer is ${facts.batter} with ${facts.runs} runs off ${facts.balls} balls.`;
    case AskIntent.TOP_WICKET_TAKER:
      return `In the current innings (${s}): top wicket-taker is ${facts.bowler} with ${facts.wickets} wickets.`;
    case AskIntent.RUN_RATE:
      return `In the current innings (${s}): run rate is ${facts.runRate} (${facts.runs} runs in ${facts.legalBalls} legal balls).`;
    case AskIntent.WICKETS_FALLEN:
      return `In the current innings (${s}): ${facts.wickets} wickets have fallen.`;
    case AskIntent.BOUNDARIES:
      return `In the current innings (${s}): ${facts.fours} fours and ${facts.sixes} sixes (${facts.total} boundaries).`;
    case AskIntent.LAST_OVER_RUNS:
      return `In the current innings (${s}): last over (${facts.over}) had ${facts.runs} runs.`;
    case AskIntent.HIGHEST_OVER:
      return `In the current innings (${s}): highest-scoring over is over ${facts.over} with ${facts.runs} runs.`;
    case AskIntent.EXTRAS:
      return `In the current innings (${s}): extras — wides ${facts.wides}, no-balls ${facts.noballs}, byes ${facts.byes}, leg-byes ${facts.legbyes}, total ${facts.total}.`;
    case AskIntent.MY_RANK:
      return `Your rank: ${facts.rank ?? 'unranked'} of ${facts.totalUsers} with ${facts.points} points.`;
    case AskIntent.LEADERBOARD_TOP: {
      const top = (facts.top as { user: string; points: number }[])
        .map((t, i) => `${i + 1}. ${t.user} (${t.points})`).join(', ');
      return `Leaderboard top 3: ${top}.`;
    }
    default:
      return 'I cannot answer that.';
  }
}
