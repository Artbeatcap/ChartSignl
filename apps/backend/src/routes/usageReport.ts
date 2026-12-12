import { Hono } from 'hono';
import {
  productionUsageReportDeps,
  runUsageReport,
  type UsageReportDeps,
} from '../lib/usageReport/run.js';

/** Same check as the brief and price-alert cron routes: header x-cron-secret. */
function checkCronSecret(header: string | undefined): boolean {
  const expected = process.env.CRON_SECRET;
  return !!expected && header === expected;
}

export function createUsageReportRoute(deps: UsageReportDeps = productionUsageReportDeps()) {
  const route = new Hono();

  route.post('/send', async (c) => {
    if (!checkCronSecret(c.req.header('x-cron-secret'))) {
      return c.json({ success: false, error: 'Unauthorized' }, 401);
    }

    const raw = await c.req.text();
    let force = false;
    let dryRun = false;
    if (raw.trim()) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return c.json({ success: false, error: 'Invalid JSON body' }, 400);
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return c.json({ success: false, error: 'Invalid JSON body' }, 400);
      }
      const body = parsed as { force?: unknown; dryRun?: unknown };
      if (body.force !== undefined && typeof body.force !== 'boolean') {
        return c.json({ success: false, error: 'force must be a boolean' }, 400);
      }
      if (body.dryRun !== undefined && typeof body.dryRun !== 'boolean') {
        return c.json({ success: false, error: 'dryRun must be a boolean' }, 400);
      }
      force = body.force === true;
      dryRun = body.dryRun === true;
    }

    const result = await runUsageReport({ force, dryRun }, deps);
    return c.json(result.body, result.httpStatus);
  });

  return route;
}

const usageReportRoute = createUsageReportRoute();
export default usageReportRoute;
