import express from 'express';
import { createServer } from 'http';
import cors from 'cors';

import healthRouter from './routes/health.js';
import authRouter from './routes/auth.js';
import matchesRouter from './routes/matches.js';
import chatRouter from './routes/chat.js';
import askRouter from './routes/ask.js';
import simulateRouter from './routes/simulate.route.js';
import { setupWebSocketServer, broadcastBall, broadcastOverStart, broadcastOverEnd, broadcastInningsEnd, broadcastCycleStart } from './ws/handler.js';
import { env } from './utils/env.js';
import { Simulator, simulatorEvents } from './simulator/scheduler.js';
import { getOpenPredictionOver, type MatchState } from '@krikbuzz/shared';
import { broadcastAdapter } from './ws/broadcast.js';
import { RedisBroadcastAdapter } from './ws/redis-broadcast-adapter.js';
import settingsRouter from './routes/settings.js';
import { generateCommentaryForBall } from './services/commentary.js';

const app = express();
const httpServer = createServer(app);

// Simulator setup
const DEMO_MATCH_ID = 'demo';
const simulator = new Simulator(DEMO_MATCH_ID);

// Wire up Redis broadcast adapter when REDIS_URL is set; fall back to in-memory otherwise.
// The live binding on broadcastAdapter means ws/handler.js sees the reassignment automatically.
if (env.REDIS_URL) {
  (async () => {
    const redisAdapter = new RedisBroadcastAdapter();
    broadcastAdapter = redisAdapter;

    process.on('SIGINT', async () => {
      await redisAdapter.close().catch(() => {});
      process.exit(0);
    });
    process.on('SIGTERM', async () => {
      await redisAdapter.close().catch(() => {});
      process.exit(0);
    });
  })();
}

// Wire simulator events to WebSocket broadcasts
simulatorEvents.on('ball', ({ ball, scoreboard }) => {
  broadcastBall(DEMO_MATCH_ID, ball, scoreboard);
  // Async commentary generation — must never block the simulator
  generateCommentaryForBall(ball).catch((e) => console.error('Commentary gen error:', e));
});

simulatorEvents.on('over_start', ({ over }) => {
  // Compute openForPredictions using shared helper for consistency with matches.ts and ws/handler.ts
  // (wrap at cycle/innings boundaries instead of naive over + 1)
  const state = simulator.currentState;
  const openOver = getOpenPredictionOver(state);
  const scoreboard = {
    runs: state.totalRuns,
    wickets: state.wickets,
    overs: `${state.over}.${state.ballInOver}`,
    runRate: state.totalRuns / Math.max(1, (state.over * 6 + state.ballInOver) / 6),
    batter: { name: state.striker, runs: 0, balls: 0 }, // Placeholder for now
    bowler: { name: state.bowler, overs: 0, runs: 0, wickets: 0 } // Placeholder for now
  };
  broadcastOverStart(DEMO_MATCH_ID, state.cycle, state.innings, over, openOver.over, scoreboard as any);
});

simulatorEvents.on('over_end', ({ actualBucket, runs }) => {
  const state = simulator.currentState;
  broadcastOverEnd(DEMO_MATCH_ID, state.cycle, state.innings, state.over, actualBucket, runs);
});

simulatorEvents.on('innings_end', ({ winner, scoreboard }) => {
  broadcastInningsEnd(DEMO_MATCH_ID, winner, scoreboard);
});

simulatorEvents.on('cycle_start', ({ cycle, innings, scoreboard }) => {
  broadcastCycleStart(DEMO_MATCH_ID, cycle, innings, scoreboard);
});

// Middleware
const allowedOrigins = process.env.NODE_ENV === 'production'
  ? [env.FRONTEND_URL]
  : ['http://localhost:3000', 'http://localhost:3001', 'http://127.0.0.1:3001'];

app.use(cors({
  origin: (origin, callback) => {
    if (!origin) {
      return callback(null, true);
    }
    if (process.env.NODE_ENV === 'production') {
      if (allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(new Error('Not allowed by CORS'));
      }
    } else {
      if (allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(null, false);
      }
    }
  },
}));

app.use(express.json());

// Request logging
app.use((req, _res, next) => {
  console.log(`${new Date().toISOString()} ${req.method} ${req.path}`);
  next();
});

// Routes
app.use('/api', healthRouter);
app.use('/api/auth', authRouter);
app.use('/api/matches', matchesRouter);
app.use('/api/matches', chatRouter);
app.use('/api/matches', askRouter);
app.use('/api/matches', simulateRouter);
app.use('/api/settings', settingsRouter);

// 404 handler
app.use((_req, res) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
});

// Error handler
app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('Server error:', err);
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } });
});

// Setup WebSocket
setupWebSocketServer(httpServer);

// Start server only when run directly (not imported for tests)
if (import.meta.url === `file://${process.argv[1]}`) {
  httpServer.listen(env.PORT, async () => {
    console.log(`🚀 Server running on http://localhost:${env.PORT}`);
    console.log(`🔌 WebSocket available at ws://localhost:${env.PORT}/ws`);

    // Start simulator (boot retry loop is separate and interruptible by stop())
    const stopSimulator = () => {
      simulator.stop().catch((e) => console.error('Failed to stop simulator:', e));
    };
    process.on('SIGINT', () => { stopSimulator(); process.exit(0); });
    process.on('SIGTERM', () => { stopSimulator(); process.exit(0); });

    try {
      console.log(`🏏 Starting simulator for match: ${DEMO_MATCH_ID}`);
      await simulator.startBootRetry();
    } catch (err) {
      console.error('❌ Failed to start simulator:', err);
    }
  });
}

export { app, httpServer };