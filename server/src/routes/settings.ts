import { Router } from 'express';
import { z } from 'zod';
import { authMiddleware, requireAdmin } from '../middleware/auth.js';
import { db } from '../db/index.js';
import { settings } from '../db/schema.js';
import { eq } from 'drizzle-orm';
import { encrypt, decrypt } from '../utils/encryption.js';

const router = Router();

const SETTING_KEY = 'llm_api_key';

// GET /api/settings/llm-api-key — admin only; reports whether a key is configured
// (never returns the key itself)
router.get('/llm-api-key', authMiddleware, requireAdmin, async (_req, res) => {
  try {
    const row = await db.query.settings.findFirst({ where: eq(settings.key, SETTING_KEY) });
    return res.json({ configured: !!row });
  } catch (err) {
    console.error('settings GET error:', err);
    return res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to read settings' } });
  }
});

const putSchema = z.object({
  apiKey: z.string().min(1).max(512),
});

// POST /api/settings/llm-api-key — admin only; stores encrypted key
router.post('/llm-api-key', authMiddleware, requireAdmin, async (req, res) => {
  const parsed = putSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: parsed.error.message } });
  }
  try {
    const encrypted = encrypt(parsed.data.apiKey);
    await db
      .insert(settings)
      .values({ key: SETTING_KEY, value: encrypted })
      .onConflictDoUpdate({ target: settings.key, set: { value: encrypted, updatedAt: new Date() } });
    return res.json({ configured: true });
  } catch (err) {
    console.error('settings POST error:', err);
    return res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to store key' } });
  }
});

// DELETE /api/settings/llm-api-key — admin only
router.delete('/llm-api-key', authMiddleware, requireAdmin, async (_req, res) => {
  try {
    await db.delete(settings).where(eq(settings.key, SETTING_KEY));
    return res.json({ configured: false });
  } catch (err) {
    console.error('settings DELETE error:', err);
    return res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Failed to delete key' } });
  }
});

export async function getStoredApiKeyAsync(): Promise<string | null> {
  try {
    const row = await db.query.settings.findFirst({ where: eq(settings.key, SETTING_KEY) });
    if (!row) return null;
    return decrypt(row.value);
  } catch (err) {
    console.error('Failed to decrypt stored API key:', err);
    return null;
  }
}

export default router;