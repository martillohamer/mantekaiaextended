import { halfOpenCanary } from '../../lib/halfOpenCanary.js';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import http from 'node:http';
import { proxyRouter } from '../../routes/proxy.js';

const {
  routeRequestMock,
  recordRateLimitHitMock,
  recordSuccessMock,
  recordRaceLatencyMock,
  recordTtftRaceMock,
  recordFlightEventMock,
  recordRequestMock,
  recordTokensMock,
  setCooldownMock,
  isInCooldownMock,
  isHalfOpenMock,
  checkEndUserLimitMock,
  setStickyModelMock,
  logRequestMock,
} = vi.hoisted(() => ({
  routeRequestMock: vi.fn(),
  recordRateLimitHitMock: vi.fn(),
  recordSuccessMock: vi.fn(),
  recordRaceLatencyMock: vi.fn(),
  recordTtftRaceMock: vi.fn(),
  recordFlightEventMock: vi.fn(),
  recordRequestMock: vi.fn(),
  recordTokensMock: vi.fn(),
  setCooldownMock: vi.fn(),
  isInCooldownMock: vi.fn(() => false),
  isHalfOpenMock: vi.fn(() => false),
  checkEndUserLimitMock: vi.fn(() => ({ allowed: true })),
  setStickyModelMock: vi.fn(),
  logRequestMock: vi.fn(),
}));

vi.mock('../../db/index.js', () => ({
  getDb: () => ({}),
}));

vi.mock('../../lib/clientAuth.js', () => ({
  authenticateClient: () => true,
  resolveEndUserId: () => 'test-user',
}));

vi.mock('../../lib/endUserLimits.js', () => ({
  checkEndUserLimit: checkEndUserLimitMock,
}));

vi.mock('../../services/router.js', () => ({
  routeRequest: routeRequestMock,
  recordRateLimitHit: recordRateLimitHitMock,
  recordSuccess: recordSuccessMock,
}));

vi.mock('../../services/ratelimit.js', () => ({
  recordRequest: recordRequestMock,
  recordTokens: recordTokensMock,
  setCooldown: setCooldownMock,
  classifyError: () => 'transient',
}));

vi.mock('../../lib/hedgeLatency.js', () => ({
  recordRaceLatency: recordRaceLatencyMock,
}));

vi.mock('../../services/ttftGuard.js', () => ({
  getTtftGuardConfig: () => ({ enabled: true, thresholdMs: 25 }),
  getAdaptiveThresholdMs: () => 25,
  shouldSpeculateCandidate: () => true,
  recordTtftRace: recordTtftRaceMock,
}));

vi.mock('../../services/flightRecorder.js', () => ({
  recordFlightEvent: recordFlightEventMock,
}));

vi.mock('../../services/realHealth.js', () => ({
  classifyError: () => 'transient',
  recordExecutionTelemetry: vi.fn(),
  realHealthMonitor: {
    isInCooldown: isInCooldownMock,
    isHalfOpen: isHalfOpenMock,
  },
}));

vi.mock('../../services/streamWatchdog.js', () => ({
  withIdleStallTimeout: async function* <T>(gen: AsyncIterable<T>) {
    for await (const chunk of gen) yield chunk;
  },
}));

vi.mock('../../lib/runChatCompletion.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/runChatCompletion.js')>();
  return {
    ...actual,
    resolvePreferredModel: (_model: string | undefined) => undefined,
    resolveAlias: () => ({ chain: [], platforms: [] }),
    setStickyModel: setStickyModelMock,
    logRequest: logRequestMock,
  };
});

function makeChunk(content: string) {
  return {
    id: 'chatcmpl-test',
    object: 'chat.completion.chunk',
    created: 1700000000,
    model: 'test-model',
    choices: [{ index: 0, delta: { content }, finish_reason: null }],
  };
}

function postSse(port: number, body: unknown): Promise<{ status: number; headers: http.IncomingHttpHeaders; raw: string }> {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: '/chat/completions',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          'Authorization': 'Bearer test-key',
        },
      },
      (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (d) => { raw += d; });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, raw }));
      },
    );
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

describe('proxyRouter SSE streaming race', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isInCooldownMock.mockReturnValue(false);
    isHalfOpenMock.mockReturnValue(false);
    checkEndUserLimitMock.mockReturnValue({ allowed: true });
  });

  it('gana el secundario, no duplica firstChunk, actualiza X-Routed-Via y registra recordRaceLatency', async () => {
    const primaryRoute = {
      platform: 'openrouter',
      modelId: 'slow-model',
      modelDbId: 1,
      keyId: 10,
      apiKey: 'k-primary',
      provider: {
        streamChatCompletion: async function* () {
          await new Promise((r) => setTimeout(r, 150));
          yield makeChunk('LENTO');
        },
      },
    };

    const secondaryRoute = {
      platform: 'groq',
      modelId: 'fast-model',
      modelDbId: 2,
      keyId: 20,
      apiKey: 'k-secondary',
      provider: {
        streamChatCompletion: async function* () {
          await new Promise((r) => setTimeout(r, 5));
          yield makeChunk('HOLA');
          yield makeChunk(' MUNDO');
        },
      },
    };

    let call = 0;
    routeRequestMock.mockImplementation(() => {
      call += 1;
      return call === 1 ? primaryRoute : secondaryRoute;
    });

    const app = express();
    app.use(express.json());
    app.use(proxyRouter);

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      const res = await postSse(port, {
        model: 'auto',
        stream: true,
        messages: [{ role: 'user', content: 'hola' }],
      });

      if (res.status !== 200) console.error('SSE_ERR_BODY:', res.raw);
      expect(res.status).toBe(200);
      expect(res.headers['x-routed-via']).toBe('groq/fast-model');
      expect(res.headers['x-race-winner']).toBe('secondary');
      expect(Number(res.headers['x-race-delay-ms'])).toBeGreaterThanOrEqual(0);
      expect(Number(res.headers['x-race-ttfb-ms'])).toBeGreaterThanOrEqual(0);
      expect(res.headers['x-race-skip-reason']).toBeUndefined();
      expect((res.raw.match(/"content":"HOLA"/g) ?? [])).toHaveLength(1);
      expect(res.raw).toContain('"content":" MUNDO"');
      expect(res.raw).not.toContain('LENTO');
      expect(res.raw.trimEnd().endsWith('data: [DONE]')).toBe(true);

      expect(recordRaceLatencyMock).toHaveBeenCalledTimes(1);
      expect(recordRaceLatencyMock).toHaveBeenCalledWith('groq/fast-model', expect.any(Number));
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('si el secundario está en cooldown, no lanza carrera y expone X-Race-Skip-Reason', async () => {
    const primaryRoute = {
      platform: 'openrouter',
      modelId: 'primary-model',
      modelDbId: 1,
      keyId: 10,
      apiKey: 'k-primary',
      provider: {
        streamChatCompletion: async function* () {
          yield makeChunk('PRIMARIO');
        },
      },
    };

    const secondaryStreamSpy = vi.fn(async function* () {
      yield makeChunk('SECUNDARIO');
    });

    const secondaryRoute = {
      platform: 'groq',
      modelId: 'cooldown-model',
      modelDbId: 2,
      keyId: 20,
      apiKey: 'k-secondary',
      provider: {
        streamChatCompletion: secondaryStreamSpy,
      },
    };

    let call = 0;
    routeRequestMock.mockImplementation(() => {
      call += 1;
      return call === 1 ? primaryRoute : secondaryRoute;
    });

    isInCooldownMock.mockImplementation((platform: string, modelId: string) =>
      platform === 'groq' && modelId === 'cooldown-model',
    );

    const app = express();
    app.use(express.json());
    app.use(proxyRouter);

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      const res = await postSse(port, {
        model: 'auto',
        stream: true,
        messages: [{ role: 'user', content: 'hola' }],
      });

      expect(res.status).toBe(200);
      expect(res.headers['x-routed-via']).toBe('openrouter/primary-model');
      expect(res.headers['x-race-skip-reason']).toBe('key_cooldown');
      expect(res.headers['x-race-winner']).toBeUndefined();
      expect(res.raw).toContain('"content":"PRIMARIO"');
      expect(secondaryStreamSpy).not.toHaveBeenCalled();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('libera el slot de halfOpenCanary ante error de stream o cierre anticipado SSE', async () => {
    halfOpenCanary.reset();
    isHalfOpenMock.mockImplementation((platform: string, modelId: string) =>
      platform === 'groq' && modelId === 'half-open-model',
    );
    isInCooldownMock.mockReturnValue(false);

    const primaryRoute = {
      platform: 'openrouter',
      modelId: 'primary-model',
      modelDbId: 1,
      keyId: 10,
      apiKey: 'k-primary',
      provider: {
        streamChatCompletion: async function* () {
          yield makeChunk('OK-1');
          throw new Error('upstream-sse-reset');
        },
      },
    };

    const secondaryRoute = {
      platform: 'groq',
      modelId: 'half-open-model',
      modelDbId: 2,
      keyId: 20,
      apiKey: 'k-secondary',
      provider: {
        streamChatCompletion: async function* () {
          yield makeChunk('CANARY-1');
        },
      },
    };

    let call = 0;
    routeRequestMock.mockImplementation(() => {
      call += 1;
      return call === 1 ? primaryRoute : secondaryRoute;
    });

    const app = express();
    app.use(express.json());
    app.use(proxyRouter);

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      await postSse(port, {
        model: 'auto',
        stream: true,
        messages: [{ role: 'user', content: 'test leak' }],
      }).catch(() => undefined);

      await new Promise((r) => setTimeout(r, 40));
      expect(halfOpenCanary.snapshot().totalActive).toBe(0);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('promueve el candidato half-open tras dos victorias SSE consecutivas y llama a recordSuccess', async () => {
    halfOpenCanary.reset();
    recordSuccessMock.mockClear();
    isHalfOpenMock.mockImplementation((platform: string, modelId: string) =>
      platform === 'groq' && modelId === 'half-open-model',
    );
    isInCooldownMock.mockReturnValue(false);

    const primaryRoute = {
      platform: 'openrouter',
      modelId: 'primary-model',
      modelDbId: 1,
      keyId: 10,
      apiKey: 'k-primary',
      provider: {
        streamChatCompletion: async function* () {
          await new Promise((r) => setTimeout(r, 150));
          yield makeChunk('PRIMARY-SLOW');
        },
      },
    };

    const secondaryRoute = {
      platform: 'groq',
      modelId: 'half-open-model',
      modelDbId: 2,
      keyId: 20,
      apiKey: 'k-secondary',
      provider: {
        streamChatCompletion: async function* () {
          yield makeChunk('CANARY-FAST');
        },
      },
    };

    let call = 0;
    routeRequestMock.mockImplementation(() => {
      call += 1;
      return call % 2 === 1 ? primaryRoute : secondaryRoute;
    });

    const app = express();
    app.use(express.json());
    app.use(proxyRouter);

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      await postSse(port, {
        model: 'auto',
        stream: true,
        messages: [{ role: 'user', content: 'canary win 1' }],
      });
      await postSse(port, {
        model: 'auto',
        stream: true,
        messages: [{ role: 'user', content: 'canary win 2' }],
      });

      const stats = halfOpenCanary.getOutcomeStats();
      expect(halfOpenCanary.snapshot().totalActive).toBe(0);
      expect(stats.holds).toBe(1);
      expect(stats.promotions).toBe(1);
      expect(stats.lastAction).toBe('promote');
      expect(stats.lastTarget).toBe('groq/half-open-model');
      expect(recordSuccessMock).toHaveBeenCalledWith(2);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
