import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

const mockRunChatCompletion = vi.fn();

vi.mock('../../lib/clientAuth.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/clientAuth.js')>();
  return {
    ...actual,
    authenticateClient: () => ({
      keyId: 1,
      name: 'test-client',
      rateLimitRpm: null,
      rateLimitTpm: null,
      allowedModels: null,
    }),
  };
});

vi.mock('../../lib/runChatCompletion.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/runChatCompletion.js')>();
  return {
    ...actual,
    runChatCompletion: (...args: any[]) => mockRunChatCompletion(...args),
  };
});

import { proxyRouter } from '../../routes/proxy.js';

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use('/v1', proxyRouter);
  app.use((err: any, _req: any, res: any, _next: any) => {
    res.status(err?.status ?? 500).json({ error: err?.message ?? String(err) });
  });
  return app;
}

describe('Proxy race headers', () => {
  beforeEach(() => {
    mockRunChatCompletion.mockReset();
    mockRunChatCompletion.mockImplementation(async (_parsed, opts) => {
      opts?.onRace?.({ winner: 'groq/qwen3-32b', elapsedMs: 42, hedged: true });
      return {
        response: {
          id: 'chatcmpl-test',
          object: 'chat.completion',
          created: 123,
          model: 'qwen3-32b',
          choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 },
        },
        routedPlatform: 'groq',
        routedModel: 'qwen3-32b',
        routedDisplayName: 'Qwen3 32B',
        attempts: 0,
        latencyMs: 42,
        cached: false,
      };
    });
  });

  it('reenvía X-Manteka-Race y expone X-Race-Winner / X-Race-Ms / X-Race-Hedged', async () => {
    const res = await request(makeApp())
      .post('/v1/chat/completions')
      .set('X-Manteka-Race', 'true')
      .send({ model: 'auto', messages: [{ role: 'user', content: 'hola' }] });

    expect(res.status).toBe(200);
    expect(mockRunChatCompletion).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ race: true }),
    );
    expect(res.headers['x-race-winner']).toBe('groq/qwen3-32b');
    expect(res.headers['x-race-ms']).toBe('42');
    expect(res.headers['x-race-hedged']).toBe('true');
  });

  it('reenvía X-Manteka-Hedge-Ms como hedgeDelayMs', async () => {
    const res = await request(makeApp())
      .post('/v1/chat/completions')
      .set('X-Manteka-Hedge-Ms', '250')
      .send({ model: 'auto', messages: [{ role: 'user', content: 'hola' }] });

    expect(res.status).toBe(200);
    expect(mockRunChatCompletion).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ hedgeDelayMs: 250 }),
    );
    expect(res.headers['x-race-winner']).toBe('groq/qwen3-32b');
  });

  it('expone X-Race-Skip-Reason cuando el presupuesto frena el secundario', async () => {
    mockRunChatCompletion.mockImplementationOnce(async (_parsed, opts) => {
      opts?.onRace?.({ winner: 'groq/qwen3-32b', elapsedMs: 19, hedged: false, skipReason: 'key_cooldown' });
      return {
        response: {
          id: 'chatcmpl-skip',
          object: 'chat.completion',
          created: 124,
          model: 'qwen3-32b',
          choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 },
        },
        routedPlatform: 'groq',
        routedModel: 'qwen3-32b',
        routedDisplayName: 'Qwen3 32B',
        attempts: 0,
        latencyMs: 19,
        cached: false,
      };
    });

    const res = await request(makeApp())
      .post('/v1/chat/completions')
      .set('X-Manteka-Hedge-Ms', '250')
      .send({ model: 'auto', messages: [{ role: 'user', content: 'hola' }] });

    expect(res.status).toBe(200);
    expect(res.headers['x-race-hedged']).toBe('false');
    expect(res.headers['x-race-skip-reason']).toBe('key_cooldown');
  });
});
