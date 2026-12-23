import { describe, it, expect, beforeEach } from 'vitest';
import { halfOpenCanary } from '../../lib/halfOpenCanary.js';

describe('halfOpenCanary', () => {
  beforeEach(() => {
    halfOpenCanary.reset();
  });

  it('permite una sonda concurrente y bloquea las siguientes con half_open_busy hasta liberar', () => {
    const d1 = halfOpenCanary.evaluate('groq', 'llama-3.3-70b', { maxConcurrentProbes: 1, sampleRate: 1 });
    expect(d1).toEqual({ allowed: true, mode: 'canary' });

    const release = halfOpenCanary.acquire('groq', 'llama-3.3-70b');

    const d2 = halfOpenCanary.evaluate('groq', 'llama-3.3-70b', { maxConcurrentProbes: 1, sampleRate: 1 });
    expect(d2).toEqual({ allowed: false, mode: 'skip', reason: 'half_open_busy' });

    release();

    const d3 = halfOpenCanary.evaluate('groq', 'llama-3.3-70b', { maxConcurrentProbes: 1, sampleRate: 1 });
    expect(d3).toEqual({ allowed: true, mode: 'canary' });
  });

  it('respeta sampleRate = 0 devolviendo half_open_sampled_out', () => {
    const d = halfOpenCanary.evaluate('openrouter', 'model-x', { sampleRate: 0 });
    expect(d).toEqual({ allowed: false, mode: 'skip', reason: 'half_open_sampled_out' });
  });

  it('promueve la ruta tras alcanzar éxitos consecutivos dentro de maxTtfbMs', () => {
    const r1 = halfOpenCanary.recordOutcome('groq', 'llama-3.3-70b', { ok: true, ttfbMs: 420 }, { promoteAfterSuccesses: 2, maxTtfbMs: 1000 });
    expect(r1.action).toBe('hold');
    expect(r1.consecutiveSuccesses).toBe(1);

    const r2 = halfOpenCanary.recordOutcome('groq', 'llama-3.3-70b', { ok: true, ttfbMs: 380 }, { promoteAfterSuccesses: 2, maxTtfbMs: 1000 });
    expect(r2.action).toBe('promote');
    expect(r2.consecutiveSuccesses).toBe(2);
  });

  it('degrada la ruta si el fallo o el ttfbMs excede maxTtfbMs', () => {
    halfOpenCanary.recordOutcome('groq', 'slow-model', { ok: true, ttfbMs: 200 }, { promoteAfterSuccesses: 2, maxTtfbMs: 1000 });
    const r = halfOpenCanary.recordOutcome('groq', 'slow-model', { ok: true, ttfbMs: 1800 }, { promoteAfterSuccesses: 2, demoteAfterFailures: 1, maxTtfbMs: 1000 });
    expect(r.action).toBe('demote');
    expect(r.consecutiveFailures).toBe(1);
  });

  it('acumula telemetría de promociones, degradaciones y holds en getOutcomeStats()', () => {
    halfOpenCanary.recordOutcome('groq', 'm1', { ok: true, ttfbMs: 300 }, { promoteAfterSuccesses: 2, maxTtfbMs: 1000 });
    halfOpenCanary.recordOutcome('groq', 'm1', { ok: true, ttfbMs: 350 }, { promoteAfterSuccesses: 2, maxTtfbMs: 1000 });
    halfOpenCanary.recordOutcome('groq', 'm2', { ok: false, ttfbMs: null }, { demoteAfterFailures: 1, maxTtfbMs: 1000 });

    const stats = halfOpenCanary.getOutcomeStats();
    expect(stats.holds).toBe(1);
    expect(stats.promotions).toBe(1);
    expect(stats.demotions).toBe(1);
    expect(stats.lastAction).toBe('demote');
    expect(stats.lastTarget).toBe('groq/m2');
    expect(typeof stats.lastAt).toBe('number');
  });

  it('respeta CANARY_PROMOTE_AFTER, CANARY_DEMOTE_AFTER y CANARY_MAX_TTFB_MS desde env', () => {
    const prevPromote = process.env.CANARY_PROMOTE_AFTER;
    const prevDemote = process.env.CANARY_DEMOTE_AFTER;
    const prevMax = process.env.CANARY_MAX_TTFB_MS;
    process.env.CANARY_PROMOTE_AFTER = '3';
    process.env.CANARY_DEMOTE_AFTER = '2';
    process.env.CANARY_MAX_TTFB_MS = '500';
    try {
      expect(halfOpenCanary.recordOutcome('groq', 'env-model', { ok: true, ttfbMs: 400 }).action).toBe('hold');
      expect(halfOpenCanary.recordOutcome('groq', 'env-model', { ok: true, ttfbMs: 400 }).action).toBe('hold');
      expect(halfOpenCanary.recordOutcome('groq', 'env-model', { ok: true, ttfbMs: 400 }).action).toBe('promote');

      expect(halfOpenCanary.recordOutcome('groq', 'env-slow', { ok: true, ttfbMs: 900 }).action).toBe('hold');
      expect(halfOpenCanary.recordOutcome('groq', 'env-slow', { ok: true, ttfbMs: 900 }).action).toBe('demote');
    } finally {
      if (prevPromote === undefined) delete process.env.CANARY_PROMOTE_AFTER;
      else process.env.CANARY_PROMOTE_AFTER = prevPromote;
      if (prevDemote === undefined) delete process.env.CANARY_DEMOTE_AFTER;
      else process.env.CANARY_DEMOTE_AFTER = prevDemote;
      if (prevMax === undefined) delete process.env.CANARY_MAX_TTFB_MS;
      else process.env.CANARY_MAX_TTFB_MS = prevMax;
    }
  });
});
