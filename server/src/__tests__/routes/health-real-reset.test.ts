import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import express from 'express';
import { healthRouter, resetRaceResetRateLimit } from '../../routes/health.js';
import { realHealthMonitor, recordExecutionTelemetry } from '../../services/realHealth.js';

function seedRealHealthFailure(): void {
  realHealthMonitor.reset();
  recordExecutionTelemetry({
    platform: 'together',
    modelId: 'flux-schnell',
    latencyMs: 120,
    success: false,
    errorCategory: 'rate_limit',
    errorMessage: '429 Too Many Requests',
    step: 'image',
  });
}

async function withHealthRouter(
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const app = express();
  app.use('/api/health', healthRouter);
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

describe('POST /api/health/real/reset', () => {
  const prevToken = process.env.RACE_RESET_TOKEN;
  const prevMax = process.env.RACE_RESET_MAX_REQUESTS;
  const prevWindow = process.env.RACE_RESET_WINDOW_MS;

  beforeEach(() => {
    resetRaceResetRateLimit();
    delete process.env.RACE_RESET_TOKEN;
    delete process.env.RACE_RESET_MAX_REQUESTS;
    delete process.env.RACE_RESET_WINDOW_MS;
    seedRealHealthFailure();
  });

  afterAll(() => {
    if (prevToken === undefined) delete process.env.RACE_RESET_TOKEN;
    else process.env.RACE_RESET_TOKEN = prevToken;
    if (prevMax === undefined) delete process.env.RACE_RESET_MAX_REQUESTS;
    else process.env.RACE_RESET_MAX_REQUESTS = prevMax;
    if (prevWindow === undefined) delete process.env.RACE_RESET_WINDOW_MS;
    else process.env.RACE_RESET_WINDOW_MS = prevWindow;
    realHealthMonitor.reset();
  });

  it('resetea penalizaciones y cooldowns del realHealthMonitor con token valido', async () => {
    process.env.RACE_RESET_TOKEN = 'test-reset-token';
    expect(realHealthMonitor.getPenalty('together', 'flux-schnell')).toBeGreaterThan(0);

    await withHealthRouter(async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/health/real/reset`, {
        method: 'POST',
        headers: { Authorization: 'Bearer test-reset-token' },
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        ok: boolean;
        reset: string;
        resetAt: number;
        realHealth: unknown[];
      };
      expect(body.ok).toBe(true);
      expect(body.reset).toBe('realHealthMonitor');
      expect(typeof body.resetAt).toBe('number');
      expect(body.realHealth).toEqual([]);
      expect(realHealthMonitor.getSnapshot()).toEqual([]);
      expect(realHealthMonitor.getPenalty('together', 'flux-schnell')).toBe(0);
    });
  });

  it('devuelve 401 sin token cuando RACE_RESET_TOKEN esta configurado y no limpia el monitor', async () => {
    process.env.RACE_RESET_TOKEN = 'test-reset-token';

    await withHealthRouter(async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/health/real/reset`, { method: 'POST' });
      expect(res.status).toBe(401);
      const body = (await res.json()) as { ok: boolean; error: string };
      expect(body).toMatchObject({ ok: false, error: 'unauthorized_real_reset' });
      expect(realHealthMonitor.getSnapshot()).toHaveLength(1);
    });
  });

  it('aplica rate limit 429 al exceder el cupo compartido de reseteo', async () => {
    process.env.RACE_RESET_MAX_REQUESTS = '1';
    process.env.RACE_RESET_WINDOW_MS = '60000';

    await withHealthRouter(async (baseUrl) => {
      const first = await fetch(`${baseUrl}/api/health/real/reset`, { method: 'POST' });
      expect(first.status).toBe(200);

      const second = await fetch(`${baseUrl}/api/health/real/reset`, { method: 'POST' });
      expect(second.status).toBe(429);
      expect(second.headers.get('retry-after')).toBeTruthy();
      const body = (await second.json()) as { ok: boolean; error: string; retryAfterSec: number };
      expect(body.ok).toBe(false);
      expect(body.error).toBe('rate_limit_real_reset');
      expect(body.retryAfterSec).toBeGreaterThan(0);
    });
  });

  it('no rompe el contrato de POST /api/health/race/reset', async () => {
    await withHealthRouter(async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/health/race/reset`, { method: 'POST' });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { ok: boolean; resetAt: number; canary: unknown };
      expect(body.ok).toBe(true);
      expect(body.canary).toBeDefined();
      expect(body.reset).toBeUndefined();
    });
  });
});
