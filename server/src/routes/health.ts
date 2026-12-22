import { Router, Response } from 'express';
import { HealthResponse } from '@krikbuzz/shared';

const router = Router();

router.get('/health', (_req, res: Response<HealthResponse>) => {
  res.json({ status: 'ok' });
});

export default router;