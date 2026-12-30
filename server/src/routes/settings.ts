import { Router } from 'express';
import type { Request, Response } from 'express';
import { getUnifiedApiKey, regenerateUnifiedKey } from '../db/index.js';
import { blockedModelsManager } from '../services/blockedModels.js';
import { adaptiveQuarantine } from '../services/adaptiveQuarantine.js';
import { predictiveRouter, type TaskCategory } from '../services/predictiveRouter.js';

export const settingsRouter = Router();

// Get the unified API key
settingsRouter.get('/api-key', (_req: Request, res: Response) => {
  res.json({ apiKey: getUnifiedApiKey() });
});

// Regenerate the unified API key
settingsRouter.post('/api-key/regenerate', (_req: Request, res: Response) => {
  const newKey = regenerateUnifiedKey();
  res.json({ apiKey: newKey });
});

// Get dynamic blocked models state
settingsRouter.get('/blocked-models', (_req: Request, res: Response) => {
  res.json(blockedModelsManager.getSnapshot());
});

// Update dynamic blocked models without restarting Docker
settingsRouter.post('/blocked-models', (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const hasInvalidArray = (key: string) =>
    body[key] !== undefined && !Array.isArray(body[key]);

  if (hasInvalidArray('add') || hasInvalidArray('remove')) {
    res.status(400).json({ error: 'add y remove deben ser arrays de strings' });
    return;
  }

  const reset = body.reset === true;
  const snapshot = blockedModelsManager.update({
    add: body.add as string[] | undefined,
    remove: body.remove as string[] | undefined,
    reset,
  });
  res.json(snapshot);
});

// Predictive router forecast & active adaptive quarantines
settingsRouter.get('/router/forecast', (req: Request, res: Response) => {
  const rawHour = req.query.utcHour;
  let utcHour: number | undefined;
  if (rawHour !== undefined) {
    const parsed = Number(rawHour);
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > 23) {
      res.status(400).json({ error: 'utcHour debe ser un entero entre 0 y 23' });
      return;
    }
    utcHour = parsed;
  }

  const allowedTasks = new Set<TaskCategory>([
    'code',
    'json_strict',
    'translation',
    'script',
    'general',
  ]);
  const rawTask = typeof req.query.taskType === 'string' ? req.query.taskType : undefined;
  if (rawTask !== undefined && !allowedTasks.has(rawTask as TaskCategory)) {
    res.status(400).json({ error: 'taskType no válido' });
    return;
  }

  const now = Date.now();
  const entries = predictiveRouter.forecast({
    utcHour,
    taskType: rawTask as TaskCategory | undefined,
    now,
  });

  res.json({
    generatedAt: new Date(now).toISOString(),
    utcHour: utcHour ?? new Date(now).getUTCHours(),
    taskType: rawTask ?? null,
    activeQuarantines: adaptiveQuarantine.listActive(now),
    forecast: entries,
  });
});

// Clear adaptive quarantine (single model or all)
settingsRouter.post('/router/quarantine/clear', (req: Request, res: Response) => {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const all = body.all === true;
  const modelId = typeof body.modelId === 'string' ? body.modelId.trim() : undefined;
  const platform = typeof body.platform === 'string' ? body.platform.trim() : undefined;

  if (!all && !modelId) {
    res.status(400).json({ error: 'Indica modelId o all: true' });
    return;
  }

  const cleared = adaptiveQuarantine.clear({ all, modelId, platform });
  res.json({
    cleared,
    activeQuarantines: adaptiveQuarantine.listActive(),
  });
});
