import { Router } from 'express';
import { raceStats, computeAdaptiveRaceDelay } from '../lib/raceStats.js';
import { halfOpenCanary, getEnvPromotionPolicy } from '../lib/halfOpenCanary.js';
import type { Request, Response } from 'express';
import { getDb } from '../db/index.js';
import { checkKeyHealth, checkAllKeys } from '../services/health.js';
import { hasProvider } from '../providers/index.js';
import { realHealthMonitor } from '../services/realHealth.js';
import { getQuotaSnapshot } from '../services/quotaTracker.js';
import { getTtftGuardConfig, getTtftGuardStats } from '../services/ttftGuard.js';
import { getStreamWatchdogStats } from '../services/streamWatchdog.js';
import { getFlightEvents, getFlightRecorderStats } from '../services/flightRecorder.js';

export const healthRouter = Router();

// Get health status for all platforms
healthRouter.get('/', (_req: Request, res: Response) => {
  const db = getDb();

  const platforms = db.prepare(`
    SELECT
      platform,
      COUNT(*) as total_keys,
      SUM(CASE WHEN status = 'healthy' THEN 1 ELSE 0 END) as healthy_keys,
      SUM(CASE WHEN status = 'rate_limited' THEN 1 ELSE 0 END) as rate_limited_keys,
      SUM(CASE WHEN status = 'invalid' THEN 1 ELSE 0 END) as invalid_keys,
      SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) as error_keys,
      SUM(CASE WHEN status = 'unknown' THEN 1 ELSE 0 END) as unknown_keys,
      SUM(CASE WHEN enabled = 1 THEN 1 ELSE 0 END) as enabled_keys
    FROM api_keys
    GROUP BY platform
  `).all() as any[];

  const keys = db.prepare(`
    SELECT id, platform, label, status, enabled, created_at, last_checked_at
    FROM api_keys
    ORDER BY platform, created_at DESC
  `).all() as any[];

  res.json({
    platforms: platforms.map(p => ({
      platform: p.platform,
      hasProvider: hasProvider(p.platform),
      totalKeys: p.total_keys,
      healthyKeys: p.healthy_keys,
      rateLimitedKeys: p.rate_limited_keys,
      invalidKeys: p.invalid_keys,
      errorKeys: p.error_keys,
      unknownKeys: p.unknown_keys,
      enabledKeys: p.enabled_keys,
    })),
    keys: keys.map(k => ({
      id: k.id,
      platform: k.platform,
      label: k.label,
      status: k.status,
      enabled: k.enabled === 1,
      createdAt: k.created_at,
      lastCheckedAt: k.last_checked_at,
    })),
    realHealth: realHealthMonitor.getSnapshot(),
    quota: getQuotaSnapshot(),
    ttftGuard: { ...getTtftGuardConfig(), stats: getTtftGuardStats() },
    streamWatchdog: getStreamWatchdogStats(),
    flightRecorder: getFlightRecorderStats(),
  });
});

// Check a specific key
healthRouter.post('/check/:keyId', async (req: Request, res: Response) => {
  const keyId = parseInt(req.params.keyId as string, 10);
  if (isNaN(keyId)) {
    res.status(400).json({ error: { message: 'Invalid key ID' } });
    return;
  }

  const status = await checkKeyHealth(keyId);
  res.json({ keyId, status });
});

// Check all keys
healthRouter.post('/check-all', async (_req: Request, res: Response) => {
  await checkAllKeys();
  res.json({ success: true });
});

healthRouter.get("/flight-recorder", (req, res) => {
  const rawLimit = Number(req.query.limit ?? 50);
  const limit = Number.isFinite(rawLimit) ? rawLimit : 50;
  res.json({
    stats: getFlightRecorderStats(),
    events: getFlightEvents(limit),
  });
});

healthRouter.get('/race', (_req: Request, res: Response) => {
  const raceSnapshot = raceStats.snapshot();
  const baseThresholdMs = Number.parseInt(process.env.RACE_ADAPTIVE_THRESHOLD_MS ?? '400', 10);
  const fallbackMs = Number.isFinite(baseThresholdMs) ? baseThresholdMs : 400;
  res.json({
    ok: true,
    race: raceSnapshot,
    adaptiveDelay: {
      baseMs: fallbackMs,
      effectiveMs: computeAdaptiveRaceDelay(raceSnapshot.ttfbMs, fallbackMs),
    },
    canary: {
      activeProbes: halfOpenCanary.snapshot(),
      outcomes: halfOpenCanary.getOutcomeStats(),
      policy: getEnvPromotionPolicy(),
    },
  });
});

healthRouter.post('/race/reset', (_req: Request, res: Response) => {
  if (typeof (raceStats as { reset?: () => void }).reset === 'function') {
    (raceStats as { reset: () => void }).reset();
  }
  halfOpenCanary.reset();
  res.json({
    ok: true,
    resetAt: Date.now(),
    canary: {
      activeProbes: halfOpenCanary.snapshot(),
      outcomes: halfOpenCanary.getOutcomeStats(),
      policy: getEnvPromotionPolicy(),
    },
  });
});
