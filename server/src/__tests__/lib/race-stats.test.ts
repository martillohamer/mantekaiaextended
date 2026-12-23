import { describe, it, expect, beforeEach } from 'vitest';
import express from 'express';
import http from 'node:http';
import { raceStats, computeAdaptiveRaceDelay } from '../../lib/raceStats.js';
import { halfOpenCanary } from '../../lib/halfOpenCanary.js';
import { healthRouter, resetRaceResetRateLimit } from '../../routes/health.js';

describe('raceStats y GET /api/health/race', () => {
  beforeEach(() => {
    raceStats.reset();
    halfOpenCanary.reset();
  });

  it('calcula victorias, skips, abortos y percentiles p50/p95 en ventana deslizante', () => {
    raceStats.recordSkip('key_cooldown');
    raceStats.recordSkip('key_cooldown');
    raceStats.recordSkip('rpm_exhausted');

    for (let i = 1; i <= 20; i += 1) {
      raceStats.recordRace({
        winner: i % 2 === 0 ? 'secondary' : 'primary',
        ttfbMs: i * 10,
        abortedCount: 1,
      });
    }

    const snap = raceStats.snapshot();
    expect(snap.totalRaces).toBe(20);
    expect(snap.primaryWins).toBe(10);
    expect(snap.secondaryWins).toBe(10);
    expect(snap.abortedLosers).toBe(20);
    expect(snap.skipsByReason).toEqual({
      key_cooldown: 2,
      rpm_exhausted: 1,
    });
    expect(snap.ttfbMs.count).toBe(20);
    expect(snap.ttfbMs.lastMs).toBe(200);
    expect(snap.ttfbMs.p50Ms).toBe(100);
    expect(snap.ttfbMs.p95Ms).toBe(190);
  });

  it('expone el snapshot en GET /api/health/race', async () => {
    raceStats.recordRace({ winner: 'secondary', ttfbMs: 42, abortedCount: 1 });
    const releaseProbe = halfOpenCanary.acquire('groq', 'llama-3.3-70b');

    const app = express();
    app.use('/api/health', healthRouter);

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health/race`);
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        ok: boolean;
        race: { secondaryWins: number; ttfbMs: { lastMs: number } };
        adaptiveDelay: { baseMs: number; effectiveMs: number };
        canary: {
          activeProbes: { totalActive: number; byRoute: Record<string, number> };
          outcomes: {
            promotions: number;
            demotions: number;
            holds: number;
            lastAction: 'promote' | 'demote' | 'hold' | null;
            lastTarget: string | null;
            lastTtfbMs: number | null;
            lastAt: number | null;
          };
          policy: {
            promoteAfterSuccesses: number;
            demoteAfterFailures: number;
            maxTtfbMs: number;
          };
        };
      };
      expect(body.ok).toBe(true);
      expect(body.adaptiveDelay).toBeDefined();
      expect(typeof body.adaptiveDelay.baseMs).toBe('number');
      expect(typeof body.adaptiveDelay.effectiveMs).toBe('number');
      expect(body.adaptiveDelay.effectiveMs).toBeGreaterThanOrEqual(0);
      expect(body.race.secondaryWins).toBe(1);
      expect(body.race.ttfbMs.lastMs).toBe(42);
      expect(body.canary.activeProbes.totalActive).toBe(1);
      expect(body.canary.activeProbes.byRoute['groq/llama-3.3-70b']).toBe(1);
      expect(body.canary.outcomes.promotions).toBe(0);
      expect(body.canary.policy.promoteAfterSuccesses).toBeGreaterThan(0);
      expect(body.canary.policy.demoteAfterFailures).toBeGreaterThan(0);
      expect(body.canary.policy.maxTtfbMs).toBeGreaterThan(0);
      releaseProbe();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('ajusta el delay adaptativo según p50Ms y p95Ms', () => {
    expect(computeAdaptiveRaceDelay({ p50Ms: null, p95Ms: null }, 400)).toBe(400);
    expect(computeAdaptiveRaceDelay({ p50Ms: 180, p95Ms: 420 }, 400)).toBe(600);
    expect(computeAdaptiveRaceDelay({ p50Ms: 900, p95Ms: 2400 }, 800)).toBe(100);
  });

  it('reinicia raceStats y canary mediante POST /api/health/race/reset', async () => {
    raceStats.recordRace({
      winner: 'primary',
      ttfbMs: 320,
      abortedCount: 1,
    });

    const app = express();
    app.use('/api/health', healthRouter);
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;

      const resetRes = await fetch(`http://127.0.0.1:${port}/api/health/race/reset`, {
        method: 'POST',
      });
      expect(resetRes.status).toBe(200);
      const resetBody = (await resetRes.json()) as {
        ok: boolean;
        resetAt: number;
        canary: { activeProbes: unknown; outcomes: unknown; policy: unknown };
      };
      expect(resetBody.ok).toBe(true);
      expect(typeof resetBody.resetAt).toBe('number');
      expect(resetBody.canary).toBeDefined();

      const healthRes = await fetch(`http://127.0.0.1:${port}/api/health/race`);
      expect(healthRes.status).toBe(200);
      const healthBody = (await healthRes.json()) as {
        race: {
          totalRaces: number;
          ttfbMs: { count: number; p50Ms: number | null; p95Ms: number | null };
        };
      };
      expect(healthBody.race.totalRaces).toBe(0);
      expect(healthBody.race.ttfbMs.count).toBe(0);
      expect(healthBody.race.ttfbMs.p50Ms).toBeNull();
      expect(healthBody.race.ttfbMs.p95Ms).toBeNull();
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  it('exige token en POST /api/health/race/reset cuando RACE_RESET_TOKEN está configurado', async () => {
    const prevToken = process.env.RACE_RESET_TOKEN;
    process.env.RACE_RESET_TOKEN = 'secret-reset-token';

    const app = express();
    app.use('/api/health', healthRouter);
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      const denied = await fetch(`http://127.0.0.1:${port}/api/health/race/reset`, { method: 'POST' });
      expect(denied.status).toBe(401);

      const allowed = await fetch(`http://127.0.0.1:${port}/api/health/race/reset`, {
        method: 'POST',
        headers: { Authorization: 'Bearer secret-reset-token' },
      });
      expect(allowed.status).toBe(200);
    } finally {
      if (prevToken === undefined) delete process.env.RACE_RESET_TOKEN;
      else process.env.RACE_RESET_TOKEN = prevToken;
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  });

  it('aplica rate limit 429 en POST /api/health/race/reset cuando se excede el cupo', async () => {
    const prevMax = process.env.RACE_RESET_MAX_REQUESTS;
    const prevWindow = process.env.RACE_RESET_WINDOW_MS;
    resetRaceResetRateLimit();
    process.env.RACE_RESET_MAX_REQUESTS = '1';
    process.env.RACE_RESET_WINDOW_MS = '60000';

    const app = express();
    app.use('/api/health', healthRouter);
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      const first = await fetch(`http://127.0.0.1:${port}/api/health/race/reset`, { method: 'POST' });
      expect(first.status).toBe(200);

      const second = await fetch(`http://127.0.0.1:${port}/api/health/race/reset`, { method: 'POST' });
      expect(second.status).toBe(429);
      expect(second.headers.get('retry-after')).toBeTruthy();
    } finally {
      if (prevMax === undefined) delete process.env.RACE_RESET_MAX_REQUESTS;
      else process.env.RACE_RESET_MAX_REQUESTS = prevMax;
      if (prevWindow === undefined) delete process.env.RACE_RESET_WINDOW_MS;
      else process.env.RACE_RESET_WINDOW_MS = prevWindow;
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  });

  it('registra y reinicia la ventana de adaptiveDelayMs en raceStats', () => {
    raceStats.reset();
    raceStats.recordRace({ winner: 'primary', ttfbMs: 120, adaptiveDelayMs: 40, abortedCount: 1 });
    raceStats.recordRace({ winner: 'secondary', ttfbMs: 80, adaptiveDelayMs: 60, abortedCount: 1 });
    raceStats.recordRace({ winner: 'primary', ttfbMs: 100, adaptiveDelayMs: 100, abortedCount: 0 });

    const snap = raceStats.snapshot();
    expect(snap.adaptiveDelayMs.count).toBe(3);
    expect(snap.adaptiveDelayMs.lastMs).toBe(100);
    expect(snap.adaptiveDelayMs.avgMs).toBe(66.67);
    expect(snap.adaptiveDelayMs.p50Ms).toBe(60);
    expect(snap.adaptiveDelayMs.p95Ms).toBe(100);

    raceStats.reset();
    const afterReset = raceStats.snapshot();
    expect(afterReset.adaptiveDelayMs.count).toBe(0);
    expect(afterReset.adaptiveDelayMs.lastMs).toBeNull();
    expect(afterReset.adaptiveDelayMs.avgMs).toBeNull();
  });

  it('agrega victorias por winnerRoute y marca highLatencySecondaryWins', () => {
    const prevThreshold = process.env.RACE_HIGH_LATENCY_MS;
    process.env.RACE_HIGH_LATENCY_MS = '300';
    try {
      raceStats.reset();
      raceStats.recordRace({ winner: 'primary', winnerRoute: 'openrouter/p1', ttfbMs: 120, abortedCount: 1 });
      raceStats.recordRace({ winner: 'secondary', winnerRoute: 'groq/s1', ttfbMs: 150, abortedCount: 1 });
      raceStats.recordRace({ winner: 'secondary', winnerRoute: 'groq/s1', ttfbMs: 420, abortedCount: 1 });

      const snap = raceStats.snapshot();
      expect(snap.byWinnerRoute['openrouter/p1']).toEqual({
        total: 1,
        primaryWins: 1,
        secondaryWins: 0,
        highLatencySecondaryWins: 0,
      });
      expect(snap.byWinnerRoute['groq/s1']).toEqual({
        total: 2,
        primaryWins: 0,
        secondaryWins: 2,
        highLatencySecondaryWins: 1,
      });

      raceStats.reset();
      expect(raceStats.snapshot().byWinnerRoute).toEqual({});
    } finally {
      if (prevThreshold === undefined) delete process.env.RACE_HIGH_LATENCY_MS;
      else process.env.RACE_HIGH_LATENCY_MS = prevThreshold;
    }
  });

  it('expone métricas en formato Prometheus en GET /api/health/race/prometheus', async () => {
    raceStats.reset();
    raceStats.recordRace({
      winner: 'secondary',
      winnerRoute: 'groq/prom-model',
      ttfbMs: 180,
      adaptiveDelayMs: 45,
      abortedCount: 1,
    });
    raceStats.recordSkip('cooldown');

    const app = express();
    app.use('/api/health', healthRouter);
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health/race/prometheus`);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/plain');
      const body = await res.text();
      expect(body).toContain('manteka_race_secondary_wins_total 1');
      expect(body).toContain('manteka_race_aborted_losers_total 1');
      expect(body).toContain('manteka_race_skips_total{reason="cooldown"} 1');
      expect(body).toContain('manteka_race_adaptive_delay_ms_last 45');
      expect(body).toContain('manteka_race_route_wins_total{route="groq/prom-model",winner="secondary"} 1');
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  });

  it('GET /api/health/race devuelve contrato completo con adaptiveDelayMs y byWinnerRoute', async () => {
    const prevThreshold = process.env.RACE_HIGH_LATENCY_MS;
    process.env.RACE_HIGH_LATENCY_MS = '250';
    try {
      raceStats.reset();
      raceStats.recordRace({
        winner: 'secondary',
        winnerRoute: 'groq/contract-model',
        ttfbMs: 310,
        adaptiveDelayMs: 55,
        abortedCount: 1,
      });

      const app = express();
      app.use('/api/health', healthRouter);
      const server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;

      try {
        const res = await fetch(`http://127.0.0.1:${port}/api/health/race`);
        expect(res.status).toBe(200);
        const body = (await res.json()) as any;
        expect(body.ok).toBe(true);
        expect(body.race.totalRaces).toBe(1);
        expect(body.race.secondaryWins).toBe(1);
        expect(body.race.abortedLosers).toBe(1);
        expect(body.adaptiveDelay).toBeDefined();
        expect(typeof body.adaptiveDelay.effectiveMs).toBe('number');
        expect(body.adaptiveDelayMs).toMatchObject({
          count: 1,
          lastMs: 55,
          avgMs: 55,
          p50Ms: 55,
          p95Ms: 55,
        });
        expect(body.race.byWinnerRoute['groq/contract-model']).toEqual({
          total: 1,
          primaryWins: 0,
          secondaryWins: 1,
          highLatencySecondaryWins: 1,
        });
      } finally {
        await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
      }
    } finally {
      if (prevThreshold === undefined) delete process.env.RACE_HIGH_LATENCY_MS;
      else process.env.RACE_HIGH_LATENCY_MS = prevThreshold;
    }
  });
});
