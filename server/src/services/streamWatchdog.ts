export interface StreamWatchdogStats {
  stallTimeoutMs: number;
  stallsDetected: number;
  lastStallAt: string | null;
}

const _stats = {
  stallsDetected: 0,
  lastStallAt: null as string | null,
};

export function getStreamStallTimeoutMs(): number {
  const raw = Number(process.env.STREAM_STALL_TIMEOUT_MS ?? 12000);
  return Number.isFinite(raw) && raw >= 1000 ? raw : 12000;
}

export function getStreamWatchdogStats(): StreamWatchdogStats {
  return {
    stallTimeoutMs: getStreamStallTimeoutMs(),
    stallsDetected: _stats.stallsDetected,
    lastStallAt: _stats.lastStallAt,
  };
}

export async function* withIdleStallTimeout<T>(
  gen: AsyncGenerator<T, any, any>,
  timeoutMs = getStreamStallTimeoutMs(),
): AsyncGenerator<T, void, void> {
  while (true) {
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      const next = await Promise.race([
        gen.next(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            _stats.stallsDetected += 1;
            _stats.lastStallAt = new Date().toISOString();
            reject(new Error(`Stream idle stall timeout after ${timeoutMs}ms`));
          }, timeoutMs);
        }),
      ]);
      if (next.done) return;
      yield next.value;
    } catch (err) {
      void gen.return?.(undefined as never).catch?.(() => undefined);
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
