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
});
