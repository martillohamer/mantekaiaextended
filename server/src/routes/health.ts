import net from 'node:net';
import { Router } from 'express';
import crypto from 'node:crypto';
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
    adaptiveDelayMs: raceSnapshot.adaptiveDelayMs,
    canary: {
      activeProbes: halfOpenCanary.snapshot(),
      outcomes: halfOpenCanary.getOutcomeStats(),
      policy: getEnvPromotionPolicy(),
    },
  });
});


const raceResetHits = new Map<string, number[]>();

export function resetRaceResetRateLimit(): void {
  raceResetHits.clear();
}

function isRaceResetAuthorized(req: Request): boolean {
  const expected = process.env.RACE_RESET_TOKEN?.trim();
  if (!expected) return true;

  const authHeader = req.header('authorization') ?? '';
  const bearer = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const headerToken = (req.header('x-reset-token') ?? '').trim();
  const provided = bearer || headerToken;
  if (!provided) return false;

  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function checkRaceResetRateLimit(req: Request): { allowed: boolean; retryAfterSec: number } {
  const windowMs = Math.max(1000, Number.parseInt(process.env.RACE_RESET_WINDOW_MS ?? '10000', 10) || 10000);
  const maxReq = Math.max(1, Number.parseInt(process.env.RACE_RESET_MAX_REQUESTS ?? '5', 10) || 5);
  const key = req.ip || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const cutoff = now - windowMs;
  const recent = (raceResetHits.get(key) ?? []).filter((ts) => ts > cutoff);

  if (recent.length >= maxReq) {
    const oldest = recent[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    raceResetHits.set(key, recent);
    return { allowed: false, retryAfterSec };
  }

  recent.push(now);
  raceResetHits.set(key, recent);
  return { allowed: true, retryAfterSec: 0 };
}

healthRouter.post('/race/reset', (req: Request, res: Response) => {
  if (!isRaceResetAuthorized(req)) {
    res.status(401).json({ ok: false, error: 'unauthorized_race_reset' });
    return;
  }

  const rate = checkRaceResetRateLimit(req);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    res.status(429).json({ ok: false, error: 'rate_limit_race_reset', retryAfterSec: rate.retryAfterSec });
    return;
  }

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

// Reseteo dedicado de penalizaciones/cooldowns del monitor de salud real.
// Comparte autorizacion (RACE_RESET_TOKEN) y rate limit con /race/reset.
healthRouter.post('/real/reset', (req: Request, res: Response) => {
  if (!isRaceResetAuthorized(req)) {
    res.status(401).json({ ok: false, error: 'unauthorized_real_reset' });
    return;
  }

  const rate = checkRaceResetRateLimit(req);
  if (!rate.allowed) {
    res.setHeader('Retry-After', String(rate.retryAfterSec));
    res.status(429).json({ ok: false, error: 'rate_limit_real_reset', retryAfterSec: rate.retryAfterSec });
    return;
  }

  realHealthMonitor.reset();
  res.json({
    ok: true,
    reset: 'realHealthMonitor',
    resetAt: Date.now(),
    realHealth: realHealthMonitor.getSnapshot(),
  });
});

function escapePromLabel(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/"/g, '\\"');
}

healthRouter.get('/race/prometheus', (_req: Request, res: Response) => {
  const snap = raceStats.snapshot();
  const lines: string[] = [
    '# HELP manteka_race_total Total number of executed races.',
    '# TYPE manteka_race_total counter',
    `manteka_race_total ${snap.totalRaces}`,
    '# HELP manteka_race_primary_wins_total Total races won by the primary route.',
    '# TYPE manteka_race_primary_wins_total counter',
    `manteka_race_primary_wins_total ${snap.primaryWins}`,
    '# HELP manteka_race_secondary_wins_total Total races won by the secondary route.',
    '# TYPE manteka_race_secondary_wins_total counter',
    `manteka_race_secondary_wins_total ${snap.secondaryWins}`,
    '# HELP manteka_race_aborted_losers_total Total losing race legs aborted.',
    '# TYPE manteka_race_aborted_losers_total counter',
    `manteka_race_aborted_losers_total ${snap.abortedLosers}`,
  ];

  if (Object.keys(snap.skipsByReason).length > 0) {
    lines.push('# HELP manteka_race_skips_total Skipped races grouped by reason.');
    lines.push('# TYPE manteka_race_skips_total counter');
    for (const [reason, count] of Object.entries(snap.skipsByReason)) {
      lines.push(`manteka_race_skips_total{reason="${escapePromLabel(reason)}"} ${count}`);
    }
  }

  lines.push('# HELP manteka_race_ttfb_ms_count Number of TTFB samples in the sliding window.');
  lines.push('# TYPE manteka_race_ttfb_ms_count gauge');
  lines.push(`manteka_race_ttfb_ms_count ${snap.ttfbMs.count}`);
  for (const [key, value] of [
    ['last', snap.ttfbMs.lastMs],
    ['avg', snap.ttfbMs.avgMs],
    ['p50', snap.ttfbMs.p50Ms],
    ['p95', snap.ttfbMs.p95Ms],
  ] as const) {
    if (value !== null) {
      lines.push(`# TYPE manteka_race_ttfb_ms_${key} gauge`);
      lines.push(`manteka_race_ttfb_ms_${key} ${value}`);
    }
  }

  lines.push('# HELP manteka_race_adaptive_delay_ms_count Number of adaptive delay samples in the sliding window.');
  lines.push('# TYPE manteka_race_adaptive_delay_ms_count gauge');
  lines.push(`manteka_race_adaptive_delay_ms_count ${snap.adaptiveDelayMs.count}`);
  for (const [key, value] of [
    ['last', snap.adaptiveDelayMs.lastMs],
    ['avg', snap.adaptiveDelayMs.avgMs],
    ['p50', snap.adaptiveDelayMs.p50Ms],
    ['p95', snap.adaptiveDelayMs.p95Ms],
  ] as const) {
    if (value !== null) {
      lines.push(`# TYPE manteka_race_adaptive_delay_ms_${key} gauge`);
      lines.push(`manteka_race_adaptive_delay_ms_${key} ${value}`);
    }
  }

  const routeEntries = Object.entries(snap.byWinnerRoute);
  if (routeEntries.length > 0) {
    lines.push('# HELP manteka_race_route_wins_total Wins grouped by winner route and role.');
    lines.push('# TYPE manteka_race_route_wins_total counter');
    lines.push('# HELP manteka_race_route_high_latency_secondary_wins_total High-latency secondary wins grouped by route.');
    lines.push('# TYPE manteka_race_route_high_latency_secondary_wins_total counter');
    for (const [route, stats] of routeEntries) {
      const lbl = escapePromLabel(route);
      lines.push(`manteka_race_route_wins_total{route="${lbl}",winner="primary"} ${stats.primaryWins}`);
      lines.push(`manteka_race_route_wins_total{route="${lbl}",winner="secondary"} ${stats.secondaryWins}`);
      lines.push(`manteka_race_route_high_latency_secondary_wins_total{route="${lbl}"} ${stats.highLatencySecondaryWins}`);
    }
  }

  const canarySnap = halfOpenCanary.snapshot() as { activeProbes?: { totalActive?: number } };
  const activeCount = typeof canarySnap?.activeProbes?.totalActive === "number" ? canarySnap.activeProbes.totalActive : 0;
  lines.push('# HELP manteka_race_canary_active_probes Active half-open canary probes.');
  lines.push('# TYPE manteka_race_canary_active_probes gauge');
  lines.push(`manteka_race_canary_active_probes ${activeCount}`);

  res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
  res.send(lines.join('\n') + '\n');
});


// Live health check for SEARVGA (SearXNG core) and Tor SOCKS proxy
function checkTcpPort(host: string, port: number, timeoutMs = 2500): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
  return new Promise((resolve) => {
    const start = Date.now();
    const socket = new net.Socket();
    let settled = false;

    const done = (ok: boolean, error?: string) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ ok, latencyMs: Date.now() - start, ...(error ? { error } : {}) });
    };

    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false, "timeout"));
    socket.once("error", (err) => done(false, err.message));
    socket.connect(port, host);
  });
}

healthRouter.get("/searvga", async (_req: Request, res: Response) => {
  const searxngUrl = (process.env.SEARXNG_URL || "http://searvga_core:8080").replace(/\/+$/, "");
  const torHost = process.env.TOR_HOST || "searvga_tor";
  const torPort = Number(process.env.TOR_PORT || 9150);

  const checkSearxng = (async () => {
    const start = Date.now();
    try {
      const r = await fetch(`${searxngUrl}/healthz`, { signal: AbortSignal.timeout(3500) });
      // Fallback a la raiz si la instancia no expone /healthz
      const finalRes = r.status === 404
        ? await fetch(`${searxngUrl}/`, { signal: AbortSignal.timeout(3500) })
        : r;
      return {
        ok: finalRes.ok,
        status: finalRes.status,
        latencyMs: Date.now() - start,
        url: searxngUrl,
      };
    } catch (err) {
      return {
        ok: false,
        status: 0,
        latencyMs: Date.now() - start,
        url: searxngUrl,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  })();

  const [searxng, tor] = await Promise.all([
    checkSearxng,
    checkTcpPort(torHost, torPort),
  ]);

  const status = searxng.ok && tor.ok
    ? "ok"
    : searxng.ok || tor.ok
      ? "degraded"
      : "down";

  res.status(status === "down" ? 503 : 200).json({
    status,
    checkedAt: new Date().toISOString(),
    searxng,
    tor: { host: torHost, port: torPort, ...tor },
  });
});
