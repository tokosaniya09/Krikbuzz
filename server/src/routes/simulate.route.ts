import { Router, Response, Request } from 'express';
import { authMiddleware, requireAdmin } from '../middleware/auth.js';
import { Simulator, simulatorEvents } from '../simulator/scheduler.js';
import { db, schema } from '../db/index.js';
import { eq } from 'drizzle-orm';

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
  action: 'start' | 'pause' | 'resume' | 'status' | 'stop';
}

router.post('/:id/simulate', authMiddleware, requireAdmin, async (req: Request, res: Response) => {
  const matchId = req.params.id;

  // Check match exists
  const matchCheck = await ensureMatch(req, res);
  if (matchCheck === false) return;

  const { action } = req.body as SimulateBody || {};
  if (!action || !['start', 'pause', 'resume', 'status', 'stop', 'reset'].includes(action)) {
    return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid or missing action. Must be "start" | "pause" | "resume" | "status" | "stop" | "reset".' } });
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
          // Lock conflict → idempotent 200
          return res.json({ matchId, action: 'start', running: true, cycle: sim ? sim.currentState.cycle : 0, innings: sim ? sim.currentState.innings : 1, over: sim ? sim.currentState.over : 0, ballInOver: sim ? sim.currentState.ballInOver : 0 });
        }
        return res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: err.message } });
      }
    }

    case 'stop': {
      // Stop the simulator instance if running
      if (sim) {
        await sim.stop();
        return res.json({ matchId, action: 'stop', running: false });
      }
      // No simulator was running
      return res.json({ matchId, action: 'stop', running: false });
    }

    case 'reset': {
      // Stop the simulator if running
      if (sim) {
        await sim.stop();
      }
      // Delete all match data from DB
      await db.delete(schema.balls).where(eq(schema.balls.matchId, matchId));
      await db.delete(schema.overResults).where(eq(schema.overResults.matchId, matchId));
      await db.delete(schema.predictions).where(eq(schema.predictions.matchId, matchId));
      await db.delete(schema.chatMessages).where(eq(schema.chatMessages.matchId, matchId));
      return res.json({ matchId, action: 'reset', running: false, cycle: 0, innings: 1, over: 0, ballInOver: 0 });
    }

    case 'pause': {
      if (!sim) {
        return res.json({ matchId, action: 'pause', running: false, paused: true });
      }
      sim.pause();
      // Auto-resume after SIM_MAX_PAUSE_MS (default 60000)
      const maxPause = parseInt(process.env.SIM_MAX_PAUSE_MS || '60000', 10);
      setTimeout(() => {
        if (sim.isRunning()) sim.resume();
      }, maxPause);
      return res.json({ matchId, action: 'pause', running: sim.isRunning(), paused: true });
    }

    case 'resume': {
      if (!sim) {
        return res.json({ matchId, action: 'resume', running: false, paused: false });
      }
      sim.resume();
      return res.json({ matchId, action: 'resume', running: sim.isRunning(), paused: false });
    }

    case 'status': {
      if (!sim) {
        return res.json({ matchId, action: 'status', running: false, cycle: 0, innings: 1, over: 0, ballInOver: 0 });
      }
      return res.json({ matchId, action: 'status', running: sim.isRunning(), cycle: sim.currentState.cycle, innings: sim.currentState.innings, over: sim.currentState.over, ballInOver: sim.currentState.ballInOver });
    }

    default:
      return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid action' } });
  }
});

export default router;