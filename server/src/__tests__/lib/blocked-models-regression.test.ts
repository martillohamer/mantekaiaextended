import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { initDb, getDb } from '../../db/index.js';
import { blockedModelsManager } from '../../services/blockedModels.js';
import {
  resolveAskpusulasiChain, resolvePreferredModel,
  resolveCodingChain,
  ModelBlockedError,
} from '../../lib/runChatCompletion.js';

describe('blocked models regression', () => {
  beforeAll(() => {
    process.env.ENCRYPTION_KEY = '0'.repeat(64);
    initDb(':memory:');

    const db = getDb();
    db.prepare(`
      INSERT OR IGNORE INTO models (model_id, display_name, enabled, vision_capable, supports_json_mode, is_reasoning)
      VALUES
        ('glm-4.5', 'GLM 4.5', 1, 0, 1, 0),
        ('glm-4.5-flash', 'GLM 4.5 Flash', 1, 0, 1, 0),
        ('command-a-03-2025', 'Command A', 1, 0, 1, 0),
        ('gemini-2.5-flash-lite', 'Gemini 2.5 Flash Lite', 1, 1, 1, 0),
        ('gemini-3-flash-preview', 'Gemini 3 Flash Preview', 1, 1, 1, 1)
    `).run();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('throws ModelBlockedError (403, model_blocked) on explicit blocked model', () => {
    vi.spyOn(blockedModelsManager, 'isBlocked').mockImplementation(
      (modelId: string) => modelId === 'glm-4.5',
    );

    let caught: unknown;
    try {
      resolvePreferredModel('glm-4.5', []);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ModelBlockedError);
    expect((caught as ModelBlockedError).status).toBe(403);
    expect((caught as ModelBlockedError).code).toBe('model_blocked');
  });

  it('skips blocked models in resolveCodingChain() while keeping healthy enabled ones', () => {
    vi.spyOn(blockedModelsManager, 'isBlocked').mockImplementation(
      (modelId: string) => modelId === 'glm-4.5-flash' || modelId === 'command-a-03-2025',
    );

    const db = getDb();
    const chain = resolveCodingChain();
    const modelIds = chain.map((id) => {
      const row = db.prepare('SELECT model_id FROM models WHERE id = ?').get(id) as { model_id: string };
      return row.model_id;
    });

    expect(modelIds).not.toContain('glm-4.5-flash');
    expect(modelIds).not.toContain('command-a-03-2025');
    expect(chain.length).toBeGreaterThan(0);
  });

  it('skips blocked models in resolveAskpusulasiChain() for both text and vision chains', () => {
    vi.spyOn(blockedModelsManager, 'isBlocked').mockImplementation(
      (modelId: string) => modelId === 'gemini-2.5-flash-lite' || modelId === 'gemini-2.5-flash',
    );

    const db = getDb();
    const mapIds = (ids: number[]) =>
      ids.map((id) => (db.prepare('SELECT model_id FROM models WHERE id = ?').get(id) as { model_id: string }).model_id);

    const textModels = mapIds(resolveAskpusulasiChain(false));
    const visionModels = mapIds(resolveAskpusulasiChain(true));

    expect(textModels).not.toContain('gemini-2.5-flash-lite');
    expect(visionModels).not.toContain('gemini-2.5-flash');
  });
});
