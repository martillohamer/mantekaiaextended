import { describe, it, expect } from 'vitest';
import { runAdaptiveHedging } from '../../lib/adaptiveHedging.js';

const delay = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(signal.reason ?? new Error('aborted'));
    });
  });

describe('runAdaptiveHedging', () => {
  it('no lanza el secundario si el primario responde antes de hedgeDelayMs', async () => {
    let secondaryCalled = false;

    const res = await runAdaptiveHedging(
      {
        id: 'primary',
        run: async (signal) => {
          await delay(10, signal);
          return 'ok-primary';
        },
      },
      {
        id: 'secondary',
        run: async () => {
          secondaryCalled = true;
          return 'ok-secondary';
        },
      },
      { hedgeDelayMs: 60 },
    );

    expect(res.value).toBe('ok-primary');
    expect(res.winnerId).toBe('primary');
    expect(res.hedged).toBe(false);
    expect(res.launched).toBe(1);
    expect(secondaryCalled).toBe(false);
  });

  it('lanza el secundario tras hedgeDelayMs y aborta al primario lento', async () => {
    let primaryAborted = false;

    const res = await runAdaptiveHedging(
      {
        id: 'primary',
        run: async (signal) => {
          signal.addEventListener('abort', () => {
            primaryAborted = true;
          });
          await delay(150, signal);
          return 'slow-primary';
        },
      },
      {
        id: 'secondary',
        run: async (signal) => {
          await delay(10, signal);
          return 'fast-secondary';
        },
      },
      { hedgeDelayMs: 25 },
    );

    expect(res.value).toBe('fast-secondary');
    expect(res.winnerId).toBe('secondary');
    expect(res.hedged).toBe(true);
    expect(res.launched).toBe(2);
    expect(primaryAborted).toBe(true);
  });

  it('dispara el secundario inmediatamente si el primario falla antes del timer', async () => {
    const res = await runAdaptiveHedging(
      {
        id: 'primary',
        run: async () => {
          throw new Error('primary 500');
        },
      },
      {
        id: 'secondary',
        run: async () => 'fallback-ok',
      },
      { hedgeDelayMs: 500 },
    );

    expect(res.value).toBe('fallback-ok');
    expect(res.winnerId).toBe('secondary');
    expect(res.hedged).toBe(true);
    expect(res.errors).toHaveLength(1);
    expect(res.errors[0].id).toBe('primary');
  });

  it('falla solo cuando ambos candidatos fallan', async () => {
    await expect(
      runAdaptiveHedging(
        { id: 'p', run: async () => { throw new Error('boom-p'); } },
        { id: 's', run: async () => { throw new Error('boom-s'); } },
        { hedgeDelayMs: 10 },
      ),
    ).rejects.toThrow(/boom-/);
  });
});
