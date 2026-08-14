import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { buildDashboardPayload } from '../services/dashboardMetrics.js';

const router = Router();
router.use(requireAuth);

router.get('/', async (req, res) => {
  try {
    const companyId = req.user!.companyId;
    const period = typeof req.query.period === 'string' ? req.query.period : 'this_fy';
    const from = typeof req.query.from === 'string' ? req.query.from : undefined;
    const to = typeof req.query.to === 'string' ? req.query.to : undefined;
    const payload = await buildDashboardPayload(companyId, period, { from, to });
    res.json(payload);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e instanceof Error ? e.message : 'Dashboard failed' });
  }
});

export default router;
