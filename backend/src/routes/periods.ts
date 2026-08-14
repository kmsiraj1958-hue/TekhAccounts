import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { closePeriod, listPeriods, reopenPeriod } from '../services/periodLock.js';

const router = Router();
router.use(requireAuth);

router.get('/', async (req, res) => {
  const rows = await listPeriods(req.user!.companyId);
  res.json(rows);
});

router.post('/close', requireRole('ADMIN'), async (req, res) => {
  try {
    const body = z.object({ periodKey: z.string() }).parse(req.body);
    const row = await closePeriod(req.user!.companyId, body.periodKey, req.user!.userId);
    res.json(row);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Close failed' });
  }
});

router.post('/reopen', requireRole('ADMIN'), async (req, res) => {
  try {
    const body = z.object({ periodKey: z.string(), reason: z.string().min(1) }).parse(req.body);
    const row = await reopenPeriod(req.user!.companyId, body.periodKey, req.user!.userId, body.reason);
    res.json(row);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Reopen failed' });
  }
});

export default router;
