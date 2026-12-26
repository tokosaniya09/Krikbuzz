import { AskIntent } from '@krikbuzz/shared';

export interface IntentResult {
  intent: AskIntent;
  innings: 1 | 2 | null; // null = current
}

export function keywordIntent(question: string): IntentResult {
  const q = question.toLowerCase();
  let innings: 1 | 2 | null = null;
  if (/first innings/.test(q)) innings = 1;
  if (/second innings/.test(q)) innings = 2;

  const checks: [RegExp, AskIntent][] = [
    [/top (scorer|batsman|run getter)|most runs/, AskIntent.TOP_SCORER],
    [/score|total runs|how many runs/, AskIntent.CURRENT_SCORE],
    [/wicket.*(taker|most)|most wickets|best bowl/, AskIntent.TOP_WICKET_TAKER],
    [/run rate/, AskIntent.RUN_RATE],
    [/wicket/, AskIntent.WICKETS_FALLEN],
    [/boundar|four|six/, AskIntent.BOUNDARIES],
    [/last over/, AskIntent.LAST_OVER_RUNS],
    [/highest over|most runs in an over|best over/, AskIntent.HIGHEST_OVER],
    [/extra/, AskIntent.EXTRAS],
    [/my rank|my position|my points/, AskIntent.MY_RANK],
    [/leaderboard|top (3|predictor|predictors)/, AskIntent.LEADERBOARD_TOP],
  ];
  for (const [re, intent] of checks) {
    if (re.test(q)) return { intent, innings };
  }
  return { intent: AskIntent.UNSUPPORTED, innings };
}
