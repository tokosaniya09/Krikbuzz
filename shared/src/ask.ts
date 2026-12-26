export enum AskIntent {
  CURRENT_SCORE = 'current_score',
  TOP_SCORER = 'top_scorer',
  TOP_WICKET_TAKER = 'top_wicket_taker',
  RUN_RATE = 'run_rate',
  WICKETS_FALLEN = 'wickets_fallen',
  BOUNDARIES = 'boundaries',
  LAST_OVER_RUNS = 'last_over_runs',
  HIGHEST_OVER = 'highest_over',
  EXTRAS = 'extras',
  MY_RANK = 'my_rank',
  LEADERBOARD_TOP = 'leaderboard_top',
  UNSUPPORTED = 'unsupported',
}

export interface AskFacts {
  intent: AskIntent;
  scope: { cycle: number; innings: number };
  [key: string]: unknown;
}

export interface AskAnswer {
  answer: string;
  intent: AskIntent;
  scope: { cycle: number; innings: number };
  facts: AskFacts;
}

export const ASK_EXAMPLE_QUESTIONS: string[] = [
  'What is the current score?',
  'Who is the top scorer?',
  'Who has taken the most wickets?',
  'What is the run rate?',
  'How many wickets have fallen?',
  'How many boundaries have been hit?',
  'How many runs in the last over?',
  'Which over had the most runs?',
  'How many extras have been conceded?',
  'What is my rank on the leaderboard?',
  'Who are the top 3 predictors?',
];
