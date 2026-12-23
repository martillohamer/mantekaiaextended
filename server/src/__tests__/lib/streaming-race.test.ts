import { describe, it, expect } from 'vitest';
import { runStreamingFirstTokenRace } from '../../lib/streamingRace.js';

function makeDelayedStream(
  chunks: string[],
  firstDelayMs: number,
  signal: AbortSignal,
  onAbort?: () => void,
): AsyncIterable<string> {
  if (signal.aborted) {
    onAbort?.();
  } else {
    signal.addEventListener('abort', () => onAbort?.(), { once: true });
  }

  return {
    async *[Symbol.asyncIterator]() {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, firstDelayMs);
        signal.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            reject(new Error('aborted'));
          },
          { once: true },
        );
      });
      for (const chunk of chunks) {
        if (signal.aborted) break;
        yield chunk;
      }
    },
  };
}

describe('runStreamingFirstTokenRace', () => {
  it('elige el stream con menor TTFB, aborta al perdedor y preserva el resto del stream', async () => {
    let slowAborted = false;

    const result = await runStreamingFirstTokenRace([
      {
        id: 'slow/provider',
        start: (signal) => makeDelayedStream(['L1', 'L2'], 80, signal, () => { slowAborted = true; }),
      },
      {
        id: 'fast/provider',
        start: (signal) => makeDelayedStream(['F1', 'F2', 'F3'], 10, signal),
      },
    ]);

    expect(result.winnerId).toBe('fast/provider');
    expect(result.firstChunk).toBe('F1');
    expect(slowAborted).toBe(true);

    const rest: string[] = [];
    for await (const chunk of result.stream) {
      rest.push(chunk);
    }
    expect(rest).toEqual(['F2', 'F3']);
  });

  it('si el primero falla antes del primer chunk, gana el segundo sin romper la carrera', async () => {
    const result = await runStreamingFirstTokenRace([
      {
        id: 'failing/provider',
        start: async () => {
          throw new Error('503 Service Unavailable');
        },
      },
      {
        id: 'backup/provider',
        start: (signal) => makeDelayedStream(['OK1', 'OK2'], 15, signal),
      },
    ]);

    expect(result.winnerId).toBe('backup/provider');
    expect(result.firstChunk).toBe('OK1');
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].id).toBe('failing/provider');
  });

  it('rechaza si todos los candidatos fallan antes de emitir el primer chunk', async () => {
    await expect(
      runStreamingFirstTokenRace([
        {
          id: 'fail-a',
          start: async () => {
            throw new Error('boom A');
          },
        },
        {
          id: 'fail-b',
          start: async () => {
            throw new Error('boom B');
          },
        },
      ]),
    ).rejects.toThrow('All streaming race candidates failed');
  });

  it('cancela el timer del secundario si el primario gana antes de delayMs', async () => {
    let secondaryStarted = false;

    const result = await runStreamingFirstTokenRace(
      [
        {
          id: 'primary',
          start: async function* () {
            yield 'ok-rapido';
            yield 'resto';
          },
        },
        {
          id: 'secondary',
          delayMs: 200,
          start: async function* () {
            secondaryStarted = true;
            yield 'nunca-deberia-salir';
          },
        },
      ],
      { maxParallel: 2 },
    );

    expect(result.winnerId).toBe('primary');
    expect(result.firstChunk).toBe('ok-rapido');
    expect(result.abortedIds).toContain('secondary');

    // Espera un poco más del delayMs para confirmar que el timer fue cancelado
    await new Promise((r) => setTimeout(r, 230));
    expect(secondaryStarted).toBe(false);
  });
});
