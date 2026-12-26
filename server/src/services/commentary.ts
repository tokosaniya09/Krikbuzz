import { db } from '../db/index.js';
import { balls } from '../db/schema.js';
import { eq, and } from 'drizzle-orm';
import { grokGenerate } from './grok.js';
import { broadcastCommentary } from '../ws/handler.js';

const generatedSeqs = new Set<number>();

function templateCommentary(ball: any): string {
  const total = ball.runs + (ball.extraRuns || 0);
  if (ball.isWicket) return `WICKET! ${ball.batter} is out.`;
  if (ball.extraType === 'wide') return `Wide ball, ${ball.extraRuns} run(s).`;
  if (ball.extraType === 'noball') return `No ball! Free hit.`;
  if (ball.extraType === 'bye') return `Bye, ${ball.extraRuns} run(s).`;
  if (ball.extraType === 'legbye') return `Leg bye, ${ball.extraRuns} run(s).`;
  if (total === 0) return `Dot ball.`;
  if (total === 4) return `FOUR! ${ball.batter} drives it to the boundary.`;
  if (total === 6) return `SIX! ${ball.batter} clears the ropes.`;
  return `${total} run(s).`;
}

export async function generateCommentaryForBall(ball: any): Promise<void> {
  if (generatedSeqs.has(ball.seq)) return;
  generatedSeqs.add(ball.seq);
  const prompt = `You are a cricket commentator. Describe this ball in one sentence: batter ${ball.batter}, bowler ${ball.bowler}, runs ${ball.runs}, extra ${ball.extraType} ${ball.extraRuns}, wicket ${ball.isWicket}. No invented stats.`;
  let text: string | null = null;
  let source = 'template';
  try {
    text = await grokGenerate(prompt);
    if (text) source = 'grok';
  } catch {
    text = null;
  }
  if (!text) {
    text = templateCommentary(ball);
    source = 'template';
  }
  // mark source in text? Keep simple: prepend nothing; frontend can't distinguish easily.
  // We'll store text; broadcast.
  try {
    await db.update(balls).set({ commentary: text }).where(and(eq(balls.matchId, ball.matchId || 'demo'), eq(balls.seq, ball.seq)));
  } catch (err) {
    console.error('Failed to save commentary:', err);
  }
  broadcastCommentary(ball.matchId || 'demo', ball.seq, text);
}

// Over summary (optional)
export async function generateOverSummary(balls: any[]): Promise<string | null> {
  const prompt = `Summarize this over in one sentence: ${balls.map(b => `${b.runs}/${b.isWicket ? 'W' : ''}`).join(', ')}.`;
  const text = await grokGenerate(prompt);
  return text;
}