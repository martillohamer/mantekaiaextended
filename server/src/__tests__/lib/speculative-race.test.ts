import { describe, it, expect } from 'vitest';
import { runSpeculativeRace } from '../../lib/speculativeRace.js';

describe('runSpeculativeRace', () => {
  it('devuelve el candidato más rápido y aborta al perdedor', async () => {
    let loserAborted = false;

    const result = await runSpeculativeRace([
      {
        id: 'slow-provider',
        run: (signal) =>
          new Promise<string>((resolve, reject) => {
            const t = setTimeout(() => resolve('slow'), 200);
            signal.addEventListener('abort', () => {
              loserAborted = true;
              clearTimeout(t);
              reject(new Error('aborted'));
            });
          }),
      },
      {
        id: 'fast-provider',
        run: async () => {
          await new Promise((r) => setTimeout(r, 15));
          return 'fast';
        },
      },
    ]);

    expect(result.value).toBe('fast');
    expect(result.winnerId).toBe('fast-provider');
    expect(result.launched).toBe(2);
    expect(loserAborted).toBe(true);
  });

  it('ignora un fallo rápido y gana el segundo candidato', async () => {
    const result = await runSpeculativeRace([
      { id: 'failing-fast', run: async () => { throw new Error('429 rate limited'); } },
      { id: 'healthy-backup', run: async () => { await new Promise((r) => setTimeout(r, 20)); return 'backup-ok'; } },
    ]);

    expect(result.value).toBe('backup-ok');
    expect(result.winnerId).toBe('healthy-backup');
    expect(result.errors).toHaveLength(1);
  });

  it('falla solo cuando todos los candidatos fallan', async () => {
    await expect(
      runSpeculativeRace([
        { id: 'a', run: async () => { throw new Error('err-a'); } },
        { id: 'b', run: async () => { throw new Error('err-b'); } },
      ]),
    ).rejects.toThrow();
  });

  it('respeta maxParallel', async () => {
    let calls = 0;
    const result = await runSpeculativeRace(
      [
        { id: 'c1', run: async () => { calls++; return 'ok-1'; } },
        { id: 'c2', run: async () => { calls++; await new Promise((r) => setTimeout(r, 50)); return 'ok-2'; } },
        { id: 'c3', run: async () => { calls++; return 'ok-3'; } },
      ],
      { maxParallel: 2 },
    );

    expect(result.value).toBe('ok-1');
    expect(result.launched).toBe(2);
    expect(calls).toBeLessThanOrEqual(2);
  });
});
