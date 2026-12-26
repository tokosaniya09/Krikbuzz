import { db, schema } from '../db/index.js';
import { eq, and, sql, inArray } from 'drizzle-orm';
import { AskIntent, AskFacts } from '@krikbuzz/shared';

export async function currentScope(matchId: string, inningsHint: 1 | 2 | null): Promise<{ cycle: number; innings: number }> {
  const rows = await db.select({ cycle: schema.balls.cycle, innings: schema.balls.innings })
    .from(schema.balls).where(eq(schema.balls.matchId, matchId))
    .orderBy(sql`${schema.balls.seq} desc`).limit(1);
  const cycle = rows.length ? rows[0].cycle : 1;
  const innings = inningsHint ?? (rows.length ? rows[0].innings : 1);
  return { cycle, innings };
}

export async function queryIntent(matchId: string, intent: AskIntent, scope: { cycle: number; innings: number }, userId: string): Promise<AskFacts | null> {
  const balls = await db.select().from(schema.balls)
    .where(and(eq(schema.balls.matchId, matchId), eq(schema.balls.cycle, scope.cycle), eq(schema.balls.innings, scope.innings)));

  const base: AskFacts = { intent, scope: { cycle: scope.cycle, innings: scope.innings } };

  if (balls.length === 0 && intent !== AskIntent.MY_RANK && intent !== AskIntent.LEADERBOARD_TOP) {
    return null;
  }

  const totalRuns = balls.reduce((a, b) => a + (b.runs ?? 0) + (b.extraRuns ?? 0), 0);
  const wickets = balls.filter(b => b.isWicket).length;
  const legal = balls.filter(b => b.isLegal).length;

  switch (intent) {
    case AskIntent.CURRENT_SCORE: {
      const overs = `${Math.floor(legal / 6)}.${legal % 6}`;
      const rr = legal > 0 ? (totalRuns * 6 / legal).toFixed(1) : '0.0';
      return { ...base, runs: totalRuns, wickets, overs, runRate: rr };
    }
    case AskIntent.TOP_SCORER: {
      const map = new Map<string, { runs: number; balls: number }>();
      for (const b of balls) {
        const e = map.get(b.batter) ?? { runs: 0, balls: 0 };
        e.runs += b.runs ?? 0; // bat runs only; byes/legbyes not credited
        if (b.isLegal) e.balls++;
        map.set(b.batter, e);
      }
      const sorted = [...map.entries()].sort((a, b) => b[1].runs - a[1].runs || a[1].balls - b[1].balls);
      if (!sorted.length) return null;
      return { ...base, batter: sorted[0][0], runs: sorted[0][1].runs, balls: sorted[0][1].balls };
    }
    case AskIntent.TOP_WICKET_TAKER: {
      const map = new Map<string, number>();
      for (const b of balls) {
        if (b.isWicket && b.wicketType !== 'run_out' && b.bowler) {
          map.set(b.bowler, (map.get(b.bowler) ?? 0) + 1);
        }
      }
      const sorted = [...map.entries()].sort((a, b) => b[1] - a[1]);
      if (!sorted.length) return null;
      return { ...base, bowler: sorted[0][0], wickets: sorted[0][1] };
    }
    case AskIntent.RUN_RATE: {
      const rr = legal > 0 ? (totalRuns * 6 / legal).toFixed(1) : '0.0';
      return { ...base, runRate: rr, runs: totalRuns, legalBalls: legal };
    }
    case AskIntent.WICKETS_FALLEN:
      return { ...base, wickets };
    case AskIntent.BOUNDARIES: {
      const fours = balls.filter(b => b.runs === 4).length;
      const sixes = balls.filter(b => b.runs === 6).length;
      return { ...base, fours, sixes, total: fours + sixes };
    }
    case AskIntent.LAST_OVER_RUNS: {
      if (!balls.length) return null;
      const lastOver = Math.max(...balls.map(b => b.over));
      const ob = balls.filter(b => b.over === lastOver);
      const r = ob.reduce((a, b) => a + (b.runs ?? 0) + (b.extraRuns ?? 0), 0);
      return { ...base, over: lastOver, runs: r };
    }
    case AskIntent.HIGHEST_OVER: {
      const byOver = new Map<number, number>();
      for (const b of balls) byOver.set(b.over, (byOver.get(b.over) ?? 0) + (b.runs ?? 0) + (b.extraRuns ?? 0));
      const sorted = [...byOver.entries()].sort((a, b) => b[1] - a[1]);
      if (!sorted.length) return null;
      return { ...base, over: sorted[0][0], runs: sorted[0][1] };
    }
    case AskIntent.EXTRAS: {
      const wides = balls.reduce((a, b) => a + (b.extraType === 'wide' ? b.extraRuns : 0), 0);
      const noballs = balls.reduce((a, b) => a + (b.extraType === 'noball' ? b.extraRuns : 0), 0);
      const byes = balls.reduce((a, b) => a + (b.extraType === 'bye' ? b.extraRuns : 0), 0);
      const legbyes = balls.reduce((a, b) => a + (b.extraType === 'legbye' ? b.extraRuns : 0), 0);
      return { ...base, wides, noballs, byes, legbyes, total: wides + noballs + byes + legbyes };
    }
    case AskIntent.MY_RANK: {
      // leaderboard points for this user across whole match
      const preds = await db.select().from(schema.predictions)
        .where(and(eq(schema.predictions.matchId, matchId), eq(schema.predictions.userId, userId)));
      const points = preds.reduce((a, p) => a + (p.points ?? 0), 0);
      // rank: count users with more points
      const all = await db.select().from(schema.predictions).where(eq(schema.predictions.matchId, matchId));
      const totals = new Map<string, number>();
      for (const p of all) totals.set(p.userId, (totals.get(p.userId) ?? 0) + (p.points ?? 0));
      const sorted = [...totals.entries()].sort((a, b) => b[1] - a[1]);
      const rank = sorted.findIndex(([u]) => u === userId) + 1;
      return { ...base, points, rank: rank || null, totalUsers: totals.size };
    }
    case AskIntent.LEADERBOARD_TOP: {
      const all = await db.select().from(schema.predictions).where(eq(schema.predictions.matchId, matchId));
      const totals = new Map<string, number>();
      for (const p of all) totals.set(p.userId, (totals.get(p.userId) ?? 0) + (p.points ?? 0));
      const userIds = [...totals.keys()];
      const users = userIds.length ? await db.select().from(schema.users).where(inArray(schema.users.id, userIds)) : [];
      const nameMap = new Map(users.map(u => [u.id, u.name]));
      const sorted = [...totals.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
      const top = sorted.map(([u, pts]) => ({ user: nameMap.get(u) ?? u, points: pts }));
      return { ...base, top };
    }
    default:
      return null;
  }
}
