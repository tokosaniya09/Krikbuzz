import express from 'express';
import { createServer } from 'http';
import cors from 'cors';
import healthRouter from './routes/health.js';
import authRouter from './routes/auth.js';
import matchesRouter from './routes/matches.js';
import { setupWebSocketServer } from './ws/handler.js';
import { env } from './utils/env.js';

const app = express();
const httpServer = createServer(app);

// Middleware
app.use(cors());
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
  httpServer.listen(env.PORT, () => {
    console.log(`🚀 Server running on http://localhost:${env.PORT}`);
    console.log(`🔌 WebSocket available at ws://localhost:${env.PORT}/ws`);
  });
}

export { app, httpServer };