import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { askTekhAi } from '../services/tekhAi.js';

const router = Router();
router.use(requireAuth);

router.post('/ask', async (req, res) => {
  try {
    const question = String(req.body?.question || '');
    const result = await askTekhAi({
      companyId: req.user!.companyId,
      role: req.user!.role,
      question,
      period: typeof req.body?.period === 'string' ? req.body.period : undefined,
      from: typeof req.body?.from === 'string' ? req.body.from : undefined,
      to: typeof req.body?.to === 'string' ? req.body.to : undefined,
      requestedCompanyId: typeof req.body?.companyId === 'string' ? req.body.companyId : undefined,
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'AI request failed' });
  }
});

export default router;
