import { describe, it, expect, beforeEach } from 'vitest';
import {
  recordRaceLatency,
  getLatencyPercentile,
  computeAdaptiveHedgeDelay,
  resetHedgeLatency,
} from '../../lib/hedgeLatency.js';

describe('hedgeLatency', () => {
  beforeEach(() => {
    resetHedgeLatency();
  });

  it('devuelve fallbackMs cuando no hay suficientes muestras', () => {
    recordRaceLatency('groq/qwen3-32b', 120);
    recordRaceLatency('groq/qwen3-32b', 150);
    expect(computeAdaptiveHedgeDelay('groq/qwen3-32b', { minSamples: 5, fallbackMs: 500 })).toBe(500);
  });

  it('calcula el percentil P95 correctamente', () => {
    for (let i = 1; i <= 20; i++) {
      recordRaceLatency('groq/qwen3-32b', i * 100);
    }
    expect(getLatencyPercentile('groq/qwen3-32b', 0.95)).toBe(1900);
    expect(computeAdaptiveHedgeDelay('groq/qwen3-32b')).toBe(1900);
  });

  it('acota el delay entre minDelayMs y maxDelayMs', () => {
    for (let i = 0; i < 10; i++) {
      recordRaceLatency('fast/model', 20);
      recordRaceLatency('slow/model', 9000);
    }
    expect(computeAdaptiveHedgeDelay('fast/model', { minDelayMs: 150, maxDelayMs: 2500 })).toBe(150);
    expect(computeAdaptiveHedgeDelay('slow/model', { minDelayMs: 150, maxDelayMs: 2500 })).toBe(2500);
  });

  it('mantiene una ventana deslizante acotada', () => {
    for (let i = 0; i < 10; i++) {
      recordRaceLatency('win/model', 1000, 5);
    }
    for (let i = 0; i < 5; i++) {
      recordRaceLatency('win/model', 200, 5);
    }
    expect(getLatencyPercentile('win/model', 0.95)).toBe(200);
  });
});
