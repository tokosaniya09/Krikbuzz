import { Router, Response, Request } from 'express';
import { authMiddleware, requireAdmin } from '../middleware/auth.js';
import { Simulator, simulatorEvents } from '../simulator/scheduler.js';
import { db, schema } from '../db/index.js';
import { eq } from 'drizzle-orm';
import { matches } from '../db/schema.js';

const router = Router();

// Helper: get or create a match, return 404 if not found
async function ensureMatch(req: Request, res: Response): Promise<boolean> {
  const matchId = req.params.id;
  const existing = await db.select().from(schema.matches).where(eq(schema.matches.id, matchId)).limit(1);
  if (existing.length === 0) {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Match not found' } });
    return false;
  }
  return true;
}

interface SimulateBody {
  action: 'start' | 'stop' | 'reset';
}

router.post('/:id/simulate', authMiddleware, requireAdmin, async (req: Request, res: Response) => {
  const matchId = req.params.id;

  // Check match exists
  const matchCheck = await ensureMatch(req, res);
  if (matchCheck === false) return;

  const { action } = req.body as SimulateBody || {};
  if (!action || !['start', 'stop', 'reset'].includes(action)) {
    return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid or missing action. Must be "start" | "stop" | "reset".' } });
  }

  const sim = Simulator.getSimulator(matchId);

  switch (action) {
    case 'start': {
      if (sim && sim.isRunning()) {
        // Idempotent: return 200 if already running
        return res.json({ matchId, action: 'start', running: true, cycle: sim.currentState.cycle, innings: sim.currentState.innings, over: sim.currentState.over, ballInOver: sim.currentState.ballInOver });
      }
      // Create new simulator instance
      const newSim = new Simulator(matchId);
      try {
        await newSim.start();
        Simulator.register(matchId, newSim);
        return res.json({ matchId, action: 'start', running: true, cycle: newSim.currentState.cycle, innings: newSim.currentState.innings, over: newSim.currentState.over, ballInOver: newSim.currentState.ballInOver });
      } catch (err: any) {
        if (err.message.includes('advisory lock')) {
          return res.status(409).json({ error: { code: 'LOCK_CONFLICT', message: 'Another simulator instance is running for this match. Use "stop" first.' } });
        }
        return res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message } });
      }
    }

    case 'stop': {
      if (!sim) {
        return res.json({ matchId, action: 'stop', running: false, cycle: 0, innings: 1, over: 0, ballInOver: 0 });
      }
      try {
        await sim.stop();
        return res.json({ matchId, action: 'stop', running: false, cycle: sim.currentState.cycle, innings: sim.currentState.innings, over: sim.currentState.over, ballInOver: sim.currentState.ballInOver });
      } catch (err: any) {
        return res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message } });
      }
    }

    case 'reset': {
      // Reset: stop the simulator and clear all match data
      if (sim) {
        try {
          await sim.stop();
        } catch (err) {
          // Best-effort stop; continue with reset
        }
      }
      // Delete all match data from DB
      try {
        await db.delete(schema.balls).where(eq(schema.balls.matchId, matchId));
        await db.delete(schema.overResults).where(eq(schema.overResults.matchId, matchId));
        await db.delete(schema.predictions).where(eq(schema.predictions.matchId, matchId));
        await db.delete(schema.chatMessages).where(eq(schema.chatMessages.matchId, matchId));
      } catch (err: any) {
        return res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message } });
      }
      // Return reset state
      return res.json({ matchId, action: 'reset', running: false, cycle: 0, innings: 1, over: 0, ballInOver: 0 });
    }

    default:
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid action' } });
  }
});

export default router;