import { Router } from 'express';
import type { Request, Response } from 'express';
import { getUnifiedApiKey, regenerateUnifiedKey } from '../db/index.js';
import { blockedModelsManager } from '../services/blockedModels.js';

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
